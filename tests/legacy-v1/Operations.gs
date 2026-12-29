/**
 * Operations.gs - the rules of the flight desk: names, travel groups, ownership, statuses, bookings, tickets.
 * Functions here change records only through db.update / db.insert, so every change is versioned and logged.
 */
var STATUSES = ['UNASSIGNED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_INFO', 'BOOKED', 'AWAITING_TICKETING', 'COMPLETED', 'ISSUE'];
var PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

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
      groupKey: want.key, origin: 'AUTO', status: owner ? 'ASSIGNED' : 'UNASSIGNED', priority: current ? current.priority : 'NORMAL' });
    if (!quiet) db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'GROUP_CREATED', next: groupTitle_(g) });
  }
  joinGroup_(db, p, g, quiet ? null : 'GROUP_MOVED');
  if (current) archiveIfEmpty_(db, current);
  return g;
}

function groupTitle_(g) { return (g.airport || g.country || '?') + ' ' + (g.outboundDate ? g.outboundDate + ' / ' + g.returnDate : 'set aside'); }

function joinGroup_(db, p, g, action) {
  var before = p.groupId, fields = { groupId: g.id };
  if (p.status !== 'COMPLETED') {
    var booked = ['BOOKED', 'AWAITING_TICKETING', 'COMPLETED'].indexOf(g.status) >= 0;
    fields.status = booked ? 'IN_PROGRESS' : g.status; fields.statusOwn = booked;
  }
  db.update('Passengers', p, fields);
  if (action) db.log({ entity: 'Passengers', entityId: p.id, groupId: g.id, action: action, field: 'groupId', prev: before, next: g.id });
  if (g.status === 'COMPLETED' && p.status !== 'COMPLETED') {
    db.update('TravelGroups', g, { status: 'IN_PROGRESS' }, { action: 'STATUS', note: 'Reopened: a passenger joined the group' });
  }
}

function archiveIfEmpty_(db, g) {
  if (activePax_(db, g.id).length || g.archived) return;
  if (db.all('Bookings').some(function (b) { return b.groupId === g.id && ['CONFIRMED', 'TICKETED'].indexOf(b.status) >= 0; })) return;
  db.update('TravelGroups', g, { archived: true }, { action: 'GROUP_CLOSED', note: 'No passengers left' });
}

/** Used by manual edits, issue resolution and re-imports alike, so grouping always follows the data. */
function changePassenger_(db, p, fields, log) {
  var keyBefore = travelKey_(p).key;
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
  // A passenger who is already booked or ticketed is never moved automatically; the Data Quality Center raises it instead.
  if (travelKey_(p).key !== keyBefore && !p.bookingId && p.status !== 'COMPLETED' && !p.archived) regroup_(db, p, false);
  return true;
}

var DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function cleanPassengerFields_(input, creating) {
  var allowed = ['no', 'fullName', 'country', 'airport', 'outboundDate', 'outboundTime', 'returnDate', 'returnTime', 'visa', 'passportExpiry', 'note', 'internalNotes'], out = {};
  allowed.forEach(function (f) { if (input[f] !== undefined) out[f] = typeof input[f] === 'string' ? cleanText_(input[f]) : input[f]; });
  if (out.airport !== undefined) {
    out.airport = out.airport.toUpperCase();
    if (out.airport && !/^[A-Z]{3}$/.test(out.airport)) throw err_('INVALID', 'An airport code has three letters.');
  }
  ['outboundDate', 'returnDate', 'passportExpiry'].forEach(function (f) {
    if (out[f] && (!DATE_RE.test(out[f]) || iso_.apply(null, out[f].split('-')) !== out[f])) throw err_('INVALID', 'This is not a valid date: ' + out[f]);
  });
  ['outboundTime', 'returnTime'].forEach(function (f) { if (out[f] && !TIME_RE.test(out[f])) throw err_('INVALID', 'This is not a valid time: ' + out[f]); });
  if (out.visa !== undefined && ['', 'Y', 'N'].indexOf(out.visa) < 0) throw err_('INVALID', 'Visa must be Y, N or empty.');
  if (creating || out.fullName !== undefined) if (!out.fullName) throw err_('INVALID', 'Enter the passenger name.');
  if (creating || out.country !== undefined) if (!countryCode_(out.country)) throw err_('INVALID', 'Choose a country.');
  return out;
}

