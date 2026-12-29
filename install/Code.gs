/* ENVISION 2027 - every server file in one. Made by tools/build.js from src/. Change the files in src/, not this one. */

/* ===== Code.gs ===== */
/**
 * Code.gs - the web application entry point.
 * ICEJ ENVISION 2027 flight operations, Amsalem Tours & Travel.
 *
 * doGet() serves the page. The page contains no passenger data; it asks for data through api(), which checks
 * the signed-in Google account on every call before it reads or writes anything.
 */

function doGet() {
  var state = 'OK';
  try {
    requireUser_();
    if (Number(PropertiesService.getScriptProperties().getProperty('SCHEMA_VERSION') || 0) !== SCHEMA_VERSION) state = 'NEEDS_UPDATE';
  } catch (e) { state = e.code === 'NOT_SET_UP' || e.code === 'NO_IDENTITY' ? e.code : 'DENIED'; }
  if (state !== 'OK') return messagePage_(state);
  return page_().setTitle('ICEJ ENVISION 2027 | Flight Operations Center').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Index.html is either the template of this repository or, in the three-file installation, one page with everything inside. */
function page_() {
  var raw = HtmlService.createHtmlOutputFromFile('Index');
  return raw.getContent().indexOf('<?!= include_(') < 0 ? raw : HtmlService.createTemplateFromFile('Index').evaluate();
}

/** Used inside Index.html to pull in the other HTML files. */
function include_(name) { return HtmlService.createHtmlOutputFromFile(name).getContent(); }

var MESSAGES = {
  NOT_SET_UP: ['The database is not ready yet', 'Open the Google Sheet, choose the ENVISION 2027 menu and run "Set up or update the database".'],
  NEEDS_UPDATE: ['The database needs an update', 'New code was installed. An administrator must open the Google Sheet, choose the ENVISION 2027 menu and run "Set up or update the database". A backup is made first, and no data is lost.'],
  NO_IDENTITY: ['Google did not tell us who you are', 'Sign in to Google and open the link again. If this message stays, the application is deployed with "Execute as: Me" but your account belongs to another organisation. The installation guide explains the second way to deploy.'],
  DENIED: ['You do not have access', 'This system is open only to authorised staff of Amsalem Tours &amp; Travel. Ask an administrator to add your Google account, or switch to the account that has access.']
};

function messagePage_(state) {
  var email = currentEmail_().replace(/[<>&"]/g, ''), m = MESSAGES[state];
  var html = '<!DOCTYPE html><html lang="en"><head><base target="_top"></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 Inter,Arial,sans-serif;color:#14304F;background:#EEF2F6">' +
    '<main style="background:#fff;border-top:4px solid #14304F;border-radius:6px;padding:32px;max-width:440px;margin:16px">' +
    '<h1 style="font-size:22px;margin:0 0 8px">' + m[0] + '</h1><p style="margin:0 0 12px">' + m[1] + '</p>' +
    (email && state === 'DENIED' ? '<p style="margin:0;color:#52667A">Signed in as <b dir="ltr">' + email + '</b></p>' : '') + '</main></body></html>';
  return HtmlService.createHtmlOutput(html).setTitle('ICEJ ENVISION 2027').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ---------- the one door between the browser and the data ---------- */

/**
 * Actions that change data. Each one receives an open unit of work and runs under the lock. The functions are wrapped,
 * because the files of a project load in any order.
 */
var WRITE_ACTIONS = {
  'group.assign': function (db, d) { return groupAssign_(db, d); },
  'group.release': function (db, d) { return groupRelease_(db, d); },
  'group.requestTransfer': function (db, d) { return transferRequest_(db, d); },
  'group.answerTransfer': function (db, d) { return transferAnswer_(db, d); },
  'group.handling': function (db, d) { return groupHandling_(db, d); },
  'group.update': function (db, d) { return groupUpdate_(db, d); },
  'group.comment': function (db, d) { return groupComment_(db, d); },
  'group.split': function (db, d) { return groupSplit_(db, d); },
  'group.merge': function (db, d) { return groupMerge_(db, d); },
  'pax.update': function (db, d) { return passengerUpdate_(db, d); },
  'pax.airports': function (db, d) { return passengerAirports_(db, d); },
  'pax.create': function (db, d) { return passengerCreate_(db, d); },
  'pax.archive': function (db, d) { return passengerArchive_(db, d); },
  'pax.source': function (db, d) { return passengerSource_(db, d); },
  'pax.names': function (db, d) { return namesSave_(db, d); },
  'pax.handling': function (db, d) { return passengerHandling_(db, d); },
  'pax.tickets': function (db, d) { return ticketsSave_(db, d); },
  'pax.ownTicket': function (db, d) { return ownTicket_(db, d); },
  'booking.save': function (db, d) { return bookingSave_(db, d); },
  'booking.quick': function (db, d) { return bookingQuick_(db, d); },
  'booking.confirm': function (db, d) { return bookingConfirm_(db, d); },
  'booking.ticketing': function (db, d) { return bookingTicketing_(db, d); },
  'booking.fares': function (db, d) { return bookingFares_(db, d); },
  'booking.removePax': function (db, d) { return bookingRemovePax_(db, d); },
  'booking.cancel': function (db, d) { return bookingCancel_(db, d); },
  'issue.resolve': function (db, d) { return issueResolve_(db, d); },
  'issue.reopen': function (db, d) { return issueReopen_(db, d); },
  'issue.scan': function (db) { db.refresh = true; },
  'task.save': function (db, d) { return taskSave_(db, d); },
  'task.state': function (db, d) { return taskState_(db, d); },
  'notes.read': function (db, d) { return notificationsRead_(db, d); },
  'export.note': function (db, d) { db.log({ entity: 'System', action: 'EXPORT', next: cleanText_(d.name).slice(0, 120), note: Number(d.rows || 0) + ' rows' }); }
};

function api(action, json) {
  WRITE_PHASE = '';
  try {
    var user = requireUser_(), data = json ? JSON.parse(json) : {}, out, opId = operationId_(data);
    if (Object.prototype.hasOwnProperty.call(WRITE_ACTIONS, action)) {
      out = withDb_(user, { action: action, opId: opId, override: data._override || null }, function (db) { return WRITE_ACTIONS[action](db, data); });
    } else out = otherAction_(user, action, data, opId);
    return JSON.stringify({ ok: true, data: out });
  } catch (e) {
    if (!e.code) console.error(action + ': ' + e.message + '\n' + e.stack);
    return JSON.stringify({ ok: false, error: e.code ? { code: e.code, message: e.message, data: e.data || null } : unexpected_() });
  }
}

/** An honest message for an error nobody planned for. It depends on how far the save had come. */
function unexpected_() {
  if (!WRITE_PHASE) return { code: 'SERVER', message: 'The server reported an error before anything was saved. Try again.', data: null };
  if (WRITE_PHASE === 'SAVED') return { code: 'UNKNOWN', message: 'The change was saved, but the answer from the server was interrupted. The screen is loading the current data.', data: null };
  return { code: 'UNKNOWN', message: 'The server stopped while it was saving. The change may already be saved. The screen is loading the current data; look at it before you try again.', data: null };
}

/** The browser gives every change its own number. A repeated request with the same number is answered, not executed again. */
function operationId_(data) {
  var id = data && data._op;
  return typeof id === 'string' && /^[A-Za-z0-9-]{8,60}$/.test(id) ? id : '';
}

function otherAction_(user, action, d, opId) {
  var admin;
  switch (action) {
    case 'bootstrap': return bootstrap_(user);
    case 'poll': return poll_(user, Number(d.since || 0));
    case 'log.query': return logQuery_(d);
    case 'prefs.save': return savePrefs_(user, d);
    case 'import.preview': return importPreview_(user, d.name, d.base64);
    case 'import.apply': return importApply_(user, d, opId);
    case 'pending.preview': return pendingPreview_(user, d.name, d.base64);
    case 'pending.check': return pendingCheck_(user, d);
    case 'pending.apply': return pendingApply_(user, d, opId);
    case 'import.history': return newDb_(user).all('ImportHistory').map(function (h) {
      return { id: h.id, ts: h.ts, userName: h.userName, fileName: h.fileName, rows: h.rows, added: h.added, changed: h.changed, unchanged: h.unchanged, duplicates: h.duplicates, warnings: h.warnings, removed: h.removed, countries: (h.summary && h.summary.countries) || [] };
    }).reverse();
    case 'backup.list': admin = requireAdmin_(); return backupList_(newDb_(admin));
    case 'backup.create': return createBackup_(requireAdmin_(), 'MANUAL', cleanText_(d.reason).slice(0, 200));
    case 'backup.preview': admin = requireAdmin_(); return restorePreview_(newDb_(admin), d.id);
    case 'backup.restore': return restoreBackup_(requireAdmin_(), d, opId);
    case 'system.check': return systemCheck_(requireAdmin_());
    case 'agent.save':
      admin = requireAdmin_();
      var saved = withDb_(admin, { action: action, opId: opId }, function (db) { return saveAgent_(db, d); });
      forgetAgents_();
      saved.sharing = syncSharing_(admin.email);
      return saved;
    case 'setting.save':
      admin = requireAdmin_();
      if (d.key === 'DAILY_BACKUP' && EDITABLE_SETTINGS.DAILY_BACKUP.test(d.value)) setDaily_(d.value === 'ON');
      return withDb_(admin, { action: action, opId: opId }, function (db) { settingSave_(db, d); });
    default: throw err_('INVALID', 'Unknown action.');
  }
}

function bootstrap_(user) {
  ensureClean_(10000);
  try { newDay_(user); } catch (e) { console.log('New day: ' + e.message); }
  afterSheetEdit_(user);
  noteMode_(user);
  var db = newDb_(user), agent = db.get('Agents', user.id), last = db.all('ImportHistory').slice(-1)[0];
  return {
    me: { id: agent.id, name: agent.name, email: agent.email, role: agent.role, prefs: readPrefs_(user.id) },
    rev: db.baseRev, tables: snapshot_(db, 0), log: recentLog_(250), version: APP_VERSION,
    // What the workbook expects per country, for example "Brazil: 2 from GRU, 2 from GIG".
    expected: last && last.summary && last.summary.countries ? last.summary.countries.map(function (c) { return { name: c.name, listed: c.listed, airports: c.airports || [] }; }) : [],
    reference: { airports: AIRPORTS, countries: COUNTRIES, regions: REGIONS, codeProposals: CODE_PROPOSALS }
  };
}

/** After an edit in the spreadsheet, the statuses, the data problems and the tasks are worked out again and saved once. */
function afterSheetEdit_(user) {
  var props = PropertiesService.getScriptProperties();
  var updated = props.getProperty('RULES_VERSION') !== APP_VERSION; // new code was installed: the same calculation once
  if (!props.getProperty('SHEET_EDITED') && !updated) return;
  props.deleteProperty('SHEET_EDITED');
  try { withDb_(user, { action: 'issue.scan' }, function (db) { db.refresh = true; }); props.setProperty('RULES_VERSION', APP_VERSION); }
  catch (e) { props.setProperty('SHEET_EDITED', '1'); console.log('After a sheet edit: ' + e.message); }
}

/** Called every few seconds by every open screen. When nothing changed it costs one property read. */
function poll_(user, since) {
  var props = PropertiesService.getScriptProperties().getProperties(), rev = Number(props.REV || 0);
  if (props.PENDING_OP) { ensureClean_(); rev = Number(PropertiesService.getScriptProperties().getProperty('REV') || 0); }
  if (rev === since) return { rev: rev };
  if (Number(props.RELOAD_REV || 0) > since || rev < since) return { rev: rev, reload: true };
  var db = newDb_(user);
  return { rev: rev, changes: snapshot_(db, since), log: recentLog_(250, since) };
}

function logQuery_(d) {
  var sheet = getSpreadsheet_().getSheetByName('ActivityLog'), values = sheet.getDataRange().getValues(), headers = values[0].map(String);
  var q = cleanText_(d.q).toLowerCase(), rows = logObjects_(headers, values.slice(1)).filter(function (r) {
    if (d.groupId && r.groupId !== d.groupId) return false;
    if (d.entityId && r.entityId !== d.entityId) return false;
    if (d.user && r.userName !== d.user) return false;
    if (d.action && r.action !== d.action) return false;
    if (d.from && r.ts.slice(0, 10) < d.from) return false;
    if (d.to && r.ts.slice(0, 10) > d.to) return false;
    return !q || [r.entityId, r.groupId, r.previousValue, r.newValue, r.note, r.userName, r.field].join(' ').toLowerCase().indexOf(q) >= 0;
  }).reverse();
  var size = Math.min(Number(d.size || 100), 5000), page = Math.max(0, Number(d.page || 0));
  return { total: rows.length, rows: rows.slice(page * size, (page + 1) * size) };
}

/* ---------- personal preferences ---------- */

/** Kept outside the spreadsheet, so the Agents worksheet can stay locked. They contain no passenger data. */
function readPrefs_(agentId) {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('PREFS_' + agentId) || '{}'); } catch (e) { return {}; }
}
function savePrefs_(user, d) {
  var p = readPrefs_(user.id), one = function (v, list) { return list.indexOf(v) >= 0 ? v : list[0]; };
  if (d.lang !== undefined) p.lang = one(d.lang, ['en', 'he']);
  if (d.theme !== undefined) p.theme = one(d.theme, ['light', 'dark']);
  if (d.sidebar !== undefined) p.sidebar = one(d.sidebar, ['open', 'closed']);
  if (d.nmCase !== undefined) p.nmCase = one(d.nmCase, ['upper', 'lower']);
  if (d.nmSep !== undefined) p.nmSep = one(d.nmSep, ['line', 'semi']);
  ['compact', 'email'].forEach(function (k) { if (d[k] !== undefined) p[k] = !!d[k]; });
  ['favorites', 'recent'].forEach(function (k) { if (Array.isArray(d[k])) p[k] = d[k].filter(function (x) { return typeof x === 'string'; }).map(function (x) { return x.slice(0, 40); }).slice(0, k === 'recent' ? 10 : 60); });
  if (d.filters && typeof d.filters === 'object' && JSON.stringify(d.filters).length < 4000) p.filters = d.filters;
  PropertiesService.getScriptProperties().setProperty('PREFS_' + user.id, JSON.stringify(p));
  return p;
}

var EDITABLE_SETTINGS = { DEFAULT_CURRENCY: /^[A-Z]{3}$/, POLL_SECONDS: /^([5-9]|[1-9]\d|1[01]\d|120)$/, DEADLINE_WARN_DAYS: /^\d{1,2}$/, PASSPORT_MIN_MONTHS: /^\d{1,2}$/, SHEET_NAME: /^.{1,60}$/,
  BACKUP_KEEP: /^([5-9]|[1-8]\d|90)$/, DAILY_BACKUP: /^(ON|OFF)$/, EMAIL_NOTIFICATIONS: /^(ON|OFF)$/ };

function settingSave_(db, d) {
  var value = cleanText_(d.value), row = db.get('Settings', d.key);
  if (!EDITABLE_SETTINGS[d.key] || !EDITABLE_SETTINGS[d.key].test(value)) throw err_('INVALID', 'This value is not allowed here.');
  checkVersion_(row, d.version, 'Settings');
  db.update('Settings', row, { value: value }, { entity: 'Settings', action: 'SETTING_CHANGED', groupId: '' });
}

/* ===== Database.gs ===== */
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

/* ===== Import.gs ===== */
/**
 * Import.gs - reads the passenger workbook and compares it with the database.
 *
 * The .xlsx file is opened directly on the server (it is a zip of XML files). Nothing is sent to an outside service
 * and the file itself is not stored. Passport numbers and photos in column G are never stored: only an expiry date is kept.
 *
 *   readWorkbook_      file bytes  -> cells of the ENVISION2027 worksheet
 *   parsePassengers_   cells       -> passenger records, country headings, warnings
 *   planImport_        records     -> what is new, changed, unchanged, duplicated or missing (nothing is written)
 *   importApply_       plan + the agent's choices -> database
 */

/* ---------- step 1: the file ---------- */

function xmlText_(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { return String.fromCodePoint(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCodePoint(Number(d)); })
    .replace(/&amp;/g, '&').replace(/_x000D_/g, '').replace(/\r\n?/g, '\n');
}
function xmlAttr_(tag, name) { var m = new RegExp('(?:^|\\s)' + name + '="([^"]*)"').exec(tag); return m ? xmlText_(m[1]) : ''; }
function xmlRuns_(xml) {
  var out = '', re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, m, clean = xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '');
  while ((m = re.exec(clean))) out += m[1];
  return xmlText_(out);
}

function readWorkbook_(files, wantedSheet) {
  var workbook = files['xl/workbook.xml'], rels = files['xl/_rels/workbook.xml.rels'];
  if (!workbook || !rels) throw err_('INVALID', 'This is not an Excel workbook (.xlsx).');
  var sheets = (workbook.match(/<sheet\s[^>]*>/g) || []).map(function (t) { return { name: xmlAttr_(t, 'name'), rid: xmlAttr_(t, 'r:id') }; });
  var sheet = sheets.filter(function (s) { return s.name.trim().toUpperCase() === wantedSheet.toUpperCase(); })[0];
  if (!sheet) throw err_('INVALID', 'The workbook has no worksheet named "' + wantedSheet + '". Found: ' + sheets.map(function (s) { return s.name; }).join(', '));
  var rel = (rels.match(/<Relationship\s[^>]*>/g) || []).filter(function (t) { return xmlAttr_(t, 'Id') === sheet.rid; })[0];
  var target = xmlAttr_(rel || '', 'Target').replace(/^\//, '');
  var xml = files[target.indexOf('xl/') === 0 ? target : 'xl/' + target];
  if (!xml) throw err_('INVALID', 'The worksheet could not be read.');

  var strings = ((files['xl/sharedStrings.xml'] || '').match(/<si>[\s\S]*?<\/si>|<si\/>/g) || []).map(xmlRuns_);
  var styles = files['xl/styles.xml'] || '', custom = {};
  (styles.match(/<numFmt\s[^>]*>/g) || []).forEach(function (t) { custom[xmlAttr_(t, 'numFmtId')] = xmlAttr_(t, 'formatCode'); });
  var fonts = ((/<fonts[\s\S]*?<\/fonts>/.exec(styles) || [''])[0].match(/<font>[\s\S]*?<\/font>|<font\/>/g) || []);
  var xfs = ((/<cellXfs[\s\S]*?<\/cellXfs>/.exec(styles) || [''])[0].match(/<xf\s[^>]*>/g) || []).map(function (t) {
    var id = Number(xmlAttr_(t, 'numFmtId')), code = (custom[id] || '').replace(/\[[^\]]*\]|"[^"]*"|\\./g, '');
    return { date: (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[dmyh]/i.test(code), red: /<color rgb="FFFF0000"/i.test(fonts[Number(xmlAttr_(t, 'fontId'))] || '') };
  });
  var epoch = /date1904="(1|true)"/.test(workbook) ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);

  var cells = {}, maxRow = 0, re = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, m;
  while ((m = re.exec(xml))) {
    if (!m[2]) continue;
    var ref = xmlAttr_(m[1], 'r'), type = xmlAttr_(m[1], 't'), style = xfs[Number(xmlAttr_(m[1], 's') || 0)] || {};
    var v = /<v[^>]*>([\s\S]*?)<\/v>/.exec(m[2]), value;
    if (type === 's') value = strings[Number(v && v[1])] || '';
    else if (type === 'inlineStr') value = xmlRuns_(m[2]);
    else if (type === 'str' || type === 'e') value = v ? xmlText_(v[1]) : '';
    else value = v ? Number(v[1]) : '';
    if (value === '') continue;
    var row = Number(ref.replace(/\D/g, ''));
    if (row > maxRow) maxRow = row;
    cells[ref] = { v: value, date: typeof value === 'number' && !!style.date, red: !!style.red };
  }
  // A note merged over several rows belongs to every passenger in those rows, so the value is repeated.
  (xml.match(/<mergeCell\s[^>]*>/g) || []).forEach(function (t) {
    var p = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(xmlAttr_(t, 'ref'));
    if (!p || p[1] !== p[3] || p[2] === p[4] || !cells[p[1] + p[2]]) return;
    for (var r = Number(p[2]) + 1; r <= Number(p[4]); r++) cells[p[1] + r] = { v: cells[p[1] + p[2]].v, date: cells[p[1] + p[2]].date, merged: p[1] + p[2] };
  });
  return { sheetName: sheet.name, cells: cells, maxRow: maxRow, epoch: epoch };
}

function unzipUpload_(base64, name) {
  if (!/\.xlsx$/i.test(name || '')) throw err_('INVALID', 'Choose an Excel file that ends with .xlsx');
  if (!base64 || base64.length > 14000000) throw err_('INVALID', 'The file is empty or larger than 10 MB.');
  var bytes = Utilities.base64Decode(base64), files = {}, blobs;
  try { blobs = Utilities.unzip(Utilities.newBlob(bytes, 'application/zip', 'upload.zip')); } catch (e) { throw err_('INVALID', 'The file could not be opened as an Excel workbook.'); }
  blobs.forEach(function (b) { if (/\.(xml|rels)$/i.test(b.getName()) && b.getName().indexOf('docProps') !== 0) files[b.getName()] = b.getDataAsString('UTF-8'); });
  return { files: files, hash: hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)) };
}

/* ---------- step 2: the passengers ---------- */

/** Ordinary, non-breaking, thin and zero-width spaces all become one normal space. */
function cleanText_(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').trim();
}
function nameKey_(name) {
  return cleanText_(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function iso_(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (y < 100) y += 2000;
  var t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return '';
  return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
}
var MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

/** Returns {date, time, raw, invalid}. Text such as "25/01/2027 at 11:50 PM" gives both a date and a time. */
function parseDate_(cell, epoch, dayFirst) {
  if (!cell) return { date: '', time: '', raw: '' };
  if (typeof cell.v === 'number') {
    if (cell.v < 20000 || cell.v > 80000) return { date: '', time: '', raw: String(cell.v), invalid: true };
    var t = new Date(epoch + Math.round(cell.v * 86400) * 1000), s = t.toISOString();
    return { date: s.slice(0, 10), time: cell.v % 1 ? s.slice(11, 16) : '', raw: s.slice(0, 10) + (cell.v % 1 ? ' ' + s.slice(11, 16) : '') };
  }
  var raw = cleanText_(cell.v), text = raw.toUpperCase(), m, date = '', time = '';
  if (!raw) return { date: '', time: '', raw: '' };
  if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(text))) date = iso_(m[1], m[2], m[3]);
  else if ((m = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})\b/.exec(text))) date = dayFirst === false ? iso_(m[3], m[1], m[2]) : iso_(m[3], m[2], m[1]);
  else if ((m = /\b(\d{1,2})(?:ST|ND|RD|TH)?[ \-]([A-Z]{3})[A-Z]*[ ,\-]+(\d{4}|\d{2})\b/.exec(text)) && MONTHS[m[2]]) date = iso_(m[3], MONTHS[m[2]], m[1]);
  else if ((m = /\b([A-Z]{3})[A-Z]* (\d{1,2})(?:ST|ND|RD|TH)?,? (\d{4})\b/.exec(text)) && MONTHS[m[1]]) date = iso_(m[3], MONTHS[m[1]], m[2]);
  var rest = m ? text.slice(m.index + m[0].length) : text, h = /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP])?\.?M?\b/.exec(rest);
  if (h) {
    var hour = Number(h[1]);
    if (h[3] === 'P' && hour < 12) hour += 12;
    if (h[3] === 'A' && hour === 12) hour = 0;
    if (hour < 24 && Number(h[2]) < 60) time = ('0' + hour).slice(-2) + ':' + h[2];
  }
  return { date: date, time: time, raw: raw, invalid: !date };
}

/** The workbook writes day/month/year. If any text date only makes sense as month/day, every text date is read that way. */
function dayFirst_(book) {
  var day = 0, month = 0;
  for (var r = 1; r <= book.maxRow; r++) ['D', 'E'].forEach(function (c) {
    var cell = book.cells[c + r], m = cell && typeof cell.v === 'string' && /(\d{1,2})[\/.\-](\d{1,2})[\/.\-]\d{2,4}/.exec(cell.v);
    if (m) { if (Number(m[1]) > 12) day++; if (Number(m[2]) > 12) month++; }
  });
  return !(month > 0 && day === 0);
}

function parseAirport_(text) {
  var t = cleanText_(text), m = /\(\s*([A-Za-z]{3})\s*\)/.exec(t);
  if (!t) return null;
  var after = m ? t.slice(m.index + m[0].length) : t, n = /(\d+)\s*$/.exec(after);
  return { code: m ? m[1].toUpperCase() : '', city: cleanText_(m ? t.slice(0, m.index) : t), count: n ? Number(n[1]) : null, raw: t };
}

/**
 * Corrections that Amsalem Tours approved for the original workbook (28 December 2026). They describe mistakes in the
 * file, not passengers. Every import applies them by itself, keeps the value that was in the file, and logs the change.
 * An empty country means: everywhere this code appears.
 */
var APPROVED_CORRECTIONS = [
  { id: 'ZRH', country: '', from: 'ZHR', to: 'ZRH', note: 'Approved correction: the code of Zurich is ZRH' },
  { id: 'HKG', country: 'Hong Kong', from: 'HAN', to: 'HKG', note: 'Approved correction: Hong Kong passengers depart from HKG, not from Hanoi' }
];
function correction_(country, code) {
  return APPROVED_CORRECTIONS.filter(function (c) { return c.from === code && (!c.country || c.country === country); })[0] || null;
}

/** Brings records that were imported before the corrections were approved in line. Safe to repeat: corrected records no longer match. */
function correctExisting_(db) {
  var n = 0;
  db.all('Passengers').forEach(function (p) {
    var c = !p.airportConfirmed && correction_(p.country, p.airport), src;
    if (!c || p.bookingId || p.ticketNumber) return;
    changePassenger_(db, p, { airport: c.to, airportConfirmed: true }, { action: 'CORRECTION', note: c.note });
    src = JSON.parse(JSON.stringify(p.source || {}));
    src.corrected = { field: 'airport', from: c.from, to: c.to, rule: c.id };
    db.update('Passengers', p, { source: src });
    n++;
  });
  return n;
}

function countryCode_(name) {
  var key = nameKey_(name);
  if (!key) return '';
  if (!countryCode_.index) {
    countryCode_.index = {};
    Object.keys(COUNTRIES).forEach(function (iso) { COUNTRIES[iso].forEach(function (n, i) { if (i !== 1) countryCode_.index[nameKey_(n)] = iso; }); });
  }
  return countryCode_.index[key] || '';
}

/** Column G may hold a passport number and an expiry date. The number is dropped here and never leaves this function. */
function passportExpiry_(value) {
  var m = /(\d{1,2})[.\/\-](\d{1,2})[.\/\-](\d{4}|\d{2})(?!\d)/.exec(cleanText_(value));
  return m ? iso_(m[3], m[2], m[1]) : '';
}

