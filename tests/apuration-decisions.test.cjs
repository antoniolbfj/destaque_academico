const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const a = '01234567890-01', b = '01234567890-02', other = '98765432100-01';
const today = '2026-12-14';
const base = { dataType: 'ANUAL', regime: 'ANUAL', year: 2026, roundId: 2, referenceDate: today };
const actor = { name: 'Teste', email: 'teste@example.com' };
const prize = { ra: a, name: 'A', prizeId: 'P', justification: 'Desempenho' };
const prior = { ...base, ...prize, id: '1', roundId: 1, prize: 'Anterior', origin: 'MESA_APURACAO', status: 'HOMOLOGADO' };
const occurrence = { ra: a, name: 'A', scope: 'RA', effectiveTo: today, justification: 'Teste' };
const legacy = { ...occurrence, ...base, id: 'O', scope: '', year: 2024, effectiveFrom: '2024-02-01', effectiveTo: '', status: 'HOMOLOGADO' };

function setup(awards = [], occurrences = []) {
  const app = vm.createContext({});
  for (const lib of ['Config', 'Infrastructure', 'PermanentRecordModel', 'RoundService', 'DataImportModel', 'CriteriaCatalog', 'CriteriaEngine',
    'AwardeeModel', 'OccurrenceModel', 'ApurationEngine', 'ApurationDAO', 'RecordLifecycleService', 'ApurationService',
    'OccurrenceDAO', 'InstallationSchema']) {
    const file = path.join(root, lib + '.js');
    if (lib === 'RoundService' && !fs.existsSync(file)) continue;
    vm.runInContext(fs.readFileSync(file, 'utf8'), app, { filename: file });
  }
  const dao = app.OccurrenceDAO;
  const headers = app.DataImportModel.schema('ANUAL').targetHeaders;
  const rows = [a, b, other].map((ra, i) => headers.map(k => ({
    RA: ra, 'NOME COMPLETO': 'Aluno ' + i, ANO: 2026, CURSO: 'Curso', ID_RODADA: 2, TURMA: 'T',
    'SOMATÓRIO 1º TRIMESTRE': 30 - i
  })[k] ?? ''));
  let n = 0;
  Object.assign(app, {
    AuthorizationService: { requireManageRecords() {} },
    DataImportDAO: { readTarget: () => rows },
    ParameterService: { runtimeConfig: () => ({}) },
    RoundDAO: { find: () => ({ status: 'EM APURAÇÃO' }) },
    PrizeDAO: { list: () => [{ id: 'P', description: 'Prêmio', category: 'REGULAR', status: 'ATIVA' }] },
    AwardeeDAO: { list: () => awards.map(app.AwardeeModel.normalize), appendMany: entries => awards.push(...entries) },
    OccurrenceDAO: { list: () => occurrences.map(app.OccurrenceModel.normalize), appendMany: entries => occurrences.push(...entries) },
    LockExecutor: { withScriptLock: fn => fn() },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Utilities: { getUuid: () => String(++n), formatDate: (d, zone, fmt) => {
      assert.equal(zone, 'America/Sao_Paulo');
      assert.equal(fmt, 'yyyy-MM-dd');
      return today;
    } }
  });
  const workspace = () => app.ApurationService.getWorkspace(actor, base);
  const details = ra => app.ApurationService.getStudentDetails(actor, { ...base, ra });
  const save = (awardees, entries = [], date = today) => app.ApurationService.saveDecisions(actor, {
    ...base, referenceDate: date, awardees, occurrences: entries
  });
  return { app, dao, awards, occurrences, workspace, details, save };
}

test('premiação da rodada anterior fica no histórico e permite repetir na atual uma vez', () => {
  const { workspace, details, save } = setup([prior]);
  const w = workspace();
  assert.equal(w.students[0].status, 'EM APURAÇÃO');
  assert.equal(w.students[0].awards.length, 0);
  assert.equal(w.lifecycle.awardeeCount, 0);
  assert.equal(details(a).awardHistory.length, 1);
  const after = save([prize]).workspace;
  assert.equal(after.students[0].status, 'PREMIADO');
  assert.equal(after.students[1].status, 'EM APURAÇÃO');
  assert.equal(after.lifecycle.awardeeCount, 1);
  assert.throws(() => save([prize]), /já possui o prêmio/);
});