function passengerUpdate_(db, d) {
  // One passenger, or several who get the same values (for example, the dates of a whole country).
  (d.items || [{ id: d.id, version: d.version }]).forEach(function (it) {
    var p = db.get('Passengers', it.id);
    checkVersion_(p, it.version, 'Passengers');
    changePassenger_(db, p, cleanPassengerFields_(d.fields), { note: d.reason });
  });
  scanIssues_(db);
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
  f.lastName = n.last; f.firstName = n.first; f.middleNames = n.middle; f.nameConfidence = n.confidence; f.nameRule = n.rule; f.status = 'UNASSIGNED';
  f.source = { manual: true };
  var p = db.insert('Passengers', f);
  regroup_(db, p, true);
  db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'PASSENGER_ADDED', next: p.fullName });
  scanIssues_(db);
  return { id: p.id };
}

function passengerArchive_(db, d) {
  var p = db.get('Passengers', d.id);
  checkVersion_(p, d.version, 'Passengers');
  if (d.archive) {
    if (!String(d.reason || '').trim()) throw err_('INVALID', 'Enter a reason.');
    if (p.bookingId || p.ticketNumber) throw err_('BOOKED', 'This passenger is on a booking. Take the passenger off the booking first.');
    var g = db.find('TravelGroups', p.groupId);
    db.update('Passengers', p, { archived: true, archivedReason: d.reason }, { action: 'PASSENGER_ARCHIVED', skip: ['archivedReason'], note: d.reason });
    if (g) archiveIfEmpty_(db, g);
  } else {
    db.update('Passengers', p, { archived: false, archivedReason: '' }, { action: 'PASSENGER_RESTORED', skip: ['archivedReason'] });
    var home = db.find('TravelGroups', p.groupId);
    if (!home || home.archived) { p.groupId = ''; regroup_(db, p, false); }
  }
  scanIssues_(db);
}

function namesSave_(db, d) {
  (d.items || []).forEach(function (it) {
    var p = db.get('Passengers', it.id);
    checkVersion_(p, it.version, 'Passengers');
    var f = {}, clean = function (v) { return cleanText_(v).slice(0, 80); };
    ['lastName', 'firstName', 'middleNames', 'passportName'].forEach(function (k) { if (it[k] !== undefined) f[k] = clean(it[k]); });
    var changed = Object.keys(f).some(function (k) { return f[k] !== p[k]; });
    if (it.verified) {
      var last = f.lastName !== undefined ? f.lastName : p.lastName, first = f.firstName !== undefined ? f.firstName : p.firstName;
      if (!latin_(last) || !latin_(first)) throw err_('INVALID', 'Enter a last name and a first name before verifying.');
      f.nameVerified = true; f.nameVerifiedBy = db.user.name; f.nameVerifiedAt = db.now;
    } else if (it.verified === false || (changed && p.nameVerified)) { f.nameVerified = false; f.nameVerifiedBy = ''; f.nameVerifiedAt = ''; }
    db.update('Passengers', p, f, { entity: 'Passengers', action: f.nameVerified ? 'NAME_VERIFIED' : 'NAME_EDITED', skip: ['nameVerifiedBy', 'nameVerifiedAt'] });
  });
  scanIssues_(db);
}

/* ---------- ownership and status ---------- */

