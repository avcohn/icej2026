/**
 * Database.gs - Google Sheets as the database.
 *
 * Every table is one worksheet. Row 1 holds the column names below. Column order in the sheet does not matter,
 * the code always looks columns up by name. Types: s text, n number, b true/false, j JSON stored as text.
 *
 * All writes go through withDb_(), which takes the script lock, collects the changes, writes them in batches,
 * raises the global revision number and appends to the activity log.
 */
var AUDIT_COLS = [['createdAt', 's'], ['createdBy', 's'], ['updatedAt', 's'], ['updatedBy', 's'], ['version', 'n'], ['rev', 'n']];

var SCHEMA = {
  Passengers: [
    ['id', 's'], ['no', 'n'], ['fullName', 's'], ['country', 's'], ['region', 's'], ['airport', 's'], ['airportConfirmed', 'b'],
    ['outboundDate', 's'], ['outboundTime', 's'], ['returnDate', 's'], ['returnTime', 's'],
    ['lastName', 's'], ['firstName', 's'], ['middleNames', 's'], ['passportName', 's'], ['nameVerified', 'b'],
    ['nameConfidence', 's'], ['nameRule', 's'], ['nameVerifiedBy', 's'], ['nameVerifiedAt', 's'],
    ['groupId', 's'], ['bookingId', 's'], ['status', 's'], ['statusOwn', 'b'], ['ticketNumber', 's'], ['ticketSource', 's'], ['ticketedAt', 's'],
    ['visa', 's'], ['passportExpiry', 's'], ['note', 's'], ['internalNotes', 's'],
    ['sourceKey', 's'], ['source', 'j'], ['importId', 's'], ['archived', 'b'], ['archivedReason', 's']
  ].concat(AUDIT_COLS),
  TravelGroups: [
    ['id', 's'], ['type', 's'], ['airport', 's'], ['country', 's'], ['outboundDate', 's'], ['returnDate', 's'], ['groupKey', 's'],
    ['label', 's'], ['origin', 's'], ['parentId', 's'], ['mergedInto', 's'], ['reason', 's'],
    ['agentId', 's'], ['status', 's'], ['priority', 's'], ['nextAction', 's'], ['dueDate', 's'],
    ['specialRequests', 's'], ['notes', 's'], ['archived', 'b']
  ].concat(AUDIT_COLS),
  Bookings: [
    ['id', 's'], ['groupId', 's'], ['label', 's'], ['status', 's'], ['pnr', 's'], ['airline', 's'],
    ['quotedPrice', 'n'], ['confirmedPrice', 'n'], ['currency', 's'], ['serviceFee', 'n'], ['ticketingDeadline', 's'],
    ['specialRequests', 's'], ['notes', 's'], ['confirmedAt', 's'], ['confirmedBy', 's'], ['cancelReason', 's']
  ].concat(AUDIT_COLS),
  FlightSegments: [
    ['id', 's'], ['bookingId', 's'], ['groupId', 's'], ['direction', 's'], ['seq', 'n'], ['airline', 's'], ['flightNo', 's'],
    ['from', 's'], ['to', 's'], ['depDate', 's'], ['depTime', 's'], ['arrDate', 's'], ['arrTime', 's'], ['bookingClass', 's'], ['removed', 'b']
  ].concat(AUDIT_COLS),
  Agents: [
    ['id', 's'], ['name', 's'], ['email', 's'], ['role', 's'], ['active', 'b'], ['lang', 's'], ['theme', 's'], ['seenAt', 's']
  ].concat(AUDIT_COLS),
  ActivityLog: [
    ['id', 's'], ['ts', 's'], ['userEmail', 's'], ['userName', 's'], ['entity', 's'], ['entityId', 's'], ['groupId', 's'],
    ['action', 's'], ['field', 's'], ['previousValue', 's'], ['newValue', 's'], ['note', 's'], ['rev', 'n']
  ],
  Settings: [['key', 's'], ['value', 's'], ['description', 's'], ['version', 'n'], ['updatedAt', 's'], ['updatedBy', 's'], ['rev', 'n']],
  DataIssues: [
    ['id', 's'], ['key', 's'], ['type', 's'], ['severity', 's'], ['entity', 's'], ['entityId', 's'], ['field', 's'],
    ['sourceValue', 's'], ['proposedValue', 's'], ['details', 'j'], ['state', 's'], ['resolution', 's'], ['note', 's'],
    ['resolvedBy', 's'], ['resolvedAt', 's']
  ].concat(AUDIT_COLS),
  ImportHistory: [
    ['id', 's'], ['ts', 's'], ['userName', 's'], ['fileName', 's'], ['fileHash', 's'], ['sheetName', 's'], ['rows', 'n'],
    ['added', 'n'], ['changed', 'n'], ['unchanged', 'n'], ['duplicates', 'n'], ['warnings', 'n'], ['headings', 'j'], ['summary', 'j'], ['rev', 'n']
  ]
};

