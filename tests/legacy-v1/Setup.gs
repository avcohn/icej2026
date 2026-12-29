/**
 * Setup.gs - creates and repairs the Google Sheets structure, and adds the ENVISION 2027 menu to the sheet.
 * The setup can be run again at any time: it adds what is missing and never deletes or overwrites data.
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('ENVISION 2027')
    .addItem('1. Set up the database', 'setupDatabase')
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
  ['BACKUPS', '[]', 'List of backup files, kept by the application']
];
var DEFAULT_AGENTS = [{ name: 'Avi Cohen', role: 'ADMIN' }, { name: 'Yair Abizmil', role: 'AGENT' }];

var TAB_COLOURS = { Passengers: '#1D6FB8', TravelGroups: '#12808F', Bookings: '#1E9E78', FlightSegments: '#1E9E78', Agents: '#0B3A63', ActivityLog: '#E4577E', Settings: '#0B3A63', DataIssues: '#F08A24', ImportHistory: '#F9B44E' };

function setupDatabase() {
  var user = requireInstaller_(), ss = SpreadsheetApp.getActiveSpreadsheet() || getSpreadsheet_(), props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw new Error('Another change is being saved. Try again in a few seconds.');
  var created = [];
  try {
    Object.keys(SCHEMA).forEach(function (name) {
      var sheet = ss.getSheetByName(name);
      if (!sheet) { sheet = ss.insertSheet(name); created.push(name); }
      prepareSheet_(sheet, name);
    });
    // Remove the empty sheet that Google creates in every new file.
    ss.getSheets().forEach(function (s) { if (!SCHEMA[s.getName()] && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s); });
    props.setProperty('SPREADSHEET_ID', ss.getId());
    if (!props.getProperty('REV')) props.setProperty('REV', '1');
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }

  withDb_(user, function (db) {
    DEFAULT_SETTINGS.forEach(function (s) {
      if (!db.find('Settings', s[0])) db.insert('Settings', { key: s[0], value: s[1], description: s[2], updatedAt: db.now, updatedBy: user.name });
    });
    if (!db.all('Agents').length) DEFAULT_AGENTS.forEach(function (a) { db.insert('Agents', { name: a.name, role: a.role, active: false, email: '', lang: 'en', theme: 'light' }); });
    db.log({ entity: 'System', action: 'SETUP', next: created.length ? 'Created: ' + created.join(', ') : 'Checked, nothing missing' });
  });
  forgetAgents_();
  say_('The database is ready.' + (created.length ? '\n\nCreated: ' + created.join(', ') : '\n\nNothing was missing.') + '\n\nNext step: ENVISION 2027 > 2. Authorise Avi and Yair.');
}

function prepareSheet_(sheet, name) {
  var cols = SCHEMA[name], have = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String) : [];
  var headers = have.filter(String).concat(cols.map(function (c) { return c[0]; }).filter(function (c) { return have.indexOf(c) < 0; }));
  if (sheet.getMaxColumns() < headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setFontColor('#FFFFFF').setBackground('#0B3A63').setVerticalAlignment('middle');
  sheet.setFrozenRows(1); sheet.setTabColor(TAB_COLOURS[name]);
  // Plain text keeps dates, PNRs and ticket numbers exactly as they were written.
  headers.forEach(function (h, i) {
    var col = cols.filter(function (c) { return c[0] === h; })[0];
    if (sheet.getMaxRows() > 1) sheet.getRange(2, i + 1, sheet.getMaxRows() - 1, 1).setNumberFormat(col && col[1] === 'n' ? '0.##' : '@').setVerticalAlignment('top');
  });
  if (!sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) {
    sheet.protect().setDescription('Managed by the flight operations application').setWarningOnly(true);
  }
}

/** Asks for the two Google accounts, activates them and shares the spreadsheet with them. */
function authoriseAgents() {
  var user = requireInstaller_(), ui = SpreadsheetApp.getUi(), asked = [];
  var db = newDb_(user);
  db.all('Agents').forEach(function (a) {
    if (asked === null) return;
    var r = ui.prompt('Authorise ' + a.name, 'Google account email' + (a.email ? ' (now: ' + a.email + ', leave empty to keep it)' : '') + ':', ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) { asked = null; return; }
    asked.push({ id: a.id, version: a.version, name: a.name, role: a.role, email: r.getResponseText().trim() || a.email });
  });
  if (asked === null) return say_('Cancelled. Nothing was changed.');
  withDb_(user, function (tx) { asked.forEach(function (a) { a.active = !!a.email; saveAgent_(tx, a); }); });
  forgetAgents_();
  var ss = getSpreadsheet_(), shared = [], failed = [];
  asked.forEach(function (a) {
    if (!a.email || a.email.toLowerCase() === user.email) return;
    try { ss.addEditor(a.email); shared.push(a.email); } catch (e) { failed.push(a.email); }
  });
  say_('Authorised: ' + asked.filter(function (a) { return a.email; }).map(function (a) { return a.name + ' (' + a.email + ')'; }).join(', ') +
    (shared.length ? '\n\nThe spreadsheet is now shared with: ' + shared.join(', ') : '') +
    (failed.length ? '\n\nShare the spreadsheet by hand (Share button, Editor) with: ' + failed.join(', ') : ''));
}