function parsePassengers_(book) {
  var get = function (c, r) { var x = book.cells[c + r]; return x === undefined ? null : x; };
  var text = function (c, r) { var x = get(c, r); return x ? cleanText_(x.v) : ''; };
  var out = { passengers: [], countries: [], regions: [], warnings: [], dayFirst: dayFirst_(book) };
  var region = null, country = null;

  for (var r = 1; r <= book.maxRow; r++) {
    var a = get('A', r), b = text('B', r), c = text('C', r), regionCode = REGION_HEADINGS[b.toLowerCase().replace(/[^a-z]/g, '')];
    if (regionCode) {
      var visaR = text('N', r).toUpperCase(), total = get('M', r);
      region = { code: regionCode, name: b, row: r, visa: /^[YN]$/.test(visaR) ? visaR : '', listed: total && typeof total.v === 'number' ? total.v : null };
      out.regions.push(region); country = null;
      continue;
    }
    if (b && !c && region) {
      if (/^(TOTAL|RED\b)/i.test(b)) { country = null; continue; }
      var iso = countryCode_(b), airports = [], h = get('H', r), visaC = text('N', r).toUpperCase();
      ['I', 'J', 'K', 'L'].forEach(function (col) {
        var p = parseAirport_(text(col, r)), fix = p && correction_(iso ? COUNTRIES[iso][0] : b, p.code);
        if (fix) { p.was = p.code; p.code = fix.to; }
        if (p) airports.push(p);
      });
      if (!iso && !h && !airports.length) continue;
      if (!iso) out.warnings.push({ code: 'UNKNOWN_COUNTRY', row: r, value: b });
      country = { iso: iso, name: iso ? COUNTRIES[iso][0] : b, source: b, row: r, region: region.code, listed: h && typeof h.v === 'number' ? h.v : null,
        airports: airports, visa: /^[YN]$/.test(visaC) ? visaC : '', embassyInJerusalem: !!get('B', r).red };
      out.countries.push(country);
      continue;
    }
    if (!c || !region || !country) continue; // titles, column headings, legends and blank rows
    var number = a && typeof a.v === 'number' ? a.v : (/^\d+$/.test(text('A', r)) ? Number(text('A', r)) : '');
    if (number === '') out.warnings.push({ code: 'NO_NUMBER', row: r, value: c });

    var dep = parseDate_(get('D', r), book.epoch, out.dayFirst), ret = parseDate_(get('E', r), book.epoch, out.dayFirst);
    if (dep.invalid) out.warnings.push({ code: 'INVALID_DATE', row: r, value: dep.raw });
    if (ret.invalid) out.warnings.push({ code: 'INVALID_DATE', row: r, value: ret.raw });
    var airportsRow = ['I', 'J', 'K', 'L'].map(function (col) { return parseAirport_(text(col, r)); }).filter(Boolean);
    var codes = airportsRow.map(function (p) { return p.code; }).filter(function (x, i, all) { return x && all.indexOf(x) === i; });
    var fix = codes.length === 1 ? correction_(country.name, codes[0]) : null;
    var g = text('G', r), expiry = passportExpiry_(g), visaP = text('N', r).toUpperCase(), noteCell = get('F', r);
    var visa = /^[YN]$/.test(visaP) ? visaP : country.visa || region.visa;
    var note = noteCell ? cleanText_(noteCell.v) : '';
    if (/^passport no\.?\s*expir\w* date\.?$/i.test(note)) note = ''; // only a caption for column G, not a request
    out.passengers.push({
      no: number, fullName: c.replace(/\n/g, ' ').replace(/ ?- ?/g, '-'), country: country.name, region: country.region,
      airport: fix ? fix.to : codes.length === 1 ? codes[0] : '', correction: fix ? fix.id : '',
      outboundDate: dep.date, outboundTime: dep.time, returnDate: ret.date, returnTime: ret.time,
      note: note, visa: visa, passportExpiry: expiry,
      sourceKey: nameKey_(c) + '|' + country.name,
      source: {
        row: r, name: get('C', r).v, countryHeading: country.source, outbound: dep.raw, return: ret.raw,
        airport: airportsRow.map(function (p) { return p.raw; }).join(' | '), airportCodes: codes, note: noteCell ? cleanText_(noteCell.v) : '',
        noteMergedFrom: noteCell && noteCell.merged ? noteCell.merged : '', visa: visaP || country.visa || region.visa,
        visaFrom: visaP ? 'passenger row' : country.visa ? 'country heading' : region.visa ? 'region heading' : '',
        corrected: fix ? { field: 'airport', from: fix.from, to: fix.to, rule: fix.id } : undefined,
        passport: g ? (expiry ? 'Expiry ' + expiry + ' (number not stored)' : 'Present in the file (not stored)') : ''
      }
    });
  }
  if (!out.passengers.length) throw err_('INVALID', 'No passenger rows were found in the worksheet.');
  return out;
}

/* ---------- step 3: comparison ---------- */

var IMPORT_FIELDS = ['no', 'fullName', 'country', 'airport', 'outboundDate', 'outboundTime', 'returnDate', 'returnTime', 'note', 'visa', 'passportExpiry'];

/**
 * The same person spelled differently: every word of the shorter name appears in the longer one, give or take one letter.
 * A shared surname alone is not enough, because couples and siblings travel together.
 */
function similarNames_(a, b) {
  var x = a.split(' '), y = b.split(' ');
  if (x.length > y.length) { var swap = x; x = y; y = swap; }
  if (x.length < 2) return editDistance_(a, b) <= 1;
  return x.every(function (w) { return y.some(function (v) { return w === v || (Math.min(w.length, v.length) >= 4 && editDistance_(w, v) <= 1); }); });
}
function editDistance_(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  var prev = [], i, j;
  for (j = 0; j <= b.length; j++) prev[j] = j;
  for (i = 1; i <= a.length; i++) {
    var cur = [i];
    for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Source values as they were imported last time, so that a later manual correction is recognised as a correction. */
function importedValue_(p, field) {
  var s = p.source && p.source.imported;
  return s && s[field] !== undefined ? s[field] : p[field];
}

function planImport_(db, parsed) {
  var existing = db.all('Passengers'), byKey = {}, byNo = {}, used = {}, seen = {};
  existing.forEach(function (p) {
    if (!byKey[p.sourceKey] || byKey[p.sourceKey].archived) byKey[p.sourceKey] = p;
    if (p.no !== '' && !p.archived) byNo[p.no] = p;
  });
  var plan = { added: [], changed: [], unchanged: [], duplicates: [], missing: [], warnings: parsed.warnings.slice() };
  var pending = [];
  parsed.passengers.forEach(function (rec) {
    if (seen[rec.sourceKey]) { plan.duplicates.push({ rec: rec, firstRow: seen[rec.sourceKey] }); return; }
    seen[rec.sourceKey] = rec.source.row;
    var p = byKey[rec.sourceKey];
    if (p) { used[p.id] = 1; pending.push([rec, p, false]); } else pending.push([rec, null, false]);
  });
  // A corrected spelling: same number and country, similar name, and nobody else matched that record.
  pending.forEach(function (x) {
    if (x[1]) return;
    var p = x[0].no !== '' && byNo[x[0].no];
    if (p && !used[p.id] && p.country === x[0].country && similarNames_(nameKey_(p.source && p.source.name || p.fullName), nameKey_(x[0].fullName))) { x[1] = p; x[2] = true; used[p.id] = 1; }
  });
  pending.forEach(function (x) {
    var rec = x[0], p = x[1];
    if (!p) { plan.added.push(rec); return; }
    var diffs = [], g = db.find('TravelGroups', p.groupId), owner = g && g.agentId ? activeAgent_(db, g.agentId) : null, locked = !!owner && owner.id !== db.user.id;
    IMPORT_FIELDS.forEach(function (f) {
      var before = importedValue_(p, f), incoming = rec[f];
      if (String(before) === String(incoming)) return;
      if (String(p[f]) === String(incoming)) return; // an agent already made this correction by hand
      // Why the program does not want to overwrite the value by itself. The first reason that applies is shown.
      // An approved correction replaces exactly the wrong value from the file, whoever owns the group. A booked passenger is never moved.
      if (f === 'airport' && rec.correction && String(p[f]) === rec.source.corrected.from && !p.bookingId && !p.ticketNumber) { diffs.push({ field: f, source: before, current: p[f], incoming: incoming, why: '', approved: true, suggested: true }); return; }
      var why = locked ? 'LOCKED' : p.bookingId || p.ticketNumber || p.ticketSource === 'OWN' ? 'BOOKED' : f === 'fullName' && p.nameVerified ? 'VERIFIED' : String(p[f]) !== String(before) ? 'EDITED' : '';
      diffs.push({ field: f, source: before, current: p[f], incoming: incoming, why: why, suggested: !why });
    });
    if (diffs.length) plan.changed.push({ id: p.id, no: p.no, fullName: p.fullName, renamed: x[2], archived: p.archived, version: p.version, owner: locked ? owner.name : '', diffs: diffs, rec: rec });
    else plan.unchanged.push({ id: p.id, rec: rec });
  });
  existing.forEach(function (p) {
    if (!p.archived && p.importId && !used[p.id]) plan.missing.push({ id: p.id, no: p.no, fullName: p.fullName, country: p.country, booked: !!(p.bookingId || p.ticketNumber), known: p.sourceState === 'KEPT', version: p.version });
  });
  return plan;
}

/** A fingerprint of everything the preview promised. If the data moved in a way that matters, the fingerprint differs. */
function planSign_(plan) {
  var text = JSON.stringify([plan.added.map(function (r) { return r.sourceKey; }), plan.changed.map(function (c) { return [c.id, c.owner, c.diffs.map(function (d) { return [d.field, d.current, d.incoming, d.why]; })]; }),
    plan.missing.map(function (m) { return [m.id, m.booked]; })]);
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)).slice(0, 32);
}

function headingChecks_(parsed) {
  // Totals typed into the headings compared with the rows below them.
  var out = [], count = function (test) { return parsed.passengers.filter(test).length; };
  parsed.regions.forEach(function (g) {
    var actual = count(function (p) { return p.region === g.code; });
    if (g.listed !== null && g.listed !== actual) out.push({ entity: 'Region', entityId: g.code, field: 'total', listed: String(g.listed), actual: String(actual), row: g.row });
  });
  parsed.countries.forEach(function (c) {
    var rows = parsed.passengers.filter(function (p) { return p.country === c.name; });
    if (c.listed !== null && c.listed !== rows.length) out.push({ entity: 'Country', entityId: c.name, field: 'total', listed: String(c.listed), actual: String(rows.length), row: c.row });
    var actual = {}, listed = {}, none = 0;
    rows.forEach(function (p) { if (p.airport) actual[p.airport] = (actual[p.airport] || 0) + 1; else none++; });
    c.airports.forEach(function (x) { if (x.code) listed[x.code] = x.count; });
    var codes = Object.keys(listed).concat(Object.keys(actual)).filter(function (x, i, all) { return all.indexOf(x) === i; });
    var wrong = codes.filter(function (x) { return !(x in listed) || (listed[x] === null ? !(codes.length === 1) : listed[x] !== (actual[x] || 0)); });
    if (!wrong.length) return;
    var show = function (map) { return codes.filter(function (x) { return x in map; }).map(function (x) { return x + ' ' + (map[x] === null ? '(no count)' : map[x]); }).join(', '); };
    out.push({ entity: 'Country', entityId: c.name, field: 'airports', listed: show(listed) || '-', actual: (show(actual) || '-') + (none ? (Object.keys(actual).length ? ', ' : '') + 'no airport ' + none : ''), row: c.row });
  });
  return out;
}

/* ---------- step 4: writing ---------- */

function importPreview_(user, name, base64) {
  var up = unzipUpload_(base64, name), db = newDb_(user);
  var book = readWorkbook_(up.files, setting_(db, 'SHEET_NAME', 'ENVISION2027')), parsed = parsePassengers_(book), plan = planImport_(db, parsed);
  var brief = function (p) { return { row: p.source.row, no: p.no, fullName: p.fullName, country: p.country, airport: p.airport, outboundDate: p.outboundDate, returnDate: p.returnDate }; };
  var miss = function (test) { return parsed.passengers.filter(test).length; }, versions = {};
  plan.changed.concat(plan.missing).forEach(function (c) { versions[c.id] = c.version; });
  return {
    hash: up.hash, rev: db.baseRev, sign: planSign_(plan), versions: versions,
    fileName: name, sheetName: book.sheetName, rows: parsed.passengers.length, countries: parsed.countries.length, dayFirst: parsed.dayFirst,
    corrections: APPROVED_CORRECTIONS.map(function (c) { return { from: c.from, to: c.to, note: c.note, n: miss(function (p) { return p.correction === c.id; }) }; }).filter(function (c) { return c.n; }),
    added: plan.added.map(brief), changed: plan.changed.map(function (c) { return { id: c.id, no: c.no, fullName: c.fullName, renamed: c.renamed, archived: c.archived, owner: c.owner, row: c.rec.source.row, diffs: c.diffs }; }),
    unchanged: plan.unchanged.length, duplicates: plan.duplicates.map(function (d) { var b = brief(d.rec); b.firstRow = d.firstRow; return b; }),
    missing: plan.missing, warnings: plan.warnings, headings: headingChecks_(parsed),
    gaps: { dates: miss(function (p) { return !p.outboundDate || !p.returnDate; }), airport: miss(function (p) { return !p.airport; }), visa: miss(function (p) { return !p.visa; }) },
    alreadyImported: db.all('ImportHistory').some(function (h) { return h.fileHash === up.hash; })
  };
}

function logCorrection_(db, p, rec) {
  var c = APPROVED_CORRECTIONS.filter(function (x) { return x.id === rec.correction; })[0];
  db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'CORRECTION', field: 'airport', prev: c.from, next: c.to, note: c.note + ' (row ' + rec.source.row + ': ' + rec.source.airport + ')' });
}

/**
 * d.choices: { "PAX-0001": ["airport", "note"] } - only the fields the agent ticked are changed on existing passengers.
 * d.rev, d.sign and d.versions come from the preview. If another agent changed something that the import would touch,
 * the import stops and asks for a new preview. Values that are not taken over are kept with the passenger, old and new.
 */
function importApply_(user, d, opId) {
  ensureClean_(10000);
  var up = unzipUpload_(d.base64, d.name), base = newDb_(user);
  if (up.hash !== d.hash) throw err_('INVALID', 'The file changed after the preview. Preview it again.');
  var read = function (db) {
    var book = readWorkbook_(up.files, setting_(db, 'SHEET_NAME', 'ENVISION2027')), parsed = parsePassengers_(book), plan = planImport_(db, parsed);
    if (planSign_(plan) !== d.sign) {
      var moved = plan.changed.concat(plan.missing).filter(function (c) { return !d.versions || Number(d.versions[c.id]) !== Number(c.version); }).map(function (c) { return { id: c.id, fullName: c.fullName, updatedBy: db.get('Passengers', c.id).updatedBy }; });
      throw err_('STALE_PREVIEW', 'The data changed after the preview, so nothing was imported. Look at the new preview and confirm again.', { moved: moved.slice(0, 50) });
    }
    return { book: book, parsed: parsed, plan: plan };
  };
  var first = opId && findOperation_(opId) ? null : read(base), safety = null;
  // A copy of the current state is made before every import that changes existing data.
  if (first && base.all('Passengers').length && first.plan.added.length + first.plan.changed.length + first.plan.missing.length) safety = copyDatabase_(user, 'BEFORE_IMPORT', d.name);
  return withDb_(user, { action: 'import.apply', opId: opId, override: d._override }, function (db) {
    var x = read(db), plan = x.plan, parsed = x.parsed, applied = 0, kept = 0, checks = headingChecks_(parsed), name = d.name;
    if (safety) db.insert('Backups', safety);
    var imp = db.insert('ImportHistory', { ts: db.now, userName: db.user.name, fileName: name, fileHash: d.hash, sheetName: x.book.sheetName, rows: parsed.passengers.length,
      added: plan.added.length, changed: 0, unchanged: plan.unchanged.length, duplicates: plan.duplicates.length, warnings: plan.warnings.length, removed: plan.missing.length,
      headings: checks, summary: { countries: parsed.countries.map(function (c) {
        return { name: c.name, listed: c.listed, visa: c.visa, embassyInJerusalem: c.embassyInJerusalem, airports: c.airports.map(function (a) { return { code: a.code, city: a.city, count: a.count }; }) };
      }) } });
    var remember = function (rec, p) {
      var src = JSON.parse(JSON.stringify(rec.source)), old = (p && p.source) || {}; src.imported = {};
      IMPORT_FIELDS.forEach(function (f) { src.imported[f] = rec[f]; });
      if (old.history) src.history = old.history;
      if (old.pending) src.pending = JSON.parse(JSON.stringify(old.pending));
      return src;
    };
    plan.added.forEach(function (rec) {
      var n = inferName_(rec.fullName, countryCode_(rec.country)), row = {};
      IMPORT_FIELDS.forEach(function (f) { row[f] = rec[f]; });
      row.region = rec.region; row.sourceKey = rec.sourceKey; row.source = remember(rec); row.importId = imp.id; row.handling = 'UNASSIGNED'; row.ticketing = 'NOT_BOOKED';
      row.lastName = n.last; row.firstName = n.first; row.middleNames = n.middle; row.nameConfidence = n.confidence; row.nameRule = n.rule;
      row.airportConfirmed = !!rec.correction;
      var made = db.insert('Passengers', row);
      regroup_(db, made, true);
      if (rec.correction) logCorrection_(db, made, rec);
    });
    plan.changed.forEach(function (c) {
      var p = db.get('Passengers', c.id), g = db.get('TravelGroups', p.groupId), pick = ((d.choices && d.choices[c.id]) || []).slice(), fields = {}, src = remember(c.rec, p), held = [];
      // Somebody else's group: nothing is changed there, unless an administrator gave a reason.
      if (c.owner && pick.length) { if (db.override) mayWork_(db, g, 'DATA'); else pick = []; }
      c.diffs.forEach(function (x) {
        var take = x.approved || pick.indexOf(x.field) >= 0;
        if (x.approved) { changePassenger_(db, p, { airport: x.incoming, airportConfirmed: true }, { action: 'CORRECTION', note: APPROVED_CORRECTIONS.filter(function (a) { return a.id === c.rec.correction; })[0].note }); }
        else if (take) fields[x.field] = x.incoming; else held.push(x.field);
        src.history = (src.history || []).concat([{ ts: db.now, by: db.user.name, field: x.field, previous: x.source, incoming: x.incoming, kept: take ? '' : String(x.current), decision: take ? 'TAKEN' : 'NOT_TAKEN', why: x.why, importId: imp.id }]).slice(-30);
        src.pending = src.pending || {};
        if (!take && (x.why === 'LOCKED' || x.why === 'BOOKED' || x.why === 'VERIFIED')) src.pending[x.field] = { previous: x.source, incoming: x.incoming, importId: imp.id, why: x.why };
        else delete src.pending[x.field];
      });
      if (Object.keys(fields).length || c.diffs.some(function (x) { return x.approved; })) applied++;
      if (Object.keys(fields).length) changePassenger_(db, p, fields, { action: 'IMPORT_UPDATE', note: name });
      if (held.length) {
        kept++;
        db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'IMPORT_KEPT', field: held.join(', '), prev: c.diffs.filter(function (x) { return held.indexOf(x.field) >= 0; }).map(function (x) { return x.current; }).join(' | '),
          next: c.diffs.filter(function (x) { return held.indexOf(x.field) >= 0; }).map(function (x) { return x.incoming; }).join(' | '), note: 'Kept the current value; the new file has a different one.' });
        if (c.owner) notify_(db, g.agentId, 'PASSENGER_CHANGED', { groupId: g.id });
      }
      db.update('Passengers', p, { source: src, sourceKey: c.rec.sourceKey, importId: imp.id, sourceState: '' });
    });
    plan.unchanged.forEach(function (u) { var p = db.get('Passengers', u.id); if (p.sourceState) db.update('Passengers', p, { sourceState: '', sourceNote: '' }, { action: 'BACK_IN_FILE', skip: ['sourceNote'], note: name }); });
    // Missing from the file is a question for a person, never a reason to delete, archive or cancel.
    plan.missing.forEach(function (m) { var p = db.get('Passengers', m.id); if (!p.sourceState) db.update('Passengers', p, { sourceState: 'REMOVED', sourceNote: name }, { action: 'NOT_IN_FILE', skip: ['sourceNote'], note: name }); });
    imp.changed = applied;
    db.log({ entity: 'Import', entityId: imp.id, action: 'IMPORT', next: plan.added.length + ' added, ' + applied + ' changed, ' + plan.unchanged.length + ' unchanged, ' + plan.missing.length + ' no longer in the file', note: name });
    var groups = db.all('TravelGroups').filter(function (g) { return g.rev === db.rev && g.version === 1; });
    if (plan.added.length && groups.length) db.log({ entity: 'Import', entityId: imp.id, action: 'GROUPS_CREATED', next: String(groups.length) });
    return { importId: imp.id, added: plan.added.length, changed: applied, kept: kept, unchanged: plan.unchanged.length, removed: plan.missing.length, groups: groups.length, safety: safety ? safety.name : '' };
  });
}

/* ===== Maintenance.gs ===== */
/**
 * Maintenance.gs - backups, restore, moving from an older version, and the checks that show whether everything is sound.
 */

/* ---------- backups ---------- */

/** Restored from a backup. Agents, settings, the activity log and the import history always stay as they are. */
var RESTORE_TABLES = ['Passengers', 'TravelGroups', 'Bookings', 'FlightSegments', 'DataIssues', 'Tasks'];

/**
 * Copies the whole database to a new, private Google Sheets file. The lock makes sure that no change is half inside.
 * The file belongs to the account that runs the application, and is shared only with active administrators.
 */
