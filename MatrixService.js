var MatrixService = (function () {
  function apurationUsage_(snapshot) {
    var type = DataImportModel.TYPES.SEMESTRAL, idx = DataImportModel.targetIndexMap(type), groups = Object.create(null), usage = Object.create(null);
    var matrixRows = []; snapshot.courses.forEach(function (course) { course.entries.forEach(function (entry) { matrixRows.push(entry.row); }); });
    // Somente dados temporários da Mesa: PREMIADOS não consulta a matriz.
    DataImportDAO.readTarget(type).forEach(function (row) {
      var year = Number(row[idx.ANO]), semester = Number(row[idx.SEMESTRE]);
      if (!Number.isInteger(year) || (semester !== 1 && semester !== 2)) return;
      var roundId = RoundModel.id(row[idx.ID_RODADA]), key = year + '|' + semester + '|' + roundId;
      if (!groups[key]) groups[key] = { context: { dataType: type, year: year, semester: semester, roundId: roundId }, rows: [] };
      groups[key].rows.push(row);
    });
    Object.keys(groups).forEach(function (key) {
      var group = groups[key], context = group.context;
      // Reutiliza o cálculo efetivamente empregado pelo critério 50% + 1.
      ApurationEngine.aggregateSemestral(group.rows, matrixRows, ApurationEngine.defaultReferenceDate(context), {}).forEach(function (student) {
        if (student.DISCIPLINAS_PREVISTAS === null || !student.SEMESTRES_CURSADOS) return;
        var courseKey = MatrixModel.courseKey(student.CURSO), period = student.SEMESTRES_CURSADOS;
        var periods = usage[courseKey] || (usage[courseKey] = Object.create(null));
        if (!periods[period]) periods[period] = { period: period, studentCount: 0, dataSets: [] };
        periods[period].studentCount++;
        var label = context.year + '/' + context.semester + ' · rodada ' + context.roundId;
        if (periods[period].dataSets.indexOf(label) < 0) periods[period].dataSets.push(label);
      });
    });
    return usage;
  }
  function publicContext_(actor) {
    var snapshot = MatrixDAO.read(), usages = MatrixDAO.usageMap(), apurationUsage = apurationUsage_(snapshot), count = 0;
    var courses = snapshot.courses.map(function (course) {
      count += course.entries.length;
      return { course: course.course, status: course.status, periodCount: course.periodCount, periods: course.periods, revision: course.revision,
        usedPeriods: Object.keys(apurationUsage[MatrixModel.courseKey(course.course)] || {}).map(function (p) { return apurationUsage[MatrixModel.courseKey(course.course)][p]; }).sort(function (a, b) { return a.period - b.period; }),
        issues: course.issues, readOnly: course.issues.length > 0, usage: usages[MatrixModel.courseKey(course.course)] || { total: 0, sources: [] } };
    });
    courses.sort(function (a, b) { return TextUtil.localeComparePt(a.course, b.course); });
    return { actor: UserModel.publicIdentity(actor), courses: courses, periodRows: count };
  }
  function getAdminContext(actor) {
    AuthorizationService.requireManageCruds(actor);
    return publicContext_(actor);
  }
  function assertWritable_() {
    var job = LifecycleBatchDAO.getJob();
    if (job && !job.done) throw new Error('Conclua a publicação, homologação ou consolidação em andamento antes de alterar matrizes.');
  }
  function requireExisting_(snapshot, name, revision) {
    var course = snapshot.courses.find(function (item) { return item.course === TextUtil.text(name); });
    if (!course) throw new Error('O curso selecionado não foi encontrado. Atualize a lista e tente novamente.');
    if (!revision || course.revision !== TextUtil.text(revision)) throw new Error('Esta matriz foi alterada após sua consulta. Reabra o curso antes de salvar.');
    return course;
  }
  function save(actor, payload) {
    AuthorizationService.requireManageCruds(actor);
    var incoming = MatrixModel.validate(payload);
    return LockExecutor.withScriptLock(function () {
      assertWritable_();
      var snapshot = MatrixDAO.read(), existing = incoming.originalCourse ? requireExisting_(snapshot, incoming.originalCourse, incoming.revision) : null;
      if (existing && existing.issues.length) throw new Error('Confira os períodos e a situação deste curso na planilha antes de editar a matriz.');
      if (snapshot.courses.some(function (item) { return item !== existing && MatrixModel.courseKey(item.course) === MatrixModel.courseKey(incoming.course); })) throw new Error('Já existe uma matriz para este nome de curso, inclusive entre os inativos. Selecione o cadastro existente.');
      if (existing) {
        var usage = apurationUsage_(snapshot)[MatrixModel.courseKey(existing.course)] || {};
        var removedInUse = Object.keys(usage).filter(function (period) { return Number(period) > incoming.periodCount; });
        if (removedInUse.length) throw new Error('Não é possível remover os períodos ' + removedInUse.join(', ') + ': estão sendo usados pela Mesa de Apuração.');
      }
      MatrixDAO.save(existing, incoming);
      if (existing && existing.course !== incoming.course) AwardeeDAO.invalidateCache();
      return { saved: true, course: incoming.course };
    });
  }
  function setStatus(actor, payload) {
    AuthorizationService.requireManageCruds(actor);
    var status = MatrixModel.status(payload && payload.status);
    return LockExecutor.withScriptLock(function () {
      assertWritable_();
      var existing = requireExisting_(MatrixDAO.read(), payload && payload.course, payload && payload.revision);
      MatrixDAO.setStatus(existing, status);
      return { saved: true, course: existing.course, status: status };
    });
  }
  function validateImportCourses(type, sourceRows) {
    var result = { valid: true, missingCourses: [], inactiveCourses: [] };
    if (type !== DataImportModel.TYPES.SEMESTRAL) return result;
    var courses = MatrixDAO.read().courses, byKey = Object.create(null), seen = Object.create(null);
    courses.forEach(function (course) { var key = MatrixModel.courseKey(course.course); byKey[key] = byKey[key] === 'INATIVO' ? 'INATIVO' : course.status; });
    var column = DataImportModel.sourceIndexMap(type)['Curso'];
    (sourceRows || []).forEach(function (row) {
      var name = TextUtil.text(row[column]), key = MatrixModel.courseKey(name);
      if (seen[key]) return; seen[key] = true;
      if (!byKey[key]) result.missingCourses.push(name || '(curso não informado)');
      else if (byKey[key] !== 'ATIVO') result.inactiveCourses.push(name);
    });
    result.valid = !result.missingCourses.length && !result.inactiveCourses.length;
    return result;
  }
  function assertImportCourses(type, sourceRows) {
    var result = validateImportCourses(type, sourceRows), messages = [];
    if (result.missingCourses.length) messages.push('Cadastre primeiro os cursos em Cadastros > Matrizes: ' + result.missingCourses.join('; ') + '.');
    if (result.inactiveCourses.length) messages.push('Ative os cursos em Cadastros > Matrizes antes de importar: ' + result.inactiveCourses.join('; ') + '.');
    if (!result.valid) throw new Error(messages.join(' ') + ' Valide os arquivos novamente.');
    return result;
  }
  return Object.freeze({ getAdminContext: getAdminContext, save: save, setStatus: setStatus, validateImportCourses: validateImportCourses, assertImportCourses: assertImportCourses });
})();