function groupAssign_(db, d) {
  var g = db.get('TravelGroups', d.id);
  checkVersion_(g, d.version, 'TravelGroups');
  if (g.archived) throw err_('INVALID', 'This group is closed.');
  if (d.agentId) {
    var agent = db.get('Agents', d.agentId);
    if (g.agentId === d.agentId) return;
    var action = g.agentId ? 'TRANSFER' : 'ASSIGN', prev = g.agentId ? db.get('Agents', g.agentId).name : '';
    db.update('TravelGroups', g, { agentId: agent.id });
    db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: action, field: 'agentId', prev: prev, next: agent.name, note: d.note });
    if (g.status === 'UNASSIGNED') applyStatus_(db, g, 'ASSIGNED');
    return;
  }
  if (!g.agentId) return;
  if (['BOOKED', 'AWAITING_TICKETING', 'COMPLETED'].indexOf(g.status) >= 0 || activePax_(db, g.id).some(function (p) { return p.bookingId || p.status === 'COMPLETED'; })) {
    throw err_('BOOKED', 'This group has bookings or tickets, so it must have an owner. Transfer it instead of releasing it.');
  }
  var was = db.get('Agents', g.agentId).name;
  db.update('TravelGroups', g, { agentId: '' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'RELEASE', field: 'agentId', prev: was, next: '', note: d.note });
  applyStatus_(db, g, 'UNASSIGNED');
}

/** Sets the group status and carries it to its passengers, except those already ticketed or handled individually. */
function applyStatus_(db, g, status, note) {
  db.update('TravelGroups', g, { status: status }, { action: 'STATUS', note: note });
  activePax_(db, g.id).forEach(function (p) {
    if (p.status === 'COMPLETED' || (p.statusOwn && status !== 'UNASSIGNED')) return;
    db.update('Passengers', p, { status: status, statusOwn: false });
  });
}

function groupStatus_(db, d) {
  var g = db.get('TravelGroups', d.id), status = d.status;
  checkVersion_(g, d.version, 'TravelGroups');
  if (STATUSES.indexOf(status) < 0) throw err_('INVALID', 'Unknown status.');
  if (g.status === status) return;
  if (status === 'UNASSIGNED') return groupAssign_(db, { id: g.id, version: g.version, agentId: '' });
  if (!g.agentId) throw err_('NEEDS_OWNER', 'Assign the group to an agent first.');
  if (g.type === 'PENDING' && ['BOOKED', 'AWAITING_TICKETING', 'COMPLETED'].indexOf(status) >= 0) {
    throw err_('SET_ASIDE', 'These passengers are set aside because dates or an airport are missing. Complete the details first.');
  }
  if (g.status === 'COMPLETED' && !d.reopen) throw err_('COMPLETED', 'This group is completed. Reopen it first.');
  var pax = activePax_(db, g.id), open = pax.filter(function (p) { return p.status !== 'COMPLETED'; });
  if (status === 'COMPLETED' && open.length) {
    if (!d.completeAll) throw err_('PARTIAL', open.length + ' of ' + pax.length + ' passengers have no ticket yet.', { open: open.length, total: pax.length });
    open.forEach(function (p) { completePax_(db, p, p.ticketNumber, p.ticketSource || 'AGENCY'); });
  }
  applyStatus_(db, g, status, d.note);
}

function completePax_(db, p, ticket, source) {
  var fields = { status: 'COMPLETED', statusOwn: false, ticketNumber: ticket || '', ticketSource: source, ticketedAt: p.ticketedAt || db.now };
  db.update('Passengers', p, fields, { action: 'TICKETED', skip: ['statusOwn', 'ticketedAt', 'ticketSource'], note: source === 'OWN' ? 'Own ticket' : '' });
}