function copyDatabase_(user, kind, reason) {
  var lock = LockService.getScriptLock(), copy;
  if (!lock.tryLock(25000)) throw err_('BUSY', 'Another change is being saved. Try again in a few seconds.');
  try {
    var ss = getSpreadsheet_();
    recover_(ss);
    copy = SpreadsheetApp.create('ENVISION 2027 backup ' + Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd HH:mm') + ' ' + kind.toLowerCase());
    var blank = copy.getSheets()[0], counts = {};
    ss.getSheets().forEach(function (s) {
      var n = s.getName();
      if (!SCHEMA[n] || n === 'Journal' || n === 'Operations') return;
      s.copyTo(copy).setName(n);
      counts[n] = Math.max(0, s.getLastRow() - 1);
    });
    copy.deleteSheet(blank);
  } finally { lock.releaseLock(); }
  readAgents_().forEach(function (a) {
    if (!a.active || !a.email || a.role !== 'ADMIN' || a.email === user.email) return;
    try { copy.addEditor(a.email); } catch (e) { console.log('The backup could not be shared with an administrator: ' + e.message); }
  });
  return { id: copy.getId(), name: copy.getName(), ts: new Date().toISOString(), by: user.name, kind: kind, reason: reason || '', counts: counts, state: 'OK' };
}

function createBackup_(user, kind, reason) {
  var entry = copyDatabase_(user, kind, reason);
  return withDb_(user, { action: 'backup' }, function (db) {
    db.insert('Backups', entry);
    db.log({ entity: 'System', entityId: entry.id, action: 'BACKUP_CREATED', next: entry.name, note: entry.reason || kind });
    expireBackups_(db);
    return { id: entry.id, name: entry.name };
  });
}

/** Keeps the newest BACKUP_KEEP files and moves older ones to the Drive bin, where Google keeps them for 30 days more. */
function expireBackups_(db) {
  var keep = Number(setting_(db, 'BACKUP_KEEP', '20'));
  db.all('Backups').filter(function (b) { return b.state === 'OK'; }).sort(function (a, b) { return a.ts < b.ts ? 1 : -1; }).slice(keep).forEach(function (b) {
    var gone = true;
    try { Drive.Files.update({ trashed: true }, b.id); } catch (e) { gone = false; console.log('Backup not removed: ' + e.message); }
    db.update('Backups', b, { state: gone ? 'EXPIRED' : 'DELETE_BY_HAND' });
    db.log({ entity: 'System', entityId: b.id, action: 'BACKUP_EXPIRED', next: b.name, note: gone ? '' : 'Google did not allow the removal. Delete the file by hand.' });
  });
}

function backupList_(db) {
  return db.all('Backups').slice().sort(function (a, b) { return a.ts < b.ts ? 1 : -1; }).map(function (b) {
    return { id: b.id, name: b.name, ts: b.ts, by: b.by, kind: b.kind, reason: b.reason, counts: b.counts, state: b.state, url: 'https://docs.google.com/spreadsheets/d/' + b.id };
  });
}

/* ---------- restore ---------- */

/** Reads a backup into records of the current version, whatever version it was made with. */
function readBackup_(db, id) {
  var entry = db.find('Backups', id), source, out = { entry: entry, rows: {}, version: SCHEMA_VERSION };
  if (!entry) throw err_('NOT_FOUND', 'This backup is not in the list.');
  try { source = SpreadsheetApp.openById(id); } catch (e) { throw err_('NOT_FOUND', 'The backup file cannot be opened. It may have been deleted, or it is not shared with your account.'); }
  RESTORE_TABLES.forEach(function (n) {
    var sheet = source.getSheetByName(n), types = columnTypes_(n), values, heads;
    if (!sheet) { if (n === 'Tasks') { out.rows[n] = []; return; } throw err_('INVALID', 'The backup has no "' + n + '" worksheet.'); }
    values = sheet.getDataRange().getValues(); heads = values[0].map(String);
    if (n === 'TravelGroups' && heads.indexOf('handling') < 0) out.version = 1;
    out.rows[n] = values.slice(1).map(function (v) {
      var row = {}, raw = {};
      heads.forEach(function (h, i) { raw[h] = v[i]; if (types[h]) row[h] = fromCell_(v[i], types[h]); });
      Object.defineProperty(row, '_old', { value: raw, enumerable: false });
      return row;
    }).filter(function (r) { return r.id; });
  });
  if (out.version < SCHEMA_VERSION) upgradeRows_(out.rows, function (n, r) { return r._old; });
  return out;
}

/** What a restore would do, before anything is changed. */
function restorePreview_(db, id) {
  var b = readBackup_(db, id), count = {}, back = {}, lost = { tickets: [], pnrs: [], passengers: [], changed: 0, agents: 0 };
  RESTORE_TABLES.forEach(function (n) { count[n] = db.all(n).length; back[n] = b.rows[n].length; });
  var old = {};
  b.rows.Passengers.forEach(function (p) { old[p.id] = p; });
  db.all('Passengers').forEach(function (p) {
    var o = old[p.id];
    if (!o) { lost.passengers.push(p.fullName); return; }
    if (p.ticketNumber && o.ticketNumber !== p.ticketNumber) lost.tickets.push(p.fullName + ' ' + p.ticketNumber);
    if (['fullName', 'airport', 'outboundDate', 'returnDate', 'groupId', 'handling', 'internalNotes', 'nameVerified'].some(function (f) { return o[f] !== p[f]; })) lost.changed++;
  });
  var bk = {}, gr = {};
  b.rows.Bookings.forEach(function (x) { bk[x.id] = x; }); b.rows.TravelGroups.forEach(function (x) { gr[x.id] = x; });
  db.all('Bookings').forEach(function (x) { if (x.pnr && (!bk[x.id] || bk[x.id].pnr !== x.pnr)) lost.pnrs.push(x.pnr); });
  db.all('TravelGroups').forEach(function (g) { if (g.agentId && (!gr[g.id] || gr[g.id].agentId !== g.agentId)) lost.agents++; });
  return { id: id, name: b.entry.name, ts: b.entry.ts, by: b.entry.by, rev: db.baseRev, fromVersion: b.version, now: count, backup: back, lost: lost };
}

/**
 * Puts the records of a backup back as one ordinary, journaled change: either all of it happens or none of it.
 * A copy of the current state is made first. Record versions go up, so no open screen can overwrite restored data.
 */
function restoreBackup_(user, d, opId) {
  if (d.confirmText !== 'RESTORE') throw err_('INVALID', 'Type RESTORE to confirm.');
  ensureClean_(10000);
  var done = opId && findOperation_(opId);
  if (done) return { baseRev: -1, rev: done.rev, changes: {}, reload: true, duplicate: true, result: done.result };
  var before = restorePreview_(newDb_(user), d.id);
  if (Number(d.rev) !== before.rev) throw err_('STALE_PREVIEW', 'The data changed after the preview. Look at the new preview before you restore.');
  var safety = copyDatabase_(user, 'BEFORE_RESTORE', 'Automatic copy before restoring ' + before.name);
  var out = withDb_(user, { action: 'restore', opId: opId }, function (db) {
    if (db.baseRev !== before.rev) throw err_('STALE_PREVIEW', 'The data changed after the preview. Look at the new preview before you restore.');
    var b = readBackup_(db, d.id);
    db.insert('Backups', safety);
    RESTORE_TABLES.forEach(function (n) {
      var keep = {};
      b.rows[n].forEach(function (r) {
        keep[r.id] = 1;
        var cur = db.find(n, r.id), f = {};
        if (!cur) { var made = db.insert(n, r); made.version = Number(r.version || 0) + 1; return; }
        SCHEMA[n].forEach(function (c) { if (['id', 'version', 'rev', 'updatedAt', 'updatedBy'].indexOf(c[0]) < 0) f[c[0]] = r[c[0]] === undefined ? '' : r[c[0]]; });
        db.update(n, cur, f);
      });
      db.all(n).slice().forEach(function (r) { if (!keep[r.id]) db.remove(n, r); });
    });
    db.reload = true;
    db.log({ entity: 'System', entityId: d.id, action: 'BACKUP_RESTORED', next: b.entry.name, note: 'Copy of the state before: ' + safety.name });
    return { reload: true, safety: safety.name };
  });
  out.changes = {}; // every screen reloads anyway
  out.result.check = integrityReport_(newDb_(user));
  return out;
}

/* ---------- moving from version 1 ---------- */

var HANDLING_V1 = { UNASSIGNED: 'UNASSIGNED', ASSIGNED: 'ASSIGNED', IN_PROGRESS: 'IN_PROGRESS', AWAITING_INFO: 'AWAITING_INFO', BOOKED: 'IN_PROGRESS', AWAITING_TICKETING: 'IN_PROGRESS', COMPLETED: 'HANDLED', ISSUE: 'PROBLEM' };

/**
 * Turns version 1 records into version 2 records, in memory. The single status of version 1 becomes the handling status.
 * The ticketing status is never copied: it is calculated from PNRs and ticket numbers, so groups that version 1 marked
 * "completed" without tickets show their true state. Returns what was found.
 */
function upgradeRows_(rows, old) {
  var groups = {}, found = { falselyCompleted: 0, ownWithoutNote: 0 };
  rows.TravelGroups.forEach(function (g) {
    var s = String(old('TravelGroups', g).status || 'UNASSIGNED'), h = HANDLING_V1[s] || 'UNASSIGNED';
    g.handling = !g.agentId ? 'UNASSIGNED' : h === 'UNASSIGNED' ? 'ASSIGNED' : h;
    g.ticketing = 'NOT_BOOKED';
    groups[g.id] = { g: g, status: s };
  });
  rows.Bookings.forEach(function (b) { if (b.status === 'CONFIRMED' && groups[b.groupId] && groups[b.groupId].status === 'AWAITING_TICKETING') b.status = 'TICKETING'; });
  rows.Passengers.forEach(function (p) {
    var o = old('Passengers', p), s = String(o.status || ''), own = String(o.statusOwn).toUpperCase() === 'TRUE' && (s === 'ISSUE' || s === 'AWAITING_INFO'), group = groups[p.groupId];
    p.handling = own ? HANDLING_V1[s] : group ? group.g.handling : 'UNASSIGNED';
    p.handlingOwn = own && !!group && p.handling !== group.g.handling;
    if (p.ticketNumber && p.ticketSource !== 'OWN') p.ticketSource = 'AGENCY';
    if (p.ticketSource === 'OWN' && !p.ownTicketNote) { p.ownTicketNote = p.note ? 'From the passenger note: ' + p.note : 'Marked in version 1 without a note. Ask the passenger for the details.'; found.ownWithoutNote++; }
    if (s === 'COMPLETED' && !p.ticketNumber && p.ticketSource !== 'OWN') { found.falselyCompleted++; p.ticketedAt = ''; }
    p.ticketing = 'NOT_BOOKED';
  });
  return found;
}

/** Runs once, as one journaled change. The version number of the database rises in the same step. */
function migrateDatabase_(user) {
  var before = {}, props = PropertiesService.getScriptProperties(), found;
  var out = withDb_(Object.assign({}, user, { system: true }), { action: 'migrate', migrating: true }, function (db) {
    ['Passengers', 'TravelGroups', 'Bookings', 'FlightSegments', 'DataIssues', 'ImportHistory'].forEach(function (n) { before[n] = db.all(n).length; });
    var rows = {}, fresh = function (r) { return JSON.parse(JSON.stringify(r)); }, at = {};
    ['TravelGroups', 'Bookings', 'Passengers'].forEach(function (n) { rows[n] = db.all(n).map(function (r) { var c = fresh(r); at[r.id] = r; return c; }); });
    found = upgradeRows_(rows, function (n, r) { return oldColumns_(db.tables[n], at[r.id]); });
    ['TravelGroups', 'Bookings', 'Passengers'].forEach(function (n) {
      rows[n].forEach(function (r) { var f = {}; ['handling', 'handlingOwn', 'ticketing', 'status', 'ticketSource', 'ownTicketNote', 'ticketedAt'].forEach(function (k) { if (r[k] !== undefined) f[k] = r[k]; }); db.update(n, at[r.id], f); });
    });
    db.all('Agents').forEach(function (a) {
      var o = oldColumns_(db.tables.Agents, a);
      if (!props.getProperty('PREFS_' + a.id)) props.setProperty('PREFS_' + a.id, JSON.stringify({ lang: o.lang === 'he' ? 'he' : 'en', theme: o.theme === 'dark' ? 'dark' : 'light' }));
    });
    var list = [], old = db.find('Settings', 'BACKUPS');
    try { list = JSON.parse(old && old.value || '[]'); } catch (e) { list = []; }
    list.forEach(function (b) { if (!db.find('Backups', b.id)) db.insert('Backups', { id: b.id, name: b.name, ts: b.ts, by: b.by, kind: 'MANUAL', reason: b.reason, state: 'OK' }); });
    if (old) db.update('Settings', old, { value: '[]', description: 'Not used since version 2. Backups have their own worksheet.' });
    db.props = { SCHEMA_VERSION: String(SCHEMA_VERSION) };
    db.reload = true;
    db.log({ entity: 'System', action: 'MIGRATED', prev: '1', next: String(SCHEMA_VERSION), note: found.falselyCompleted + ' passengers were marked completed without a ticket' });
    Object.keys(before).forEach(function (n) { if (db.all(n).length !== before[n]) throw err_('INTEGRITY', 'The number of records in ' + n + ' changed. The update was stopped and nothing was saved.'); });
    return { counts: before, found: found };
  });
  return out.result;
}
function oldColumns_(t, row) { var o = {}; t.headers.forEach(function (h, i) { o[h] = row._raw ? row._raw[i] : ''; }); return o; }

/* ---------- daily routine ---------- */

/**
 * Runs once a day when "Daily backup" is switched on in Settings (an administrator switches it on, and Google runs it
 * under that administrator's account). The number of the trigger proves that the call comes from Google and not from a browser.
 */
function dailyRoutine(e) {
  var props = PropertiesService.getScriptProperties(), expected = props.getProperty('DAILY_TRIGGER'), user;
  if (e && expected && String(e.triggerUid) === expected) user = { id: 'SYSTEM', name: 'Daily routine', email: '', role: 'ADMIN', active: true, system: true };
  else user = requireAdmin_();
  newDay_(user);
  createBackup_(user, 'DAILY', 'Daily backup');
  tidy_();
}

/** Deadlines come closer without anybody touching the data, so the to-do list is refreshed on the first visit of each day. */
function newDay_(user) {
  var props = PropertiesService.getScriptProperties(), day = today_();
  if (props.getProperty('LAST_DAY') === day) return;
  withDb_(Object.assign({}, user, { system: true }), { action: 'new day' }, function (db) { db.refresh = true; });
  props.setProperty('LAST_DAY', day);
}

function setDaily_(on) {
  var props = PropertiesService.getScriptProperties();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'dailyRoutine') ScriptApp.deleteTrigger(t); });
  props.deleteProperty('DAILY_TRIGGER');
  if (on) props.setProperty('DAILY_TRIGGER', String(ScriptApp.newTrigger('dailyRoutine').timeBased().everyDays(1).atHour(3).inTimezone('Asia/Jerusalem').create().getUniqueId()));
}

/** Short memories do not need to grow for ever: old operation numbers and notices that were read two months ago. */
function tidy_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return;
  try {
    var ss = getSpreadsheet_(); recover_(ss);
    var ops = ss.getSheetByName('Operations'), extra = ops.getLastRow() - 1 - 1000;
    if (extra > 200) ops.deleteRows(2, extra);
    var nt = ss.getSheetByName('Notifications'), n = nt.getLastRow() - 1, limit = addDays_(today_(), -60), old = 0;
    if (n > 300) {
      var v = nt.getRange(1, 1, n + 1, nt.getLastColumn()).getValues(), ts = v[0].indexOf('ts');
      while (old < n - 300 && String(v[old + 1][ts]).slice(0, 10) < limit) old++;
      if (old) nt.deleteRows(2, old);
    }
  } finally { lock.releaseLock(); }
}

/* ---------- checks ---------- */

/** Reads the whole database and lists everything that does not add up. It never changes anything. */
function integrityReport_(db) {
  var out = [], add = function (code, id, text) { out.push({ code: code, id: id || '', text: text }); }, numbers = {}, pnrs = {}, on = {};
  ['Passengers', 'TravelGroups', 'Bookings', 'FlightSegments', 'Tasks', 'DataIssues', 'Agents', 'Notifications'].forEach(function (n) {
    var seen = {};
    db.all(n).forEach(function (r) { if (seen[r.id]) add('DOUBLE_ID', r.id, n + ': the same record number appears twice'); seen[r.id] = 1; });
  });
  db.all('Passengers').forEach(function (p) {
    var g = db.find('TravelGroups', p.groupId), b = db.find('Bookings', p.bookingId);
    if (!g) add('NO_GROUP', p.id, 'Passenger without a travel group');
    else if (g.archived && !p.archived) add('CLOSED_GROUP', p.id, 'Passenger in a closed travel group');
    if (p.bookingId && (!b || b.groupId !== p.groupId)) add('WRONG_BOOKING', p.id, 'Passenger on a booking of another group');
    if (p.bookingId) on[p.bookingId] = 1;
    if (p.ticketNumber) {
      if (!/^\d{13}$/.test(p.ticketNumber)) add('BAD_TICKET', p.id, 'Ticket number without 13 digits');
      if (numbers[p.ticketNumber]) add('DOUBLE_TICKET', p.id, 'Same ticket number as ' + numbers[p.ticketNumber]);
      if (p.ticketSource !== 'OWN' && bookingProblem_(db, p)) add('TICKET_NO_PNR', p.id, 'Ticket number without a valid PNR of the same travel group');
      numbers[p.ticketNumber] = p.id;
    }
    if (p.ticketing !== ticketingOf_(db, p)) add('TICKETING', p.id, 'Ticketing status does not match the ticket');
    if (HANDLING.indexOf(p.handling) < 0) add('STATUS', p.id, 'Unknown handling status');
  });
  db.all('TravelGroups').forEach(function (g) {
    if (g.agentId && !db.find('Agents', g.agentId)) add('NO_AGENT', g.id, 'Unknown agent');
    if (g.agentId && !g.archived && !activeAgent_(db, g.agentId)) add('INACTIVE_AGENT', g.id, 'The agent of this group is not active any more');
    if (HANDLING.indexOf(g.handling) < 0) add('STATUS', g.id, 'Unknown handling status');
  });
  db.all('Bookings').forEach(function (b) {
    if (!db.find('TravelGroups', b.groupId)) add('NO_GROUP', b.id, 'Booking without a travel group');
    if (LIVE_BOOKING.indexOf(b.status) < 0) return;
    if (!/^[A-Z0-9]{6}$/.test(b.pnr)) add('NO_PNR', b.id, 'Confirmed booking without a PNR');
    if (pnrs[b.pnr]) add('DOUBLE_PNR', b.id, 'Same PNR as ' + pnrs[b.pnr]);
    if (!on[b.id]) add('EMPTY_PNR', b.id, 'PNR without passengers');
    pnrs[b.pnr] = b.id;
  });
  db.all('FlightSegments').forEach(function (f) { if (!db.find('Bookings', f.bookingId)) add('NO_BOOKING', f.id, 'Flight without a booking'); });
  var log = verifyLog_();
  if (log.broken) add('LOG', log.broken, 'The activity log was edited or shortened by hand near this entry');
  return { ts: new Date().toISOString(), ok: !out.length, problems: out.slice(0, 200), total: out.length, logEntries: log.checked, counts: { Passengers: db.all('Passengers').length, TravelGroups: db.all('TravelGroups').length, Bookings: db.all('Bookings').length } };
}

/** Recalculates the fingerprint of every log entry. Entries from version 1 have none and are skipped. */
function verifyLog_() {
  var sheet = getSpreadsheet_().getSheetByName('ActivityLog'), v = sheet.getDataRange().getValues(), rows = logObjects_(v[0].map(String), v.slice(1)), head = '', n = 0, started = false;
  for (var i = 0; i < rows.length; i++) {
    if (!rows[i].check && !started) continue;
    started = true; n++;
    if (rows[i].check !== logCheck_(head, rows[i])) return { checked: n, broken: rows[i].id };
    head = rows[i].check;
  }
  return { checked: n, broken: head !== (PropertiesService.getScriptProperties().getProperty('LOG_HEAD') || '') ? (rows.length ? rows[rows.length - 1].id : 'LOG') : '' };
}

/** The list on Settings > Installation check. Each line is OK, WARN or FAIL, with a plain explanation. */
function systemCheck_(user) {
  var out = [], add = function (key, state, value) { out.push({ key: key, state: state, value: String(value === undefined ? '' : value) }); };
  var ss = getSpreadsheet_(), props = PropertiesService.getScriptProperties(), db = newDb_(user), bad = [];
  Object.keys(SCHEMA).forEach(function (n) {
    var s = ss.getSheetByName(n), h = s ? s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0].map(String) : [];
    SCHEMA[n].forEach(function (c) { if (h.indexOf(c[0]) < 0) bad.push(n + '.' + c[0]); });
  });
  add('TABLES', bad.length ? 'FAIL' : 'OK', bad.length ? bad.slice(0, 8).join(', ') : Object.keys(SCHEMA).length);
  add('VERSION', Number(props.getProperty('SCHEMA_VERSION')) === SCHEMA_VERSION ? 'OK' : 'FAIL', APP_VERSION + ' / ' + props.getProperty('SCHEMA_VERSION'));
  add('PENDING', props.getProperty('PENDING_OP') ? 'FAIL' : 'OK');
  var mode = runMode_(), people = db.all('Agents').filter(function (a) { return a.active && a.email; }), emails = people.map(function (a) { return a.email.toLowerCase(); });
  add('IDENTITY', 'OK', user.email);
  add('MODE', mode === 'OWNER' ? 'OK' : 'WARN', mode);
  add('AGENTS', people.length >= 2 ? 'OK' : 'WARN', people.map(function (a) { return a.name; }).join(', '));
  var extra = [];
  try { extra = ss.getEditors().concat(ss.getViewers()).map(function (u) { return u.getEmail().toLowerCase(); }).filter(function (m, i, all) { return m && all.indexOf(m) === i && emails.indexOf(m) < 0; }); add('SHARING', extra.length ? 'FAIL' : 'OK', extra.join(', ')); }
  catch (e) { add('SHARING', 'WARN', ''); }
  var open = Object.keys(SCHEMA).filter(function (n) { var s = ss.getSheetByName(n); return s && !s.getProtections(SpreadsheetApp.ProtectionType.SHEET).length; });
  add('PROTECTION', open.length ? 'WARN' : 'OK', open.join(', '));
  var last = db.all('Backups').filter(function (b) { return b.state === 'OK'; }).map(function (b) { return b.ts; }).sort().pop() || '';
  add('BACKUP', last && last.slice(0, 10) >= addDays_(today_(), -7) ? 'OK' : 'WARN', last);
  add('DAILY', props.getProperty('DAILY_TRIGGER') ? 'OK' : 'WARN');
  add('EMAIL', 'OK', setting_(db, 'EMAIL_NOTIFICATIONS', 'OFF'));
  var check = integrityReport_(db);
  add('DATA', check.ok ? 'OK' : 'WARN', check.total);
  return { checks: out, integrity: check };
}

/* ===== Operations.gs ===== */
/**
 * Operations.gs - the rules of the flight desk: names, travel groups, ownership, handling, bookings, tickets, notices.
 * Functions here change records only through db.update / db.insert, so every change is versioned and logged.
 *
 * Two statuses that never mix:
 *   handling   what the agent has done. Set by the agent who owns the group.
 *   ticketing  what the airline has issued. Nobody can set it. settleTicketing_() calculates it from PNRs and ticket numbers.
 */
var HANDLING = ['UNASSIGNED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_INFO', 'AWAITING_APPROVAL', 'HANDLED', 'PROBLEM'];
var TICKETING = ['NOT_BOOKED', 'PARTIALLY_BOOKED', 'BOOKED', 'AWAITING_TICKETING', 'PARTIALLY_TICKETED', 'FULLY_TICKETED', 'INDEPENDENT'];
var PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
var VISA_STATUSES = ['', 'APPLIED', 'APPROVED', 'REFUSED'];
var CABINS = ['', 'ECONOMY', 'PREMIUM', 'BUSINESS', 'FIRST'];
var LIVE_BOOKING = ['CONFIRMED', 'TICKETING', 'TICKETED'];
/** Details that belong to a PNR. They are emptied when a passenger leaves it. */
var FARE_FIELDS = ['ticketPrice', 'serviceFee', 'bookingClass', 'cabin', 'fareBasis', 'baggage'];

/* ---------- ownership ---------- */

function activeAgent_(db, id) { var a = db.find('Agents', id); return a && a.active && a.email ? a : null; }

/**
 * Only the agent who owns a group works on it. The check runs on the server for every action.
 *   kind DATA  passenger details, names, data problems, plan, split, merge: also open while nobody owns the group
 *   kind WORK  handling status, bookings, tickets: the group must have an owner
 * An administrator may step in, but only with a reason, which goes to the activity log and to the owner.
 */
function mayWork_(db, g, kind) {
  if (db.user.system) return;
  var owner = g.agentId ? activeAgent_(db, g.agentId) : null;
  if (!owner) {
    if (kind === 'DATA') return;
    throw err_('NEEDS_OWNER', 'Assign the group to an agent first.', { groupId: g.id });
  }
  if (owner.id === db.user.id) return;
  if (db.override) { overrideOwner_(db, g, owner); return; }
  throw err_('NOT_OWNER', owner.name + ' is handling this group. Ask for a transfer first.', { groupId: g.id, ownerId: owner.id, owner: owner.name, mayOverride: db.user.role === 'ADMIN' });
}

function overrideOwner_(db, g, owner) {
  var reason = cleanText_(db.override.reason).slice(0, 300);
  if (db.user.role !== 'ADMIN') throw err_('DENIED', 'Only an administrator can do this.');
  if (reason.length < 3) throw err_('INVALID', 'Enter a reason.');
  db.overridden = db.overridden || {};
  if (db.overridden[g.id]) return;
  db.overridden[g.id] = 1;
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'ADMIN_OVERRIDE', prev: owner.name, next: db.action, note: reason });
  notify_(db, owner.id, 'OVERRIDE', { groupId: g.id, text: reason });
}

/* ---------- notices ---------- */

/** One notice per event and group in one change; repeated events raise the counter instead of adding lines. */
function notify_(db, toAgentId, type, o) {
  o = o || {};
  if (!toAgentId || (toAgentId === db.user.id && !o.self) || !activeAgent_(db, toAgentId)) return;
  var key = o.key || '', same = db.notified.filter(function (n) { return n.toAgentId === toAgentId && n.type === type && n.groupId === (o.groupId || ''); })[0];
  if (same && !key) { same.count = Number(same.count || 1) + 1; return; }
  if (key && db.all('Notifications').some(function (n) { return n.key === key && n.toAgentId === toAgentId; })) return;
  db.notified.push(db.insert('Notifications', { ts: db.now, toAgentId: toAgentId, type: type, groupId: o.groupId || '', fromName: db.user.name, text: String(o.text || '').slice(0, 300), count: 1, key: key }));
}

function notificationsRead_(db, d) {
  db.all('Notifications').forEach(function (n) {
    if (n.toAgentId !== db.user.id) return;
    if (d.all ? !n.readAt : (d.ids || []).indexOf(n.id) >= 0) db.update('Notifications', n, { readAt: d.unread ? '' : db.now });
  });
}

/* ---------- names for Amadeus ---------- */

/** Letters as they appear in the machine-readable zone of a passport (ICAO 9303), then A-Z only. */
function latin_(s) {
  var map = { 'Ä': 'AE', 'Ö': 'OE', 'Ü': 'UE', 'ß': 'SS', 'ẞ': 'SS', 'Æ': 'AE', 'Ø': 'OE', 'Å': 'AA', 'Œ': 'OE', 'Þ': 'TH', 'Ð': 'D', 'Đ': 'D', 'Ł': 'L', 'İ': 'I', 'I': 'I', 'Ñ': 'N' };
  return String(s || '').normalize('NFC').toUpperCase().replace(/[^A-Z]/g, function (ch) { return map[ch] !== undefined ? map[ch] : ch; })
    .normalize('NFD').replace(/[^A-Z]/g, '');
}

var CJK_SURNAMES = (' CHAN CHANG CHAO CHAW CHEN CHENG CHEONG CHEUNG CHEW CHIA CHIANG CHIN CHIU CHO CHOI CHONG CHOU CHOW CHU CHUA CHUNG FOO FUNG GAN GOH HA HAN HO HONG HSIEH HSU HU HUANG HUI JUNG ' +
  'KIM KO KOH KONG KWOK LAI LAM LAU LAW LEE LEONG LEUNG LI LIAO LIM LIN LIU LO LOW LU LUI MA MAK NG ONG PARK PENG PING QUEK SEAH SHEN SIM SO SOH SON SONG SU SUN TAN TANG TAY TEO TOH TSAI TSANG TU WANG WONG WOO WU ' +
  'YAN YANG YAP YAU YEO YEUNG YING YIP YOU YU YUEN ').split(' ').filter(Boolean);
var PARTICLES = ['DE', 'DA', 'DO', 'DOS', 'DAS', 'DEL', 'DELLA', 'DI', 'DU', 'LA', 'LAS', 'LOS', 'VAN', 'VON', 'DER', 'DEN', 'TEN', 'TER', 'BIN', 'BINTI', 'AL', 'EL', 'ST', 'SAN', 'SANTA'];

/**
 * A suggestion only. The workbook mixes naming conventions, so every name stays "unverified" until an agent
 * compares it with the passport. confidence: good / check / ambiguous.
 */
function inferName_(fullName, iso) {
  var words = cleanText_(fullName).split(' ').filter(Boolean), n = words.length;
  var pack = function (last, given, confidence, rule) {
    return { last: last.join(' '), first: given[0] || '', middle: given.slice(1).join(' '), confidence: confidence, rule: rule };
  };
  if (n < 2) return pack(words, [], 'ambiguous', 'SINGLE_WORD');
  var isCaps = function (w) { var l = w.replace(/[^\p{L}]/gu, ''); return l.length > 1 && l === l.toUpperCase(); };
  var caps = words.filter(isCaps);
  if (caps.length && caps.length < n && !isCaps(words[0])) {
    var from = words.findIndex(isCaps);
    if (words.slice(from).every(isCaps)) return pack(words.slice(from), words.slice(0, from), 'good', 'CAPITALS');
  }
  if (iso === 'VN') return pack([words[0]], words.slice(1), 'check', 'VIETNAMESE');
  if (['TW', 'HK', 'SG', 'KR', 'CN', 'MO', 'MY'].indexOf(iso) >= 0) {
    var family = function (w) { return CJK_SURNAMES.indexOf(latin_(w)) >= 0; }, lastIs = family(words[n - 1]), firstIs = family(words[0]);
    if (n === 2) return pack([words[1]], [words[0]], lastIs ? 'good' : 'check', 'FAMILY_LAST');
    if (firstIs && !lastIs) return pack([words[0]], words.slice(1), 'check', 'FAMILY_FIRST');
    if (n > 3 && !firstIs && family(words[1])) return pack([words[1]], [words[0]].concat(words.slice(2)), 'ambiguous', 'FAMILY_SECOND');
    if (lastIs && !firstIs && !(n > 3)) return pack([words[n - 1]], words.slice(0, -1), 'check', 'FAMILY_LAST');
    return pack([words[n - 1]], words.slice(0, -1), 'ambiguous', 'FAMILY_POSITION');
  }
  // "van der Walt" and "de Oliveira" stay in one piece.
  var units = [], hold = [];
  words.forEach(function (w, i) {
    if (i > 0 && i < n - 1 && PARTICLES.indexOf(latin_(w)) >= 0) { hold.push(w); return; }
    units.push(hold.concat(w).join(' ')); hold = [];
  });
  var u = units.length, spanish = ['MX', 'HN', 'BO', 'PE', 'CO', 'EC', 'GT', 'SV', 'NI', 'CR', 'PA', 'DO', 'CU', 'VE', 'PY', 'CL', 'ES'].indexOf(iso) >= 0;
  if (spanish && u >= 4) return pack(units.slice(-2), units.slice(0, -2), 'check', 'TWO_SURNAMES');
  if (spanish && u === 3) return pack(units.slice(-2), units.slice(0, -2), 'ambiguous', 'TWO_SURNAMES');
  if (iso === 'BR' && u >= 4) return pack(units.slice(-2), units.slice(0, -2), 'ambiguous', 'TWO_SURNAMES');
  if (iso === 'CI') return pack(units.slice(-1), units.slice(0, -1), 'ambiguous', 'FAMILY_POSITION');
  return pack(units.slice(-1), units.slice(0, -1), u === 2 ? 'good' : u === 3 ? 'check' : 'ambiguous', units[u - 1].indexOf(' ') > 0 ? 'PARTICLE' : 'LAST_WORD');
}

/* ---------- travel groups ---------- */

/** True when the airport lies in another country than the passenger and no agent has confirmed that yet. */
function airportUnclear_(p) {
  var iso = countryCode_(p.country), a = AIRPORTS[p.airport];
  return !!(a && iso && a[1] !== iso && !p.airportConfirmed);
}

/** Airport + outbound date + return date. Anything incomplete or contradictory is set aside, never confirmed. */
function travelKey_(p) {
  if (airportUnclear_(p)) return { type: 'PENDING', key: 'PENDING|AIRPORT UNCLEAR ' + p.country };
  if (p.airport && p.outboundDate && p.returnDate && p.returnDate >= p.outboundDate) {
    return { type: 'CONFIRMED', key: [p.airport, p.outboundDate, p.returnDate].join('|') };
  }
  return { type: 'PENDING', key: 'PENDING|' + (p.airport || 'NO AIRPORT ' + p.country) };
}

function activePax_(db, groupId) {
  return db.all('Passengers').filter(function (p) { return p.groupId === groupId && !p.archived; });
}