var ID_PREFIX = { Passengers: 'PAX-', TravelGroups: 'TG-', Bookings: 'BK-', FlightSegments: 'SEG-', Agents: 'AG-', DataIssues: 'ISS-', ImportHistory: 'IMP-' };

/* ---------- opening the spreadsheet ---------- */

function getSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw err_('NOT_SET_UP', 'The database has not been set up yet.');
  return active;
}

/* ---------- values in and out of cells ---------- */

function toCell_(value, type) {
  if (value === null || value === undefined) return '';
  if (type === 'n') return value === '' || isNaN(Number(value)) ? '' : Number(value);
  if (type === 'b') return value ? 'TRUE' : '';
  var text = type === 'j' ? (value === '' ? '' : JSON.stringify(value)) : String(value);
  if (text.length > 49000) text = text.slice(0, 49000);
  // A leading apostrophe tells Sheets "this is text", so a note such as "=1+1" can never run as a formula.
  return /^[=+\-@']/.test(text) ? "'" + text : text;
}

function fromCell_(value, type) {
  if (type === 'n') return value === '' || value === null ? '' : Number(value);
  if (type === 'b') return value === true || String(value).toUpperCase() === 'TRUE';
  if (value instanceof Date) return Utilities.formatDate(value, 'Asia/Jerusalem', 'yyyy-MM-dd');
  var text = value === null || value === undefined ? '' : String(value);
  if (/^'[=+\-@']/.test(text)) text = text.slice(1); // in case Sheets kept the protective apostrophe
  if (type === 'j') { try { return text ? JSON.parse(text) : ''; } catch (e) { return ''; } }
  return text;
}

/* ---------- unit of work ---------- */