/** Ticket numbers per passenger. When the last passenger is ticketed, the group is completed; not before. */
function ticketsSave_(db, d) {
  var groups = {};
  (d.items || []).forEach(function (it) {
    var p = db.get('Passengers', it.id);
    checkVersion_(p, it.version, 'Passengers');
    var g = db.get('TravelGroups', p.groupId), number = cleanText_(it.ticketNumber || '').replace(/[^\d]/g, '');
    if (number && number.length !== 13) throw err_('INVALID', 'A ticket number has 13 digits: ' + p.fullName);
    if (it.clear) {
      var back = p.bookingId ? 'BOOKED' : (['COMPLETED', 'BOOKED', 'AWAITING_TICKETING'].indexOf(g.status) >= 0 ? 'IN_PROGRESS' : g.status);
      db.update('Passengers', p, { status: back, statusOwn: back !== g.status, ticketNumber: '', ticketSource: '', ticketedAt: '' }, { action: 'TICKET_REMOVED', skip: ['statusOwn', 'ticketedAt', 'ticketSource'], note: d.reason });
    } else {
      if (!g.agentId) throw err_('NEEDS_OWNER', 'Assign the group to an agent first.');
      if (g.type === 'PENDING' && it.source !== 'OWN') throw err_('SET_ASIDE', 'These passengers are set aside because dates or an airport are missing. Complete the details first.');
      if (number && db.all('Passengers').some(function (x) { return x.id !== p.id && x.ticketNumber === number; })) throw err_('INVALID', 'This ticket number is already used: ' + number);
      if (it.source !== 'OWN' && !number) throw err_('INVALID', 'Enter the ticket number for ' + p.fullName + '.');
      completePax_(db, p, number, it.source === 'OWN' ? 'OWN' : 'AGENCY');
    }
    groups[g.id] = g;
  });
  Object.keys(groups).forEach(function (id) { settleGroup_(db, groups[id]); });
  scanIssues_(db);
}

/** Brings the group and booking statuses in line with the passengers after a ticket or booking change. */
function settleGroup_(db, g) {
  var pax = activePax_(db, g.id), done = pax.filter(function (p) { return p.status === 'COMPLETED'; }).length;
  if (pax.length && done === pax.length && g.status !== 'COMPLETED') db.update('TravelGroups', g, { status: 'COMPLETED' }, { action: 'STATUS', note: 'Every passenger is ticketed' });
  else if (done < pax.length && g.status === 'COMPLETED') db.update('TravelGroups', g, { status: 'AWAITING_TICKETING' }, { action: 'STATUS', note: 'Not every passenger is ticketed' });
  db.all('Bookings').filter(function (b) { return b.groupId === g.id; }).forEach(function (b) {
    var on = pax.filter(function (p) { return p.bookingId === b.id; });
    if (!on.length) return;
    var all = on.every(function (p) { return p.status === 'COMPLETED'; });
    if (all && b.status === 'CONFIRMED') db.update('Bookings', b, { status: 'TICKETED' }, { action: 'BOOKING_STATUS' });
    if (!all && b.status === 'TICKETED') db.update('Bookings', b, { status: 'CONFIRMED' }, { action: 'BOOKING_STATUS' });
  });
}

function passengerStatus_(db, d) {
  (d.items || []).forEach(function (it) {
    var p = db.get('Passengers', it.id), g = db.get('TravelGroups', p.groupId);
    checkVersion_(p, it.version, 'Passengers');
    if (p.status === 'COMPLETED') throw err_('COMPLETED', p.fullName + ' is already ticketed. Remove the ticket first.');
    if (!g.agentId) throw err_('NEEDS_OWNER', 'Assign the group to an agent first.');
    var follow = d.status === 'FOLLOW', next = follow ? (['BOOKED', 'AWAITING_TICKETING', 'COMPLETED'].indexOf(g.status) >= 0 && !p.bookingId ? 'IN_PROGRESS' : g.status) : d.status;
    if (!follow && ['IN_PROGRESS', 'AWAITING_INFO', 'ISSUE', 'AWAITING_TICKETING', 'BOOKED'].indexOf(next) < 0) throw err_('INVALID', 'Use the ticket fields to complete a passenger.');
    if (!follow && ['BOOKED', 'AWAITING_TICKETING'].indexOf(next) >= 0 && !p.bookingId) throw err_('INVALID', p.fullName + ' is not on a booking yet.');
    db.update('Passengers', p, { status: next, statusOwn: next !== g.status }, { action: 'PASSENGER_STATUS', skip: ['statusOwn'] });
  });
}

