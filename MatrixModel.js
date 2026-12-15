/** Modelo do cadastro de matrizes e da situação dos cursos. */
var MatrixModel = (function () {
  function headers() { return ['CURSO', 'PERÍODO', 'NÚMERO DE DISCIPLINAS', 'SITUAÇÃO']; }
  function courseKey(value) {
    // Mesma correspondência de nomes usada por ApurationEngine.matrixMap.
    return TextUtil.text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  }
  function integer(value, minimum) {
    if (value === null || value === undefined || TextUtil.text(value) === '' || typeof value === 'boolean') return null;
    var n = Number(value);
    return Number.isSafeInteger(n) && n >= minimum ? n : null;
  }
  function status(value) {
    var result = TextUtil.text(value).toUpperCase();
    if (result !== 'ATIVO' && result !== 'INATIVO') throw new Error('Situação da matriz inválida. Utilize ATIVO ou INATIVO.');
    return result;
  }
  function validate(payload) {
    if (!payload || typeof payload !== 'object') throw new Error('Dados da matriz não informados.');
    var course = TextUtil.text(payload.course), periodCount = integer(payload.periodCount, 1);
    if (!course) throw new Error('Informe o nome do curso.');
    if (periodCount === null) throw new Error('Informe um número inteiro de períodos maior que zero.');
    if (!Array.isArray(payload.periods) || payload.periods.length !== periodCount) throw new Error('Preencha o número de disciplinas de todos os períodos gerados.');
    var periods = payload.periods.map(function (item, index) {
      var period = integer(item && item.period, 1), disciplines = integer(item && item.disciplines, 0);
      if (period !== index + 1) throw new Error('Os períodos devem estar numerados de 1 até o número informado.');
      if (disciplines === null) throw new Error('Informe um número inteiro de disciplinas para o ' + period + 'º período.');
      return { period: period, disciplines: disciplines };
    });
    return { originalCourse: TextUtil.text(payload.originalCourse), revision: TextUtil.text(payload.revision), course: course, periodCount: periodCount, periods: periods };
  }
  return Object.freeze({ headers: headers, courseKey: courseKey, integer: integer, status: status, validate: validate });
})();