function newDb_(user) {
  var ss = getSpreadsheet_();
  var tables = {}, logs = [], now = new Date().toISOString(), props = PropertiesService.getScriptProperties();
  var baseRev = Number(props.getProperty('REV') || 0), rev = baseRev + 1;

  function load(name) {
    if (tables[name]) return tables[name];
    var sheet = ss.getSheetByName(name);
    if (!sheet) throw err_('NOT_SET_UP', 'Worksheet "' + name + '" is missing. Run the database setup from the ENVISION 2027 menu.');
    var values = sheet.getDataRange().getValues(), headers = values[0].map(String), types = {};
    SCHEMA[name].forEach(function (c) { types[c[0]] = c[1]; });
    SCHEMA[name].forEach(function (c) {
      if (headers.indexOf(c[0]) < 0) throw err_('NOT_SET_UP', 'Column "' + c[0] + '" is missing in "' + name + '". Run the database setup again.');
    });
    var rows = [], byId = {}, keyCol = name === 'Settings' ? 'key' : 'id';
    for (var i = 1; i < values.length; i++) {
      var row = {}, filled = false;
      for (var j = 0; j < headers.length; j++) {
        if (!types[headers[j]]) continue;
        row[headers[j]] = fromCell_(values[i][j], types[headers[j]]);
        if (values[i][j] !== '') filled = true;
      }
      if (!filled || !row[keyCol]) continue;
      Object.defineProperty(row, '_row', { value: i + 1, writable: true, enumerable: false });
      rows.push(row); byId[row[keyCol]] = row;
    }
    tables[name] = { name: name, sheet: sheet, headers: headers, types: types, rows: rows, byId: byId, dirty: {}, added: [], lastRow: values.length };
    return tables[name];
  }

  function nextId(name) {
    var t = load(name), prefix = ID_PREFIX[name], max = Number(props.getProperty('SEQ_' + name) || 0);
    if (t.seq === undefined) {
      t.rows.forEach(function (r) { var n = Number(String(r.id).replace(prefix, '')); if (n > max) max = n; });
      t.seq = max;
    }
    t.seq++;
    return prefix + ('0000' + t.seq).slice(-Math.max(4, String(t.seq).length));
  }

  var db = {
    user: user, now: now, rev: rev, baseRev: baseRev,
    all: function (name) { return load(name).rows; },
    get: function (name, id) {
      var r = load(name).byId[id];
      if (!r) throw err_('NOT_FOUND', 'Record ' + id + ' was not found.');
      return r;
    },
    find: function (name, id) { return load(name).byId[id] || null; },
    /** Adds a record. Missing columns are filled with blanks. */
    insert: function (name, obj) {
      var t = load(name), row = {};
      SCHEMA[name].forEach(function (c) { row[c[0]] = obj[c[0]] !== undefined ? obj[c[0]] : (c[1] === 'b' ? false : ''); });
      if (name !== 'Settings' && !row.id) row.id = nextId(name);
      if (row.createdAt !== undefined) { row.createdAt = now; row.createdBy = user.name; row.updatedAt = now; row.updatedBy = user.name; }
      if (row.version !== undefined) row.version = 1;
      row.rev = rev;
      Object.defineProperty(row, '_row', { value: 0, writable: true, enumerable: false });
      t.rows.push(row); t.byId[row.id || row.key] = row; t.added.push(row);
      return row;
    },
    /** Applies field changes to a record and logs each one. Returns true when something really changed. */
    update: function (name, row, fields, log) {
      var t = load(name), changed = [];
      Object.keys(fields).forEach(function (f) {
        var a = row[f], b = fields[f];
        if (b === undefined || !t.types[f]) return;
        if (t.types[f] === 'b') b = !!b;
        if (t.types[f] === 'n') b = b === '' || b === null || isNaN(Number(b)) ? '' : Number(b);
        if (t.types[f] === 's') b = b === null ? '' : String(b);
        if (JSON.stringify(a) === JSON.stringify(b)) return;
        changed.push([f, a, b]); row[f] = b;
      });
      if (!changed.length) return false;
      if (t.added.indexOf(row) < 0) {
        if (!t.dirty[row._row]) { t.dirty[row._row] = row; if (row.version !== undefined) row.version = Number(row.version || 0) + 1; }
        if (row.updatedAt !== undefined) { row.updatedAt = now; row.updatedBy = user.name; }
        row.rev = rev;
      }
      if (log) changed.forEach(function (c) {
        if (log.skip && log.skip.indexOf(c[0]) >= 0) return;
        db.log({ entity: log.entity || name, entityId: row.id || row.key, groupId: log.groupId !== undefined ? log.groupId : (row.groupId || (name === 'TravelGroups' ? row.id : '')),
          action: log.action || 'UPDATE', field: c[0], prev: c[1], next: c[2], note: log.note });
      });
      return true;
    },
    log: function (e) {
      var str = function (v) { return v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)); };
      logs.push({ id: 'LOG-' + rev + '-' + (logs.length + 1), ts: now, userEmail: user.email, userName: user.name, entity: e.entity || '', entityId: e.entityId || '',
        groupId: e.groupId || '', action: e.action, field: e.field || '', previousValue: str(e.prev), newValue: str(e.next), note: e.note || '', rev: rev });
    },
    /** Writes everything in batches. The revision is published last, so readers never see a half-finished change. */
    commit: function () {
      var touched = false;
      Object.keys(tables).forEach(function (name) { if (writeTable_(tables[name])) touched = true; });
      if (logs.length) { appendRows_(ss.getSheetByName('ActivityLog'), 'ActivityLog', logs); touched = true; }
      if (!touched) { db.rev = baseRev; return; }
      SpreadsheetApp.flush();
      var update = { REV: String(rev) };
      Object.keys(tables).forEach(function (n) { if (tables[n].seq !== undefined) update['SEQ_' + n] = String(tables[n].seq); });
      props.setProperties(update, false);
    },
    /** Everything this unit of work changed, in the shape the browser merges. */
    delta: function () {
      var out = {};
      Object.keys(tables).forEach(function (n) {
        var rows = Object.keys(tables[n].dirty).map(function (k) { return tables[n].dirty[k]; }).concat(tables[n].added);
        if (rows.length && CLIENT_TABLES[n]) out[n] = rows.map(function (r) { return clientRow_(n, r); });
      });
      out.ActivityLog = logs.slice(-60);
      return { baseRev: baseRev, rev: db.rev, changes: out };
    }
  };
  return db;
}