test('Analisar reúne prêmios de todos os cursos e origens pelo CPF, sem expor terceiros na mesa', () => {
  const { workspace, details } = setup([prior,
    { ...prior, id: '2', origin: 'CADASTRO_MANUAL', ra: b, course: 'Curso anterior', year: 2022 },
    { ...prior, id: '3', origin: 'PREMIADOS', ra: b, regime: 'SEMESTRAL', semester: 2, year: 2023 },
    { ...prior, id: '4', ra: other }]);
  assert.deepEqual(Array.from(details(a).awardHistory, r => r.id), ['1', '3', '2']);
  assert.deepEqual(Array.from(details(other).awardHistory, r => r.id), ['4']);
  assert.equal(details('01234567890-33').awardHistory.length, 0);
  assert.doesNotMatch(JSON.stringify(workspace()), /Curso anterior|Anterior|awardHistory/);
});

test('CPF preserva zeros à esquerda e códigos incompletos não agrupam pessoas', () => {
  const key = setup().app.PermanentRecordModel.studentKey;
  assert.equal(key(a), key('012.345.678-90-02'));
  assert.notEqual(key('SEM-1'), key('SEM-2'));
  assert.notEqual(key('123456789-01'), key('12345678901-01'));
});

test('ocorrência de outro estudante não impede prêmio, mesmo no mesmo conjunto', () => {
  const { save } = setup([], [{ ...legacy, ...base, ra: other, status: 'EM APURAÇÃO' }]);
  const w = save([prize]).workspace;
  assert.equal(w.students[0].status, 'PREMIADO');
  assert.equal(w.students[2].status, 'DESCLASSIFICADO');
});

test('ocorrência antiga sem abrangência ou fim vale para todos os RAs do CPF, inclusive em outro regime', () => {
  const { workspace, save } = setup([], [{ ...legacy, regime: 'SEMESTRAL', semester: 2 }]);
  assert.deepEqual(Array.from(workspace().students, s => s.status), ['DESCLASSIFICADO', 'DESCLASSIFICADO', 'EM APURAÇÃO']);
  assert.throws(() => save([{ ...prize, ra: b }]), /ocorrência vigente/);
});

test('vigência inclusiva, início do servidor e escopo individual preservam o outro vínculo', () => {
  const { save, occurrences } = setup();
  const w = save([{ ...prize, ra: b }], [{ ...occurrence, effectiveFrom: '2022-01-01' }]).workspace;
  assert.equal(occurrences[0].effectiveFrom, today);
  assert.equal(occurrences[0].effectiveTo, today);
  assert.equal(w.students[0].status, 'DESCLASSIFICADO');
  assert.equal(w.students[0].position, 1);
  assert.equal(w.students[1].status, 'PREMIADO');
  assert.equal(w.students[1].occurrences.length, 0);
  assert.throws(() => save([prize]), /ocorrência vigente/);
});

test('ocorrência por CPF e prêmio de outro RA do mesmo estudante conflitam antes de gravar o lote', () => {
  const { save, awards, occurrences } = setup();
  assert.throws(() => save([{ ...prize, ra: other }, { ...prize, ra: b }], [{ ...occurrence, scope: 'CPF' }]), /ocorrência vigente/);
  assert.equal(awards.length + occurrences.length, 0);
});

test('premiação da rodada atual é protegida, a de outra rodada não impede uma ocorrência', () => {
  const { save } = setup([prior]);
  save([{ ...prize, ra: b }]);
  assert.throws(() => save([], [{ ...occurrence, scope: 'CPF' }]), /premiação nesta rodada/);
  assert.equal(save([], [occurrence]).result.savedOccurrences, 1);
});

test('ocorrências vencidas e futuras permanecem visíveis e permitem premiação', () => {
  const { save } = setup([], [{ ...legacy, effectiveTo: '2026-12-13' }, { ...legacy, effectiveFrom: '2026-12-15' }]);
  const student = save([prize]).workspace.students[0];
  assert.equal(student.status, 'PREMIADO');
  assert.equal(student.occurrences.length, 2);
  assert.ok(student.occurrences.every(o => !o.activeAtReferenceDate));
});

test('nova ocorrência exige escolha de abrangência e fim igual ou posterior ao cadastro', () => {
  const { save, occurrences } = setup();
  for (const scope of ['', 'INEXISTENTE']) assert.throws(() => save([], [{ ...occurrence, scope }]), /abrangência/);
  assert.throws(() => save([], [{ ...occurrence, effectiveTo: '' }]), /data de fim/);
  assert.throws(() => save([], [{ ...occurrence, effectiveTo: '2026-12-13' }]), /anterior/);
  assert.equal(occurrences.length, 0);
});

