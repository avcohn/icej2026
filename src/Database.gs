/**
 * Database.gs - Google Sheets as the database.
 *
 * Every table is one worksheet. Row 1 holds the column names below. Column order in the sheet does not matter,
 * the code always looks columns up by name. Types: s text, n number, b true/false, j JSON stored as text.
 *
 * All writes go through withDb_(). Google Sheets has no transactions, so one change is made safe like this:
 *   1 take the script lock, and finish any change that an earlier interruption left half-written
 *   2 collect the changes in memory and check them; a mistake stops here and nothing is saved
 *   3 write the complete change to the Journal worksheet
 *   4 write it to the real worksheets, then publish the new revision number and clear the journal
 * If the script stops during step 3, nothing has changed. If it stops during step 4, the next call repeats the
 * writes from the journal. Repeating is harmless, because every row is found by its id.
 */
var APP_VERSION = '2.1.0';
var SCHEMA_VERSION = 2;

var AUDIT_COLS = [['createdAt', 's'], ['createdBy', 's'], ['updatedAt', 's'], ['updatedBy', 's'], ['version', 'n'], ['rev', 'n']];

var SCHEMA = {
  Passengers: [
    ['id', 's'], ['no', 'n'], ['fullName', 's'], ['country', 's'], ['region', 's'], ['airport', 's'], ['airportConfirmed', 'b'],
    ['outboundDate', 's'], ['outboundTime', 's'], ['returnDate', 's'], ['returnTime', 's'],
    ['lastName', 's'], ['firstName', 's'], ['middleNames', 's'], ['passportName', 's'], ['nameVerified', 'b'],
    ['nameConfidence', 's'], ['nameRule', 's'], ['nameVerifiedBy', 's'], ['nameVerifiedAt', 's'],
    ['groupId', 's'], ['bookingId', 's'],
    // Two independent statuses. "handling" is set by the agent, "ticketing" is always calculated (see settleTicketing_).
    ['handling', 's'], ['handlingOwn', 'b'], ['ticketing', 's'],
    ['ticketNumber', 's'], ['ticketSource', 's'], ['ownTicketNote', 's'], ['ticketedAt', 's'],
    // What this passenger pays and gets. Empty means "the same as the booking".
    ['ticketPrice', 'n'], ['serviceFee', 'n'], ['bookingClass', 's'], ['cabin', 's'], ['fareBasis', 's'], ['baggage', 's'],
    ['seatRequest', 's'], ['mealRequest', 's'], ['accessibility', 's'],
    ['visa', 's'], ['visaStatus', 's'], ['passportExpiry', 's'], ['note', 's'], ['internalNotes', 's'],
    ['sourceKey', 's'], ['source', 'j'], ['importId', 's'], ['sourceState', 's'], ['sourceNote', 's'], ['archived', 'b'], ['archivedReason', 's']
  ].concat(AUDIT_COLS),
  TravelGroups: [
    ['id', 's'], ['type', 's'], ['airport', 's'], ['country', 's'], ['outboundDate', 's'], ['returnDate', 's'], ['groupKey', 's'],
    ['label', 's'], ['origin', 's'], ['parentId', 's'], ['mergedInto', 's'], ['reason', 's'],
    ['agentId', 's'], ['handling', 's'], ['ticketing', 's'], ['priority', 's'], ['nextAction', 's'], ['dueDate', 's'],
    ['transferBy', 's'], ['transferAt', 's'], ['transferNote', 's'],
    ['specialRequests', 's'], ['notes', 's'], ['archived', 'b']
  ].concat(AUDIT_COLS),
  Bookings: [
    ['id', 's'], ['groupId', 's'], ['label', 's'], ['status', 's'], ['pnr', 's'], ['airline', 's'], ['airlineLocator', 's'],
    ['quotedPrice', 'n'], ['confirmedPrice', 'n'], ['currency', 's'], ['serviceFee', 'n'],
    ['bookingClass', 's'], ['cabin', 's'], ['fareBasis', 's'], ['baggage', 's'], ['ticketingDeadline', 's'],
    ['specialRequests', 's'], ['notes', 's'], ['confirmedAt', 's'], ['confirmedBy', 's'], ['cancelReason', 's']
  ].concat(AUDIT_COLS),
  FlightSegments: [
    ['id', 's'], ['bookingId', 's'], ['groupId', 's'], ['direction', 's'], ['seq', 'n'], ['airline', 's'], ['flightNo', 's'],
    ['from', 's'], ['to', 's'], ['depDate', 's'], ['depTime', 's'], ['arrDate', 's'], ['arrTime', 's'], ['bookingClass', 's'], ['removed', 'b']
  ].concat(AUDIT_COLS),
  Tasks: [
    ['id', 's'], ['key', 's'], ['type', 's'], ['groupId', 's'], ['bookingId', 's'], ['agentId', 's'], ['title', 's'], ['details', 'j'], ['auto', 'b'],
    ['state', 's'], ['priority', 's'], ['dueDate', 's'], ['note', 's'], ['doneBy', 's'], ['doneAt', 's']
  ].concat(AUDIT_COLS),
  Notifications: [
    ['id', 's'], ['ts', 's'], ['toAgentId', 's'], ['type', 's'], ['groupId', 's'], ['fromName', 's'], ['text', 's'], ['count', 'n'], ['key', 's'], ['readAt', 's'], ['rev', 'n']
  ],
  Agents: [['id', 's'], ['name', 's'], ['email', 's'], ['role', 's'], ['active', 'b']].concat(AUDIT_COLS),
  ActivityLog: [
    ['id', 's'], ['ts', 's'], ['userEmail', 's'], ['userName', 's'], ['entity', 's'], ['entityId', 's'], ['groupId', 's'],
    ['action', 's'], ['field', 's'], ['previousValue', 's'], ['newValue', 's'], ['note', 's'], ['rev', 'n'], ['check', 's']
  ],
  Settings: [['key', 's'], ['value', 's'], ['description', 's'], ['version', 'n'], ['updatedAt', 's'], ['updatedBy', 's'], ['rev', 'n']],
  DataIssues: [
    ['id', 's'], ['key', 's'], ['type', 's'], ['severity', 's'], ['entity', 's'], ['entityId', 's'], ['field', 's'],
    ['sourceValue', 's'], ['proposedValue', 's'], ['details', 'j'], ['state', 's'], ['resolution', 's'], ['note', 's'],
    ['resolvedBy', 's'], ['resolvedAt', 's']
  ].concat(AUDIT_COLS),
  ImportHistory: [
    ['id', 's'], ['ts', 's'], ['userName', 's'], ['fileName', 's'], ['fileHash', 's'], ['sheetName', 's'], ['rows', 'n'],
    ['added', 'n'], ['changed', 'n'], ['unchanged', 'n'], ['duplicates', 'n'], ['warnings', 'n'], ['removed', 'n'], ['headings', 'j'], ['summary', 'j'], ['rev', 'n']
  ],
  Backups: [['id', 's'], ['name', 's'], ['ts', 's'], ['by', 's'], ['kind', 's'], ['reason', 's'], ['counts', 'j'], ['state', 's'], ['rev', 'n']],
  // The last two are the safety net of the database itself; nobody needs to look at them.
  Operations: [['id', 's'], ['ts', 's'], ['userName', 's'], ['action', 's'], ['rev', 'n'], ['result', 'j']],
  Journal: [['part', 'n'], ['opId', 's'], ['text', 's']]
};