function rowValues_(t, row) {
  return t.headers.map(function (h) { return t.types[h] ? toCell_(row[h], t.types[h]) : ''; });
}

function writeTable_(t) {
  var dirty = Object.keys(t.dirty).map(Number).sort(function (a, b) { return a - b; });
  if (dirty.length) {
    // Neighbouring rows are written together: one call per block instead of one per row.
    var start = 0;
    while (start < dirty.length) {
      var end = start;
      while (end + 1 < dirty.length && dirty[end + 1] === dirty[end] + 1) end++;
      var block = dirty.slice(start, end + 1).map(function (r) { return rowValues_(t, t.dirty[r]); });
      t.sheet.getRange(dirty[start], 1, block.length, t.headers.length).setValues(block);
      start = end + 1;
    }
  }
  if (t.added.length) appendRows_(t.sheet, t.name, t.added, t);
  return dirty.length + t.added.length > 0;
}

function appendRows_(sheet, name, rows, table) {
  var t = table;
  if (!t) {
    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String), types = {};
    SCHEMA[name].forEach(function (c) { types[c[0]] = c[1]; });
    t = { headers: headers, types: types };
  }
  var first = sheet.getLastRow() + 1, need = first + rows.length - 1 - sheet.getMaxRows();
  if (need > 0) sheet.insertRowsAfter(sheet.getMaxRows(), need + 50);
  sheet.getRange(first, 1, rows.length, t.headers.length).setValues(rows.map(function (r) { return rowValues_(t, r); }));
  rows.forEach(function (r, i) { if ('_row' in r) r._row = first + i; });
}

