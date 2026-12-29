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