var ID_PREFIX = { Passengers: 'PAX-', TravelGroups: 'TG-', Bookings: 'BK-', FlightSegments: 'SEG-', Tasks: 'TSK-', Notifications: 'NTF-', Agents: 'AG-', DataIssues: 'ISS-', ImportHistory: 'IMP-' };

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

function newDb_(user, meta) {
  var props = PropertiesService.getScriptProperties();
  if (!(meta && meta.migrating) && Number(props.getProperty('SCHEMA_VERSION') || 0) !== SCHEMA_VERSION) {
    if (Number(props.getProperty('SCHEMA_VERSION') || 0) > SCHEMA_VERSION) throw err_('NEEDS_UPDATE', 'The database was updated by a newer version of the application. Install the newest code.');
    throw props.getProperty('SPREADSHEET_ID') ? err_('NEEDS_UPDATE', 'The database belongs to an older version. In the Google Sheet, choose ENVISION 2027 > 1. Set up or update the database.')
      : err_('NOT_SET_UP', 'The database has not been set up yet.');
  }
  var ss = getSpreadsheet_(), tables = {}, logs = [], now = new Date().toISOString();
  var baseRev = Number(props.getProperty('REV') || 0), rev = baseRev + 1;
  meta = meta || {};

  function load(name) {
    if (tables[name]) return tables[name];
    var sheet = ss.getSheetByName(name);
    if (!sheet) throw err_('NOT_SET_UP', 'Worksheet "' + name + '" is missing. Run the database setup from the ENVISION 2027 menu.');
    var values = sheet.getDataRange().getValues(), headers = values[0].map(String), types = columnTypes_(name);
    Object.keys(types).forEach(function (c) {
      if (headers.indexOf(c) < 0) throw err_('NOT_SET_UP', 'Column "' + c + '" is missing in "' + name + '". Run the database setup again.');
    });
    var rows = [], byId = {}, keyCol = name === 'Settings' ? 'key' : 'id';
    for (var i = 1; i < values.length; i++) {
      var row = {}, filled = false;
      for (var j = 0; j < headers.length; j++) {
        if (values[i][j] !== '') filled = true;
        if (types[headers[j]]) row[headers[j]] = fromCell_(values[i][j], types[headers[j]]);
      }
      if (!filled || !row[keyCol]) continue;
      Object.defineProperty(row, '_row', { value: i + 1, writable: true, enumerable: false });
      Object.defineProperty(row, '_raw', { value: values[i], enumerable: false }); // keeps columns this program does not know
      rows.push(row);
      if (!byId[row[keyCol]]) byId[row[keyCol]] = row;
    }
    tables[name] = { name: name, sheet: sheet, headers: headers, types: types, rows: rows, byId: byId, dirty: {}, added: [], lastRow: Math.max(1, sheet.getLastRow()) };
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
    user: user, now: now, rev: rev, baseRev: baseRev, action: meta.action || '', override: meta.override || null, notified: [], tables: tables,
    all: function (name) { return load(name).rows; },
    get: function (name, id) {
      var r = load(name).byId[id];
      if (!r) throw err_('NOT_FOUND', 'Record ' + id + ' was not found.');
      return r;
    },
    find: function (name, id) { return (id && load(name).byId[id]) || null; },
    /** Adds a record. Missing columns are filled with blanks. */
    insert: function (name, obj) {
      var t = load(name), row = {};
      SCHEMA[name].forEach(function (c) { row[c[0]] = obj[c[0]] !== undefined ? obj[c[0]] : (c[1] === 'b' ? false : ''); });
      if (name !== 'Settings' && !row.id) row.id = nextId(name);
      if (row.createdAt !== undefined) { row.createdAt = now; row.createdBy = db.user.name; row.updatedAt = now; row.updatedBy = db.user.name; }
      if (row.version !== undefined) row.version = 1;
      row.rev = rev;
      Object.defineProperty(row, '_row', { value: 0, writable: true, enumerable: false });
      t.rows.push(row); t.byId[row.id || row.key] = row; t.added.push(row);
      return row;
    },
    /**
     * Applies field changes to a record and logs each one. Returns true when something really changed.
     * log.derived marks a calculated value: it does not raise the version, so it never causes an editing conflict.
     */
    update: function (name, row, fields, log) {
      var t = load(name), changed = [], derived = log && log.derived;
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
        if (!derived && !row._bumped) {
          if (row.version !== undefined) row.version = Number(row.version || 0) + 1;
          Object.defineProperty(row, '_bumped', { value: true, enumerable: false });
        }
        t.dirty[row._row] = row;
        if (row.updatedAt !== undefined && !derived) { row.updatedAt = now; row.updatedBy = db.user.name; }
        row.rev = rev;
      }
      if (log && !derived) changed.forEach(function (c) {
        if (log.skip && log.skip.indexOf(c[0]) >= 0) return;
        db.log({ entity: log.entity || name, entityId: row.id || row.key, groupId: log.groupId !== undefined ? log.groupId : (row.groupId || (name === 'TravelGroups' ? row.id : '')),
          action: log.action || 'UPDATE', field: c[0], prev: c[1], next: c[2], note: log.note });
      });
      return true;
    },
    /** Empties a row. Used only by a restore, for records that did not exist when the backup was made. */
    remove: function (name, row) {
      var t = load(name);
      Object.defineProperty(row, '_gone', { value: true, enumerable: false });
      t.dirty[row._row] = row; t.rows = t.rows.filter(function (r) { return r !== row; }); delete t.byId[row.id];
      db.reload = true;
    },
    log: function (e) {
      var str = function (v) { return (v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v))).slice(0, 4000); };
      logs.push({ id: 'LOG-' + rev + '-' + (logs.length + 1), ts: now, userEmail: user.email, userName: user.name, entity: e.entity || '', entityId: e.entityId || '',
        groupId: e.groupId || '', action: e.action, field: e.field || '', previousValue: str(e.prev), newValue: str(e.next), note: str(e.note), rev: rev, check: '' });
    },
    /** True when this unit of work changed or added rows in one of the tables. */
    touched: function (names) {
      return names.some(function (n) { return tables[n] && (tables[n].added.length || Object.keys(tables[n].dirty).length); });
    },
    commit: function () {
      var writes = [], seq = {};
      Object.keys(tables).forEach(function (n) {
        var t = tables[n];
        Object.keys(t.dirty).map(Number).sort(function (a, b) { return a - b; }).forEach(function (r) { var w = { t: n, id: t.dirty[r].id || t.dirty[r].key, r: r, v: rowValues_(t, t.dirty[r]) }; if (t.dirty[r]._gone) w.gone = 1; writes.push(w); });
        t.added.forEach(function (row, i) { row._row = t.lastRow + 1 + i; writes.push({ t: n, id: row.id || row.key, r: row._row, add: 1, v: rowValues_(t, row) }); });
        if (t.seq !== undefined) seq['SEQ_' + n] = String(t.seq);
      });
      if (!writes.length && !logs.length) { db.rev = baseRev; return; }

      var log = tableShape_(ss, 'ActivityLog'), ops = tableShape_(ss, 'Operations'), head = props.getProperty('LOG_HEAD') || '';
      logs.forEach(function (l, i) { head = l.check = logCheck_(head, l); writes.push({ t: 'ActivityLog', id: l.id, r: log.lastRow + 1 + i, add: 1, v: rowValues_(log, l) }); });
      var opId = meta.opId || 'OP-' + rev + '-' + Math.random().toString(36).slice(2, 10);
      var opRow = { id: opId, ts: now, userName: user.name, action: db.action, rev: rev, result: db.result === undefined ? '' : db.result };
      writes.push({ t: 'Operations', id: opId, r: ops.lastRow + 1, add: 1, v: rowValues_(ops, opRow) });

      var heads = {};
      writes.forEach(function (w) { if (!heads[w.t]) heads[w.t] = (tables[w.t] || (w.t === 'ActivityLog' ? log : ops)).headers; });
      var plan = { op: opId, rev: rev, user: user.name, action: db.action, ts: now, props: Object.assign({ REV: String(rev), LOG_HEAD: head }, seq, db.reload ? { RELOAD_REV: String(rev) } : {}, db.props || {}) };

      // Step 3. Until PENDING_OP is set, the real worksheets are untouched.
      try { writeJournal_(ss, plan, { heads: heads, writes: writes }); }
      catch (e) {
        console.error('Journal: ' + e.message);
        if (!props.getProperty('PENDING_OP')) { WRITE_PHASE = ''; throw err_('NOT_SAVED', 'Google Sheets did not accept the change. Nothing was saved. Try again.'); }
      }
      // Step 4. From here on the change is certain; an interruption only delays it.
      try { applyWrites_(ss, writes); finishWrites_(plan); }
      catch (e) {
        console.error('Write interrupted: ' + e.message);
        try { recover_(ss); }
        catch (e2) {
          console.error('Recovery postponed: ' + e2.message);
          throw err_('INCOMPLETE', 'The change was accepted but Google Sheets stopped in the middle of writing it. Do not enter it again. The system completes it by itself with the next action.', { opId: opId });
        }
      }
    },
    /** Everything this unit of work changed, in the shape the browser merges. */
    delta: function () {
      var out = {};
      Object.keys(tables).forEach(function (n) {
        var rows = Object.keys(tables[n].dirty).map(function (k) { return tables[n].dirty[k]; }).concat(tables[n].added);
        rows = rows.filter(function (r) { return !r._gone && visibleTo_(n, r, user); });
        if (rows.length && CLIENT_TABLES[n]) out[n] = rows.map(function (r) { return clientRow_(n, r); });
      });
      out.ActivityLog = logs.slice(-60);
      return { baseRev: baseRev, rev: db.rev, changes: out, reload: !!db.reload };
    }
  };
  return db;
}

