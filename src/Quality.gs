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
