/** Escritas limitadas às células alteradas, preservando linhas, fórmulas e demais colunas. */
var MatrixDAO = (function () {
  function cell_(sheet, row, column, value) {
    return { updateCells: { start: { sheetId: sheet.getSheetId(), rowIndex: row, columnIndex: column },
      rows: [{ values: [{ userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: String(value) } }] }], fields: 'userEnteredValue' } };
  }
  function batch_(requests) {
    if (!requests.length) return;
    SpreadsheetApp.flush();
    // Uma única transação impede que a matriz e os vínculos recebam nomes diferentes.
    Sheets.Spreadsheets.batchUpdate({ requests: requests }, SpreadsheetGateway.getSpreadsheet().getId());
    SpreadsheetApp.flush();
  }
  function ensureStatusColumn(sheet) {
    var width = Math.min(4, sheet.getMaxColumns()), lastRow = Math.max(1, sheet.getLastRow());
    var rows = sheet.getRange(1, 1, lastRow, width).getValues();
    var formulas = sheet.getRange(1, 1, lastRow, width).getFormulas();
    if (MatrixModel.headers().slice(0, 3).some(function (h, i) { return rows[0][i] !== h; })) throw new Error('Estrutura inesperada em MATRIZES. Os registros foram preservados.');
    var header = TextUtil.text(rows[0][3]), requests = [], filled = 0;
    if (header && header !== 'SITUAÇÃO') throw new Error('A quarta coluna de MATRIZES já está ocupada. Os registros foram preservados.');
    if (!header && rows.some(function (r, i) { return TextUtil.text(r[3]) || formulas[i][3]; })) throw new Error('A coluna destinada a SITUAÇÃO já contém dados em MATRIZES. Os registros foram preservados.');
    // Valida tudo antes de gravar o cabeçalho ou preencher situações faltantes.
    rows.slice(1).forEach(function (row, index) {
      if (TextUtil.text(row[3])) MatrixModel.status(row[3]);
      else if (TextUtil.text(row[0]) && formulas[index + 1][3]) throw new Error('Há uma fórmula sem situação válida em MATRIZES. Os registros foram preservados.');
    });
    if (sheet.getMaxColumns() < 4) requests.push({ appendDimension: { sheetId: sheet.getSheetId(), dimension: 'COLUMNS', length: 4 - sheet.getMaxColumns() } });
    if (!header) requests.push(cell_(sheet, 0, 3, 'SITUAÇÃO'));
    rows.slice(1).forEach(function (row, index) {
      if (TextUtil.text(row[0]) && !TextUtil.text(row[3]) && !formulas[index + 1][3]) { requests.push(cell_(sheet, index + 1, 3, 'ATIVO')); filled++; }
    });
    batch_(requests);
    return { sheet: sheet.getName(), changed: requests.length > 0, filledRows: filled };
  }
  function read() {
    var table = SheetDAO.readTable(CONFIG.MATRICES_SHEET_NAME, 4), headers = MatrixModel.headers();
    SheetDAO.requireHeaders(table.headers, headers, CONFIG.MATRICES_SHEET_NAME);
    if (headers.some(function (h, i) { return TextUtil.text(table.headers[i]) !== h; })) throw new Error('As quatro primeiras colunas de MATRIZES devem ser CURSO, PERÍODO, NÚMERO DE DISCIPLINAS e SITUAÇÃO.');
    var formulas = table.rows.length ? SpreadsheetGateway.getSheet(CONFIG.MATRICES_SHEET_NAME, true).getRange(2, 1, table.rows.length, 4).getFormulas() : [];
    var groups = Object.create(null), courses = [];
    table.rows.forEach(function (row, index) {
      var name = TextUtil.text(row[0]); if (!name) return;
      var course = groups[name];
      if (!course) { course = { course: name, status: MatrixModel.status(row[3]), periodCount: 0, periods: [], entries: [], issues: [], revision: '' }; groups[name] = course; courses.push(course); }
      if (course.status !== MatrixModel.status(row[3])) { course.issues.push('Há situações diferentes entre os períodos deste curso.'); course.status = 'INATIVO'; }
      var period = MatrixModel.integer(row[1], 1), disciplines = MatrixModel.integer(row[2], 0);
      course.entries.push({ index: index, row: row.slice(0, 4), formulas: formulas[index] || ['', '', '', ''] });
      if (period === null) course.issues.push('Há um período inválido na linha ' + (index + 2) + '.');
      else {
        if (course.periods.some(function (p) { return p.period === period; })) course.issues.push('O período ' + period + ' está repetido.');
        course.periodCount = Math.max(course.periodCount, period);
        course.periods.push({ period: period, disciplines: disciplines === null ? TextUtil.text(row[2]) : disciplines });
      }
    });
    courses.forEach(function (course) {
      if (courses.some(function (other) { return other !== course && MatrixModel.courseKey(other.course) === MatrixModel.courseKey(course.course); })) course.issues.push('Há outro nome de curso com a mesma correspondência em MATRIZES.');
      course.periods.sort(function (a, b) { return a.period - b.period; });
      course.revision = CryptoUtil.sha256Hex(JSON.stringify(course.entries));
    });
    return { courses: courses };
  }
  function sources_() {
    return [{ name: CONFIG.ANNUAL_SHEET_NAME, header: 'CURSO' }, { name: CONFIG.SEMESTRAL_SHEET_NAME, header: 'Curso' },
      { name: CONFIG.CENID_SHEET_NAME, header: 'Curso' }, { name: CONFIG.AWARDEES_SHEET_NAME, header: CONFIG.AWARDEE_HEADERS.COURSE }];
  }
  function visitCourses_(visitor) {
    sources_().forEach(function (source) {
      var sheet = SpreadsheetGateway.getSheet(source.name, true), lastRow = sheet.getLastRow();
      if (lastRow < 2) return;
      var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
      var column = SheetDAO.requireHeaders(headers, [source.header], source.name)[source.header];
      sheet.getRange(2, column + 1, lastRow - 1, 1).getValues().forEach(function (row, index) { visitor(source, sheet, column, index + 1, row[0]); });
    });
  }
  function usageMap() {
    var map = Object.create(null);
    visitCourses_(function (source, sheet, column, row, value) {
      var key = MatrixModel.courseKey(value); if (!key) return;
      var usage = map[key] || (map[key] = { total: 0, sources: [] }), item = usage.sources.find(function (s) { return s.source === source.name; });
      usage.total++; if (item) item.count++; else usage.sources.push({ source: source.name, count: 1 });
    });
    return map;
  }
  function save(existing, incoming) {
    var sheet = SpreadsheetGateway.getSheet(CONFIG.MATRICES_SHEET_NAME, true), requests = [], append = [], byPeriod = Object.create(null);
    (existing ? existing.entries : []).forEach(function (entry) {
      if (Number(entry.row[1]) > incoming.periodCount) {
        // Redução autorizada somente para períodos sem uso na Mesa, validada sob lock.
        // Limpa apenas a linha da matriz; preserva a posição e quaisquer colunas extras.
        requests.push({ updateCells: { start: { sheetId: sheet.getSheetId(), rowIndex: entry.index + 1, columnIndex: 0 }, rows: [{ values: [{}, {}, {}, {}] }], fields: 'userEnteredValue' } });
      } else byPeriod[Number(entry.row[1])] = entry;
    });
    incoming.periods.forEach(function (item) {
      var entry = byPeriod[item.period];
      if (!entry) { append.push([incoming.course, item.period, item.disciplines, existing ? existing.status : 'ATIVO']); return; }
      if (entry.row[0] !== incoming.course) requests.push(cell_(sheet, entry.index + 1, 0, incoming.course));
      if (Number(entry.row[2]) !== item.disciplines || TextUtil.text(entry.row[2]) === '') requests.push(cell_(sheet, entry.index + 1, 2, item.disciplines));
    });
    if (existing && existing.course !== incoming.course) {
      var oldKey = MatrixModel.courseKey(existing.course);
      visitCourses_(function (source, linkedSheet, column, row, value) {
        if (MatrixModel.courseKey(value) === oldKey && value !== incoming.course) requests.push(cell_(linkedSheet, row, column, incoming.course));
      });
    }
    var start = sheet.getLastRow(), needed = start + append.length - sheet.getMaxRows();
    if (needed > 0) requests.unshift({ appendDimension: { sheetId: sheet.getSheetId(), dimension: 'ROWS', length: needed } });
    if (append.length) requests.push({ updateCells: { start: { sheetId: sheet.getSheetId(), rowIndex: start, columnIndex: 0 },
      rows: append.map(function (row) { return { values: row.map(function (value) { return { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }; }) }; }), fields: 'userEnteredValue' } });
    batch_(requests);
  }
  function setStatus(existing, status) {
    var sheet = SpreadsheetGateway.getSheet(CONFIG.MATRICES_SHEET_NAME, true);
    batch_(existing.entries.filter(function (entry) { return entry.row[3] !== status; }).map(function (entry) { return cell_(sheet, entry.index + 1, 3, status); }));
  }
  return Object.freeze({ read: read, ensureStatusColumn: ensureStatusColumn, usageMap: usageMap, save: save, setStatus: setStatus });
})();