test('a data de referência de uma rodada passada não antecipa o início da ocorrência', () => {
  const { save, occurrences } = setup();
  const w = save([prize], [occurrence], '2026-12-13').workspace;
  assert.equal(occurrences[0].effectiveFrom, today);
  assert.equal(w.students[0].status, 'PREMIADO');
  assert.equal(w.students[0].occurrences[0].activeAtReferenceDate, false);
});

test('migração acrescenta apenas ABRANGÊNCIA, é repetível e preserva o escopo após excluir outro registro', () => {
  const { app, dao } = setup();
  const expected = Object.values(app.CONFIG.OCCURRENCE_HEADERS);
  const headers = expected.slice(0, -1);
  const rows = [headers.map(h => ({
    'ID_OCORRÊNCIA': 'legado', REGIME: 'ANUAL', ANO: 2025, RA: a, NOME: 'Teste', ID_RODADA: 1,
    'DATA_INÍCIO_EFEITO': '2025-01-01', 'SITUAÇÃO': 'HOMOLOGADO', JUSTIFICATIVA: 'Preservar'
  })[h] ?? '')];
  const original = rows[0].slice();
  const sheet = {
    getName: () => 'OCORRÊNCIAS', getLastRow: () => 2, getMaxRows: () => 10,
    getMaxColumns: () => 30, getLastColumn: () => headers.length,
    getRange: (r, c, count = 1, width = 1) => ({
      getValues: () => [Array.from({ length: width }, (_, i) => (r === 1 ? headers : rows[0])[c - 1 + i] ?? '')],
      getFormulas: () => [['']],
      setValue: v => { assert.equal(r, 1); headers[c - 1] = v; }
    })
  };
  headers.push('OUTRO');
  assert.throws(() => app.InstallationSchema.ensureOccurrenceScope(sheet, expected), /contém dados/);
  assert.equal(headers.pop(), 'OUTRO');
  assert.equal(app.InstallationSchema.ensureOccurrenceScope(sheet, expected).changed, true);
  assert.equal(app.InstallationSchema.ensureOccurrenceScope(sheet, expected).changed, false);
  assert.deepEqual(headers, expected);
  assert.deepEqual(rows[0], original);
  app.PerformanceCache = { remove() {}, getJson() {}, putJson() {} };
  app.SheetDAO = {
    requireHeaders: app.SheetDAO.requireHeaders,
    readTable: () => ({ headers, rows }),
    appendRows: (_, items) => rows.push(...items),
    replaceBody: (_, items) => rows.splice(0, rows.length, ...items)
  };
  assert.equal(dao.list()[0].scope, 'CPF');
  dao.appendMany([{ ...occurrence, ...base, id: 'novo', effectiveFrom: today }]);
  assert.equal(rows[1][headers.indexOf('ABRANGÊNCIA')], 'RA');
  assert.equal(dao.remove('legado'), true);
  assert.equal(dao.list()[0].scope, 'RA');
  assert.equal(dao.list()[0].id, 'novo');
});

for (const regime of ['SEMESTRAL', 'CENID']) {
  test(regime + ' preserva a classificação acadêmica e só impede quem tem ocorrência aplicável', () => {
    const { app } = setup([], [legacy]);
    const headers = app.DataImportModel.schema(regime).targetHeaders;
    const rows = [b, other].map((ra, i) => headers.map(k => ({
      ANO: 2026, SEMESTRE: 2, ID_RODADA: 2, RA: ra, Nome: 'Aluno ' + i, Curso: 'Inglês',
      'Data da matrícula': '2026-08-02', 'Data da última matricula': '2026-08-02',
      'Período': 1, 'Situação': 'Cursada', 'Total da nota': 95 - i, Resultado: 'Aprovado'
    })[k] ?? ''));
    app.DataImportDAO.readTarget = () => rows;
    app.SheetDAO = { readTable: () => ({ rows: [['Inglês', 1, 1]] }), requireHeaders() {} };
    app.ParameterService.activePackages = () => ({ packages: [{ id: 'P1', rules: [] }] });
    const context = { ...base, dataType: regime, regime, semester: regime === 'SEMESTRAL' ? 2 : null };
    const w = app.ApurationService.getWorkspace(actor, context);
    assert.deepEqual(Array.from(w.students, s => s.status), ['DESCLASSIFICADO', 'EM APURAÇÃO']);
    assert.deepEqual(Array.from(w.students, s => s.position), [1, 2]);
    const result = app.ApurationService.saveDecisions(actor, {
      ...context, awardees: [{ ...prize, ra: other, position: 2 }], occurrences: []
    });
    assert.equal(result.workspace.students[1].status, 'PREMIADO');
    assert.equal(result.workspace.students[1].awards[0].position, 2);
  });
}