function columnTypes_(name) { var t = {}; SCHEMA[name].forEach(function (c) { t[c[0]] = c[1]; }); return t; }

/** Headers and size of a worksheet that is only appended to, without reading its content. */
function tableShape_(ss, name) {
  var sheet = ss.getSheetByName(name);
  return { name: name, sheet: sheet, headers: sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0].map(String), types: columnTypes_(name), lastRow: Math.max(1, sheet.getLastRow()) };
}

function rowValues_(t, row) {
  return t.headers.map(function (h, i) {
    if (row._gone) return '';
    if (t.types[h]) return toCell_(row[h], t.types[h]);
    var raw = row._raw ? row._raw[i] : '';
    return raw instanceof Date || typeof raw === 'number' || typeof raw === 'boolean' ? raw : toCell_(raw, 's');
  });
}

/* ---------- journal ---------- */

var JOURNAL_PART = 45000;

function writeJournal_(ss, plan, body) {
  var sheet = ss.getSheetByName('Journal'), parts = [];
  // Plain ASCII, so that cutting the text into cells can never cut a letter in half.
  var text = JSON.stringify(body).replace(/[\u007f-\uffff]/g, function (c) { return '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4); });
  for (var i = 0; i < text.length; i += JOURNAL_PART) parts.push([parts.length + 1, plan.op, '~' + text.slice(i, i + JOURNAL_PART)]);
  if (sheet.getMaxRows() < parts.length + 1) sheet.insertRowsAfter(sheet.getMaxRows(), parts.length + 10);
  sheet.getRange(2, 1, parts.length, 3).setValues(parts);
  SpreadsheetApp.flush();
  plan.parts = parts.length; plan.length = text.length;
  PropertiesService.getScriptProperties().setProperty('PENDING_OP', JSON.stringify(plan));
}

/** Writes neighbouring rows together: one call per block instead of one per row. */
function applyWrites_(ss, writes) {
  var byTable = {};
  writes.forEach(function (w) { (byTable[w.t] = byTable[w.t] || []).push(w); });
  Object.keys(byTable).forEach(function (n) {
    var sheet = ss.getSheetByName(n), list = byTable[n].sort(function (a, b) { return a.r - b.r; }), need = list[list.length - 1].r - sheet.getMaxRows(), i = 0;
    if (need > 0) sheet.insertRowsAfter(sheet.getMaxRows(), need + 50);
    while (i < list.length) {
      var j = i;
      while (j + 1 < list.length && list[j + 1].r === list[j].r + 1) j++;
      var block = list.slice(i, j + 1).map(function (w) { return w.v; });
      sheet.getRange(list[i].r, 1, block.length, block[0].length).setValues(block);
      i = j + 1;
    }
  });
  SpreadsheetApp.flush();
}

function finishWrites_(plan) {
  var props = PropertiesService.getScriptProperties();
  props.setProperties(plan.props, false);
  props.deleteProperty('PENDING_OP');
}

/** Completes a change that was interrupted. Must run under the lock. Returns the plan it completed, or null. */
function recover_(ss) {
  var props = PropertiesService.getScriptProperties(), text = props.getProperty('PENDING_OP');
  if (!text) return null;
  var plan = JSON.parse(text), sheet = ss.getSheetByName('Journal');
  var parts = sheet.getRange(2, 1, plan.parts, 3).getValues();
  var body = parts.map(function (p) { return String(p[2]).slice(1); }).join('');
  if (parts.some(function (p) { return String(p[1]) !== plan.op; }) || body.length !== plan.length) {
    throw err_('INCOMPLETE', 'An interrupted change could not be completed automatically. An administrator must open Settings > Installation check.', { opId: plan.op });
  }
  body = JSON.parse(body);
  var byTable = {}, ready = [], lost = 0;
  body.writes.forEach(function (w) { (byTable[w.t] = byTable[w.t] || []).push(w); });
  Object.keys(byTable).forEach(function (n) {
    var s = ss.getSheetByName(n), heads = body.heads[n], now = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0].map(String);
    if (now.join() !== heads.join()) throw err_('INCOMPLETE', 'The columns of "' + n + '" changed while a change was unfinished. An administrator must open Settings > Installation check.', { opId: plan.op });
    var key = heads.indexOf(n === 'Settings' ? 'key' : 'id') + 1, last = Math.max(1, s.getLastRow()), at = {};
    if (last > 1) s.getRange(2, key, last - 1, 1).getValues().forEach(function (v, i) { if (v[0] !== '' && !at[v[0]]) at[v[0]] = i + 2; });
    byTable[n].forEach(function (w) {
      if (at[w.id]) w.r = at[w.id]; else if (w.add) w.r = ++last; else { if (!w.gone) lost++; return; }
      ready.push(w);
    });
  });
  applyWrites_(ss, ready);
  finishWrites_(plan);
  appendLog_(ss, { userName: plan.user, entity: 'System', entityId: plan.op, action: 'RECOVERED', newValue: plan.action, note: ready.length + ' rows' + (lost ? ', ' + lost + ' rows were missing' : '') });
  return plan;
}

/** One log entry outside a unit of work: recovery and direct edits in the sheet. */
function appendLog_(ss, e) {
  var props = PropertiesService.getScriptProperties(), rev = Number(props.getProperty('REV') || 0) + 1, t = tableShape_(ss, 'ActivityLog');
  var row = { id: 'LOG-' + rev + '-S', ts: new Date().toISOString(), userEmail: '', userName: '', entity: '', entityId: '', groupId: '', action: '', field: '', previousValue: '', newValue: '', note: '', rev: rev, check: '' };
  Object.keys(e).forEach(function (k) { row[k] = String(e[k]).slice(0, 4000); });
  row.check = logCheck_(props.getProperty('LOG_HEAD') || '', row);
  if (t.sheet.getMaxRows() < t.lastRow + 1) t.sheet.insertRowsAfter(t.sheet.getMaxRows(), 50);
  t.sheet.getRange(t.lastRow + 1, 1, 1, t.headers.length).setValues([rowValues_(t, row)]);
  props.setProperties({ REV: String(rev), LOG_HEAD: row.check }, false);
}

/**
 * Every log entry carries a fingerprint that also covers the entry before it. Changing or deleting a row by hand
 * therefore shows up in Settings > Installation check, even where Google cannot forbid the edit itself.
 */
function logCheck_(previous, l) {
  var text = [previous, l.id, l.ts, l.userEmail, l.userName, l.entity, l.entityId, l.groupId, l.action, l.field, l.previousValue, l.newValue, l.note].join('|');
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)).slice(0, 20);
}
function hex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }

/** Where the current call stands, so that an unexpected error is reported truthfully: '' | WRITING | SAVED. */
var WRITE_PHASE = '';

/** Runs one change under the script lock, so two agents can never write at the same moment. */
function withDb_(user, meta, fn) {
  if (typeof meta === 'function') { fn = meta; meta = {}; }
  var lock = LockService.getScriptLock(), db, out;
  if (!lock.tryLock(25000)) throw err_('BUSY', 'Another change is being saved. Try again in a few seconds.');
  try {
    recover_(getSpreadsheet_());
    var done = meta.opId && findOperation_(meta.opId);
    if (done) return { baseRev: -1, rev: done.rev, changes: {}, result: done.result || null, duplicate: true };
    db = newDb_(user, meta);
    stillAllowed_(db);
    var result = fn(db);
    afterChange_(db);
    db.result = result === undefined ? null : result;
    checkChanges_(db);
    WRITE_PHASE = 'WRITING';
    db.commit();
    WRITE_PHASE = 'SAVED';
    out = db.delta();
    out.result = db.result;
  } finally {
    lock.releaseLock();
  }
  sendEmails_(db);
  return out;
}

/** The allow-list is read again inside the lock, so an account that was switched off a second ago cannot save any more. */
function stillAllowed_(db) {
  if (db.user.system) return;
  var a = db.find('Agents', db.user.id);
  if (!a || !a.active || String(a.email).toLowerCase() !== db.user.email) { forgetAgents_(); throw err_('DENIED', 'This account is not authorised.'); }
  db.user = Object.assign({}, db.user, { name: a.name, role: a.role });
}