function groupUpdate_(db, d) {
  var g = db.get('TravelGroups', d.id), f = {};
  checkVersion_(g, d.version, 'TravelGroups');
  ['label', 'nextAction', 'dueDate', 'specialRequests', 'notes', 'priority'].forEach(function (k) { if (d.fields[k] !== undefined) f[k] = cleanText_(d.fields[k]); });
  if (f.priority !== undefined && PRIORITIES.indexOf(f.priority) < 0) throw err_('INVALID', 'Unknown priority.');
  if (f.dueDate && !DATE_RE.test(f.dueDate)) throw err_('INVALID', 'This is not a valid date: ' + f.dueDate);
  db.update('TravelGroups', g, f, { action: 'GROUP_UPDATE' });
}

function groupComment_(db, d) {
  var g = db.get('TravelGroups', d.id), text = cleanText_(d.text).slice(0, 2000);
  if (!text) throw err_('INVALID', 'Write a comment first.');
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'COMMENT', next: text });
}

function groupSplit_(db, d) {
  var g = db.get('TravelGroups', d.id), ids = d.paxIds || [], reason = cleanText_(d.reason);
  checkVersion_(g, d.version, 'TravelGroups');
  if (!reason) throw err_('INVALID', 'Enter a reason.');
  var pax = activePax_(db, g.id), move = pax.filter(function (p) { return ids.indexOf(p.id) >= 0; });
  if (!move.length || move.length === pax.length) throw err_('INVALID', 'Choose some of the passengers, not all of them.');
  if (move.some(function (p) { return p.bookingId; })) throw err_('BOOKED', 'Some of these passengers are on a booking. Take them off the booking first.');
  var n = db.insert('TravelGroups', { type: g.type, airport: g.airport, country: g.country, outboundDate: g.outboundDate, returnDate: g.returnDate, groupKey: g.groupKey, label: cleanText_(d.label),
    origin: 'SPLIT', parentId: g.id, reason: reason, agentId: g.agentId, status: g.agentId ? 'ASSIGNED' : 'UNASSIGNED', priority: g.priority });
  move.forEach(function (p) { joinGroup_(db, p, n, 'GROUP_MOVED'); });
  db.update('TravelGroups', g, { reason: g.reason || 'Split' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'SPLIT', prev: String(pax.length), next: n.id + ' (' + move.length + ')', note: reason });
  db.log({ entity: 'TravelGroups', entityId: n.id, groupId: n.id, action: 'SPLIT', prev: g.id, next: String(move.length), note: reason });
  settleGroup_(db, g);
  return { id: n.id };
}

function groupMerge_(db, d) {
  var target = db.get('TravelGroups', d.id), reason = cleanText_(d.reason);
  checkVersion_(target, d.version, 'TravelGroups');
  if (!reason) throw err_('INVALID', 'Enter a reason.');
  if (target.archived) throw err_('INVALID', 'This group is closed.');
  (d.sources || []).forEach(function (s) {
    var g = db.get('TravelGroups', s.id);
    checkVersion_(g, s.version, 'TravelGroups');
    if (g.id === target.id || g.archived) throw err_('INVALID', 'Choose another group to merge.');
    if (g.type !== target.type) throw err_('SET_ASIDE', 'Passengers who are set aside cannot be merged into a confirmed group. Complete their details and they move by themselves.');
    var pax = activePax_(db, g.id);
    pax.forEach(function (p) {
      var keep = p.bookingId ? { status: p.status, own: true } : null;
      joinGroup_(db, p, target, 'GROUP_MOVED');
      if (keep && p.status !== 'COMPLETED') db.update('Passengers', p, { status: keep.status, statusOwn: true });
    });
    db.all('Bookings').filter(function (b) { return b.groupId === g.id; }).forEach(function (b) {
      db.update('Bookings', b, { groupId: target.id }, { action: 'BOOKING_MOVED' });
      db.all('FlightSegments').filter(function (x) { return x.bookingId === b.id; }).forEach(function (x) { db.update('FlightSegments', x, { groupId: target.id }); });
    });
    db.update('TravelGroups', g, { archived: true, mergedInto: target.id, reason: reason });
    db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'MERGE', prev: g.id, next: target.id, note: reason });
    db.log({ entity: 'TravelGroups', entityId: target.id, groupId: target.id, action: 'MERGE', prev: g.id + ' (' + pax.length + ')', next: target.id, note: reason });
  });
  settleGroup_(db, target);
  scanIssues_(db);
}

