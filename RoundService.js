/** A rodada é identificada dentro do regime e do período acadêmico. */
var RoundModel = (function () {
  function id(value) {
    var result = value === '' || value === null || value === undefined ? 1 : Number(value);
    if (!Number.isSafeInteger(result) || result < 1) throw new Error('ID de rodada inválido.');
    return result;
  }

  function context(source) {
    var input = source || {};
    var result = PermanentRecordModel.normalizeContext({
      regime: input.regime || input.dataType, year: input.year, semester: input.semester
    });
    result.roundId = id(input.roundId);
    return result;
  }

  function key(source) {
    var normalized = context(source);
    return PermanentRecordModel.contextKey(normalized) + '|' + normalized.roundId;
  }

  function matches(record, source) {
    return PermanentRecordModel.matchesContext(record, source) && id(record.roundId) === id(source.roundId);
  }

  function headers() {
    return ['ID_RODADA', 'REGIME', 'ANO', 'SEMESTRE', 'SITUAÇÃO',
      'CRIADA_EM', 'CRIADA_POR_EMAIL', 'CRIADA_POR_NOME', 'CONCLUÍDA_EM'];
  }

  return Object.freeze({ id: id, context: context, key: key, matches: matches, headers: headers });
})();

var RoundDAO = (function () {
  function list() {
    var table = SheetDAO.readTable(CONFIG.ROUNDS_SHEET_NAME, RoundModel.headers().length);
    var map = SheetDAO.requireHeaders(table.headers, RoundModel.headers(), CONFIG.ROUNDS_SHEET_NAME);
    var result = [];
    table.rows.forEach(function (row, index) {
      if (!TextUtil.text(row[map.ID_RODADA])) return;
      var record = RoundModel.context({ roundId: row[map.ID_RODADA], regime: row[map.REGIME],
        year: row[map.ANO], semester: row[map.SEMESTRE] });
      record.status = TextUtil.text(row[map['SITUAÇÃO']]);
      record.createdAt = TextUtil.text(row[map.CRIADA_EM]);
      record.createdByEmail = TextUtil.text(row[map.CRIADA_POR_EMAIL]);
      record.createdByName = TextUtil.text(row[map.CRIADA_POR_NOME]);
      record.completedAt = TextUtil.text(row[map['CONCLUÍDA_EM']]);
      record.rowIndex = index;
      result.push(record);
    });
    return result;
  }

  function find(source) {
    var wanted = RoundModel.key(source);
    return list().find(function (record) { return RoundModel.key(record) === wanted; }) || null;
  }

  function save(record) {
    var normalized = RoundModel.context(record);
    var row = [normalized.roundId, normalized.regime, normalized.year, normalized.semester === null ? '' : normalized.semester,
      record.status, record.createdAt || '', record.createdByEmail || '', record.createdByName || '', record.completedAt || ''];
    var previous = find(normalized);
    if (previous) SheetDAO.updateRowsByIndex(CONFIG.ROUNDS_SHEET_NAME, [{ index: previous.rowIndex, row: row }], row.length);
    else SheetDAO.appendRows(CONFIG.ROUNDS_SHEET_NAME, [row]);
    return record;
  }

  return Object.freeze({ list: list, find: find, save: save });
})();

var RoundService = (function () {
  function requireRound(source) {
    var record = RoundDAO.find(source);
    if (!record) throw new Error('Rodada não encontrada. Atualize a lista de conjuntos antes de continuar.');
    return record;
  }

  function forImport(source) {
    var context = RoundModel.context(source);
    var rounds = RoundDAO.list().filter(function (record) { return PermanentRecordModel.matchesContext(record, context); });
    rounds.sort(function (a, b) { return a.roundId - b.roundId; });
    var unfinished = rounds.filter(function (record) {
      return RecordLifecycleService.statusSummary(record).status !== CONFIG.RECORD_STATUS.APPROVED;
    });
    var selected;
    if (unfinished.length) {
      if (unfinished.length !== 1 || RecordLifecycleService.statusSummary(unfinished[0]).status !== CONFIG.RECORD_STATUS.UNDER_REVIEW) {
        throw new Error('Conclua a publicação e a homologação da rodada existente antes de importar outro conjunto deste período.');
      }
      selected = unfinished[0].roundId;
    } else {
      var latest = rounds.length ? rounds[rounds.length - 1] : null;
      if (latest && ApurationDAO.readContext({ dataType: context.regime, year: context.year,
        semester: context.semester, roundId: latest.roundId }).length) {
        throw new Error('Conclua a consolidação da rodada homologada antes de iniciar outra importação.');
      }
      selected = latest ? latest.roundId + 1 : 1;
    }
    if (source.roundId !== '' && source.roundId !== null && source.roundId !== undefined && RoundModel.id(source.roundId) !== selected) {
      throw new Error('A rodada disponível mudou. Atualize o conjunto e inicie novamente a importação.');
    }
    var result = Object.assign({}, source, { roundId: selected });
    return result;
  }

  function open(source, actor) {
    var context = RoundModel.context(source);
    var previous = RoundDAO.find(context);
    if (previous) {
      if (RecordLifecycleService.statusSummary(context).status !== CONFIG.RECORD_STATUS.UNDER_REVIEW) {
        throw new Error('A rodada não está aberta para importação.');
      }
      return previous;
    }
    return RoundDAO.save(Object.assign({}, context, { status: CONFIG.RECORD_STATUS.UNDER_REVIEW,
      createdAt: PermanentRecordModel.nowIso(), createdByEmail: actor.email, createdByName: actor.name, completedAt: '' }));
  }

  function setStatus(source, status, timestamp) {
    var record = requireRound(source);
    record.status = status;
    record.completedAt = status === CONFIG.RECORD_STATUS.APPROVED ? timestamp : '';
    return RoundDAO.save(record);
  }

  // Somente cria vínculos legados ausentes; não modifica os registros de origem.
  function registerLegacy() {
    var groups = {};
    function add(context, status) {
      var key = RoundModel.key(context);
      if (!groups[key]) groups[key] = { context: RoundModel.context(context), statuses: {} };
      if (status) groups[key].statuses[status] = true;
    }
    AwardeeDAO.list({ bypassCache: true }).forEach(function (record) {
      if (record.origin === CONFIG.AWARDEE_ORIGINS.APURATION) add(record, record.status);
    });
    OccurrenceDAO.list({ bypassCache: true }).forEach(function (record) { add(record, record.status); });
    ApurationDAO.listDataSets().forEach(function (dataset) { add(dataset); });
    Object.keys(groups).forEach(function (key) {
      var group = groups[key];
      if (RoundDAO.find(group.context)) return;
      var statuses = Object.keys(group.statuses);
      RoundDAO.save(Object.assign({}, group.context, { status: !statuses.length ? CONFIG.RECORD_STATUS.UNDER_REVIEW :
        (statuses.length === 1 ? statuses[0] : 'MISTO'), createdAt: '', createdByEmail: '', createdByName: '', completedAt: '' }));
    });
  }

  return Object.freeze({ requireRound: requireRound, forImport: forImport, open: open, setStatus: setStatus, registerLegacy: registerLegacy });
})();