/** The same button pressed twice, or a repeated request after a lost connection, is recognised by its operation id. */
function findOperation_(opId) {
  var t = tableShape_(getSpreadsheet_(), 'Operations'), n = Math.min(400, t.lastRow - 1);
  if (n < 1) return null;
  var rows = t.sheet.getRange(t.lastRow - n + 1, 1, n, t.headers.length).getValues(), id = t.headers.indexOf('id');
  for (var i = rows.length - 1; i >= 0; i--) if (String(rows[i][id]) === opId) return { rev: Number(rows[i][t.headers.indexOf('rev')]), result: fromCell_(rows[i][t.headers.indexOf('result')], 'j') };
  return null;
}

/** Finishes an interrupted change before anybody reads. Costs one property read when there is nothing to do. */
function ensureClean_(wait) {
  if (!PropertiesService.getScriptProperties().getProperty('PENDING_OP')) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(wait || 50)) return; // somebody is saving right now, so nothing is interrupted
  try { recover_(getSpreadsheet_()); } finally { lock.releaseLock(); }
}

/* ---------- reading for the browser ---------- */

/** Tables the browser keeps a copy of, and the columns it never needs. */
var CLIENT_TABLES = {
  Passengers: ['sourceKey'], TravelGroups: [], Bookings: [], FlightSegments: [], Tasks: ['key'], Notifications: ['key'], Agents: [], Settings: [], DataIssues: []
};