/* ---------- bookings ---------- */

var LIVE_BOOKING = ['CONFIRMED', 'TICKETED'];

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

function bookingSave_(db, d) {
  var f = d.fields || {}, clean = {
    label: cleanText_(f.label), pnr: pnr_(f.pnr), airline: cleanText_(f.airline).toUpperCase(), quotedPrice: money_(f.quotedPrice, 'The quoted price'), confirmedPrice: money_(f.confirmedPrice, 'The ticket price'),
    currency: cleanText_(f.currency).toUpperCase().slice(0, 3), serviceFee: money_(f.serviceFee, 'The service fee'), ticketingDeadline: cleanText_(f.ticketingDeadline), specialRequests: cleanText_(f.specialRequests), notes: cleanText_(f.notes)
  }, b;
  if (!clean.airline && d.segments) clean.airline = d.segments.map(function (s) { return cleanText_(s.airline).toUpperCase(); }).filter(function (x, i, all) { return x && all.indexOf(x) === i; }).join(', ');
  if (clean.ticketingDeadline && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(clean.ticketingDeadline)) throw err_('INVALID', 'This is not a valid date: ' + clean.ticketingDeadline);
  if (!/^[A-Z]{3}$/.test(clean.currency)) throw err_('INVALID', 'Choose a currency.');
  if (d.id) {
    b = db.get('Bookings', d.id);
    checkVersion_(b, d.version, 'Bookings');
    if (LIVE_BOOKING.indexOf(b.status) >= 0 && b.pnr && !clean.pnr) throw err_('INVALID', 'A confirmed booking must keep its PNR.');
    db.update('Bookings', b, clean, { action: 'BOOKING_UPDATE' });
  } else {
    var g = db.get('TravelGroups', d.groupId);
    if (g.type === 'PENDING') throw err_('SET_ASIDE', 'These passengers are set aside because dates or an airport are missing. Complete the details first.');
    clean.groupId = g.id; clean.status = 'PROPOSED';
    b = db.insert('Bookings', clean);
    db.log({ entity: 'Bookings', entityId: b.id, groupId: g.id, action: 'BOOKING_ADDED', next: [clean.label, clean.airline, clean.pnr].filter(Boolean).join(' ') });
  }
  if (d.segments) saveSegments_(db, b, d.segments);
  return { id: b.id };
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
  var b = db.get('Bookings', d.id);
  checkVersion_(b, d.version, 'Bookings');
  if (['PROPOSED', 'CONFIRMED'].indexOf(b.status) < 0) throw err_('INVALID', 'Only a proposal can be confirmed.');
  var g = db.get('TravelGroups', b.groupId), pnr = pnr_(d.pnr !== undefined ? d.pnr : b.pnr);
  if (!g.agentId) throw err_('NEEDS_OWNER', 'Assign the group to an agent first.');
  if (!pnr) throw err_('INVALID', 'Enter the PNR to confirm the booking.');
  var pax = activePax_(db, g.id), chosen = pax.filter(function (p) { return (d.paxIds || []).indexOf(p.id) >= 0; });
  if (!chosen.length) throw err_('INVALID', 'Choose the passengers on this PNR.');
  chosen.forEach(function (p) { if (p.bookingId && p.bookingId !== b.id) throw err_('BOOKED', p.fullName + ' is already on another booking.'); });
  db.update('Bookings', b, { status: b.status === 'TICKETED' ? 'TICKETED' : 'CONFIRMED', pnr: pnr, confirmedPrice: d.confirmedPrice !== undefined ? money_(d.confirmedPrice, 'The ticket price') : b.confirmedPrice, confirmedAt: b.confirmedAt || db.now, confirmedBy: b.confirmedBy || db.user.name },
    { action: 'BOOKING_CONFIRMED', skip: ['confirmedAt', 'confirmedBy'] });
  chosen.forEach(function (p) {
    if (p.bookingId === b.id) return;
    var f = { bookingId: b.id };
    if (p.status !== 'COMPLETED') { f.status = 'BOOKED'; f.statusOwn = true; }
    db.update('Passengers', p, f, { action: 'PNR_ALLOCATED', skip: ['status', 'statusOwn'], note: pnr });
  });
  if (pax.every(function (p) { return p.bookingId || p.status === 'COMPLETED'; })) {
    if (['BOOKED', 'AWAITING_TICKETING', 'COMPLETED'].indexOf(g.status) < 0) db.update('TravelGroups', g, { status: 'BOOKED' }, { action: 'STATUS' });
    pax.forEach(function (p) { if (p.status === g.status) db.update('Passengers', p, { statusOwn: false }); });
  } else if (['ASSIGNED', 'AWAITING_INFO'].indexOf(g.status) >= 0) {
    applyStatus_(db, g, 'IN_PROGRESS');
  }
  scanIssues_(db);
}