function regroup_(db, p, quiet) {
  var want = travelKey_(p), current = p.groupId ? db.find('TravelGroups', p.groupId) : null;
  if (current && !current.archived && current.groupKey === want.key) return current;
  var g = db.all('TravelGroups').filter(function (x) { return x.groupKey === want.key && x.origin === 'AUTO' && !x.mergedInto; })[0];
  if (g && g.archived) db.update('TravelGroups', g, { archived: false }, { action: 'GROUP_REOPENED' });
  if (!g) {
    var ok = want.type === 'CONFIRMED', known = p.airport && !airportUnclear_(p), owner = current ? current.agentId : '';
    // A passenger whose details were completed stays with the agent who was already handling them.
    g = db.insert('TravelGroups', { type: want.type, airport: known ? p.airport : '', country: known ? '' : p.country, agentId: owner, outboundDate: ok ? p.outboundDate : '', returnDate: ok ? p.returnDate : '',
      groupKey: want.key, origin: 'AUTO', handling: owner ? 'ASSIGNED' : 'UNASSIGNED', ticketing: 'NOT_BOOKED', priority: current ? current.priority : 'NORMAL' });
    if (!quiet) db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'GROUP_CREATED', next: groupTitle_(g) });
  }
  joinGroup_(db, p, g, quiet ? null : 'GROUP_MOVED');
  notify_(db, g.agentId, 'NEW_PASSENGER', { groupId: g.id });
  if (current) archiveIfEmpty_(db, current);
  return g;
}

function groupTitle_(g) { return (g.airport || g.country || '?') + ' ' + (g.outboundDate ? g.outboundDate + ' / ' + g.returnDate : 'set aside'); }

function joinGroup_(db, p, g, action) {
  // A newcomer in a group that is already handled still needs work. The group keeps its status; the passenger gets an open one.
  var before = p.groupId, late = g.handling === 'HANDLED' && before !== g.id;
  db.update('Passengers', p, { groupId: g.id, handling: late ? 'ASSIGNED' : g.handling, handlingOwn: late });
  if (action) db.log({ entity: 'Passengers', entityId: p.id, groupId: g.id, action: action, field: 'groupId', prev: before, next: g.id });
}

function archiveIfEmpty_(db, g) {
  if (activePax_(db, g.id).length || g.archived) return;
  if (db.all('Bookings').some(function (b) { return b.groupId === g.id && LIVE_BOOKING.indexOf(b.status) >= 0; })) return;
  db.update('TravelGroups', g, { archived: true }, { action: 'GROUP_CLOSED', note: 'No passengers left' });
}

/** Used by manual edits, issue resolution and re-imports alike, so grouping always follows the data. */
function changePassenger_(db, p, fields, log) {
  var keyBefore = travelKey_(p).key, group = db.find('TravelGroups', p.groupId);
  // An airport typed or accepted by an agent is a decision; one that comes from a file is not.
  if (fields.airport !== undefined && fields.airportConfirmed === undefined) fields.airportConfirmed = log.action !== 'IMPORT_UPDATE' && !!fields.airport;
  if (fields.country !== undefined && fields.country !== p.country) {
    var iso = countryCode_(fields.country);
    if (iso) { fields.country = COUNTRIES[iso][0]; fields.region = COUNTRIES[iso][1]; }
  }
  if (fields.fullName !== undefined && nameKey_(fields.fullName) !== nameKey_(p.fullName) && p.nameVerified && fields.nameVerified === undefined) {
    fields.nameVerified = false; fields.nameVerifiedBy = ''; fields.nameVerifiedAt = '';
  }
  if (!db.update('Passengers', p, fields, { entity: 'Passengers', action: log.action || 'UPDATE', note: log.note, groupId: p.groupId, skip: ['airportConfirmed', 'region'] })) return false;
  if (group) notify_(db, group.agentId, 'PASSENGER_CHANGED', { groupId: group.id });
  // A passenger who is already booked or ticketed is never moved automatically; the Data Quality Center raises it instead.
  if (travelKey_(p).key !== keyBefore && !p.bookingId && !p.ticketNumber && p.ticketSource !== 'OWN' && !p.archived) regroup_(db, p, false);
  return true;
}

var DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function cleanPassengerFields_(input, creating) {
  var allowed = ['no', 'fullName', 'country', 'airport', 'outboundDate', 'outboundTime', 'returnDate', 'returnTime', 'visa', 'visaStatus', 'passportExpiry', 'note', 'internalNotes', 'seatRequest', 'mealRequest', 'accessibility'], out = {};
  input = input || {};
  allowed.forEach(function (f) { if (input[f] !== undefined) out[f] = typeof input[f] === 'string' ? cleanText_(input[f]).slice(0, 3000) : input[f]; });
  if (out.airport !== undefined) {
    out.airport = String(out.airport).toUpperCase();
    if (out.airport && !/^[A-Z]{3}$/.test(out.airport)) throw err_('INVALID', 'An airport code has three letters.');
  }
  ['outboundDate', 'returnDate', 'passportExpiry'].forEach(function (f) {
    if (out[f] && (!DATE_RE.test(out[f]) || iso_.apply(null, out[f].split('-')) !== out[f])) throw err_('INVALID', 'This is not a valid date: ' + out[f]);
  });
  ['outboundTime', 'returnTime'].forEach(function (f) { if (out[f] && !TIME_RE.test(out[f])) throw err_('INVALID', 'This is not a valid time: ' + out[f]); });
  if (out.visa !== undefined && ['', 'Y', 'N'].indexOf(out.visa) < 0) throw err_('INVALID', 'Visa must be Y, N or empty.');
  if (out.visaStatus !== undefined && VISA_STATUSES.indexOf(out.visaStatus) < 0) throw err_('INVALID', 'Unknown visa status.');
  if (creating || out.fullName !== undefined) if (!out.fullName) throw err_('INVALID', 'Enter the passenger name.');
  if (creating || out.country !== undefined) if (!countryCode_(out.country)) throw err_('INVALID', 'Choose a country.');
  return out;
}

/** Reads a passenger, checks the version and that the user may work on the passenger's group. */
function ownPassenger_(db, it, kind) {
  var p = db.get('Passengers', it.id);
  checkVersion_(p, it.version, 'Passengers');
  mayWork_(db, db.get('TravelGroups', p.groupId), kind);
  return p;
}
function ownGroup_(db, d, kind) {
  var g = db.get('TravelGroups', d.id);
  if (g.archived) throw err_('INVALID', 'This group is closed.');
  mayWork_(db, g, kind);
  checkVersion_(g, d.version, 'TravelGroups');
  return g;
}
function ownBooking_(db, d) {
  var b = db.get('Bookings', d.id);
  mayWork_(db, db.get('TravelGroups', b.groupId), 'WORK');
  checkVersion_(b, d.version, 'Bookings');
  return b;
}

function passengerUpdate_(db, d) {
  // One passenger, or several who get the same values (for example, the dates of a whole country).
  var list = (d.items || [{ id: d.id, version: d.version }]).map(function (it) { return ownPassenger_(db, it, 'DATA'); });
  list.forEach(function (p) { changePassenger_(db, p, cleanPassengerFields_(d.fields), { note: d.reason }); });
}

/** Allocates several passengers to airports in one step, for a country whose workbook gives totals but no allocation. */
function passengerAirports_(db, d) {
  if (!(d.items || []).length) throw err_('INVALID', 'Choose at least one passenger.');
  d.items.map(function (it) { return { p: ownPassenger_(db, it, 'DATA'), f: cleanPassengerFields_({ airport: it.airport }) }; }).forEach(function (x) {
    if (!x.f.airport) throw err_('INVALID', 'Choose an airport for ' + x.p.fullName + '.');
    changePassenger_(db, x.p, x.f, { action: 'AIRPORT_ALLOCATED', note: d.reason });
  });
}

function passengerCreate_(db, d) {
  var f = cleanPassengerFields_(d.fields, true), iso = countryCode_(f.country);
  f.country = COUNTRIES[iso][0]; f.region = COUNTRIES[iso][1];
  if (f.no === undefined || f.no === '') f.no = db.all('Passengers').reduce(function (m, p) { return Math.max(m, Number(p.no) || 0); }, 0) + 1;
  f.sourceKey = nameKey_(f.fullName) + '|' + f.country;
  if (!d.allowDuplicate && db.all('Passengers').some(function (p) { return !p.archived && p.sourceKey === f.sourceKey; })) {
    throw err_('DUPLICATE', 'A passenger with this name and country already exists.');
  }
  f.airportConfirmed = !!f.airport;
  var n = inferName_(f.fullName, iso);
  f.lastName = n.last; f.firstName = n.first; f.middleNames = n.middle; f.nameConfidence = n.confidence; f.nameRule = n.rule;
  f.handling = 'UNASSIGNED'; f.ticketing = 'NOT_BOOKED'; f.source = { manual: true };
  var p = db.insert('Passengers', f);
  regroup_(db, p, true);
  db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'PASSENGER_ADDED', next: p.fullName });
  return { id: p.id };
}

function passengerArchive_(db, d) {
  var p = ownPassenger_(db, d, 'DATA');
  if (d.archive) {
    if (!cleanText_(d.reason)) throw err_('INVALID', 'Enter a reason.');
    if (p.bookingId || p.ticketNumber) throw err_('BOOKED', 'This passenger is on a booking. Take the passenger off the booking first.');
    var g = db.find('TravelGroups', p.groupId);
    db.update('Passengers', p, { archived: true, archivedReason: d.reason }, { action: 'PASSENGER_ARCHIVED', skip: ['archivedReason'], note: d.reason });
    if (g) archiveIfEmpty_(db, g);
  } else {
    var home = db.find('TravelGroups', p.groupId);
    if (home && home.archived && !home.mergedInto) db.update('TravelGroups', home, { archived: false }, { action: 'GROUP_REOPENED' });
    db.update('Passengers', p, { archived: false, archivedReason: '' }, { action: 'PASSENGER_RESTORED', skip: ['archivedReason'] });
    if (!home || home.archived) { p.groupId = ''; regroup_(db, p, false); }
  }
}

/** The review list of passengers who are no longer in the newest workbook. Nothing is ever deleted here. */
function passengerSource_(db, d) {
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'DATA');
    if (!p.sourceState) return;
    if (!cleanText_(d.note)) throw err_('INVALID', 'Write a note that explains why the passenger stays.');
    db.update('Passengers', p, { sourceState: 'KEPT', sourceNote: cleanText_(d.note).slice(0, 300) }, { action: 'KEPT_AFTER_REMOVAL', skip: ['sourceNote'], note: d.note });
  });
}

function namesSave_(db, d) {
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'DATA'), f = {}, clean = function (v) { return cleanText_(v).slice(0, 80); };
    ['lastName', 'firstName', 'middleNames', 'passportName'].forEach(function (k) { if (it[k] !== undefined) f[k] = clean(it[k]); });
    var changed = Object.keys(f).some(function (k) { return f[k] !== p[k]; });
    if (it.verified) {
      var last = f.lastName !== undefined ? f.lastName : p.lastName, first = f.firstName !== undefined ? f.firstName : p.firstName;
      if (!latin_(last) || !latin_(first)) throw err_('INVALID', 'Enter a last name and a first name before verifying.');
      f.nameVerified = true; f.nameVerifiedBy = db.user.name; f.nameVerifiedAt = db.now;
    } else if (it.verified === false || (changed && p.nameVerified)) { f.nameVerified = false; f.nameVerifiedBy = ''; f.nameVerifiedAt = ''; }
    db.update('Passengers', p, f, { entity: 'Passengers', action: f.nameVerified ? 'NAME_VERIFIED' : 'NAME_EDITED', skip: ['nameVerifiedBy', 'nameVerifiedAt'] });
  });
}

/* ---------- taking, transferring and releasing a group ---------- */

function groupAssign_(db, d) {
  var g = db.get('TravelGroups', d.id), agent = db.get('Agents', d.agentId), owner = g.agentId ? activeAgent_(db, g.agentId) : null;
  if (g.archived) throw err_('INVALID', 'This group is closed.');
  if (!activeAgent_(db, agent.id)) throw err_('INACTIVE', agent.name + ' has no active account, so a group cannot be assigned to this person.');
  checkVersion_(g, d.version, 'TravelGroups');
  if (g.agentId === agent.id) return;
  if (owner) {
    mayWork_(db, g, 'WORK');
    if (d.confirm !== true) throw err_('CONFIRM', 'Confirm the transfer from ' + owner.name + ' to ' + agent.name + '.', { groupId: g.id });
  }
  var prev = g.agentId ? db.get('Agents', g.agentId).name : '';
  db.update('TravelGroups', g, { agentId: agent.id, transferBy: '', transferAt: '', transferNote: '' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: prev ? 'TRANSFER' : 'ASSIGN', field: 'agentId', prev: prev, next: agent.name, note: d.note });
  notify_(db, agent.id, prev ? 'TRANSFERRED' : 'ASSIGNED', { groupId: g.id, text: d.note });
  if (g.handling === 'UNASSIGNED') applyHandling_(db, g, 'ASSIGNED');
}

function groupRelease_(db, d) {
  var g = ownGroup_(db, d, 'WORK');
  if (activePax_(db, g.id).some(function (p) { return p.bookingId || p.ticketNumber; })) {
    throw err_('BOOKED', 'This group has bookings or tickets, so it must have an owner. Transfer it instead of releasing it.');
  }
  var was = db.get('Agents', g.agentId);
  db.update('TravelGroups', g, { agentId: '', transferBy: '', transferAt: '', transferNote: '' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'RELEASE', field: 'agentId', prev: was.name, next: '', note: d.note });
  db.all('Agents').forEach(function (a) { if (a.id !== was.id) notify_(db, a.id, 'RELEASED', { groupId: g.id, text: d.note }); });
  activePax_(db, g.id).forEach(function (p) { db.update('Passengers', p, { handlingOwn: false }); });
  applyHandling_(db, g, 'UNASSIGNED');
}

/** "Please hand this group to me." The owner decides; nothing changes until then. */
function transferRequest_(db, d) {
  var g = db.get('TravelGroups', d.id), owner = g.agentId ? activeAgent_(db, g.agentId) : null;
  checkVersion_(g, d.version, 'TravelGroups');
  if (!owner) throw err_('INVALID', 'Nobody is handling this group. You can take it right away.');
  if (owner.id === db.user.id) throw err_('INVALID', 'You are already handling this group.');
  db.update('TravelGroups', g, { transferBy: db.user.id, transferAt: db.now, transferNote: cleanText_(d.note).slice(0, 300) });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'TRANSFER_REQUEST', prev: owner.name, next: db.user.name, note: d.note });
  notify_(db, owner.id, 'TRANSFER_REQUEST', { groupId: g.id, text: d.note });
}
function transferAnswer_(db, d) {
  var g = db.get('TravelGroups', d.id), by = g.transferBy;
  checkVersion_(g, d.version, 'TravelGroups');
  if (!by) throw err_('INVALID', 'There is no open transfer request for this group.');
  if (d.accept) return groupAssign_(db, { id: g.id, version: g.version, agentId: by, confirm: true, note: d.note });
  if (by !== db.user.id) mayWork_(db, g, 'WORK'); // the person who asked may withdraw the request
  db.update('TravelGroups', g, { transferBy: '', transferAt: '', transferNote: '' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'TRANSFER_DECLINED', next: db.get('Agents', by).name, note: d.note });
  notify_(db, by, 'TRANSFER_DECLINED', { groupId: g.id, text: d.note });
}

/* ---------- handling status ---------- */

/** Sets the handling status of a group and of the passengers who follow it. It says nothing about tickets. */
function applyHandling_(db, g, handling, note) {
  db.update('TravelGroups', g, { handling: handling }, { action: 'HANDLING', note: note });
  activePax_(db, g.id).forEach(function (p) {
    if (p.handlingOwn && handling !== 'UNASSIGNED') return;
    db.update('Passengers', p, { handling: handling, handlingOwn: false });
  });
}

function groupHandling_(db, d) {
  var g = ownGroup_(db, d, 'WORK'), next = d.handling, pax = activePax_(db, g.id);
  if (HANDLING.indexOf(next) < 0) throw err_('INVALID', 'Unknown status.');
  if (next === 'UNASSIGNED') throw err_('INVALID', 'Release the group instead.');
  if (next === 'HANDLED') {
    if (g.type === 'PENDING' && pax.some(function (p) { return p.ticketSource !== 'OWN'; })) throw err_('SET_ASIDE', 'These passengers are set aside because dates or an airport are missing. Complete the details first.');
    var open = pax.filter(function (p) { return p.handlingOwn && p.handling !== 'HANDLED'; });
    if (open.length && !d.includeAll) throw err_('PARTIAL', open.length + ' of ' + pax.length + ' passengers have their own open status.', { open: open.length, total: pax.length });
    open.forEach(function (p) { db.update('Passengers', p, { handlingOwn: false }); });
  }
  applyHandling_(db, g, next, d.note);
  if (next === 'PROBLEM') db.all('Agents').forEach(function (a) { notify_(db, a.id, 'URGENT', { groupId: g.id, text: d.note }); });
}

function passengerHandling_(db, d) {
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'WORK'), g = db.get('TravelGroups', p.groupId), follow = d.handling === 'FOLLOW', next = follow ? g.handling : d.handling;
    if (!follow && ['IN_PROGRESS', 'AWAITING_INFO', 'AWAITING_APPROVAL', 'HANDLED', 'PROBLEM'].indexOf(next) < 0) throw err_('INVALID', 'Unknown status.');
    db.update('Passengers', p, { handling: next, handlingOwn: next !== g.handling }, { action: 'PASSENGER_HANDLING', skip: ['handlingOwn'] });
  });
}

function groupUpdate_(db, d) {
  var g = ownGroup_(db, d, 'DATA'), f = {}, urgent = g.priority;
  ['label', 'nextAction', 'dueDate', 'specialRequests', 'notes', 'priority'].forEach(function (k) { if (d.fields && d.fields[k] !== undefined) f[k] = cleanText_(d.fields[k]).slice(0, 3000); });
  if (f.priority !== undefined && PRIORITIES.indexOf(f.priority) < 0) throw err_('INVALID', 'Unknown priority.');
  if (f.dueDate && !DATE_RE.test(f.dueDate)) throw err_('INVALID', 'This is not a valid date: ' + f.dueDate);
  db.update('TravelGroups', g, f, { action: 'GROUP_UPDATE' });
  if (f.priority === 'URGENT' && urgent !== 'URGENT') db.all('Agents').forEach(function (a) { notify_(db, a.id, 'URGENT', { groupId: g.id }); });
}

/** Comments are open to both agents, whoever owns the group. */
function groupComment_(db, d) {
  var g = db.get('TravelGroups', d.id), text = cleanText_(d.text).slice(0, 2000);
  if (!text) throw err_('INVALID', 'Write a comment first.');
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'COMMENT', next: text });
  db.all('Agents').forEach(function (a) { notify_(db, a.id, 'COMMENT', { groupId: g.id, text: text.slice(0, 160) }); });
}

function groupSplit_(db, d) {
  var g = ownGroup_(db, d, 'DATA'), ids = d.paxIds || [], reason = cleanText_(d.reason);
  if (!reason) throw err_('INVALID', 'Enter a reason.');
  var pax = activePax_(db, g.id), move = pax.filter(function (p) { return ids.indexOf(p.id) >= 0; });
  if (!move.length || move.length === pax.length) throw err_('INVALID', 'Choose some of the passengers, not all of them.');
  if (move.some(function (p) { return p.bookingId; })) throw err_('BOOKED', 'Some of these passengers are on a booking. Take them off the booking first.');
  var n = db.insert('TravelGroups', { type: g.type, airport: g.airport, country: g.country, outboundDate: g.outboundDate, returnDate: g.returnDate, groupKey: g.groupKey, label: cleanText_(d.label),
    origin: 'SPLIT', parentId: g.id, reason: reason, agentId: g.agentId, handling: g.agentId ? 'ASSIGNED' : 'UNASSIGNED', ticketing: 'NOT_BOOKED', priority: g.priority });
  move.forEach(function (p) { joinGroup_(db, p, n, 'GROUP_MOVED'); });
  db.update('TravelGroups', g, { reason: g.reason || 'Split' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'SPLIT', prev: String(pax.length), next: n.id + ' (' + move.length + ')', note: reason });
  db.log({ entity: 'TravelGroups', entityId: n.id, groupId: n.id, action: 'SPLIT', prev: g.id, next: String(move.length), note: reason });
  return { id: n.id };
}

function groupMerge_(db, d) {
  var target = ownGroup_(db, d, 'DATA'), reason = cleanText_(d.reason);
  if (!reason) throw err_('INVALID', 'Enter a reason.');
  if (!(d.sources || []).length) throw err_('INVALID', 'Choose another group to merge.');
  d.sources.forEach(function (s) {
    var g = ownGroup_(db, s, 'DATA');
    if (g.id === target.id) throw err_('INVALID', 'Choose another group to merge.');
    if (g.type !== target.type) throw err_('SET_ASIDE', 'Passengers who are set aside cannot be merged into a confirmed group. Complete their details and they move by themselves.');
    var pax = activePax_(db, g.id);
    pax.forEach(function (p) { joinGroup_(db, p, target, 'GROUP_MOVED'); });
    db.all('Passengers').forEach(function (p) { if (p.groupId === g.id) db.update('Passengers', p, { groupId: target.id }); }); // archived passengers follow, so they can be restored
    db.all('Bookings').filter(function (b) { return b.groupId === g.id; }).forEach(function (b) {
      db.update('Bookings', b, { groupId: target.id }, { action: 'BOOKING_MOVED' });
      db.all('FlightSegments').filter(function (x) { return x.bookingId === b.id; }).forEach(function (x) { db.update('FlightSegments', x, { groupId: target.id }); });
    });
    db.update('TravelGroups', g, { archived: true, mergedInto: target.id, reason: reason });
    db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'MERGE', prev: g.id, next: target.id, note: reason });
    db.log({ entity: 'TravelGroups', entityId: target.id, groupId: target.id, action: 'MERGE', prev: g.id + ' (' + pax.length + ')', next: target.id, note: reason });
  });
}

/* ---------- ticketing status: always calculated ---------- */

/** Why the booking of a passenger does not count, or '' when it does. Values typed into the spreadsheet by hand are checked like all others. */
function bookingProblem_(db, p) {
  if (!p.bookingId) return 'NO_BOOKING';
  var b = db.find('Bookings', p.bookingId);
  if (!b) return 'BOOKING_MISSING';
  if (LIVE_BOOKING.indexOf(b.status) < 0) return 'BOOKING_NOT_ACTIVE';
  if (!/^[A-Z0-9]{6}$/.test(b.pnr)) return 'BAD_PNR';
  if (b.groupId !== p.groupId || !db.find('TravelGroups', b.groupId)) return 'OTHER_GROUP';
  return '';
}

/** Why the ticket of a passenger does not count, or '' when it does or when there is no ticket. */
function ticketProblem_(db, p) {
  if (p.ticketSource === 'OWN') return cleanText_(p.ownTicketNote) ? '' : 'OWN_NO_NOTE';
  if (!p.ticketNumber) return '';
  if (!/^\d{13}$/.test(p.ticketNumber)) return 'BAD_NUMBER';
  if (db.all('Passengers').some(function (o) { return o !== p && o.ticketNumber === p.ticketNumber; })) return 'DUPLICATE';
  return bookingProblem_(db, p);
}

/**
 * TICKETED needs all of these: 13 digits, used once, and an active booking of the same travel group with a valid PNR.
 * A ticket that misses one of them is listed in the Data Quality Center and never counts.
 */
function ticketingOf_(db, p) {
  var wrong = ticketProblem_(db, p);
  if (p.ticketSource === 'OWN') return wrong ? 'NOT_BOOKED' : 'INDEPENDENT';
  if (p.ticketNumber && !wrong) return 'TICKETED';
  if (bookingProblem_(db, p)) return 'NOT_BOOKED';
  var b = db.find('Bookings', p.bookingId), g = db.find('TravelGroups', p.groupId);
  // Handling is finished but no ticket was issued: the passenger is waiting for the ticket, not done.
  return b.status === 'TICKETING' || (g && g.handling === 'HANDLED') ? 'AWAITING_TICKETING' : 'BOOKED';
}

function groupTicketingOf_(pax) {
  var list = pax.filter(function (p) { return p.ticketing !== 'INDEPENDENT'; }), n = function (s) { return list.filter(function (p) { return p.ticketing === s; }).length; };
  if (!pax.length) return 'NOT_BOOKED';
  if (!list.length) return 'INDEPENDENT';
  var done = n('TICKETED'), none = n('NOT_BOOKED');
  if (done === list.length) return 'FULLY_TICKETED';
  if (done) return 'PARTIALLY_TICKETED';
  if (none === list.length) return 'NOT_BOOKED';
  if (none) return 'PARTIALLY_BOOKED';
  return n('AWAITING_TICKETING') ? 'AWAITING_TICKETING' : 'BOOKED';
}

/** Runs before every save. No action of any kind can leave a ticketing status that its tickets do not support. */
function settleTicketing_(db) {
  var members = {};
  db.all('Passengers').forEach(function (p) {
    if (!p.archived) (members[p.groupId] = members[p.groupId] || []).push(p);
  });
  db.all('Bookings').forEach(function (b) {
    if (['TICKETING', 'TICKETED', 'CONFIRMED'].indexOf(b.status) < 0) return;
    var on = (members[b.groupId] || []).filter(function (p) { return p.bookingId === b.id; }), all = on.length && on.every(function (p) { return ticketingOf_(db, p) === 'TICKETED'; });
    if (all && b.status !== 'TICKETED') db.update('Bookings', b, { status: 'TICKETED' }, { action: 'BOOKING_STATUS' });
    if (!all && b.status === 'TICKETED') db.update('Bookings', b, { status: 'TICKETING' }, { action: 'BOOKING_STATUS' });
  });
  db.all('Passengers').forEach(function (p) { db.update('Passengers', p, { ticketing: ticketingOf_(db, p) }, { derived: true }); });
  db.all('TravelGroups').forEach(function (g) {
    var next = groupTicketingOf_(members[g.id] || []), prev = g.ticketing;
    if (db.update('TravelGroups', g, { ticketing: next }, { derived: true }) && prev) db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'TICKETING', field: 'ticketing', prev: prev, next: next });
  });
}

/** The same calculation for reading. It covers cells that somebody changed in the spreadsheet since the last save. Nothing is written. */
function freshTicketing_(db) {
  var members = {};
  db.all('Passengers').forEach(function (p) { p.ticketing = ticketingOf_(db, p); if (!p.archived) (members[p.groupId] = members[p.groupId] || []).push(p); });
  db.all('TravelGroups').forEach(function (g) { g.ticketing = groupTicketingOf_(members[g.id] || []); });
}

/** Everything that follows from a change is worked out here, once, before the change is saved. */
function afterChange_(db) {
  if (!db.refresh && !db.touched(['Passengers', 'TravelGroups', 'Bookings', 'FlightSegments', 'ImportHistory', 'Settings', 'Agents', 'Tasks'])) return;
  settleTicketing_(db);
  scanIssues_(db);
  syncTasks_(db);
}

/* ---------- tickets ---------- */

