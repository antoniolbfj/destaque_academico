const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const app = vm.createContext({});
for (const file of ['Config.js', 'Infrastructure.js', 'DataImportModel.js', 'ApurationEngine.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), app, { filename: file });
}

function annual(...subjects) {
  const headers = app.DataImportModel.schema('ANUAL').targetHeaders;
  const rows = subjects.map(([first, second, third], index) => {
    const data = {
      RA: 'A1', DISCIPLINA: 'Disciplina ' + index,
      'SOMATÓRIO 1º TRIMESTRE': first, 'SOMATÓRIO 2º TRIMESTRE': second,
      'SOMATÓRIO 3º TRIMESTRE': third, 'SOMATÓRIO RECUPERAÇÃO FINAL': 100
    };
    return headers.map(header => data[header] ?? '');
  });
  return app.ApurationEngine.aggregateAnnual(rows)[0];
}

test('Média Anual soma as médias dos três trimestres sem incluir recuperação final', () => {
  const student = annual([20, 26, 30], [30, 30, 40]);
  assert.equal(student.MEDIA_ANUAL, 88);
  assert.equal(student.MEDIA_ANUAL_PARCIAL, false);
});

test('Média Anual parcial soma apenas os trimestres disponíveis, inclusive fora de sequência', () => {
  const student = annual(['21,5', '', 35], ['22,5', '', '']);
  assert.equal(student.MEDIA_ANUAL, 57);
  assert.equal(student.MEDIA_ANUAL_PARCIAL, true);
});

test('Média Anual distingue nota zero de trimestre ausente', () => {
  const student = annual(['', 0, '']);
  assert.equal(student.MEDIA_ANUAL, 0);
  assert.equal(student.MEDIA_ANUAL_PARCIAL, true);
  assert.equal(annual([0, 0, 0]).MEDIA_ANUAL_PARCIAL, false);
});

test('Sem notas, a Média Anual permanece ausente', () => {
  const student = annual(['', '', '']);
  assert.equal(student.MEDIA_ANUAL, null);
  assert.equal(student.MEDIA_ANUAL_PARCIAL, false);
});