function bookingRemovePax_(db, d) {
  var b = db.get('Bookings', d.id), g = db.get('TravelGroups', b.groupId);
  checkVersion_(b, d.version, 'Bookings');
  (d.paxIds || []).forEach(function (id) {
    var p = db.get('Passengers', id);
    if (p.bookingId !== b.id) return;
    if (p.status === 'COMPLETED') throw err_('COMPLETED', p.fullName + ' is already ticketed. Remove the ticket first.');
    db.update('Passengers', p, { bookingId: '', status: 'IN_PROGRESS', statusOwn: g.status !== 'IN_PROGRESS' }, { action: 'PNR_REMOVED', skip: ['status', 'statusOwn'], note: b.pnr });
  });
  if (['BOOKED', 'AWAITING_TICKETING'].indexOf(g.status) >= 0 && !activePax_(db, g.id).some(function (p) { return p.bookingId; })) applyStatus_(db, g, 'IN_PROGRESS');
  scanIssues_(db);
}

/** Bookings are cancelled only here, by a person, with a reason. Nothing in the system does it automatically. */
function bookingCancel_(db, d) {
  var b = db.get('Bookings', d.id), g = db.get('TravelGroups', b.groupId), reason = cleanText_(d.reason);
  checkVersion_(b, d.version, 'Bookings');
  if (['CANCELLED', 'REJECTED'].indexOf(b.status) >= 0) return;
  if (b.status === 'PROPOSED') { db.update('Bookings', b, { status: 'REJECTED', cancelReason: reason }, { action: 'BOOKING_STATUS', skip: ['cancelReason'], note: reason }); return; }
  if (!reason) throw err_('INVALID', 'Enter a reason.');
  if (String(d.confirmText || '').toUpperCase() !== (b.pnr || b.id)) throw err_('INVALID', 'Type ' + (b.pnr || b.id) + ' to confirm the cancellation.');
  var pax = db.all('Passengers').filter(function (p) { return p.bookingId === b.id; });
  if (pax.some(function (p) { return p.status === 'COMPLETED'; })) throw err_('COMPLETED', 'This booking has issued tickets. Remove the tickets first, then cancel.');
  db.update('Bookings', b, { status: 'CANCELLED', cancelReason: reason }, { action: 'BOOKING_CANCELLED', skip: ['cancelReason'], note: reason });
  pax.forEach(function (p) { db.update('Passengers', p, { bookingId: '', status: 'IN_PROGRESS', statusOwn: true }, { action: 'PNR_REMOVED', skip: ['status', 'statusOwn'], note: b.pnr }); });
  if (['BOOKED', 'AWAITING_TICKETING'].indexOf(g.status) >= 0) db.update('TravelGroups', g, { status: 'IN_PROGRESS' }, { action: 'STATUS' });
  activePax_(db, g.id).forEach(function (p) { if (p.status === g.status) db.update('Passengers', p, { statusOwn: false }); });
  scanIssues_(db);
}
