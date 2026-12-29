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