/** A passenger counts as ticketed only with a PNR and a 13-digit ticket number. */
function ticketsSave_(db, d) {
  var list = (d.items || []).map(function (it) { return { it: it, p: ownPassenger_(db, it, it.clear ? 'DATA' : 'WORK') }; }); // a wrong number can be removed while nobody owns the group
  if (!list.length) throw err_('INVALID', 'Choose at least one passenger.');
  list.forEach(function (x) {
    var p = x.p, number = cleanText_(x.it.ticketNumber || '').replace(/[\s-]/g, '');
    if (x.it.clear) {
      var loose = p.bookingId && bookingProblem_(db, p); // a link to a booking that is gone, cancelled or of another group
      if (!p.ticketNumber && !loose) return;
      if (!cleanText_(d.reason)) throw err_('INVALID', 'Enter a reason for removing the ticket.');
      if (loose && loose !== 'BAD_PNR') leaveBooking_(db, p, db.find('Bookings', p.bookingId) || { pnr: p.bookingId });
      db.update('Passengers', p, { ticketNumber: '', ticketSource: '', ticketedAt: '' }, { action: 'TICKET_REMOVED', skip: ['ticketedAt', 'ticketSource'], note: d.reason });
      return;
    }
    if (p.ticketSource === 'OWN') throw err_('INVALID', p.fullName + ' has an own ticket. Remove that mark first.');
    if (!/^\d{13}$/.test(number)) throw err_('INVALID', number ? 'A ticket number has 13 digits: ' + p.fullName : 'Enter the ticket number for ' + p.fullName + '.');
    if (bookingProblem_(db, p)) throw err_('NO_PNR', p.fullName + ' is not on a PNR yet. Add the PNR first.', { groupId: p.groupId });
    if (db.all('Passengers').some(function (o) { return o.id !== p.id && o.ticketNumber === number; })) throw err_('INVALID', 'This ticket number is already used: ' + number);
    db.update('Passengers', p, { ticketNumber: number, ticketSource: 'AGENCY', ownTicketNote: '', ticketedAt: p.ticketedAt || db.now }, { action: 'TICKETED', skip: ['ticketedAt', 'ticketSource', 'ownTicketNote'] });
  });
}

/** A ticket the passenger bought alone. It is a separate status and always needs an explanation. */
function ownTicket_(db, d) {
  var note = cleanText_(d.note).slice(0, 500);
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'DATA');
    if (d.clear) {
      if (p.ticketSource === 'OWN') db.update('Passengers', p, { ticketSource: '', ownTicketNote: '', ticketedAt: '' }, { action: 'OWN_TICKET_REMOVED', skip: ['ticketedAt', 'ownTicketNote'], note: note });
      return;
    }
    if (note.length < 5) throw err_('INVALID', 'Describe the own ticket: who confirmed it, and the flights if you know them.');
    if (p.bookingId || p.ticketNumber) throw err_('BOOKED', 'This passenger is on a booking. Take the passenger off the booking first.');
    db.update('Passengers', p, { ticketSource: 'OWN', ownTicketNote: note, ticketedAt: db.now }, { action: 'OWN_TICKET', skip: ['ticketedAt', 'ownTicketNote'], note: note });
  });
}

/* ---------- bookings ---------- */

function money_(v, what) {
  if (v === '' || v === null || v === undefined) return '';
  var n = Number(v);
  if (isNaN(n) || n < 0) throw err_('INVALID', what + ' must be a positive number.');
  return Math.round(n * 100) / 100;
}
function pnr_(v) {
  var p = cleanText_(v).toUpperCase().replace(/\s/g, '');
  if (p && !/^[A-Z0-9]{6}$/.test(p)) throw err_('INVALID', 'A PNR has six letters or digits.');
  return p;
}
function cabin_(v) {
  var c = cleanText_(v).toUpperCase();
  if (CABINS.indexOf(c) < 0) throw err_('INVALID', 'Unknown cabin class.');
  return c;
}
function classCode_(v) {
  var c = cleanText_(v).toUpperCase();
  if (c && !/^[A-Z]$/.test(c)) throw err_('INVALID', 'A booking class is one letter.');
  return c;
}

function bookingFields_(f) {
  f = f || {};
  var clean = {
    label: cleanText_(f.label).slice(0, 80), pnr: pnr_(f.pnr), airline: cleanText_(f.airline).toUpperCase().slice(0, 40), airlineLocator: cleanText_(f.airlineLocator).toUpperCase().slice(0, 60),
    quotedPrice: money_(f.quotedPrice, 'The quoted price'), confirmedPrice: money_(f.confirmedPrice, 'The ticket price'), currency: cleanText_(f.currency).toUpperCase().slice(0, 3), serviceFee: money_(f.serviceFee, 'The service fee'),
    bookingClass: classCode_(f.bookingClass), cabin: cabin_(f.cabin), fareBasis: cleanText_(f.fareBasis).toUpperCase().slice(0, 20), baggage: cleanText_(f.baggage).slice(0, 40),
    ticketingDeadline: cleanText_(f.ticketingDeadline), specialRequests: cleanText_(f.specialRequests).slice(0, 2000), notes: cleanText_(f.notes).slice(0, 2000)
  };
  if (clean.ticketingDeadline && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(clean.ticketingDeadline)) throw err_('INVALID', 'This is not a valid date: ' + clean.ticketingDeadline);
  if (!/^[A-Z]{3}$/.test(clean.currency)) throw err_('INVALID', 'Choose a currency.');
  return clean;
}

function bookingSave_(db, d) {
  var clean = bookingFields_(d.fields), b;
  if (!clean.airline && d.segments) clean.airline = d.segments.map(function (s) { return cleanText_(s.airline).toUpperCase(); }).filter(function (x, i, all) { return x && all.indexOf(x) === i; }).join(', ');
  if (d.id) {
    b = ownBooking_(db, d);
    if (LIVE_BOOKING.indexOf(b.status) >= 0 && !clean.pnr) throw err_('INVALID', 'A confirmed booking must keep its PNR.');
    db.update('Bookings', b, clean, { action: 'BOOKING_UPDATE' });
  } else {
    var g = db.get('TravelGroups', d.groupId);
    mayWork_(db, g, 'WORK');
    if (g.type === 'PENDING') throw err_('SET_ASIDE', 'These passengers are set aside because dates or an airport are missing. Complete the details first.');
    clean.groupId = g.id; clean.status = 'PROPOSED';
    b = db.insert('Bookings', clean);
    db.log({ entity: 'Bookings', entityId: b.id, groupId: g.id, action: 'BOOKING_ADDED', next: [clean.label, clean.airline, clean.pnr].filter(Boolean).join(' ') });
  }
  if (d.segments) saveSegments_(db, b, d.segments);
  return { id: b.id };
}

/** Add PNR in one step: the booking, its flights and its passengers are saved together or not at all. */
function bookingQuick_(db, d) {
  var id = bookingSave_(db, { groupId: d.groupId, fields: d.fields, segments: d.segments }).id, b = db.get('Bookings', id);
  bookingConfirm_(db, { id: id, version: b.version, paxIds: d.paxIds });
  return { id: id };
}

function saveSegments_(db, b, list) {
  var old = db.all('FlightSegments').filter(function (s) { return s.bookingId === b.id && !s.removed; }), keep = {};
  var line = function (s) { return s.airline + s.flightNo + ' ' + s.from + '-' + s.to + ' ' + s.depDate + ' ' + s.depTime; };
  list.forEach(function (s, i) {
    var f = { direction: s.direction === 'RET' ? 'RET' : 'OUT', seq: i + 1, airline: cleanText_(s.airline).toUpperCase(), flightNo: cleanText_(s.flightNo).toUpperCase(), from: cleanText_(s.from).toUpperCase(), to: cleanText_(s.to).toUpperCase(),
      depDate: cleanText_(s.depDate), depTime: cleanText_(s.depTime), arrDate: cleanText_(s.arrDate), arrTime: cleanText_(s.arrTime), bookingClass: cleanText_(s.bookingClass).toUpperCase() };
    [f.from, f.to].forEach(function (x) { if (!/^[A-Z]{3}$/.test(x)) throw err_('INVALID', 'Flight ' + (i + 1) + ': enter three-letter airport codes.'); });
    if (!/^[A-Z0-9]{2}$/.test(f.airline)) throw err_('INVALID', 'Flight ' + (i + 1) + ': enter a two-character airline code.');
    if (!DATE_RE.test(f.depDate)) throw err_('INVALID', 'Flight ' + (i + 1) + ': enter the departure date.');
    // Crossing the date line eastwards can land "the day before", so only a larger gap is a mistake.
    if (f.arrDate && (!DATE_RE.test(f.arrDate) || Date.parse(f.arrDate) - Date.parse(f.depDate) < -86400000)) throw err_('INVALID', 'Flight ' + (i + 1) + ': it arrives before it departs.');
    var row = s.id && old.filter(function (o) { return o.id === s.id; })[0];
    if (row) {
      var before = line(row);
      if (db.update('FlightSegments', row, f) && before !== line(row)) db.log({ entity: 'Bookings', entityId: b.id, groupId: b.groupId, action: 'FLIGHT_CHANGED', prev: before, next: line(row) });
      keep[row.id] = 1;
    } else {
      f.bookingId = b.id; f.groupId = b.groupId;
      db.insert('FlightSegments', f);
      db.log({ entity: 'Bookings', entityId: b.id, groupId: b.groupId, action: 'FLIGHT_ADDED', next: line(f) });
    }
  });
  old.forEach(function (o) {
    if (keep[o.id]) return;
    db.update('FlightSegments', o, { removed: true });
    db.log({ entity: 'Bookings', entityId: b.id, groupId: b.groupId, action: 'FLIGHT_REMOVED', prev: line(o) });
  });
}

/** Turns a proposal into a booking for the chosen passengers. Other proposals stay as they are, for the record. */
function bookingConfirm_(db, d) {
  var b = ownBooking_(db, d);
  if (['PROPOSED', 'CONFIRMED', 'TICKETING', 'TICKETED'].indexOf(b.status) < 0) throw err_('INVALID', 'Only a proposal can be confirmed.');
  var g = db.get('TravelGroups', b.groupId), pnr = pnr_(d.pnr !== undefined ? d.pnr : b.pnr);
  if (!pnr) throw err_('INVALID', 'Enter the PNR to confirm the booking.');
  var chosen = activePax_(db, g.id).filter(function (p) { return (d.paxIds || []).indexOf(p.id) >= 0; });
  if (!chosen.length) throw err_('INVALID', 'Choose the passengers on this PNR.');
  if (chosen.length !== (d.paxIds || []).length) throw err_('INVALID', 'Some of these passengers are not in this group any more. Reload and choose again.');
  if (db.all('Bookings').some(function (x) { return x.id !== b.id && x.pnr === pnr && LIVE_BOOKING.indexOf(x.status) >= 0; })) throw err_('INVALID', 'This PNR is already in the system: ' + pnr);
  chosen.forEach(function (p) {
    if (p.bookingId && p.bookingId !== b.id) throw err_('BOOKED', p.fullName + ' is already on another booking.');
    if (p.ticketSource === 'OWN') throw err_('BOOKED', p.fullName + ' has an own ticket. Remove that mark first.');
  });
  db.update('Bookings', b, { status: b.status === 'PROPOSED' ? 'CONFIRMED' : b.status, pnr: pnr, confirmedPrice: d.confirmedPrice !== undefined ? money_(d.confirmedPrice, 'The ticket price') : b.confirmedPrice, confirmedAt: b.confirmedAt || db.now, confirmedBy: b.confirmedBy || db.user.name },
    { action: 'BOOKING_CONFIRMED', skip: ['confirmedAt', 'confirmedBy'] });
  chosen.forEach(function (p) { if (p.bookingId !== b.id) db.update('Passengers', p, { bookingId: b.id }, { action: 'PNR_ALLOCATED', note: pnr }); });
  if (g.handling === 'ASSIGNED') applyHandling_(db, g, 'IN_PROGRESS');
}

/** "Everything is right, issue the tickets." The passengers then wait for their ticket numbers. */
function bookingTicketing_(db, d) {
  var b = ownBooking_(db, d);
  if (d.on ? b.status !== 'CONFIRMED' : b.status !== 'TICKETING') throw err_('INVALID', 'This booking is not in the right state for that.');
  if (d.on && !db.all('Passengers').some(function (p) { return p.bookingId === b.id; })) throw err_('INVALID', 'Choose the passengers on this PNR.');
  db.update('Bookings', b, { status: d.on ? 'TICKETING' : 'CONFIRMED' }, { action: 'BOOKING_STATUS' });
}

/** Passengers on one PNR may have different fares, classes, baggage and requests. */
function bookingFares_(db, d) {
  var b = db.get('Bookings', d.id);
  mayWork_(db, db.get('TravelGroups', b.groupId), 'WORK');
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'WORK'), f = {}, v = it.fields || {};
    if (p.bookingId !== b.id) throw err_('INVALID', p.fullName + ' is not on this booking.');
    if (v.ticketPrice !== undefined) f.ticketPrice = money_(v.ticketPrice, 'The ticket price');
    if (v.serviceFee !== undefined) f.serviceFee = money_(v.serviceFee, 'The service fee');
    if (v.bookingClass !== undefined) f.bookingClass = classCode_(v.bookingClass);
    if (v.cabin !== undefined) f.cabin = cabin_(v.cabin);
    if (v.fareBasis !== undefined) f.fareBasis = cleanText_(v.fareBasis).toUpperCase().slice(0, 20);
    ['baggage', 'seatRequest', 'mealRequest', 'accessibility'].forEach(function (k) { if (v[k] !== undefined) f[k] = cleanText_(v[k]).slice(0, 200); });
    db.update('Passengers', p, f, { action: 'FARE_UPDATE' });
  });
}

function leaveBooking_(db, p, b) {
  var f = { bookingId: '' };
  FARE_FIELDS.forEach(function (k) { f[k] = ''; });
  db.update('Passengers', p, f, { action: 'PNR_REMOVED', skip: FARE_FIELDS, note: b.pnr });
}

function bookingRemovePax_(db, d) {
  var b = ownBooking_(db, d);
  (d.paxIds || []).forEach(function (id) {
    var p = db.get('Passengers', id);
    if (p.bookingId !== b.id) return;
    if (p.ticketNumber) throw err_('TICKETED', p.fullName + ' is already ticketed. Remove the ticket first.');
    leaveBooking_(db, p, b);
  });
}

/** Bookings are cancelled only here, by a person, with a reason. Nothing in the system does it automatically. */
function bookingCancel_(db, d) {
  var b = ownBooking_(db, d), reason = cleanText_(d.reason);
  if (['CANCELLED', 'REJECTED'].indexOf(b.status) >= 0) return;
  if (b.status === 'PROPOSED') { db.update('Bookings', b, { status: 'REJECTED', cancelReason: reason }, { action: 'BOOKING_STATUS', skip: ['cancelReason'], note: reason }); return; }
  if (!reason) throw err_('INVALID', 'Enter a reason.');
  if (String(d.confirmText || '').toUpperCase() !== (b.pnr || b.id)) throw err_('INVALID', 'Type ' + (b.pnr || b.id) + ' to confirm the cancellation.');
  var pax = db.all('Passengers').filter(function (p) { return p.bookingId === b.id; });
  if (pax.some(function (p) { return p.ticketNumber; })) throw err_('TICKETED', 'This booking has issued tickets. Remove the tickets first, then cancel.');
  db.update('Bookings', b, { status: 'CANCELLED', cancelReason: reason }, { action: 'BOOKING_CANCELLED', skip: ['cancelReason'], note: reason });
  pax.forEach(function (p) { leaveBooking_(db, p, b); });
  var g = db.get('TravelGroups', b.groupId);
  if (g.handling === 'HANDLED') applyHandling_(db, g, 'IN_PROGRESS', 'Reopened: a booking was cancelled');
}

/* ===== Pending.gs ===== */
/**
 * Pending.gs - "Update pending passengers": reads the worksheet of passengers whose dates or airport are still missing,
 * after somebody completed it outside the system.
 *
 * It never creates a passenger. A row belongs to a passenger only when the number and the name agree. An empty cell
 * means "nothing new". Only dates, airport, agent and the note can change; PNRs, tickets and names are out of reach.
 *
 *   pendingPreview_   file            -> one line per row: what is new, what differs, what cannot be used (nothing is written)
 *   pendingCheck_     the agent's list -> tries it in memory and tells what would happen (nothing is written)
 *   pendingApply_     the same list    -> backup, then one journaled change
 */

var PENDING_SHEET = 'בצד לטיפול';
var PENDING_COLUMNS = { no: /^מס/, name: /^שם$/, country: /^מדינה$/, outboundDate: /^תאריך הלוך$/, returnDate: /^תאריך חזור$/, airport: /^שדה נכון$/, agent: /^מטפל$/, note: /^הערה/ };
var PENDING_FIELDS = ['outboundDate', 'returnDate', 'airport', 'note'];
var AGENT_ALIASES = { 'אבי': 'AVI', 'יאיר': 'YAIR' };

/** The rows of the first worksheet. The columns are found by their headings, so their order does not matter. */
function pendingRows_(book) {
  var cols = null, head = 0, out = [], r, letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  for (r = 1; r <= Math.min(book.maxRow, 15) && !cols; r++) {
    var found = {};
    letters.forEach(function (c) {
      var text = book.cells[c + r] ? cleanText_(book.cells[c + r].v) : '';
      Object.keys(PENDING_COLUMNS).forEach(function (k) { if (!found[k] && PENDING_COLUMNS[k].test(text)) found[k] = c; });
    });
    if (found.no && found.name) { cols = found; head = r; }
  }
  var lacking = cols && [['outboundDate', 'תאריך הלוך'], ['returnDate', 'תאריך חזור'], ['airport', 'שדה נכון'], ['agent', 'מטפל']].filter(function (x) { return !cols[x[0]]; })[0];
  if (!cols || lacking) throw err_('INVALID', 'The headings of the worksheet were changed. Download a fresh copy and copy the values into it.');
  for (r = head + 1; r <= book.maxRow; r++) {
    var cell = function (k) { return cols[k] ? book.cells[cols[k] + r] : null; }, text = function (k) { var c = cell(k); return c ? cleanText_(c.v) : ''; };
    if (!text('no') && !text('name')) continue;
    var a = parseDate_(cell('outboundDate'), book.epoch, true), b = parseDate_(cell('returnDate'), book.epoch, true), air = text('airport'), code = /\(\s*([A-Za-z]{3})\s*\)/.exec(air);
    out.push({ row: r, no: /^\d+$/.test(text('no')) ? Number(text('no')) : text('no'), name: text('name'), outboundDate: a.date, returnDate: b.date, badOut: a.invalid ? a.raw : '', badRet: b.invalid ? b.raw : '',
      airport: (code ? code[1] : air).toUpperCase(), agent: text('agent'), note: text('note').slice(0, 3000) });
  }
  return out;
}

function pendingAgent_(db, text) {
  var key = nameKey_(text), want = AGENT_ALIASES[text] || AGENT_ALIASES[text.split(' ')[0]] || key;
  if (!text) return null;
  var hits = db.all('Agents').filter(function (a) { var n = nameKey_(a.name); return a.active && a.email && (n === want || n.split(' ')[0] === want || a.id === text); });
  return hits.length === 1 ? hits[0] : null;
}

/** SAME, SIMILAR (one letter or a word differs) or '' when the name belongs to somebody else. */
function pendingName_(p, name) {
  var n = nameKey_(name), known = [p.fullName, p.source && p.source.name || p.fullName].map(nameKey_);
  if (known.indexOf(n) >= 0) return 'SAME';
  return n && known.some(function (k) { return similarNames_(k, n); }) ? 'SIMILAR' : '';
}

/** Why a passenger cannot be updated from this list, or ''. */
function pendingBlock_(db, p) {
  if (p.archived) return 'ARCHIVED';
  if (p.bookingId || p.ticketNumber || p.ticketSource === 'OWN') return 'BOOKED';
  var g = db.find('TravelGroups', p.groupId), owner = g && g.agentId ? activeAgent_(db, g.agentId) : null;
  return owner && owner.id !== db.user.id ? 'LOCKED' : '';
}

function pendingPreview_(user, name, base64) {
  var up = unzipUpload_(base64, name), db = newDb_(user), rows = pendingRows_(readWorkbook_(up.files, PENDING_SHEET)), used = {};
  return { fileName: name, rev: db.baseRev, rows: rows.map(function (x) {
    var out = { row: x.row, no: x.no, name: x.name, state: 'OK', flags: [], edit: {}, pick: {} }, flag = function (field, code, value) { out.flags.push({ field: field, code: code, value: value || '' }); };
    var same = db.all('Passengers').filter(function (p) { return x.no !== '' && String(p.no) === String(x.no); }), named = same.filter(function (p) { return pendingName_(p, x.name); }), p = named.filter(function (q) { return !q.archived; })[0] || named[0];
    if (!p) {
      var other = db.all('Passengers').filter(function (q) { return !q.archived && pendingName_(q, x.name) === 'SAME'; })[0];
      out.state = same.length ? 'NAME' : 'UNMATCHED';
      out.hint = same.length ? same[0].fullName : other ? String(other.no) : '';
      return out;
    }
    var g = db.find('TravelGroups', p.groupId), owner = g && g.agentId ? activeAgent_(db, g.agentId) : null, similar = pendingName_(p, x.name) === 'SIMILAR';
    out.id = p.id; out.version = p.version; out.fullName = p.fullName; out.country = p.country; out.owner = owner ? owner.name : '';
    out.now = { outboundDate: p.outboundDate, returnDate: p.returnDate, airport: p.airport, note: p.note, agentId: owner ? owner.id : '' };
    if (used[p.id]) { out.state = 'REPEATED'; return out; }
    used[p.id] = 1;
    out.state = pendingBlock_(db, p) || 'OK';
    if (similar) flag('name', 'SIMILAR', p.fullName);
    if (x.badOut) flag('outboundDate', 'BAD_DATE', x.badOut);
    if (x.badRet) flag('returnDate', 'BAD_DATE', x.badRet);
    PENDING_FIELDS.forEach(function (f) {
      var v = x[f];
      if (!v || v === cleanText_(p[f])) return;
      var kept = cleanText_(p[f]), longer = f === 'note' && kept && v.indexOf(kept) >= 0, ok = (!kept || longer) && !similar;
      out.edit[f] = v;
      if (kept && !longer) flag(f, 'DIFFERENT', p[f]);
      if (f === 'airport') {
        if (!AIRPORTS[v]) { flag(f, 'UNKNOWN_AIRPORT', v); ok = false; } else if (AIRPORTS[v][1] !== countryCode_(p.country)) { flag(f, 'OTHER_COUNTRY', AIRPORTS[v][0]); ok = false; }
      }
      out.pick[f] = ok;
    });
    if (x.agent) {
      var a = pendingAgent_(db, x.agent);
      if (!a) flag('agentId', 'UNKNOWN_AGENT', x.agent);
      else if (owner && a.id !== owner.id) flag('agentId', 'OTHER_AGENT', owner.name);
      else if (!owner) { out.edit.agentId = a.id; out.pick.agentId = !similar; }
    }
    return out;
  }) };
}

/**
 * Carries out a list: d.items = [{ id, version, no, name, fields: { outboundDate, returnDate, airport, note, agentId } }].
 * Everything is checked again here, because the browser is never trusted. One mistake stops the whole list.
 * d.held = [{ id, field, value }] are values from the file that differ from the system and were not taken over. They go
 * to the Data Quality Center for a decision.
 */
function pendingRun_(db, d) {
  var file = cleanText_(d.name).slice(0, 120), seen = {}, review = [], wanted = {}, changed = 0, moved = {}, total = db.all('Passengers').length;
  var list = (d.items || []).map(function (it) {
    var p = db.get('Passengers', it.id), raw = {}, f, who = p.no + ' ' + p.fullName;
    checkVersion_(p, it.version, 'Passengers');
    if (seen[p.id]) throw err_('INVALID', 'The same passenger appears twice: ' + who);
    seen[p.id] = 1;
    if (String(p.no) !== String(it.no) || !pendingName_(p, it.name)) throw err_('INVALID', 'The number and the name do not belong to the same passenger: ' + who);
    mayWork_(db, db.get('TravelGroups', p.groupId), 'DATA');
    if (['', 'LOCKED'].indexOf(pendingBlock_(db, p)) < 0) throw err_('BOOKED', 'This passenger is already booked or archived and cannot be changed from the list: ' + who);
    // An empty value never replaces anything.
    PENDING_FIELDS.forEach(function (k) { var v = (it.fields || {})[k]; if (v !== undefined && cleanText_(v)) raw[k] = v; });
    f = cleanPassengerFields_(raw);
    if (f.airport && !AIRPORTS[f.airport]) throw err_('INVALID', 'This airport code is not in the list: ' + f.airport);
    var a = f.outboundDate || p.outboundDate, b = f.returnDate || p.returnDate;
    if (a && b && b < a) throw err_('INVALID', 'The return is before the departure: ' + who);
    return { p: p, f: f, agentId: cleanText_((it.fields || {}).agentId) };
  });
  list.forEach(function (x) {
    var before = x.p.groupId, any = Object.keys(x.f).some(function (k) { return x.f[k] !== x.p[k]; });
    if (any && changePassenger_(db, x.p, x.f, { action: 'PENDING_UPDATE', note: file })) changed++;
    if (x.p.groupId !== before) moved[x.p.id] = 1;
    if (x.agentId) (wanted[x.p.groupId] = wanted[x.p.groupId] || []).push(x);
  });
  // An agent belongs to a whole travel group, so the wishes are settled after everybody is in the right group.
  var assigned = [];
  Object.keys(wanted).forEach(function (id) {
    var g = db.get('TravelGroups', id), owner = g.agentId ? activeAgent_(db, g.agentId) : null, ids = wanted[id].map(function (x) { return x.agentId; }).filter(function (a, i, all) { return all.indexOf(a) === i; });
    var ask = function (code) { review.push({ code: code, groupId: id, title: groupTitle_(g), owner: owner ? owner.name : '', names: wanted[id].map(function (x) { return x.p.fullName; }) }); };
    if (owner && ids.length === 1 && ids[0] === owner.id) return;
    if (owner) return ask('OWNED');
    if (ids.length > 1) return ask('TWO_AGENTS');
    groupAssign_(db, { id: id, version: g.version, agentId: ids[0], note: file });
    assigned.push({ groupId: id, title: groupTitle_(g), agent: db.get('Agents', ids[0]).name, n: activePax_(db, id).length, listed: wanted[id].length });
  });
  review.forEach(function (r) { db.log({ entity: 'TravelGroups', entityId: r.groupId, groupId: r.groupId, action: 'PENDING_REVIEW', field: 'agentId', prev: r.owner, next: r.names.join(', '), note: file }); });
  var held = 0;
  (d.held || []).forEach(function (x) {
    var p = db.find('Passengers', x.id), v = cleanText_(x.value).slice(0, 3000);
    if (!p || p.archived || PENDING_FIELDS.indexOf(x.field) < 0 || !v || !cleanText_(p[x.field]) || v === cleanText_(p[x.field]) || pendingBlock_(db, p) === 'LOCKED') return;
    if ((/Date$/.test(x.field) && !DATE_RE.test(v)) || (x.field === 'airport' && !AIRPORTS[v])) return;
    var src = JSON.parse(JSON.stringify(p.source || {}));
    src.pending = src.pending || {}; src.pending[x.field] = { previous: p[x.field], incoming: v, importId: '', why: 'EDITED' };
    db.update('Passengers', p, { source: src });
    db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'IMPORT_KEPT', field: x.field, prev: p[x.field], next: v, note: file });
    held++;
  });
  if (db.all('Passengers').length !== total) throw err_('INTEGRITY', 'The number of passengers changed. Nothing was saved.');
  var done = list.filter(function (x) { return x.p.outboundDate && x.p.returnDate && x.p.airport; }).length;
  return { passengers: list.length, changed: changed, complete: done, waiting: list.length - done, moved: Object.keys(moved).length, held: held, assigned: assigned, review: review,
    groups: list.filter(function (x) { return moved[x.p.id]; }).map(function (x) { return x.p.groupId; }).filter(function (g, i, all) { return all.indexOf(g) === i; }).map(function (id) { return { groupId: id, title: groupTitle_(db.get('TravelGroups', id)), n: activePax_(db, id).length }; }) };
}

