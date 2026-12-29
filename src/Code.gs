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