/** Notifications are personal; everything else is visible to both agents. */
function visibleTo_(name, row, user) { return name !== 'Notifications' || row.toAgentId === user.id; }

function clientRow_(name, row) {
  var out = {};
  Object.keys(row).forEach(function (k) { if (CLIENT_TABLES[name].indexOf(k) < 0) out[k] = row[k]; });
  return out;
}

function snapshot_(db, since) {
  var out = {};
  freshTicketing_(db);
  Object.keys(CLIENT_TABLES).forEach(function (n) {
    var rows = db.all(n).filter(function (r) { return (!since || Number(r.rev || 0) > since) && visibleTo_(n, r, db.user); });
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

function saveSetting_(db, key, value) {
  var row = db.find('Settings', key);
  if (row) db.update('Settings', row, { value: value });
  else db.insert('Settings', { key: key, value: value });
}

/* ---------- checks before saving ---------- */

/**
 * The last gate before anything is written. It looks only at rows this change touched, so an old mistake elsewhere
 * never blocks the work. The full check of the whole database is integrityReport_() in Maintenance.gs.
 */
function checkChanges_(db) {
  var stop = function (what) { throw err_('INTEGRITY', 'The change was refused because it would damage the data: ' + what + ' Nothing was saved.'); };
  var changed = function (n) { var t = db.tables[n]; return t ? Object.keys(t.dirty).map(function (k) { return t.dirty[k]; }).concat(t.added) : []; };
  Object.keys(db.tables).forEach(function (n) {
    var seen = {};
    db.tables[n].added.forEach(function (r) { var k = r.id || r.key; if (seen[k]) stop('the record number ' + k + ' was used twice.'); seen[k] = 1; });
  });
  // A calculated value can touch a row that somebody spoiled by hand in the spreadsheet. That row is reported in the
  // Data Quality Center; only what this change itself does to a row can stop the change.
  var mine = function (n, r, fields) {
    if (!r._raw) return true;
    var t = db.tables[n];
    return fields.some(function (f) { return JSON.stringify(fromCell_(r._raw[t.headers.indexOf(f)], t.types[f])) !== JSON.stringify(r[f]); });
  };
  var numbers = {};
  if (changed('Passengers').length) db.all('Passengers').forEach(function (p) { if (p.ticketNumber) (numbers[p.ticketNumber] = numbers[p.ticketNumber] || []).push(p); });
  changed('Passengers').forEach(function (p) {
    var g = db.find('TravelGroups', p.groupId), b = db.find('Bookings', p.bookingId);
    if ((!g || (!p.archived && g.archived)) && mine('Passengers', p, ['groupId', 'archived'])) stop('passenger ' + p.id + ' would have no travel group.');
    if (p.bookingId && (!b || b.groupId !== p.groupId) && mine('Passengers', p, ['bookingId', 'groupId'])) stop('passenger ' + p.id + ' would be on a booking of another group.');
    if (p.ticketNumber && (!/^\d{13}$/.test(p.ticketNumber) || numbers[p.ticketNumber].length > 1) && mine('Passengers', p, ['ticketNumber'])) stop('the ticket number of ' + p.id + ' is not valid or not unique.');
    if (p.ticketing !== ticketingOf_(db, p)) stop('the ticketing status of ' + p.id + ' does not match its ticket.');
    if (p.ticketSource === 'OWN' && !p.ownTicketNote && mine('Passengers', p, ['ticketSource', 'ownTicketNote'])) stop('passenger ' + p.id + ' has an own ticket without a note.');
    if (HANDLING.indexOf(p.handling) < 0 && mine('Passengers', p, ['handling'])) stop('passenger ' + p.id + ' has an unknown handling status.');
  });
  changed('TravelGroups').forEach(function (g) {
    if (!mine('TravelGroups', g, ['handling', 'agentId', 'archived'])) return;
    if (HANDLING.indexOf(g.handling) < 0) stop('group ' + g.id + ' has an unknown handling status.');
    if (g.agentId && !db.find('Agents', g.agentId)) stop('group ' + g.id + ' has an unknown agent.');
    if ((g.handling === 'UNASSIGNED') !== !g.agentId && !g.archived) stop('group ' + g.id + ' has a status that does not fit its agent.');
  });
  changed('Bookings').forEach(function (b) {
    if (!mine('Bookings', b, ['groupId', 'pnr', 'status'])) return;
    if (!db.find('TravelGroups', b.groupId) && mine('Bookings', b, ['groupId'])) stop('booking ' + b.id + ' would have no travel group.');
    if (LIVE_BOOKING.indexOf(b.status) >= 0 && !/^[A-Z0-9]{6}$/.test(b.pnr) && (mine('Bookings', b, ['pnr']) || !b._raw || LIVE_BOOKING.indexOf(String(b._raw[db.tables.Bookings.headers.indexOf('status')])) < 0)) stop('booking ' + b.id + ' is confirmed without a PNR.');
  });
}
