/**
 * Code.gs - the web application entry point.
 * ICEJ ENVISION 2027 flight operations, Amsalem Tours & Travel.
 *
 * doGet() serves the page. The page contains no passenger data; it asks for data through api(), which checks
 * the signed-in Google account on every call before it reads or writes anything.
 */

function doGet() {
  var state = 'OK';
  try { requireUser_(); } catch (e) { state = e.code === 'NOT_SET_UP' ? 'SETUP' : 'DENIED'; }
  if (state !== 'OK') return messagePage_(state);
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('ICEJ ENVISION 2027 | Flight Operations Center')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function messagePage_(state) {
  var email = currentEmail_().replace(/[<>&"]/g, ''), setup = state === 'SETUP';
  var html = '<!DOCTYPE html><html lang="en"><head><base target="_top"></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 Inter,Arial,sans-serif;color:#0F2740;background:linear-gradient(#0B3A63 0,#12708F 46%,#FFB86B 47%,#FFE3C4 70%,#fff 100%)">' +
    '<main style="background:#fff;border-radius:14px;padding:32px;max-width:420px;margin:16px">' +
    '<h1 style="font-size:22px;margin:0 0 8px">' + (setup ? 'The database is not ready yet' : 'You do not have access') + '</h1>' +
    '<p style="margin:0 0 12px">' + (setup ? 'Open the Google Sheet, choose the ENVISION 2027 menu and run "Set up the database".' :
      'This system is open only to authorised staff of Amsalem Tours &amp; Travel. Ask an administrator to add your Google account, or switch to the account that has access.') + '</p>' +
    (email && !setup ? '<p style="margin:0;color:#52667A">Signed in as <b dir="ltr">' + email + '</b></p>' : '') + '</main></body></html>';
  return HtmlService.createHtmlOutput(html).setTitle('ICEJ ENVISION 2027').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Used inside Index.html to pull in the other HTML files. */
function include_(name) { return HtmlService.createHtmlOutputFromFile(name).getContent(); }

/* ---------- the one door between the browser and the data ---------- */

/** Actions that change data. Each one receives an open unit of work and runs under the lock. */
var WRITE_ACTIONS = {
  'group.assign': groupAssignAction_, 'group.status': groupStatusAction_, 'group.update': groupUpdateAction_, 'group.comment': groupCommentAction_,
  'group.split': groupSplitAction_, 'group.merge': groupMergeAction_,
  'pax.update': paxUpdateAction_, 'pax.create': paxCreateAction_, 'pax.archive': paxArchiveAction_, 'pax.names': paxNamesAction_, 'pax.tickets': paxTicketsAction_, 'pax.status': paxStatusAction_,
  'booking.save': bookingSaveAction_, 'booking.confirm': bookingConfirmAction_, 'booking.removePax': bookingRemovePaxAction_, 'booking.cancel': bookingCancelAction_,
  'issue.resolve': issueResolveAction_, 'issue.reopen': issueReopenAction_, 'issue.scan': issueScanAction_
};
// Thin wrappers: files load in any order, so the table above must not point at functions through variables of other files.
function groupAssignAction_(db, d) { return groupAssign_(db, d); }
function groupStatusAction_(db, d) { return groupStatus_(db, d); }
function groupUpdateAction_(db, d) { return groupUpdate_(db, d); }
function groupCommentAction_(db, d) { return groupComment_(db, d); }
function groupSplitAction_(db, d) { return groupSplit_(db, d); }
function groupMergeAction_(db, d) { return groupMerge_(db, d); }
function paxUpdateAction_(db, d) { return passengerUpdate_(db, d); }
function paxCreateAction_(db, d) { return passengerCreate_(db, d); }
function paxArchiveAction_(db, d) { return passengerArchive_(db, d); }
function paxNamesAction_(db, d) { return namesSave_(db, d); }
function paxTicketsAction_(db, d) { return ticketsSave_(db, d); }
function paxStatusAction_(db, d) { return passengerStatus_(db, d); }
function bookingSaveAction_(db, d) { return bookingSave_(db, d); }
function bookingConfirmAction_(db, d) { return bookingConfirm_(db, d); }
function bookingRemovePaxAction_(db, d) { return bookingRemovePax_(db, d); }
function bookingCancelAction_(db, d) { return bookingCancel_(db, d); }
function issueResolveAction_(db, d) { return issueResolve_(db, d); }
function issueReopenAction_(db, d) { return issueReopen_(db, d); }
function issueScanAction_(db) { return scanIssues_(db); }

function api(action, json) {
  try {
    var user = requireUser_(), data = json ? JSON.parse(json) : {}, out;
    if (Object.prototype.hasOwnProperty.call(WRITE_ACTIONS, action)) out = withDb_(user, function (db) { return WRITE_ACTIONS[action](db, data); });
    else out = readAction_(user, action, data);
    return JSON.stringify({ ok: true, data: out });
  } catch (e) {
    if (!e.code) console.error(action + ': ' + e.message + '\n' + e.stack);
    return JSON.stringify({ ok: false, error: { code: e.code || 'SERVER', message: e.code ? e.message : 'Something went wrong on the server. Nothing was saved. Try again.', data: e.data || null } });
  }
}

function readAction_(user, action, d) {
  switch (action) {
    case 'bootstrap': return bootstrap_(user);
    case 'poll': return poll_(user, Number(d.since || 0));
    case 'log.query': return logQuery_(d);
    case 'prefs.save': return prefsSave_(user, d);
    case 'seen': return withDb_(user, function (db) { db.update('Agents', db.get('Agents', user.id), { seenAt: db.now }); });
    case 'import.preview': return importPreview_(user, d.name, d.base64);
    case 'import.apply': return importApply_(user, d.name, d.base64, d.hash, d.choices);
    case 'import.history': return newDb_(user).all('ImportHistory').map(function (h) { return { id: h.id, ts: h.ts, userName: h.userName, fileName: h.fileName, rows: h.rows, added: h.added, changed: h.changed, unchanged: h.unchanged, duplicates: h.duplicates, warnings: h.warnings, countries: (h.summary && h.summary.countries) || [] }; }).reverse();
    case 'backup.create': return createBackup_(user, cleanText_(d.reason));
    case 'backup.restore':
      requireAdmin_();
      if (d.confirmText !== 'RESTORE') throw err_('INVALID', 'Type RESTORE to confirm.');
      return restoreBackup_(user, d.id);
    case 'agent.save':
      requireAdmin_();
      var saved = withDb_(user, function (db) { saveAgent_(db, d); });
      forgetAgents_();
      return saved;
    case 'setting.save': requireAdmin_(); return withDb_(user, function (db) { settingSave_(db, d); });
    default: throw err_('INVALID', 'Unknown action.');
  }
}

function bootstrap_(user) {
  var db = newDb_(user), agent = db.get('Agents', user.id);
  return {
    me: { id: agent.id, name: agent.name, email: agent.email, role: agent.role, lang: agent.lang || 'en', theme: agent.theme || 'light', seenAt: agent.seenAt },
    rev: db.baseRev, tables: snapshot_(db, 0), log: recentLog_(250),
    reference: { airports: AIRPORTS, countries: COUNTRIES, regions: REGIONS, codeProposals: CODE_PROPOSALS }
  };
}

/** Called every few seconds by every open screen. When nothing changed it costs one property read. */
function poll_(user, since) {
  var props = PropertiesService.getScriptProperties().getProperties(), rev = Number(props.REV || 0);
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

function prefsSave_(user, d) {
  return withDb_(user, function (db) {
    var f = {};
    if (d.lang) f.lang = d.lang === 'he' ? 'he' : 'en';
    if (d.theme) f.theme = d.theme === 'dark' ? 'dark' : 'light';
    db.update('Agents', db.get('Agents', user.id), f);
  });
}

var EDITABLE_SETTINGS = { DEFAULT_CURRENCY: /^[A-Z]{3}$/, POLL_SECONDS: /^([5-9]|[1-9]\d|1[01]\d|120)$/, DEADLINE_WARN_DAYS: /^\d{1,2}$/, PASSPORT_MIN_MONTHS: /^\d{1,2}$/, SHEET_NAME: /^.{1,60}$/ };

function settingSave_(db, d) {
  var value = cleanText_(d.value), row = db.get('Settings', d.key);
  if (!EDITABLE_SETTINGS[d.key] || !EDITABLE_SETTINGS[d.key].test(value)) throw err_('INVALID', 'This value is not allowed here.');
  checkVersion_(row, d.version, 'Settings');
  db.update('Settings', row, { value: value }, { entity: 'Settings', action: 'SETTING_CHANGED', groupId: '' });
  if (d.key === 'PASSPORT_MIN_MONTHS') scanIssues_(db);
}
