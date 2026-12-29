/**
 * Security.gs - who may do what.
 *
 * Identity comes from Google itself (Session.getActiveUser). There is no password and no login form in this project.
 * The Agents worksheet is the allow-list: an email that is not there, or is not active, gets nothing.
 * Every call from the browser passes through api() in Code.gs, which calls requireUser_() before anything else.
 *
 * Google Apps Script lets a browser call any server function whose name does not end with an underscore.
 * That is why every helper in this project ends with "_". Keep it that way when you add code.
 */

function currentEmail_() {
  var email = '';
  try { email = Session.getActiveUser().getEmail(); } catch (e) { email = ''; }
  return String(email || '').trim().toLowerCase();
}

/** The allow-list, cached for a minute so that the frequent update checks stay fast. */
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
  cache.put('agents', JSON.stringify(list), 60);
  return list;
}

function forgetAgents_() { CacheService.getScriptCache().remove('agents'); }

function requireUser_() {
  var email = currentEmail_();
  if (!email) throw err_('DENIED', 'Google did not identify your account. Sign in to Google and open the link again.');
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
 * First installation: there is no administrator yet, so the person running the setup must be the one
 * whose permissions the script is using. A visitor of the web application can never pass this check.
 */
function requireInstaller_() {
  var list = [];
  try { list = readAgents_(); } catch (e) { list = []; }
  if (list.some(function (a) { return a.active && a.email && a.role === 'ADMIN'; })) return requireAdmin_();
  var active = currentEmail_(), effective = '';
  try { effective = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase(); } catch (e) { effective = ''; }
  if (!active || active !== effective) throw err_('DENIED', 'Run the setup from the Google Sheet, signed in as its owner.');
  return { id: 'SETUP', name: active, email: active, role: 'ADMIN', active: true };
}

function validEmail_(email) { return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email); }

/** Adds or changes an authorised person. At least one active administrator always remains. */
function saveAgent_(db, input) {
  var email = String(input.email || '').trim().toLowerCase(), name = String(input.name || '').trim();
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
  return row;
}