function pendingCheck_(user, d) {
  if (!(d.items || []).length && !(d.held || []).length) throw err_('INVALID', 'There is nothing to change yet. Fill in at least one value.');
  var db = newDb_(user, { override: d._override || null });
  return pendingRun_(db, d);
}

function pendingApply_(user, d, opId) {
  ensureClean_(10000);
  var safety = null;
  if (!(opId && findOperation_(opId))) { pendingCheck_(user, d); safety = copyDatabase_(user, 'BEFORE_IMPORT', cleanText_(d.name).slice(0, 120)); }
  return withDb_(user, { action: 'pending.apply', opId: opId, override: d._override || null }, function (db) {
    if (safety) db.insert('Backups', safety);
    var r = pendingRun_(db, d);
    db.log({ entity: 'Import', action: 'PENDING_IMPORT', next: String(r.changed), note: cleanText_(d.name).slice(0, 120) + (Number(d.unmatched) ? ', ' + Number(d.unmatched) + ' rows without a matching passenger' : '') });
    return r;
  });
}

/* ===== Quality.gs ===== */
/**
 * Quality.gs - finds data problems and keeps the DataIssues worksheet in step with the data.
 *
 * Nothing here corrects a passenger record. A problem is written down with its source value and, when there is one
 * reasonable answer, a proposed value. An agent accepts, types another value, or closes the issue with a note.
 * An issue that no longer exists in the data is marked CLEARED, with the name of the person whose change cleared it.
 */

/** Problems that make a booking impossible come first. */
var ISSUE_SEVERITY = {
  MISSING_DATES: 'HIGH', MISSING_OUTBOUND: 'HIGH', MISSING_RETURN: 'HIGH', MISSING_AIRPORT: 'HIGH', INVALID_DATE: 'HIGH', RETURN_BEFORE_DEPARTURE: 'HIGH', AIRPORT_CONFLICT: 'HIGH',
  AIRPORT_COUNTRY: 'HIGH', BOOKING_MISMATCH: 'HIGH', DUPLICATE_PASSENGER: 'HIGH', PASSPORT_EXPIRY: 'HIGH', UNKNOWN_AIRPORT: 'MEDIUM', MISSING_VISA: 'MEDIUM', OWN_TICKET: 'MEDIUM', SOURCE_DISPUTE: 'MEDIUM',
  PASSPORT_RENEWAL: 'MEDIUM', TIME_PREFERENCE: 'MEDIUM', NO_PNR: 'MEDIUM', INVALID_TICKET: 'HIGH', INVALID_BOOKING: 'HIGH', SUBTOTAL: 'LOW', UNVERIFIED_NAME: 'LOW'
};

function addMonths_(iso, months) {
  var d = new Date(iso + 'T00:00:00Z'), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString().slice(0, 10);
}

function detectIssues_(db) {
  var out = [], pax = db.all('Passengers').filter(function (p) { return !p.archived; }), months = Number(setting_(db, 'PASSPORT_MIN_MONTHS', '6'));
  var add = function (type, entity, id, o) { o = o || {}; out.push({ key: type + ':' + id + (o.sub ? ':' + o.sub : ''), type: type, entity: entity, entityId: id, field: o.field || '', sourceValue: o.source || '', proposedValue: o.proposed || '', details: o.details || '' }); };

  var headings = {}, last = db.all('ImportHistory').slice(-1)[0];
  if (last && last.headings) last.headings.forEach(function (h) {
    if (h.field === 'airports') headings[h.entityId] = h;
    add('SUBTOTAL', h.entity, h.entityId, { sub: h.field, field: h.field, source: h.listed, proposed: h.actual, details: { row: h.row, importId: last.id } });
  });
  var listedAirports = function (country) { return headings[country] ? (headings[country].listed.match(/[A-Z]{3}(?= )/g) || []) : []; };

  // First flight of each direction on every booking, to compare with what the passenger asked for.
  var flights = {};
  db.all('FlightSegments').filter(function (f) { return !f.removed; }).sort(function (a, b) { return a.seq - b.seq; }).forEach(function (f) {
    var b = flights[f.bookingId] = flights[f.bookingId] || {};
    if (!b[f.direction]) b[f.direction] = f;
  });

  var byName = {};
  pax.forEach(function (p) { var k = nameKey_(p.fullName).split(' ').sort().join(' '); (byName[k] = byName[k] || []).push(p); });

  pax.forEach(function (p) {
    var src = p.source || {}, iso = countryCode_(p.country), a = AIRPORTS[p.airport], done = p.ticketing === 'TICKETED' || p.ticketing === 'INDEPENDENT';
    var badOut = !p.outboundDate && !!src.outbound, badRet = !p.returnDate && !!src.return;
    if (badOut) add('INVALID_DATE', 'Passengers', p.id, { sub: 'outboundDate', field: 'outboundDate', source: src.outbound });
    if (badRet) add('INVALID_DATE', 'Passengers', p.id, { sub: 'returnDate', field: 'returnDate', source: src.return });
    if (!done && !p.outboundDate && !p.returnDate && !badOut && !badRet) add('MISSING_DATES', 'Passengers', p.id, { field: 'dates' });
    else if (!done) {
      if (!p.outboundDate && !badOut) add('MISSING_OUTBOUND', 'Passengers', p.id, { field: 'outboundDate' });
      if (!p.returnDate && !badRet) add('MISSING_RETURN', 'Passengers', p.id, { field: 'returnDate' });
    }
    if (p.outboundDate && p.returnDate && p.returnDate < p.outboundDate) add('RETURN_BEFORE_DEPARTURE', 'Passengers', p.id, { field: 'dates', source: p.outboundDate + ' / ' + p.returnDate });

    if (!p.airport) {
      if (src.airportCodes && src.airportCodes.length > 1) add('AIRPORT_CONFLICT', 'Passengers', p.id, { field: 'airport', source: src.airport, details: { options: src.airportCodes } });
      else if (!done) add('MISSING_AIRPORT', 'Passengers', p.id, { field: 'airport', source: src.airport || '', details: { options: listedAirports(p.country) } });
    } else if (!a) {
      add('UNKNOWN_AIRPORT', 'Passengers', p.id, { field: 'airport', source: src.airport || p.airport, proposed: CODE_PROPOSALS[p.airport] || '' });
    } else if (airportUnclear_(p)) {
      var local = listedAirports(p.country).filter(function (c) { return AIRPORTS[c] && AIRPORTS[c][1] === iso; });
      add('AIRPORT_COUNTRY', 'Passengers', p.id, { field: 'airport', source: src.airport || p.airport, proposed: local.length === 1 ? local[0] : '', details: { country: p.country, options: local } });
    }
    // Mostly the result of typing into the spreadsheet. None of these count as ticketed or booked.
    var badTicket = ticketProblem_(db, p), badBooking = p.bookingId ? bookingProblem_(db, p) : '', link = db.find('Bookings', p.bookingId);
    if (badTicket) add('INVALID_TICKET', 'Passengers', p.id, { field: 'ticketNumber', source: p.ticketNumber, details: { reason: badTicket, pnr: link ? link.pnr : '', sameAs: badTicket === 'DUPLICATE' ? pax.filter(function (o) { return o !== p && o.ticketNumber === p.ticketNumber; }).map(function (o) { return o.id; })[0] || '' : '' } });
    else if (badBooking) add('INVALID_BOOKING', 'Passengers', p.id, { field: 'bookingId', source: link ? link.pnr || link.id : p.bookingId, details: { reason: badBooking } });
    if (!p.visa) add('MISSING_VISA', 'Passengers', p.id, { field: 'visa' });
    if (p.passportExpiry && (p.returnDate || p.outboundDate)) {
      var need = addMonths_(p.returnDate || p.outboundDate, months);
      if (p.passportExpiry < need) add('PASSPORT_EXPIRY', 'Passengers', p.id, { field: 'passportExpiry', source: p.passportExpiry, details: { need: need, expired: p.passportExpiry < p.returnDate } });
    }
    if (/\b(own|bought his|bought her)\b[^\n]*ticket/i.test(p.note) && !p.ticketSource) add('OWN_TICKET', 'Passengers', p.id, { field: 'ticketSource', source: p.note });
    if (/renewal|old passport/i.test(p.note)) add('PASSPORT_RENEWAL', 'Passengers', p.id, { field: 'passportExpiry', source: p.note });
    // The newest workbook says something else, and the import did not dare to overwrite it.
    Object.keys(src.pending || {}).forEach(function (f) {
      var x = src.pending[f];
      if (String(p[f]) !== String(x.incoming)) add('SOURCE_DISPUTE', 'Passengers', p.id, { sub: f, field: f, source: String(p[f]), proposed: String(x.incoming), details: { was: x.previous, importId: x.importId, why: x.why } });
    });
    if (!p.nameVerified) add('UNVERIFIED_NAME', 'Passengers', p.id, { field: 'name', source: p.fullName, details: { confidence: p.nameConfidence } });

    if (p.bookingId && flights[p.bookingId]) {
      var fl = flights[p.bookingId], off = [];
      if (fl.OUT && p.outboundDate && fl.OUT.depDate !== p.outboundDate) off.push('OUT ' + fl.OUT.depDate);
      if (fl.RET && p.returnDate && fl.RET.depDate !== p.returnDate) off.push('RET ' + fl.RET.depDate);
      if (fl.OUT && p.airport && fl.OUT.from !== p.airport) off.push('FROM ' + fl.OUT.from);
      if (off.length) add('BOOKING_MISMATCH', 'Passengers', p.id, { field: 'dates', source: [p.airport, p.outboundDate, p.returnDate].join(' '), details: { booked: off.join(', '), bookingId: p.bookingId } });
    }
  });

  Object.keys(byName).forEach(function (k) {
    if (byName[k].length < 2) return;
    byName[k].slice(1).forEach(function (p) { add('DUPLICATE_PASSENGER', 'Passengers', p.id, { field: 'fullName', source: p.fullName, details: { sameAs: byName[k][0].id } }); });
  });

  var members = {};
  pax.forEach(function (p) { (members[p.groupId] = members[p.groupId] || []).push(p); });
  db.all('TravelGroups').forEach(function (g) {
    var list = members[g.id] || [];
    if (g.archived || !list.length) return;
    [['outboundTime', 'OUT'], ['returnTime', 'RET']].forEach(function (f) {
      var times = {}, blank = 0;
      list.forEach(function (p) { if (p[f[0]]) times[p[f[0]]] = (times[p[f[0]]] || 0) + 1; else blank++; });
      var keys = Object.keys(times);
      if (keys.length > 1 || (keys.length === 1 && blank)) add('TIME_PREFERENCE', 'TravelGroups', g.id, { sub: f[1], field: f[0], source: keys.sort().map(function (t) { return t + ' x' + times[t]; }).join(', ') + (blank ? ', no time x' + blank : ''), details: { conflict: keys.length > 1 } });
    });
    if (g.handling === 'HANDLED') {
      var open = list.filter(function (p) { return p.ticketing === 'NOT_BOOKED'; }).length;
      if (open) add('NO_PNR', 'TravelGroups', g.id, { field: 'pnr', source: open + ' / ' + list.length });
    }
  });
  return out;
}

/** Compares what is wrong now with what is on record, and writes only the differences. */
function scanIssues_(db) {
  var now = {}, known = {};
  detectIssues_(db).forEach(function (i) { now[i.key] = i; });
  db.all('DataIssues').forEach(function (r) { known[r.key] = r; });
  Object.keys(now).forEach(function (k) {
    var i = now[k], r = known[k];
    if (!r) {
      i.severity = ISSUE_SEVERITY[i.type] || 'MEDIUM'; i.state = 'OPEN';
      db.insert('DataIssues', i);
      if (i.severity === 'HIGH') { var gid = issueGroup_(db, i), gr = db.find('TravelGroups', gid); if (gr) notify_(db, gr.agentId, 'NEW_ISSUE', { groupId: gid, text: i.type }); }
    } else if (r.state === 'CLEARED' || r.state === 'RESOLVED' || (r.state === 'DISMISSED' && r.sourceValue !== i.sourceValue)) {
      db.update('DataIssues', r, { state: 'OPEN', sourceValue: i.sourceValue, proposedValue: i.proposedValue, details: i.details, resolution: '', note: '', resolvedBy: '', resolvedAt: '' });
    } else if (r.state === 'OPEN') {
      db.update('DataIssues', r, { sourceValue: i.sourceValue, proposedValue: i.proposedValue, details: i.details });
    }
  });
  db.all('DataIssues').forEach(function (r) {
    if (r.state === 'OPEN' && !now[r.key]) db.update('DataIssues', r, { state: 'CLEARED', resolution: 'The data was completed or corrected', resolvedBy: db.user.name, resolvedAt: db.now });
  });
}

/** action: ACCEPT the proposal, SET another value, or DISMISS with a note. */
function issueResolve_(db, d) {
  var list = d.items || [{ id: d.id, version: d.version }];
  list.forEach(function (it) {
    var i = db.get('DataIssues', it.id);
    checkVersion_(i, it.version, 'DataIssues');
    if (i.state !== 'OPEN') throw err_('INVALID', 'This issue is already closed.');
    var home = db.find('TravelGroups', issueGroup_(db, i));
    if (home) mayWork_(db, home, 'DATA');
    resolveOne_(db, i, d);
  });
  scanIssues_(db);
  list.forEach(function (it) {
    var i = db.get('DataIssues', it.id);
    if (i.state === 'CLEARED' && d.action !== 'DISMISS') db.update('DataIssues', i, { state: 'RESOLVED', resolution: d.action === 'ACCEPT' ? 'Proposal accepted' : 'Corrected by hand', note: cleanText_(d.note) });
  });
}

function resolveOne_(db, i, d) {
  var note = cleanText_(d.note);
  if (d.action === 'DISMISS') {
    if (!note) throw err_('INVALID', 'Write a note that explains why no change is needed.');
    db.update('DataIssues', i, { state: 'DISMISSED', resolution: 'Closed without a change', note: note, resolvedBy: db.user.name, resolvedAt: db.now });
    db.log({ entity: i.entity, entityId: i.entityId, groupId: issueGroup_(db, i), action: 'ISSUE_DISMISSED', field: i.type, prev: i.sourceValue, note: note });
    if (i.type === 'SOURCE_DISPUTE') settleSource_(db, db.get('Passengers', i.entityId), i.field, 'KEPT', note);
    // "This airport is right" is a decision too: the passenger can now join a confirmed group.
    if (i.type === 'AIRPORT_COUNTRY') { var px = db.get('Passengers', i.entityId); changePassenger_(db, px, { airportConfirmed: true }, { action: 'ISSUE_FIXED', note: note }); }
    return;
  }
  if (i.entity !== 'Passengers') throw err_('INVALID', 'This issue has no value to change. Close it with a note.');
  var p = db.get('Passengers', i.entityId), fields = {};
  if (d.action === 'ACCEPT') {
    if (!i.proposedValue) throw err_('INVALID', 'There is no proposed value.');
    fields[i.field] = i.proposedValue;
  } else {
    fields = d.fields || {};
  }
  changePassenger_(db, p, cleanPassengerFields_(fields), { action: 'ISSUE_FIXED', note: (i.type + (note ? ': ' + note : '')) });
  if (i.type === 'SOURCE_DISPUTE') settleSource_(db, p, i.field, d.action === 'ACCEPT' ? 'ACCEPTED' : 'OTHER_VALUE', note);
}

/** Records the decision about a disputed value from a workbook. Both values stay in the history of the passenger. */
function settleSource_(db, p, field, decision, note) {
  var src = JSON.parse(JSON.stringify(p.source || {})), x = (src.pending || {})[field];
  if (!x) return;
  delete src.pending[field];
  src.history = (src.history || []).concat([{ ts: db.now, by: db.user.name, field: field, previous: x.previous, incoming: x.incoming, kept: String(p[field]), decision: decision, note: note || '', importId: x.importId }]).slice(-30);
  db.update('Passengers', p, { source: src });
}

function issueGroup_(db, i) {
  if (i.entity === 'TravelGroups') return i.entityId;
  var p = i.entity === 'Passengers' && db.find('Passengers', i.entityId);
  return p ? p.groupId : '';
}

function issueReopen_(db, d) {
  var i = db.get('DataIssues', d.id);
  checkVersion_(i, d.version, 'DataIssues');
  var home = db.find('TravelGroups', issueGroup_(db, i));
  if (home) mayWork_(db, home, 'DATA');
  db.update('DataIssues', i, { state: 'OPEN', resolution: '', resolvedBy: '', resolvedAt: '' });
  db.log({ entity: i.entity, entityId: i.entityId, groupId: issueGroup_(db, i), action: 'ISSUE_REOPENED', field: i.type });
  scanIssues_(db);
}

/* ===== Reference.gs ===== */
/**
 * Reference.gs - static, non-confidential reference data.
 * AIRPORTS:  IATA code -> [city, ISO country, latitude, longitude]
 * COUNTRIES: ISO country -> [display name, region code, ...other spellings]
 * An airport missing from this list still works: it is flagged in the Data Quality Center
 * and simply has no dot on the map. Add a line here to teach the system a new airport.
 */
var REGIONS = {
  NA: 'North America', SA: 'South America', EU: 'Europe', AS: 'Asia', OC: 'Oceania and Pacific', AF: 'Africa'
};

/** Headings used in the workbook -> region code (compared in lower case, letters only). */
var REGION_HEADINGS = {
  northamerica: 'NA', southamerica: 'SA', latinamerica: 'SA', europe: 'EU', asia: 'AS', oceaniapacific: 'OC', oceania: 'OC',
  pacific: 'OC', oceaniaandpacific: 'OC', africa: 'AF', middleeast: 'AS'
};

/** Codes that are not real IATA codes but have one obvious intended airport. Only ever offered as a proposal. */
var CODE_PROPOSALS = { ZHR: 'ZRH' };

var COUNTRIES = {
  US: ["USA","NA","United States","United States of America","U.S.A.","US"],
  CA: ["Canada","NA"],
  MX: ["Mexico","NA"],
  HN: ["Honduras","NA"],
  GT: ["Guatemala","NA"],
  SV: ["El Salvador","NA"],
  NI: ["Nicaragua","NA"],
  CR: ["Costa Rica","NA"],
  PA: ["Panama","NA"],
  BZ: ["Belize","NA"],
  CU: ["Cuba","NA"],
  JM: ["Jamaica","NA"],
  DO: ["Dominican Republic","NA"],
  PR: ["Puerto Rico","NA"],
  BS: ["Bahamas","NA"],
  TT: ["Trinidad and Tobago","NA","Trinidad & Tobago"],
  BB: ["Barbados","NA"],
  HT: ["Haiti","NA"],
  AR: ["Argentina","SA"],
  BR: ["Brazil","SA"],
  BO: ["Bolivia","SA"],
  PE: ["Peru","SA"],
  CO: ["Colombia","SA"],
  EC: ["Ecuador","SA"],
  VE: ["Venezuela","SA"],
  PY: ["Paraguay","SA"],
  UY: ["Uruguay","SA"],
  CL: ["Chile","SA"],
  GY: ["Guyana","SA"],
  SR: ["Suriname","SA"],
  GB: ["United Kingdom","EU","UK","England","Great Britain","Scotland","Wales"],
  IE: ["Ireland","EU"],
  FR: ["France","EU"],
  BE: ["Belgium","EU"],
  NL: ["Netherlands","EU","Holland","The Netherlands"],
  DE: ["Germany","EU"],
  AT: ["Austria","EU"],
  CH: ["Switzerland","EU"],
  IT: ["Italy","EU"],
  ES: ["Spain","EU"],
  PT: ["Portugal","EU"],
  GR: ["Greece","EU"],
  CY: ["Cyprus","EU"],
  NO: ["Norway","EU"],
  DK: ["Denmark","EU"],
  SE: ["Sweden","EU"],
  FI: ["Finland","EU"],
  EE: ["Estonia","EU"],
  LV: ["Latvia","EU"],
  LT: ["Lithuania","EU"],
  PL: ["Poland","EU"],
  CZ: ["Czechia","EU","Czech Republic"],
  SK: ["Slovakia","EU"],
  HU: ["Hungary","EU"],
  RO: ["Romania","EU"],
  BG: ["Bulgaria","EU"],
  RS: ["Serbia","EU"],
  HR: ["Croatia","EU"],
  SI: ["Slovenia","EU"],
  BA: ["Bosnia and Herzegovina","EU","Bosnia","Bosnia & Herzegovina"],
  MK: ["North Macedonia","EU","Macedonia"],
  AL: ["Albania","EU"],
  ME: ["Montenegro","EU"],
  XK: ["Kosovo","EU"],
  IS: ["Iceland","EU"],
  LU: ["Luxembourg","EU"],
  MT: ["Malta","EU"],
  UA: ["Ukraine","EU"],
  MD: ["Moldova","EU"],
  BY: ["Belarus","EU"],
  RU: ["Russia","EU"],
  FO: ["Faroe Islands","EU"],
  TR: ["Turkey","AS","Turkiye","Türkiye"],
  GE: ["Georgia","AS"],
  AM: ["Armenia","AS"],
  AZ: ["Azerbaijan","AS"],
  IL: ["Israel","AS"],
  JO: ["Jordan","AS"],
  AE: ["United Arab Emirates","AS","UAE"],
  QA: ["Qatar","AS"],
  BH: ["Bahrain","AS"],
  KW: ["Kuwait","AS"],
  SA: ["Saudi Arabia","AS"],
  OM: ["Oman","AS"],
  SG: ["Singapore","AS"],
  MY: ["Malaysia","AS"],
  TW: ["Taiwan","AS"],
  KR: ["South Korea","AS","Korea","Republic of Korea"],
  VN: ["Vietnam","AS","Viet Nam"],
  HK: ["Hong Kong","AS","Hong Kong SAR","Hong Kong SAR China"],
  MO: ["Macau","AS","Macao SAR China"],
  TH: ["Thailand","AS"],
  ID: ["Indonesia","AS"],
  PH: ["Philippines","AS"],
  CN: ["China","AS"],
  JP: ["Japan","AS"],
  MM: ["Myanmar","AS","Burma","Myanmar (Burma)"],
  KH: ["Cambodia","AS"],
  LA: ["Laos","AS"],
  IN: ["India","AS"],
  NP: ["Nepal","AS"],
  LK: ["Sri Lanka","AS"],
  BD: ["Bangladesh","AS"],
  MV: ["Maldives","AS"],
  PK: ["Pakistan","AS"],
  KZ: ["Kazakhstan","AS"],
  UZ: ["Uzbekistan","AS"],
  MN: ["Mongolia","AS"],
  KG: ["Kyrgyzstan","AS"],
  TJ: ["Tajikistan","AS"],
  TM: ["Turkmenistan","AS"],
  BN: ["Brunei","AS"],
  TL: ["Timor-Leste","AS","East Timor"],
  BT: ["Bhutan","AS"],
  IQ: ["Iraq","AS"],
  LB: ["Lebanon","AS"],
  AU: ["Australia","OC"],
  NZ: ["New Zealand","OC"],
  FJ: ["Fiji","OC"],
  PG: ["PNG","OC","Papua New Guinea"],
  WS: ["Samoa","OC"],
  AS: ["American Samoa","OC"],
  CK: ["Cook Islands","OC"],
  TO: ["Tonga","OC"],
  VU: ["Vanuatu","OC"],
  SB: ["Solomon Islands","OC"],
  NC: ["New Caledonia","OC"],
  PF: ["French Polynesia","OC"],
  GU: ["Guam","OC"],
  NR: ["Nauru","OC"],
  KI: ["Kiribati","OC"],
  TV: ["Tuvalu","OC"],
  MH: ["Marshall Islands","OC"],
  FM: ["Micronesia","OC"],
  PW: ["Palau","OC"],
  NU: ["Niue","OC"],
  EG: ["Egypt","AF"],
  ZA: ["South Africa","AF"],
  CI: ["Ivory Coast","AF","Cote d'Ivoire","Côte d’Ivoire"],
  GA: ["Gabon","AF"],
  GH: ["Ghana","AF"],
  NG: ["Nigeria","AF"],
  CM: ["Cameroon","AF"],
  CG: ["Congo","AF","Republic of the Congo","Congo - Brazzaville"],
  CD: ["DR Congo","AF","Democratic Republic of the Congo","DRC","Congo - Kinshasa"],
  KE: ["Kenya","AF"],
  UG: ["Uganda","AF"],
  RW: ["Rwanda","AF"],
  BI: ["Burundi","AF"],
  ET: ["Ethiopia","AF"],
  TZ: ["Tanzania","AF"],
  ZM: ["Zambia","AF"],
  ZW: ["Zimbabwe","AF"],
  BW: ["Botswana","AF"],
  NA: ["Namibia","AF"],
  MZ: ["Mozambique","AF"],
  MW: ["Malawi","AF"],
  AO: ["Angola","AF"],
  SN: ["Senegal","AF"],
  ML: ["Mali","AF"],
  BF: ["Burkina Faso","AF"],
  NE: ["Niger","AF"],
  TG: ["Togo","AF"],
  BJ: ["Benin","AF"],
  SL: ["Sierra Leone","AF"],
  LR: ["Liberia","AF"],
  MA: ["Morocco","AF"],
  DZ: ["Algeria","AF"],
  TN: ["Tunisia","AF"],
  MG: ["Madagascar","AF"],
  MU: ["Mauritius","AF"],
  SC: ["Seychelles","AF"],
  RE: ["Réunion","AF"],
  GM: ["Gambia","AF"],
  GN: ["Guinea","AF"],
  GQ: ["Equatorial Guinea","AF"],
  TD: ["Chad","AF"],
  CF: ["Central African Republic","AF"],
  SS: ["South Sudan","AF"],
  SD: ["Sudan","AF"],
  SO: ["Somalia","AF"],
  DJ: ["Djibouti","AF"],
  ER: ["Eritrea","AF"],
  LS: ["Lesotho","AF"],
  SZ: ["Eswatini","AF","Swaziland"],
  CV: ["Cape Verde","AF"],
};

