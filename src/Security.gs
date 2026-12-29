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