/** Runs one change under the script lock, so two agents can never write at the same moment. */
function withDb_(user, fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw err_('BUSY', 'Another change is being saved. Try again in a few seconds.');
  try {
    var db = newDb_(user), result = fn(db);
    db.commit();
    var out = db.delta();
    out.result = result === undefined ? null : result;
    return out;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- reading for the browser ---------- */

/** Tables the browser keeps a copy of, and the columns it never needs. */
var CLIENT_TABLES = {
  Passengers: ['sourceKey'], TravelGroups: [], Bookings: [], FlightSegments: [], Agents: [], Settings: [], DataIssues: []
};

function clientRow_(name, row) {
  var out = {};
  Object.keys(row).forEach(function (k) { if (CLIENT_TABLES[name].indexOf(k) < 0) out[k] = row[k]; });
  return out;
}

function snapshot_(db, since) {
  var out = {};
  Object.keys(CLIENT_TABLES).forEach(function (n) {
    var rows = db.all(n).filter(function (r) { return !since || Number(r.rev || 0) > since; });
    if (rows.length || !since) out[n] = rows.map(function (r) { return clientRow_(n, r); });
  });
  return out;
}

/** The newest log rows only, so a long history never slows the screens down. */
function recentLog_(limit, since) {
  var sheet = getSpreadsheet_().getSheetByName('ActivityLog'), last = sheet.getLastRow();
  if (last < 2) return [];
  var from = Math.max(2, last - limit + 1), width = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(String);
  return logObjects_(headers, sheet.getRange(from, 1, last - from + 1, width).getValues())
    .filter(function (r) { return !since || r.rev > since; });
}

function logObjects_(headers, values) {
  var types = {};
  SCHEMA.ActivityLog.forEach(function (c) { types[c[0]] = c[1]; });
  return values.map(function (v) {
    var o = {};
    headers.forEach(function (h, i) { if (types[h]) o[h] = fromCell_(v[i], types[h]); });
    return o;
  }).filter(function (o) { return o.id; });
}

/* ---------- small helpers ---------- */

function err_(code, message, data) {
  var e = new Error(message);
  e.code = code; e.data = data || null;
  return e;
}

function checkVersion_(row, version, table) {
  if (Number(version) !== Number(row.version)) {
    throw err_('CONFLICT', (row.updatedBy || 'Another user') + ' changed this record in the meantime.',
      { table: table, current: clientRow_(table, row), updatedBy: row.updatedBy, updatedAt: row.updatedAt });
  }
}

function setting_(db, key, fallback) {
  var r = db.find('Settings', key);
  return r && r.value !== '' ? r.value : fallback;
}

/* ---------- backup and recovery ---------- */

var RESTORE_TABLES = ['Passengers', 'TravelGroups', 'Bookings', 'FlightSegments', 'DataIssues'];

function createBackup_(user, reason) {
  var ss = getSpreadsheet_(), stamp = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd HH:mm');
  var copy = SpreadsheetApp.create('ENVISION 2027 backup ' + stamp), blank = copy.getSheets()[0];
  Object.keys(SCHEMA).forEach(function (n) {
    var s = ss.getSheetByName(n);
    if (s) s.copyTo(copy).setName(n);
  });
  copy.deleteSheet(blank);
  // The other agents must be able to restore from this copy too.
  readAgents_().forEach(function (a) {
    if (a.active && a.email && a.email !== user.email) { try { copy.addEditor(a.email); } catch (e) { /* sharing may be restricted by the domain */ } }
  });
  var entry = { id: copy.getId(), name: copy.getName(), ts: new Date().toISOString(), by: user.name, reason: reason || '' };
  return withDb_(user, function (db) {
    var list = [];
    try { list = JSON.parse(setting_(db, 'BACKUPS', '[]')); } catch (e) { list = []; }
    list.unshift(entry);
    saveSetting_(db, 'BACKUPS', JSON.stringify(list.slice(0, 40)));
    db.log({ entity: 'System', entityId: entry.id, action: 'BACKUP_CREATED', next: entry.name, note: reason || '' });
    return entry;
  });
}

function restoreBackup_(user, backupId) {
  var known = [];
  try { known = JSON.parse(setting_(newDb_(user), 'BACKUPS', '[]')); } catch (e) { known = []; }
  var entry = known.filter(function (b) { return b.id === backupId; })[0];
  if (!entry) throw err_('NOT_FOUND', 'This backup is not in the list.');
  var source = SpreadsheetApp.openById(backupId);
  RESTORE_TABLES.forEach(function (n) { if (!source.getSheetByName(n)) throw err_('INVALID', 'The backup has no "' + n + '" worksheet.'); });
  createBackup_(user, 'Automatic copy before restoring ' + entry.name);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw err_('BUSY', 'Another change is being saved. Try again in a few seconds.');
  try {
    var ss = getSpreadsheet_(), props = PropertiesService.getScriptProperties();
    RESTORE_TABLES.forEach(function (n) {
      var values = source.getSheetByName(n).getDataRange().getValues(), target = ss.getSheetByName(n);
      var types = {}; SCHEMA[n].forEach(function (c) { types[c[0]] = c[1]; });
      var heads = values[0].map(String);
      var safe = values.map(function (row, i) { return i === 0 ? row : row.map(function (v, j) { return types[heads[j]] === 'n' ? v : toCell_(v, 's'); }); });
      if (target.getMaxRows() < safe.length) target.insertRowsAfter(target.getMaxRows(), safe.length - target.getMaxRows());
      if (target.getMaxColumns() < heads.length) target.insertColumnsAfter(target.getMaxColumns(), heads.length - target.getMaxColumns());
      target.clearContents();
      target.getRange(1, 1, safe.length, heads.length).setValues(safe);
    });
    SpreadsheetApp.flush();
    var rev = Number(props.getProperty('REV') || 0) + 1;
    props.setProperties({ REV: String(rev), RELOAD_REV: String(rev) }, false);
  } finally { lock.releaseLock(); }
  return withDb_(user, function (db) {
    db.log({ entity: 'System', entityId: backupId, action: 'BACKUP_RESTORED', next: entry.name });
    return { reload: true };
  });
}

function saveSetting_(db, key, value) {
  var row = db.find('Settings', key);
  if (row) db.update('Settings', row, { value: value });
  else db.insert('Settings', { key: key, value: value });
}