var AIRPORTS = {
  JFK: ["New York (JFK)","US",40.64,-73.78],
  EWR: ["New York (Newark)","US",40.69,-74.17],
  LGA: ["New York (LaGuardia)","US",40.78,-73.87],
  BOS: ["Boston","US",42.36,-71.01],
  IAD: ["Washington (Dulles)","US",38.95,-77.46],
  DCA: ["Washington (National)","US",38.85,-77.04],
  BWI: ["Baltimore","US",39.18,-76.67],
  PHL: ["Philadelphia","US",39.87,-75.24],
  ATL: ["Atlanta","US",33.64,-84.43],
  MIA: ["Miami","US",25.8,-80.29],
  FLL: ["Fort Lauderdale","US",26.07,-80.15],
  MCO: ["Orlando","US",28.43,-81.31],
  TPA: ["Tampa","US",27.98,-82.53],
  ORD: ["Chicago (O'Hare)","US",41.98,-87.91],
  MDW: ["Chicago (Midway)","US",41.79,-87.75],
  DTW: ["Detroit","US",42.21,-83.35],
  MSP: ["Minneapolis","US",44.88,-93.22],
  STL: ["St. Louis","US",38.75,-90.37],
  MCI: ["Kansas City","US",39.3,-94.71],
  DFW: ["Dallas-Fort Worth","US",32.9,-97.04],
  DAL: ["Dallas (Love Field)","US",32.85,-96.85],
  IAH: ["Houston","US",29.98,-95.34],
  HOU: ["Houston","US",29.65,-95.28],
  AUS: ["Austin","US",30.19,-97.67],
  SAT: ["San Antonio","US",29.53,-98.47],
  DEN: ["Denver","US",39.86,-104.67],
  PHX: ["Phoenix","US",33.43,-112.01],
  LAS: ["Las Vegas","US",36.08,-115.15],
  SLC: ["Salt Lake City","US",40.79,-111.98],
  LAX: ["Los Angeles","US",33.94,-118.41],
  SFO: ["San Francisco","US",37.62,-122.38],
  SJC: ["San Jose (CA)","US",37.36,-121.93],
  OAK: ["Oakland","US",37.72,-122.22],
  SAN: ["San Diego","US",32.73,-117.19],
  SEA: ["Seattle","US",47.45,-122.31],
  PDX: ["Portland","US",45.59,-122.6],
  CLT: ["Charlotte","US",35.21,-80.95],
  RDU: ["Raleigh-Durham","US",35.88,-78.79],
  BNA: ["Nashville","US",36.12,-86.68],
  CLE: ["Cleveland","US",41.41,-81.85],
  CVG: ["Cincinnati","US",39.05,-84.67],
  IND: ["Indianapolis","US",39.72,-86.29],
  PIT: ["Pittsburgh","US",40.49,-80.23],
  MKE: ["Milwaukee","US",42.95,-87.9],
  MSY: ["New Orleans","US",29.99,-90.26],
  HNL: ["Honolulu","US",21.32,-157.92],
  ANC: ["Anchorage","US",61.17,-150],
  OKC: ["Oklahoma City","US",35.39,-97.6],
  TUL: ["Tulsa","US",36.2,-95.89],
  YYZ: ["Toronto","CA",43.68,-79.63],
  YUL: ["Montreal","CA",45.47,-73.74],
  YVR: ["Vancouver","CA",49.19,-123.18],
  YYC: ["Calgary","CA",51.11,-114.02],
  YOW: ["Ottawa","CA",45.32,-75.67],
  YEG: ["Edmonton","CA",53.31,-113.58],
  YWG: ["Winnipeg","CA",49.91,-97.24],
  YHZ: ["Halifax","CA",44.88,-63.51],
  MEX: ["Mexico City","MX",19.44,-99.07],
  TGZ: ["Tuxtla Gutierrez","MX",16.56,-93.02],
  GDL: ["Guadalajara","MX",20.52,-103.31],
  MTY: ["Monterrey","MX",25.78,-100.11],
  CUN: ["Cancun","MX",21.04,-86.88],
  TIJ: ["Tijuana","MX",32.54,-116.97],
  VSA: ["Villahermosa","MX",18,-92.82],
  SAP: ["San Pedro Sula","HN",15.45,-87.92],
  TGU: ["Tegucigalpa","HN",14.06,-87.22],
  GUA: ["Guatemala City","GT",14.58,-90.53],
  SAL: ["San Salvador","SV",13.44,-89.06],
  MGA: ["Managua","NI",12.14,-86.17],
  SJO: ["San Jose","CR",9.99,-84.21],
  PTY: ["Panama City","PA",9.07,-79.38],
  BZE: ["Belize City","BZ",17.54,-88.31],
  HAV: ["Havana","CU",22.99,-82.41],
  KIN: ["Kingston","JM",17.94,-76.79],
  PUJ: ["Punta Cana","DO",18.57,-68.36],
  SDQ: ["Santo Domingo","DO",18.43,-69.67],
  SJU: ["San Juan","US",18.44,-66],
  NAS: ["Nassau","BS",25.04,-77.47],
  POS: ["Port of Spain","TT",10.6,-61.34],
  BGI: ["Bridgetown","BB",13.07,-59.49],
  EZE: ["Buenos Aires","AR",-34.82,-58.54],
  AEP: ["Buenos Aires (Aeroparque)","AR",-34.56,-58.42],
  COR: ["Cordoba","AR",-31.32,-64.21],
  GRU: ["Sao Paulo","BR",-23.44,-46.47],
  CGH: ["Sao Paulo (Congonhas)","BR",-23.63,-46.66],
  GIG: ["Rio de Janeiro","BR",-22.81,-43.25],
  BSB: ["Brasilia","BR",-15.87,-47.92],
  CNF: ["Belo Horizonte","BR",-19.62,-43.97],
  SSA: ["Salvador","BR",-12.91,-38.32],
  REC: ["Recife","BR",-8.13,-34.92],
  FOR: ["Fortaleza","BR",-3.78,-38.53],
  POA: ["Porto Alegre","BR",-29.99,-51.17],
  CWB: ["Curitiba","BR",-25.53,-49.18],
  VCP: ["Campinas","BR",-23.01,-47.13],
  BEL: ["Belem","BR",-1.38,-48.48],
  MAO: ["Manaus","BR",-3.04,-60.05],
  VVI: ["Santa Cruz (Viru Viru)","BO",-17.64,-63.14],
  LPB: ["La Paz","BO",-16.51,-68.19],
  CBB: ["Cochabamba","BO",-17.42,-66.18],
  LIM: ["Lima","PE",-12.02,-77.11],
  CUZ: ["Cusco","PE",-13.54,-71.94],
  BOG: ["Bogota","CO",4.7,-74.15],
  MDE: ["Medellin","CO",6.16,-75.42],
  CLO: ["Cali","CO",3.54,-76.38],
  UIO: ["Quito","EC",-0.13,-78.36],
  GYE: ["Guayaquil","EC",-2.16,-79.88],
  CCS: ["Caracas","VE",10.6,-66.99],
  ASU: ["Asuncion","PY",-25.24,-57.52],
  MVD: ["Montevideo","UY",-34.84,-56.03],
  SCL: ["Santiago","CL",-33.39,-70.79],
  LHR: ["London (Heathrow)","GB",51.47,-0.46],
  LGW: ["London (Gatwick)","GB",51.15,-0.19],
  STN: ["London (Stansted)","GB",51.88,0.23],
  LTN: ["London (Luton)","GB",51.87,-0.37],
  MAN: ["Manchester","GB",53.35,-2.27],
  EDI: ["Edinburgh","GB",55.95,-3.37],
  GLA: ["Glasgow","GB",55.87,-4.43],
  BHX: ["Birmingham","GB",52.45,-1.75],
  BRS: ["Bristol","GB",51.38,-2.72],
  DUB: ["Dublin","IE",53.42,-6.27],
  BFS: ["Belfast","GB",54.66,-6.22],
  CDG: ["Paris (CDG)","FR",49.01,2.55],
  ORY: ["Paris (Orly)","FR",48.73,2.36],
  NCE: ["Nice","FR",43.66,7.22],
  LYS: ["Lyon","FR",45.73,5.09],
  MRS: ["Marseille","FR",43.44,5.22],
  TLS: ["Toulouse","FR",43.63,1.36],
  BRU: ["Brussels","BE",50.54,4.29],
  AMS: ["Amsterdam","NL",52.31,4.76],
  RTM: ["Rotterdam","NL",51.96,4.44],
  EIN: ["Eindhoven","NL",51.45,5.37],
  FRA: ["Frankfurt","DE",50.03,8.54],
  MUC: ["Munich","DE",48.35,11.79],
  BER: ["Berlin","DE",52.36,13.5],
  DUS: ["Dusseldorf","DE",51.29,6.77],
  HAM: ["Hamburg","DE",53.63,9.99],
  STR: ["Stuttgart","DE",48.69,9.22],
  CGN: ["Cologne","DE",50.87,7.14],
  HAJ: ["Hannover","DE",52.46,9.69],
  NUE: ["Nuremberg","DE",49.5,11.07],
  LEJ: ["Leipzig","DE",51.43,12.24],
  VIE: ["Vienna","AT",48.11,16.57],
  SZG: ["Salzburg","AT",47.79,13],
  INN: ["Innsbruck","AT",47.26,11.34],
  ZRH: ["Zurich","CH",47.46,8.55],
  GVA: ["Geneva","CH",46.24,6.11],
  BSL: ["Basel","CH",47.59,7.53],
  FCO: ["Rome","IT",41.8,12.25],
  MXP: ["Milan (Malpensa)","IT",45.63,8.72],
  LIN: ["Milan (Linate)","IT",45.45,9.28],
  VCE: ["Venice","IT",45.51,12.35],
  NAP: ["Naples","IT",40.89,14.29],
  BGY: ["Milan (Bergamo)","IT",45.67,9.7],
  BLQ: ["Bologna","IT",44.54,11.29],
  CTA: ["Catania","IT",37.47,15.07],
  MAD: ["Madrid","ES",40.49,-3.57],
  BCN: ["Barcelona","ES",41.3,2.08],
  AGP: ["Malaga","ES",36.67,-4.5],
  VLC: ["Valencia","ES",39.49,-0.48],
  PMI: ["Palma de Mallorca","ES",39.55,2.74],
  LIS: ["Lisbon","PT",38.78,-9.14],
  OPO: ["Porto","PT",41.25,-8.68],
  FAO: ["Faro","PT",37.01,-7.97],
  ATH: ["Athens","GR",37.94,23.94],
  SKG: ["Thessaloniki","GR",40.52,22.97],
  LCA: ["Larnaca","CY",34.88,33.62],
  PFO: ["Paphos","CY",34.72,32.49],
  OSL: ["Oslo","NO",60.19,11.1],
  BGO: ["Bergen","NO",60.29,5.22],
  TRD: ["Trondheim","NO",63.46,10.92],
  SVG: ["Stavanger","NO",58.88,5.64],
  KRS: ["Kristiansand","NO",58.2,8.09],
  CPH: ["Copenhagen","DK",55.62,12.66],
  BLL: ["Billund","DK",55.74,9.15],
  AAL: ["Aalborg","DK",57.09,9.85],
  ARN: ["Stockholm","SE",59.65,17.92],
  GOT: ["Gothenburg","SE",57.66,12.28],
  MMX: ["Malmo","SE",55.54,13.38],
  HEL: ["Helsinki","FI",60.32,24.96],
  TKU: ["Turku","FI",60.51,22.26],
  TMP: ["Tampere","FI",61.41,23.6],
  OUL: ["Oulu","FI",64.93,25.35],
  RVN: ["Rovaniemi","FI",66.56,25.83],
  TLL: ["Tallinn","EE",59.41,24.83],
  RIX: ["Riga","LV",56.92,23.97],
  VNO: ["Vilnius","LT",54.63,25.29],
  KUN: ["Kaunas","LT",54.96,24.08],
  WAW: ["Warsaw","PL",52.17,20.97],
  KRK: ["Krakow","PL",50.08,19.78],
  GDN: ["Gdansk","PL",54.38,18.47],
  WRO: ["Wroclaw","PL",51.1,16.89],
  KTW: ["Katowice","PL",50.47,19.08],
  POZ: ["Poznan","PL",52.42,16.83],
  PRG: ["Prague","CZ",50.1,14.26],
  BRQ: ["Brno","CZ",49.15,16.69],
  BTS: ["Bratislava","SK",48.17,17.21],
  KSC: ["Kosice","SK",48.66,21.24],
  BUD: ["Budapest","HU",47.44,19.26],
  OTP: ["Bucharest","RO",44.57,26.1],
  CLJ: ["Cluj-Napoca","RO",46.79,23.69],
  IAS: ["Iasi","RO",47.18,27.62],
  SOF: ["Sofia","BG",42.7,23.41],
  VAR: ["Varna","BG",43.23,27.83],
  BEG: ["Belgrade","RS",44.82,20.31],
  ZAG: ["Zagreb","HR",45.74,16.07],
  SPU: ["Split","HR",43.54,16.3],
  LJU: ["Ljubljana","SI",46.22,14.46],
  SJJ: ["Sarajevo","BA",43.82,18.33],
  SKP: ["Skopje","MK",41.96,21.62],
  TIA: ["Tirana","AL",41.41,19.72],
  TGD: ["Podgorica","ME",42.36,19.25],
  PRN: ["Pristina","XK",42.57,21.04],
  KEF: ["Reykjavik","IS",63.98,-22.61],
  LUX: ["Luxembourg","LU",49.62,6.2],
  MLA: ["Malta","MT",35.86,14.48],
  IST: ["Istanbul","TR",41.28,28.75],
  SAW: ["Istanbul (Sabiha)","TR",40.9,29.31],
  AYT: ["Antalya","TR",36.9,30.8],
  ESB: ["Ankara","TR",40.13,33],
  TBS: ["Tbilisi","GE",41.67,44.95],
  EVN: ["Yerevan","AM",40.15,44.4],
  GYD: ["Baku","AZ",40.47,50.05],
  TLV: ["Tel Aviv","IL",32.01,34.89],
  ETM: ["Eilat (Ramon)","IL",29.73,35.01],
  AMM: ["Amman","JO",31.72,35.99],
  CAI: ["Cairo","EG",30.12,31.41],
  HRG: ["Hurghada","EG",27.18,33.8],
  SSH: ["Sharm el-Sheikh","EG",27.98,34.4],
  DXB: ["Dubai","AE",25.25,55.36],
  AUH: ["Abu Dhabi","AE",24.43,54.65],
  DOH: ["Doha","QA",25.26,51.61],
  BAH: ["Bahrain","BH",26.27,50.63],
  KWI: ["Kuwait City","KW",29.23,47.98],
  RUH: ["Riyadh","SA",24.96,46.7],
  JED: ["Jeddah","SA",21.68,39.16],
  MCT: ["Muscat","OM",23.59,58.28],
  SIN: ["Singapore","SG",1.35,103.99],
  KUL: ["Kuala Lumpur","MY",2.75,101.71],
  PEN: ["Penang","MY",5.3,100.28],
  BKI: ["Kota Kinabalu","MY",5.94,116.05],
  TPE: ["Taipei","TW",25.08,121.23],
  KHH: ["Kaohsiung","TW",22.58,120.35],
  TSA: ["Taipei (Songshan)","TW",25.07,121.55],
  RMQ: ["Taichung","TW",24.26,120.62],
  ICN: ["Seoul (Incheon)","KR",37.47,126.45],
  GMP: ["Seoul (Gimpo)","KR",37.56,126.79],
  PUS: ["Busan","KR",35.18,128.94],
  CJU: ["Jeju","KR",33.51,126.49],
  TAE: ["Daegu","KR",35.89,128.66],
  HAN: ["Hanoi","VN",21.22,105.81],
  SGN: ["Ho Chi Minh City","VN",10.82,106.66],
  DAD: ["Da Nang","VN",16.04,108.2],
  HKG: ["Hong Kong","HK",22.31,113.92],
  MFM: ["Macau","MO",22.15,113.59],
  BKK: ["Bangkok","TH",13.68,100.75],
  DMK: ["Bangkok (Don Mueang)","TH",13.91,100.61],
  CNX: ["Chiang Mai","TH",18.77,98.96],
  HKT: ["Phuket","TH",8.11,98.32],
  CGK: ["Jakarta","ID",-6.13,106.66],
  DPS: ["Denpasar","ID",-8.75,115.17],
  SUB: ["Surabaya","ID",-7.38,112.79],
  KNO: ["Medan","ID",3.64,98.89],
  MNL: ["Manila","PH",14.51,121.02],
  CEB: ["Cebu","PH",10.31,123.98],
  DVO: ["Davao","PH",7.13,125.65],
  CRK: ["Clark","PH",15.19,120.56],
  PEK: ["Beijing","CN",40.08,116.58],
  PKX: ["Beijing (Daxing)","CN",39.5,116.4],
  PVG: ["Shanghai (Pudong)","CN",31.14,121.81],
  SHA: ["Shanghai (Hongqiao)","CN",31.2,121.34],
  CAN: ["Guangzhou","CN",23.39,113.3],
  SZX: ["Shenzhen","CN",22.64,113.81],
  CTU: ["Chengdu","CN",30.58,103.95],
  NRT: ["Tokyo (Narita)","JP",35.76,140.39],
  HND: ["Tokyo (Haneda)","JP",35.55,139.78],
  KIX: ["Osaka","JP",34.43,135.24],
  NGO: ["Nagoya","JP",34.86,136.8],
  FUK: ["Fukuoka","JP",33.59,130.45],
  CTS: ["Sapporo","JP",42.78,141.69],
  OKA: ["Okinawa","JP",26.2,127.65],
  RGN: ["Yangon","MM",16.91,96.13],
  VTE: ["Vientiane","LA",17.99,102.56],
  DEL: ["New Delhi","IN",28.57,77.1],
  BOM: ["Mumbai","IN",19.09,72.87],
  MAA: ["Chennai","IN",12.99,80.17],
  BLR: ["Bengaluru","IN",13.2,77.71],
  HYD: ["Hyderabad","IN",17.23,78.43],
  CCU: ["Kolkata","IN",22.65,88.45],
  COK: ["Kochi","IN",10.15,76.4],
  KTM: ["Kathmandu","NP",27.7,85.36],
  CMB: ["Colombo","LK",7.18,79.88],
  DAC: ["Dhaka","BD",23.84,90.4],
  MLE: ["Male","MV",4.19,73.53],
  ISB: ["Islamabad","PK",33.55,72.83],
  KHI: ["Karachi","PK",24.91,67.16],
  LHE: ["Lahore","PK",31.52,74.4],
  ALA: ["Almaty","KZ",43.35,77.04],
  NQZ: ["Astana","KZ",51.02,71.47],
  TAS: ["Tashkent","UZ",41.26,69.28],
  SYD: ["Sydney","AU",-33.95,151.18],
  MEL: ["Melbourne","AU",-37.67,144.84],
  BNE: ["Brisbane","AU",-27.38,153.12],
  ADL: ["Adelaide","AU",-34.95,138.53],
  PER: ["Perth","AU",-31.94,115.97],
  CBR: ["Canberra","AU",-35.31,149.2],
  OOL: ["Gold Coast","AU",-28.16,153.5],
  CNS: ["Cairns","AU",-16.89,145.75],
  DRW: ["Darwin","AU",-12.41,130.88],
  HBA: ["Hobart","AU",-42.84,147.51],
  AKL: ["Auckland","NZ",-37.01,174.79],
  WLG: ["Wellington","NZ",-41.33,174.8],
  CHC: ["Christchurch","NZ",-43.49,172.53],
  ZQN: ["Queenstown","NZ",-45.02,168.74],
  DUD: ["Dunedin","NZ",-45.93,170.2],
  NAN: ["Nadi","FJ",-17.76,177.44],
  SUV: ["Suva","FJ",-18.04,178.56],
  POM: ["Port Moresby","PG",-9.44,147.22],
  LAE: ["Lae","PG",-6.57,146.73],
  APW: ["Apia","WS",-13.83,-172.01],
  PPG: ["Pago Pago","AS",-14.33,-170.71],
  RAR: ["Rarotonga","CK",-21.2,-159.81],
  TBU: ["Nuku'alofa","TO",-21.24,-175.15],
  VLI: ["Port Vila","VU",-17.7,168.32],
  HIR: ["Honiara","SB",-9.43,160.05],
  NOU: ["Noumea","NC",-22.01,166.21],
  PPT: ["Papeete","PF",-17.55,-149.61],
  GUM: ["Guam","GU",13.48,144.8],
  INU: ["Nauru","NR",-0.55,166.92],
  TRW: ["Tarawa","KI",1.38,173.15],
  FUN: ["Funafuti","TV",-8.53,179.2],
  MAJ: ["Majuro","MH",7.06,171.27],
  CPT: ["Cape Town","ZA",-33.96,18.6],
  JNB: ["Johannesburg","ZA",-26.13,28.24],
  DUR: ["Durban","ZA",-29.61,31.12],
  PLZ: ["Port Elizabeth","ZA",-33.98,25.62],
  ELS: ["East London","ZA",-33.04,27.83],
  BFN: ["Bloemfontein","ZA",-29.09,26.3],
  GRJ: ["George","ZA",-34.01,22.38],
  HLA: ["Johannesburg (Lanseria)","ZA",-25.94,27.93],
  ABJ: ["Abidjan","CI",5.26,-3.93],
  LBV: ["Libreville","GA",0.46,9.41],
  ACC: ["Accra","GH",5.61,-0.17],
  KMS: ["Kumasi","GH",6.71,-1.59],
  LOS: ["Lagos","NG",6.58,3.32],
  ABV: ["Abuja","NG",9.01,7.26],
  PHC: ["Port Harcourt","NG",5.02,6.95],
  KAN: ["Kano","NG",12.05,8.52],
  DLA: ["Douala","CM",4.01,9.72],
  NSI: ["Yaounde","CM",3.72,11.55],
  YAO: ["Yaounde","CM",3.84,11.52],
  BZV: ["Brazzaville","CG",-4.25,15.25],
  PNR: ["Pointe Noire","CG",-4.82,11.89],
  FIH: ["Kinshasa","CD",-4.39,15.44],
  FBM: ["Lubumbashi","CD",-11.59,27.53],
  NBO: ["Nairobi","KE",-1.32,36.93],
  MBA: ["Mombasa","KE",-4.03,39.59],
  EBB: ["Kampala","UG",0.04,32.44],
  KGL: ["Kigali","RW",-1.97,30.14],
  BJM: ["Bujumbura","BI",-3.32,29.32],
  ADD: ["Addis Ababa","ET",8.98,38.8],
  DAR: ["Dar es Salaam","TZ",-6.88,39.2],
  ZNZ: ["Zanzibar","TZ",-6.22,39.22],
  JRO: ["Arusha","TZ",-3.43,37.07],
  LUN: ["Lusaka","ZM",-15.33,28.45],
  LVI: ["Livingstone","ZM",-17.82,25.82],
  HRE: ["Harare","ZW",-17.93,31.09],
  BUQ: ["Bulawayo","ZW",-20.02,28.62],
  VFA: ["Victoria Falls","ZW",-18.1,25.84],
  GBE: ["Gaborone","BW",-24.56,25.92],
  WDH: ["Windhoek","NA",-22.48,17.47],
  MPM: ["Maputo","MZ",-25.92,32.57],
  BLZ: ["Blantyre","MW",-15.68,34.97],
  LLW: ["Lilongwe","MW",-13.79,33.78],
  LAD: ["Luanda","AO",-8.86,13.23],
  DSS: ["Dakar","SN",14.67,-17.07],
  BKO: ["Bamako","ML",12.53,-7.95],
  OUA: ["Ouagadougou","BF",12.35,-1.51],
  NIM: ["Niamey","NE",13.48,2.18],
  LFW: ["Lome","TG",6.17,1.25],
  COO: ["Cotonou","BJ",6.36,2.38],
  FNA: ["Freetown","SL",8.62,-13.2],
  ROB: ["Monrovia","LR",6.23,-10.36],
  CMN: ["Casablanca","MA",33.37,-7.59],
  RAK: ["Marrakech","MA",31.61,-8.04],
  ALG: ["Algiers","DZ",36.69,3.22],
  TUN: ["Tunis","TN",36.85,10.23],
  TNR: ["Antananarivo","MG",-18.8,47.48],
  MRU: ["Port Louis","MU",-20.43,57.68],
  SEZ: ["Mahe","SC",-4.67,55.52],
  RUN: ["Reunion","RE",-20.89,55.51]
};

/* ===== Security.gs ===== */
/**
 * Security.gs - who may do what.
 *
 * Identity comes from Google itself (Session.getActiveUser). There is no password and no login form in this project.
 * The Agents worksheet is the allow-list: an email that is not there, or is not active, gets nothing.
 * Every call from the browser passes through api() in Code.gs, which calls requireUser_() before anything else.
 * Every change checks the allow-list a second time, directly in the sheet, under the lock (stillAllowed_).
 *
 * Google Apps Script lets a browser call any server function whose name does not end with an underscore.
 * That is why every helper in this project ends with "_". Keep it that way when you add code. The few public functions
 * are the page itself, api(), the menu commands (they refuse to run outside the Google Sheet) and dailyRoutine().
 *
 * Two ways to run the application (chosen in the deployment dialog, explained in the README):
 *   OWNER  "Execute as: Me". Only the owner can open the spreadsheet; the agents work through the application alone.
 *          Google reports the visitor's email only when visitor and owner belong to the same Google Workspace.
 *   USER   "Execute as: User accessing the web app". Works with every Google account, but each agent must be an editor
 *          of the spreadsheet, so an agent could also change cells by hand. Protections and the log reduce that risk.
 */

function currentEmail_() {
  var email = '';
  try { email = Session.getActiveUser().getEmail(); } catch (e) { email = ''; }
  return String(email || '').trim().toLowerCase();
}
function effectiveEmail_() {
  var email = '';
  try { email = Session.getEffectiveUser().getEmail(); } catch (e) { email = ''; }
  return String(email || '').trim().toLowerCase();
}

/** The allow-list, cached for half a minute so that the frequent update checks stay fast. Every change of a user clears it. */
function readAgents_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('agents');
  if (hit) return JSON.parse(hit);
  var sheet = getSpreadsheet_().getSheetByName('Agents');
  if (!sheet) throw err_('NOT_SET_UP', 'The database has not been set up yet.');
  var values = sheet.getDataRange().getValues(), heads = values[0].map(String);
  var list = values.slice(1).map(function (v) {
    var o = {}; heads.forEach(function (h, i) { o[h] = v[i]; });
    return { id: String(o.id), name: String(o.name), email: String(o.email || '').trim().toLowerCase(), role: String(o.role), active: String(o.active).toUpperCase() === 'TRUE' };
  }).filter(function (a) { return a.id; });
  cache.put('agents', JSON.stringify(list), 30);
  return list;
}

function forgetAgents_() { CacheService.getScriptCache().remove('agents'); }

function requireUser_() {
  var email = currentEmail_();
  if (!email) throw err_('NO_IDENTITY', 'Google did not identify your account. Sign in to Google and open the link again.');
  var agent = null;
  try {
    agent = readAgents_().filter(function (a) { return a.active && a.email === email; })[0];
  } catch (e) {
    // The person has no access to the spreadsheet itself. Do not reveal anything beyond that.
    if (e.code === 'NOT_SET_UP') throw e;
    throw err_('DENIED', 'This account is not authorised.');
  }
  if (!agent) throw err_('DENIED', 'This account is not authorised.');
  return agent;
}

function requireAdmin_() {
  var user = requireUser_();
  if (user.role !== 'ADMIN') throw err_('DENIED', 'Only an administrator can do this.');
  return user;
}

/**
 * Menu commands run only from the open Google Sheet. In a web page Google refuses getUi(), so nobody can start the
 * setup from the browser console, whatever account they use.
 */
function fromSheet_() {
  try { return SpreadsheetApp.getUi(); } catch (e) { throw err_('DENIED', 'Run this from the ENVISION 2027 menu in the Google Sheet.'); }
}

/** First installation: there is no administrator yet, so the person must be the one whose permissions the script uses. */
function requireInstaller_() {
  fromSheet_();
  var list = [], installed = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  try { list = readAgents_(); } catch (e) { if (installed && e.code !== 'NOT_SET_UP') throw err_('DENIED', 'This account is not authorised.'); }
  if (list.some(function (a) { return a.active && a.email && a.role === 'ADMIN'; })) return requireAdmin_();
  var active = currentEmail_();
  if (!active || active !== effectiveEmail_()) throw err_('DENIED', 'Run the setup from the Google Sheet, signed in as its owner.');
  return { id: 'SETUP', name: active, email: active, role: 'ADMIN', active: true, system: true };
}

function validEmail_(email) { return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email); }