function backupFromMenu() {
  var out = createBackup_(requireUser_(), 'Created from the menu');
  say_('Backup created: ' + out.result.name + '\nIt is in your Google Drive.');
}

function checkInstallation() {
  var user = requireInstaller_(), ss = getSpreadsheet_(), lines = [], ok = true;
  Object.keys(SCHEMA).forEach(function (n) {
    var s = ss.getSheetByName(n), miss = [];
    if (s) { var h = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0].map(String); miss = SCHEMA[n].filter(function (c) { return h.indexOf(c[0]) < 0; }).map(function (c) { return c[0]; }); }
    if (!s || miss.length) ok = false;
    lines.push((s && !miss.length ? 'OK   ' : 'FIX  ') + n + (s ? ' - ' + Math.max(0, s.getLastRow() - 1) + ' rows' : ' - missing') + (miss.length ? ' - missing columns: ' + miss.join(', ') : ''));
  });
  var people = readAgents_().filter(function (a) { return a.active; });
  lines.push('', 'Authorised accounts: ' + (people.map(function (a) { return a.name + ' (' + a.email + ')'; }).join(', ') || 'none yet'), 'You are signed in as: ' + user.email);
  say_((ok ? 'Everything is in place.' : 'Run "Set up the database" to repair the lines marked FIX.') + '\n\n' + lines.join('\n'));
}

function say_(message) {
  try { SpreadsheetApp.getUi().alert('ENVISION 2027', message, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { console.log(message); }
}

/**
 * Somebody typed directly into a worksheet. The change is logged, the record gets a new version number
 * (so nobody overwrites it by mistake) and every open screen reloads.
 */
function onEdit(e) {
  try {
    var sheet = e.range.getSheet(), name = sheet.getName(), first = e.range.getRow(), rows = Math.min(e.range.getNumRows(), 200);
    if (!SCHEMA[name] || name === 'ActivityLog' || first + rows - 1 < 2) return;
    var props = PropertiesService.getScriptProperties(), rev = Number(props.getProperty('REV') || 0) + 1;
    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String), v = headers.indexOf('version') + 1;
    if (v) {
      var from = Math.max(2, first), range = sheet.getRange(from, v, first + rows - from, 1);
      range.setValues(range.getValues().map(function (x) { return [x[0] === '' ? '' : Number(x[0]) + 1]; }));
    }
    props.setProperties({ REV: String(rev), RELOAD_REV: String(rev) }, false);
    if (name === 'Agents') forgetAgents_();
    var who = ''; try { who = e.user ? e.user.getEmail() : ''; } catch (x) { who = ''; }
    appendRows_(e.source.getSheetByName('ActivityLog'), 'ActivityLog', [{ id: 'LOG-' + rev + '-SHEET', ts: new Date().toISOString(), userEmail: who, userName: who || 'Sheet editor', entity: name,
      entityId: first > 1 ? String(sheet.getRange(first, 1).getValue()) : '', groupId: '', action: 'SHEET_EDIT', field: e.range.getNumColumns() === 1 ? headers[e.range.getColumn() - 1] : e.range.getA1Notation(),
      previousValue: e.oldValue === undefined ? '' : String(e.oldValue), newValue: e.value === undefined ? '' : String(e.value), note: 'Edited directly in Google Sheets', rev: rev }]);
  } catch (err) { console.error(err); }
}
