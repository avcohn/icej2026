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
