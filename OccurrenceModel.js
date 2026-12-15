var OccurrenceModel = (function () {
  function registrationDate(now) {
    return Utilities.formatDate(now ? new Date(now) : new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }

  function normalizeScope(value, required) {
    var scope = TextUtil.text(value).toUpperCase();
    // Registros anteriores à coluna ABRANGÊNCIA valem para todos os vínculos do CPF.
    if (!scope && !required) return 'CPF';
    if (scope !== 'RA' && scope !== 'CPF') throw new Error('Selecione a abrangência da ocorrência.');
    return scope;
  }

  // A mesma consulta é usada na mesa e na validação dos registros salvos e pendentes.
  function indexByStudent(records) {
    var byRa = Object.create(null), byCpf = Object.create(null);
    records.forEach(function (record) {
      var local = normalizeScope(record.scope) === 'RA';
      var index = local ? byRa : byCpf;
      var key = local ? record.ra : PermanentRecordModel.studentKey(record.ra);
      (index[key] || (index[key] = [])).push(record);
    });
    return function (ra) {
      return (byRa[ra] || []).concat(byCpf[PermanentRecordModel.studentKey(ra)] || []);
    };
  }

  function normalize(data) {
    var source = data || {};
    var context = PermanentRecordModel.normalizeContext(source);
    return {
      id: TextUtil.text(source.id),
      roundId: RoundModel.id(source.roundId),
      regime: context.regime,
      year: context.year,
      semester: context.semester,
      ra: TextUtil.text(source.ra).toUpperCase(),
      name: TextUtil.text(source.name),
      scope: normalizeScope(source.scope),
      effectiveFrom: PermanentRecordModel.normalizeDateOnly(source.effectiveFrom),
      effectiveTo: PermanentRecordModel.normalizeOptionalDateOnly(source.effectiveTo),
      justification: TextUtil.text(source.justification),
      status: PermanentRecordModel.normalizeStatus(source.status, CONFIG.RECORD_STATUS.UNDER_REVIEW),
      registeredAt: TextUtil.text(source.registeredAt),
      registeredByEmail: TextUtil.normalizeEmail(source.registeredByEmail),
      registeredByName: TextUtil.text(source.registeredByName),
      publishedAt: TextUtil.text(source.publishedAt),
      publishedByEmail: TextUtil.normalizeEmail(source.publishedByEmail),
      publishedByName: TextUtil.text(source.publishedByName),
      approvedAt: TextUtil.text(source.approvedAt),
      approvedByEmail: TextUtil.normalizeEmail(source.approvedByEmail),
      approvedByName: TextUtil.text(source.approvedByName),
      packageId: TextUtil.text(source.packageId)
    };
  }

  function validate(data, options) {
    var opts = options || {};
    if (opts.isNew) {
      if (!TextUtil.text(data.effectiveTo)) throw new Error('Informe a data de fim da ocorrência.');
      data = Object.assign({}, data, {
        scope: normalizeScope(data.scope, true),
        effectiveFrom: registrationDate(data.registeredAt)
      });
    }
    var record = normalize(data);
    if (opts.requireId && !record.id) throw new Error('Ocorrência inválida: ID não informado.');
    if (!record.ra) throw new Error('Informe o RA do estudante.');
    if (!record.name) throw new Error('Informe o nome do estudante.');
    if (record.effectiveTo && record.effectiveTo < record.effectiveFrom) {
      throw new Error('A data de fim da ocorrência não pode ser anterior à data de início.');
    }
    if (!record.justification) throw new Error('Informe a justificativa da desclassificação.');
    return record;
  }

  return Object.freeze({
    normalize: normalize, validate: validate, registrationDate: registrationDate, indexByStudent: indexByStudent
  });
})();