/** Adds or changes an authorised person. At least one active administrator always remains. */
function saveAgent_(db, input) {
  var email = String(input.email || '').trim().toLowerCase(), name = cleanText_(input.name).slice(0, 80);
  var role = input.role === 'ADMIN' ? 'ADMIN' : 'AGENT', active = !!input.active;
  if (!name) throw err_('INVALID', 'Enter a name.');
  if (email && !validEmail_(email)) throw err_('INVALID', 'This is not a valid email address.');
  if (active && !email) throw err_('INVALID', 'An active user needs a Google account email.');
  if (email && db.all('Agents').some(function (a) { return a.id !== input.id && String(a.email).toLowerCase() === email; })) {
    throw err_('INVALID', 'This email already belongs to another user.');
  }
  var fields = { name: name, email: email, role: role, active: active }, row;
  if (input.id) {
    row = db.get('Agents', input.id);
    checkVersion_(row, input.version, 'Agents');
    db.update('Agents', row, fields, { entity: 'Agents', action: 'USER_CHANGED', groupId: '' });
  } else {
    row = db.insert('Agents', fields);
    db.log({ entity: 'Agents', entityId: row.id, action: 'USER_ADDED', next: name + ' <' + email + '> ' + role });
  }
  if (!db.all('Agents').some(function (a) { return a.active && a.email && a.role === 'ADMIN'; })) {
    throw err_('INVALID', 'At least one active administrator must remain.');
  }
  return { id: row.id, openGroups: active ? 0 : db.all('TravelGroups').filter(function (g) { return g.agentId === row.id && !g.archived; }).length };
}

/* ---------- access to the spreadsheet file itself ---------- */

/** OWNER or USER. The web application notices the real mode; before the first visit the answer given in the menu counts. */
function runMode_() {
  var p = PropertiesService.getScriptProperties();
  return p.getProperty('MODE_SEEN') || p.getProperty('MODE_CHOSEN') || 'USER';
}
function noteMode_(user) {
  var props = PropertiesService.getScriptProperties(), effective = effectiveEmail_(), seen = '';
  if (effective && effective !== user.email) seen = 'OWNER';
  else if (user.role !== 'ADMIN') seen = 'USER'; // an ordinary agent running with his own permissions
  if (seen && props.getProperty('MODE_SEEN') !== seen) props.setProperty('MODE_SEEN', seen);
}

/** Shares the spreadsheet with active users when the application needs it, and always takes it away from everybody who left. */
function syncSharing_(me) {
  var ss = getSpreadsheet_(), agents = readAgents_(), out = { shared: [], removed: [], failed: [] }, active = {}, owner = '';
  try { owner = String(ss.getOwner().getEmail()).toLowerCase(); } catch (e) { owner = effectiveEmail_(); }
  agents.forEach(function (a) { if (a.active && a.email) active[a.email] = 1; });
  agents.forEach(function (a) {
    if (!a.email || a.email === owner || a.email === me) return;
    try {
      var has = ss.getEditors().some(function (u) { return u.getEmail().toLowerCase() === a.email; });
      if (active[a.email] && runMode_() === 'USER') { if (!has) { ss.addEditor(a.email); out.shared.push(a.email); } }
      else if (has) { ss.removeEditor(a.email); out.removed.push(a.email); }
    } catch (e) { out.failed.push(a.email); }
  });
  try { protectSheets_(ss); } catch (e) { console.log('Protections: ' + e.message); }
  return out;
}

/** People and settings can be edited in the sheet only by administrators. In OWNER mode every worksheet is locked for everybody else. */
function protectSheets_(ss) {
  var admins = [], owner = runMode_() === 'OWNER';
  try { admins = readAgents_().filter(function (a) { return a.active && a.email && a.role === 'ADMIN'; }).map(function (a) { return a.email; }); } catch (e) { admins = []; }
  Object.keys(SCHEMA).forEach(function (n) {
    var s = ss.getSheetByName(n), strict = owner || n === 'Agents' || n === 'Settings';
    if (!s) return;
    var p = s.getProtections(SpreadsheetApp.ProtectionType.SHEET)[0] || s.protect();
    p.setDescription('Managed by the ENVISION 2027 application');
    p.setWarningOnly(!strict);
    if (!strict) return;
    p.removeEditors(p.getEditors());
    if (!owner && admins.length) p.addEditors(admins);
    if (p.canDomainEdit()) p.setDomainEdit(false);
  });
}

/* ===== Setup.gs ===== */
/**
 * Setup.gs - creates, repairs and updates the Google Sheets structure, and adds the ENVISION 2027 menu to the sheet.
 * The same command installs the project the first time and updates it later. It adds what is missing, makes a backup
 * before it changes existing data, and never deletes a record.
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('ENVISION 2027')
    .addItem('1. Set up or update the database', 'setupDatabase')
    .addItem('2. Authorise Avi and Yair', 'authoriseAgents')
    .addSeparator()
    .addItem('Create a backup', 'backupFromMenu')
    .addItem('Check the installation', 'checkInstallation')
    .addToUi();
}

var DEFAULT_SETTINGS = [
  ['PROJECT_NAME', 'ICEJ ENVISION 2027', 'Shown in the application header'],
  ['ORGANISATION', 'Amsalem Tours & Travel', 'Shown in the application header and on printed reports'],
  ['SHEET_NAME', 'ENVISION2027', 'Worksheet that the Excel import reads'],
  ['DEFAULT_CURRENCY', 'USD', 'Currency offered first in new bookings'],
  ['POLL_SECONDS', '10', 'How often each open screen checks for changes (5 to 120)'],
  ['DEADLINE_WARN_DAYS', '3', 'A ticketing deadline is marked urgent this many days ahead'],
  ['PASSPORT_MIN_MONTHS', '6', 'Passport validity to expect after the return date, in months'],
  ['BACKUP_KEEP', '20', 'How many backup files are kept (5 to 90)'],
  ['DAILY_BACKUP', 'OFF', 'ON creates a backup every night'],
  ['EMAIL_NOTIFICATIONS', 'OFF', 'ON lets agents choose to receive notices by email']
];
var DEFAULT_AGENTS = [{ name: 'Avi Cohen', role: 'ADMIN' }, { name: 'Yair Abizmil', role: 'AGENT' }];

var TAB_COLOURS = { Agents: '#8A97A6', Settings: '#8A97A6', ActivityLog: '#8A97A6', Backups: '#8A97A6', Operations: '#C9D1DA', Journal: '#C9D1DA' };

function setupDatabase() {
  var user = requireInstaller_(), ss = SpreadsheetApp.getActiveSpreadsheet() || getSpreadsheet_(), props = PropertiesService.getScriptProperties();
  var old = !!props.getProperty('REV') && !props.getProperty('SCHEMA_VERSION'), created = [], safety = null, moved = null, fixed = 0;
  if (Number(props.getProperty('SCHEMA_VERSION') || 0) > SCHEMA_VERSION) return say_('This code is older than the database. Install the newest version of the application first. Nothing was changed.');
  var newer = !old && !!props.getProperty('SCHEMA_VERSION') && props.getProperty('CODE_VERSION') !== APP_VERSION;
  if (old || newer) safety = copyDatabase_(user, 'BEFORE_UPDATE', 'Automatic copy before the update to version ' + APP_VERSION);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw new Error('Another change is being saved. Try again in a few seconds.');
  try {
    recover_(ss);
    Object.keys(SCHEMA).forEach(function (name) {
      var sheet = ss.getSheetByName(name);
      if (!sheet) { sheet = ss.insertSheet(name); created.push(name); }
      prepareSheet_(sheet, name);
    });
    // Remove the empty sheet that Google creates in every new file.
    ss.getSheets().forEach(function (s) { if (!SCHEMA[s.getName()] && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s); });
    props.setProperty('SPREADSHEET_ID', ss.getId());
    if (!props.getProperty('REV')) props.setProperties({ REV: '1', SCHEMA_VERSION: String(SCHEMA_VERSION) }, false);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }

  if (Number(props.getProperty('SCHEMA_VERSION') || 0) < SCHEMA_VERSION) moved = migrateDatabase_(user);
  withDb_(user, { action: 'setup' }, function (db) {
    DEFAULT_SETTINGS.forEach(function (s) {
      if (!db.find('Settings', s[0])) db.insert('Settings', { key: s[0], value: s[1], description: s[2], updatedAt: db.now, updatedBy: user.name });
    });
    if (!db.all('Agents').length) DEFAULT_AGENTS.forEach(function (a) { db.insert('Agents', { name: a.name, role: a.role, active: false, email: '' }); });
    if (safety) db.insert('Backups', safety);
    fixed = correctExisting_(db);
    db.refresh = true; // statuses, data problems and tasks follow the rules of the installed version
    db.log({ entity: 'System', action: 'SETUP', next: APP_VERSION, note: created.length ? 'Created: ' + created.join(', ') : 'Checked, nothing missing' });
  });
  props.setProperties({ CODE_VERSION: APP_VERSION, RULES_VERSION: APP_VERSION });
  forgetAgents_();
  try { protectSheets_(ss); } catch (e) { console.log('Protections: ' + e.message); }
  var people = readAgents_().some(function (a) { return a.active; });
  say_((moved ? 'The database was updated to version ' + APP_VERSION + '.\n\nAll records are still there: ' + Object.keys(moved.counts).map(function (n) { return moved.counts[n] + ' ' + n; }).join(', ') + '.' +
      (moved.found.falselyCompleted ? '\n\n' + moved.found.falselyCompleted + ' passengers were marked "completed" although no ticket was recorded. They now show their true ticketing status.' : '') +
      '\n\nA copy of the state before the update: ' + safety.name
    : (newer ? 'The database now works with version ' + APP_VERSION + '. All records are still there.\n\nA copy of the state before the update: ' + safety.name : 'The database is ready.') + (created.length ? '\n\nCreated: ' + created.join(', ') : '\n\nNothing was missing.')) +
    (fixed ? '\n\nApproved airport corrections were applied to ' + fixed + ' passengers.' : '') +
    (people ? '' : '\n\nNext step: ENVISION 2027 > 2. Authorise Avi and Yair.'));
}

function prepareSheet_(sheet, name) {
  var cols = SCHEMA[name], have = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String) : [];
  var headers = have.filter(String).concat(cols.map(function (c) { return c[0]; }).filter(function (c) { return have.indexOf(c) < 0; }));
  if (sheet.getMaxColumns() < headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setFontColor('#FFFFFF').setBackground('#14304F').setVerticalAlignment('middle');
  sheet.setFrozenRows(1); sheet.setTabColor(TAB_COLOURS[name] || '#14304F');
  // Plain text keeps dates, PNRs and ticket numbers exactly as they were written.
  headers.forEach(function (h, i) {
    var col = cols.filter(function (c) { return c[0] === h; })[0];
    if (sheet.getMaxRows() > 1) sheet.getRange(2, i + 1, sheet.getMaxRows() - 1, 1).setNumberFormat(col && col[1] === 'n' ? '0.##' : '@').setVerticalAlignment('top');
  });
  if (name === 'Operations' || name === 'Journal') sheet.hideSheet();
}

/** Asks for the two Google accounts and for the way the application will run, and sets the sharing accordingly. */
function authoriseAgents() {
  var user = requireInstaller_(), ui = fromSheet_(), asked = [], db = newDb_(user);
  db.all('Agents').forEach(function (a) {
    if (asked === null) return;
    var r = ui.prompt('Authorise ' + a.name, 'Google account email' + (a.email ? ' (now: ' + a.email + ', leave empty to keep it)' : '') + ':', ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) { asked = null; return; }
    asked.push({ id: a.id, version: a.version, name: a.name, role: a.role, email: r.getResponseText().trim() || a.email });
  });
  if (asked === null) return say_('Cancelled. Nothing was changed.');
  var domain = user.email.split('@')[1], same = domain !== 'gmail.com' && asked.every(function (a) { return !a.email || a.email.toLowerCase().split('@')[1] === domain; });
  var owner = same && ui.alert('How will the application run?', 'All accounts belong to ' + domain + '. The safer way is then "Execute as: Me" in the deployment: the agents work only through the application and cannot open this spreadsheet.\n\n' +
    'YES - I will deploy with "Execute as: Me" (recommended)\nNO - I will deploy with "Execute as: User accessing the web app"; this spreadsheet is shared with the agents', ui.ButtonSet.YES_NO) === ui.Button.YES;
  withDb_(user, { action: 'agents' }, function (tx) { asked.forEach(function (a) { a.active = !!a.email; saveAgent_(tx, a); }); });
  forgetAgents_();
  var props = PropertiesService.getScriptProperties();
  props.setProperty('MODE_CHOSEN', owner ? 'OWNER' : 'USER'); props.deleteProperty('MODE_SEEN');
  var share = syncSharing_(user.email);
  say_('Authorised: ' + asked.filter(function (a) { return a.email; }).map(function (a) { return a.name + ' (' + a.email + ')'; }).join(', ') +
    (share.shared.length ? '\n\nThe spreadsheet is now shared with: ' + share.shared.join(', ') : '') +
    (share.removed.length ? '\n\nThe spreadsheet is no longer shared with: ' + share.removed.join(', ') : '') +
    (share.failed.length ? '\n\nChange the sharing by hand (Share button) for: ' + share.failed.join(', ') : '') +
    '\n\nIn the deployment choose "Execute as: ' + (owner ? 'Me' : 'User accessing the web app') + '".');
}

function backupFromMenu() {
  fromSheet_();
  var out = createBackup_(requireAdmin_(), 'MANUAL', 'Created from the menu');
  say_('Backup created: ' + out.result.name + '\nIt is in your Google Drive.');
}

var CHECK_TEXT = { TABLES: 'Worksheets and columns', VERSION: 'Application / database version', PENDING: 'No unfinished change', IDENTITY: 'You are signed in as', MODE: 'The application runs as', AGENTS: 'Authorised people', SHARING: 'Nobody else can open the spreadsheet',
  PROTECTION: 'Worksheets are protected', BACKUP: 'Last backup', DAILY: 'Daily backup', EMAIL: 'Email notices', DATA: 'Problems in the data' };

function checkInstallation() {
  var user = requireInstaller_(), r = systemCheck_(user), bad = r.checks.filter(function (c) { return c.state === 'FAIL'; }).length;
  say_((bad ? 'Some points need attention. "Set up or update the database" repairs missing worksheets and columns.' : 'Everything essential is in place.') + '\n\n' +
    r.checks.map(function (c) { return (c.state + '    ').slice(0, 5) + CHECK_TEXT[c.key] + (c.value !== '' ? ': ' + c.value : ''); }).join('\n') +
    (r.integrity.problems.length ? '\n\n' + r.integrity.problems.slice(0, 10).map(function (p) { return p.id + ' ' + p.text; }).join('\n') : ''));
}

function say_(message) {
  try { SpreadsheetApp.getUi().alert('ENVISION 2027', message, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { console.log(message); }
}

/**
 * Somebody typed directly into a worksheet. The change is logged, the record gets a new version number
 * (so nobody overwrites it by mistake) and every open screen reloads.
 */
function onEdit(e) {
  var lock = LockService.getScriptLock(), held = false;
  try {
    var sheet = e.range.getSheet(), name = sheet.getName(), first = e.range.getRow(), rows = Math.min(e.range.getNumRows(), 200);
    if (!SCHEMA[name] || ['ActivityLog', 'Journal', 'Operations'].indexOf(name) >= 0 || first + rows - 1 < 2) return;
    if (name === 'Agents') forgetAgents_();
    held = lock.tryLock(10000);
    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String), v = headers.indexOf('version') + 1;
    if (v) {
      var from = Math.max(2, first), range = sheet.getRange(from, v, first + rows - from, 1);
      range.setValues(range.getValues().map(function (x) { return [x[0] === '' ? '' : Number(x[0]) + 1]; }));
    }
    var who = ''; try { who = e.user ? e.user.getEmail() : ''; } catch (x) { who = ''; }
    appendLog_(e.source, { userEmail: who, userName: who || 'Sheet editor', entity: name, entityId: first > 1 ? String(sheet.getRange(first, 1).getValue()) : '', action: 'SHEET_EDIT',
      field: e.range.getNumColumns() === 1 ? headers[e.range.getColumn() - 1] : e.range.getA1Notation(), previousValue: e.oldValue === undefined ? '' : e.oldValue, newValue: e.value === undefined ? '' : e.value, note: 'Edited directly in Google Sheets' });
    var props = PropertiesService.getScriptProperties();
    props.setProperties({ RELOAD_REV: props.getProperty('REV'), SHEET_EDITED: '1' });
  } catch (err) { console.error(err); } finally { if (held) lock.releaseLock(); }
}

/* ===== Tasks.gs ===== */
/**
 * Tasks.gs - the to-do list and the email copies of notices.
 *
 * Automatic tasks are worked out from the data after every change. One task covers one group (or one PNR), not one
 * passenger, and its key makes a second copy impossible. When the reason disappears, the task closes by itself.
 * A task that an agent ticked off stays closed until something new is added to its reason.
 */
var TASK_PRIORITY = {
  PROBLEM: 'URGENT', DEADLINE: 'URGENT', HANDLED_NO_PNR: 'HIGH', DATES_DIFFER: 'HIGH', SOURCE_REMOVED: 'HIGH', APPROVAL: 'HIGH',
  NO_AGENT: 'NORMAL', MISSING_DATES: 'NORMAL', MISSING_AIRPORT: 'NORMAL', NO_DEADLINE: 'NORMAL', NO_TICKETS: 'NORMAL', VISA: 'NORMAL', NAMES: 'LOW'
};

function today_() { return Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd'); }
function addDays_(iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

function detectTasks_(db) {
  var out = [], members = {}, bookings = {}, firstFlight = {}, today = today_(), warn = addDays_(today, Number(setting_(db, 'DEADLINE_WARN_DAYS', '3')));
  db.all('Passengers').forEach(function (p) { if (!p.archived) (members[p.groupId] = members[p.groupId] || []).push(p); });
  db.all('Bookings').forEach(function (b) { if (LIVE_BOOKING.indexOf(b.status) >= 0) (bookings[b.groupId] = bookings[b.groupId] || []).push(b); });
  db.all('FlightSegments').slice().sort(function (a, b) { return a.seq - b.seq; }).forEach(function (f) {
    var k = f.bookingId + f.direction;
    if (!f.removed && !firstFlight[k]) firstFlight[k] = f;
  });
  db.all('TravelGroups').forEach(function (g) {
    var pax = members[g.id] || [];
    if (g.archived || !pax.length) return;
    var add = function (type, list, o) {
      o = o || {};
      if (list && !list.length) return;
      out.push({ key: type + ':' + (o.bookingId || g.id), type: type, groupId: g.id, bookingId: o.bookingId || '', agentId: g.agentId, dueDate: o.due || '', priority: o.priority || TASK_PRIORITY[type],
        details: { n: list ? list.length : 0, of: pax.length, ids: (list || []).map(function (p) { return p.id; }), sign: o.sign || '' } });
    };
    var open = pax.filter(function (p) { return p.ticketing !== 'INDEPENDENT'; });
    if (!g.agentId) add('NO_AGENT');
    if (g.handling === 'PROBLEM') add('PROBLEM');
    if (g.handling === 'AWAITING_APPROVAL') add('APPROVAL');
    add('MISSING_AIRPORT', open.filter(function (p) { return !p.airport || airportUnclear_(p); }));
    add('MISSING_DATES', open.filter(function (p) { return !p.outboundDate || !p.returnDate; }));
    add('NAMES', open.filter(function (p) { return !p.nameVerified && p.ticketing !== 'TICKETED'; }));
    add('VISA', pax.filter(function (p) { return p.visa === 'Y' && p.visaStatus !== 'APPROVED'; }));
    add('SOURCE_REMOVED', pax.filter(function (p) { return p.sourceState === 'REMOVED'; }));
    if (g.handling === 'HANDLED') add('HANDLED_NO_PNR', open.filter(function (p) { return p.ticketing === 'NOT_BOOKED'; }));
    (bookings[g.id] || []).forEach(function (b) {
      var on = pax.filter(function (p) { return p.bookingId === b.id; }), bare = on.filter(function (p) { return p.ticketing !== 'TICKETED' && p.ticketing !== 'INDEPENDENT'; }), due = b.ticketingDeadline.slice(0, 10);
      var out1 = firstFlight[b.id + 'OUT'], ret1 = firstFlight[b.id + 'RET'];
      add('DATES_DIFFER', on.filter(function (p) {
        return (out1 && p.outboundDate && out1.depDate !== p.outboundDate) || (ret1 && p.returnDate && ret1.depDate !== p.returnDate);
      }), { bookingId: b.id });
      if (!bare.length) return;
      add('NO_TICKETS', bare, { bookingId: b.id, due: due, priority: b.status === 'TICKETING' || g.handling === 'HANDLED' ? 'HIGH' : 'NORMAL' });
      if (!due) add('NO_DEADLINE', null, { bookingId: b.id });
      else if (due <= warn) add('DEADLINE', null, { bookingId: b.id, due: due, sign: b.ticketingDeadline });
    });
  });
  return out;
}

function syncTasks_(db) {
  var now = {}, known = {};
  detectTasks_(db).forEach(function (t) { now[t.key] = t; });
  db.all('Tasks').forEach(function (r) { if (r.auto) known[r.key] = r; });
  Object.keys(now).forEach(function (k) {
    var t = now[k], r = known[k];
    if (!r) {
      t.auto = true; t.state = 'OPEN';
      db.insert('Tasks', t);
    } else {
      var had = (r.details && r.details.ids) || [], more = t.details.ids.some(function (id) { return had.indexOf(id) < 0; }) || (r.details && r.details.sign || '') !== t.details.sign;
      var f = { groupId: t.groupId, agentId: t.agentId, details: t.details, dueDate: t.dueDate };
      if (r.details && r.details.own) f.details.own = 1; else f.priority = t.priority; // a priority chosen by an agent stays
      if (r.state === 'CLEARED' || (r.state === 'DONE' && more)) { f.state = 'OPEN'; f.doneBy = ''; f.doneAt = ''; f.note = ''; }
      db.update('Tasks', r, f, { derived: true });
    }
    if (t.type === 'DEADLINE') notify_(db, t.agentId, 'DEADLINE', { groupId: t.groupId, text: t.details.sign, key: 'DEADLINE:' + t.bookingId + ':' + t.details.sign, self: true });
  });
  db.all('Tasks').forEach(function (r) {
    if (r.auto && r.state !== 'CLEARED' && !now[r.key]) db.update('Tasks', r, { state: 'CLEARED', doneAt: r.doneAt || db.now }, { derived: true });
    if (!r.auto && r.groupId && r.state === 'OPEN') { var g = db.find('TravelGroups', r.groupId); if (g && g.mergedInto) db.update('Tasks', r, { groupId: g.mergedInto }, { derived: true }); }
  });
}

/** Who may touch a task: its agent, its author, the owner of its group, or an administrator with a reason. */
function mayTask_(db, t) {
  if (t.groupId) { if (t.agentId !== db.user.id && t.createdBy !== db.user.name) mayWork_(db, db.get('TravelGroups', t.groupId), 'DATA'); return; }
  if (t.agentId && t.agentId !== db.user.id && t.createdBy !== db.user.name && db.user.role !== 'ADMIN') throw err_('NOT_OWNER', 'This task belongs to another agent.');
}

function taskSave_(db, d) {
  var f = d.fields || {}, out = {}, t;
  if (d.id) {
    t = db.get('Tasks', d.id); checkVersion_(t, d.version, 'Tasks'); mayTask_(db, t);
  }
  if (f.priority !== undefined) { if (PRIORITIES.indexOf(f.priority) < 0) throw err_('INVALID', 'Unknown priority.'); out.priority = f.priority; }
  if (f.note !== undefined) out.note = cleanText_(f.note).slice(0, 1000);
  if (!t || !t.auto) {
    if (f.title !== undefined || !t) { out.title = cleanText_(f.title).slice(0, 200); if (!out.title) throw err_('INVALID', 'Write what has to be done.'); }
    if (f.dueDate !== undefined) { out.dueDate = cleanText_(f.dueDate); if (out.dueDate && !DATE_RE.test(out.dueDate)) throw err_('INVALID', 'This is not a valid date: ' + out.dueDate); }
    if (f.agentId !== undefined) { if (f.agentId && !activeAgent_(db, f.agentId)) throw err_('INACTIVE', 'This person has no active account.'); out.agentId = f.agentId; }
  }
  if (t) {
    if (t.auto && out.priority) out.details = Object.assign({}, t.details, { own: 1 });
    db.update('Tasks', t, out, { entity: 'Tasks', action: 'TASK_CHANGED', skip: ['details'] });
  } else {
    if (d.groupId) out.groupId = db.get('TravelGroups', d.groupId).id;
    out.type = 'MANUAL'; out.state = 'OPEN'; out.priority = out.priority || 'NORMAL'; out.agentId = out.agentId === undefined ? db.user.id : out.agentId;
    t = db.insert('Tasks', out);
    t.key = 'MANUAL:' + t.id;
    db.log({ entity: 'Tasks', entityId: t.id, groupId: t.groupId, action: 'TASK_ADDED', next: t.title });
  }
  if (out.agentId) notify_(db, out.agentId, 'TASK', { groupId: t.groupId, text: t.title });
  return { id: t.id };
}

function taskState_(db, d) {
  (d.items || []).forEach(function (it) {
    var t = db.get('Tasks', it.id); checkVersion_(t, it.version, 'Tasks'); mayTask_(db, t);
    if (t.state === 'CLEARED') throw err_('INVALID', 'This task is already closed.');
    db.update('Tasks', t, d.done ? { state: 'DONE', doneBy: db.user.name, doneAt: db.now, note: d.note !== undefined ? cleanText_(d.note).slice(0, 1000) : t.note } : { state: 'OPEN', doneBy: '', doneAt: '' },
      { entity: 'Tasks', action: d.done ? 'TASK_DONE' : 'TASK_REOPENED', skip: ['doneBy', 'doneAt', 'note'], note: [t.title || t.type, d.note].filter(Boolean).join(': ') });
  });
}

/* ---------- email copies of notices ---------- */

var MAIL_SUBJECT = {
  ASSIGNED: 'A group was assigned to you', TRANSFERRED: 'A group was transferred to you', TRANSFER_REQUEST: 'A colleague asks you to transfer a group', TRANSFER_DECLINED: 'Your transfer request was declined',
  RELEASED: 'A group was released', NEW_PASSENGER: 'New passengers in your group', PASSENGER_CHANGED: 'Passenger details changed in your group', DEADLINE: 'A ticketing deadline is close',
  URGENT: 'A group needs urgent attention', NEW_ISSUE: 'A new data problem in your group', COMMENT: 'A colleague added a note', OVERRIDE: 'An administrator changed your group', TASK: 'A task was added to your list'
};

/** Off by default. Both the general setting and the agent's own preference must be on. No passenger names are sent. */
function sendEmails_(db) {
  if (!db || !db.notified.length || !db.tables.Notifications) return;
  try {
    if (setting_(db, 'EMAIL_NOTIFICATIONS', 'OFF') !== 'ON') return;
    var url = '';
    try { url = ScriptApp.getService().getUrl() || ''; } catch (e) { url = ''; }
    db.notified.forEach(function (n) {
      var a = activeAgent_(db, n.toAgentId);
      if (!a || !readPrefs_(a.id).email || MailApp.getRemainingDailyQuota() < 5) return;
      var g = n.groupId && db.find('TravelGroups', n.groupId), subject = MAIL_SUBJECT[n.type] || 'A new notice';
      MailApp.sendEmail({ to: a.email, subject: 'ENVISION 2027: ' + subject, name: 'ENVISION 2027',
        body: subject + (g ? ': ' + g.id + ', ' + groupTitle_(g) : '') + '.\nFrom: ' + n.fromName + '\n\nOpen the application to see the details' + (url ? ':\n' + url : '.') });
    });
  } catch (e) { console.error('Email: ' + e.message); } // the change itself is already saved
}
