/**
 * Operations.gs - the rules of the flight desk: names, travel groups, ownership, handling, bookings, tickets, notices.
 * Functions here change records only through db.update / db.insert, so every change is versioned and logged.
 *
 * Two statuses that never mix:
 *   handling   what the agent has done. Set by the agent who owns the group.
 *   ticketing  what the airline has issued. Nobody can set it. settleTicketing_() calculates it from PNRs and ticket numbers.
 */
var HANDLING = ['UNASSIGNED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_INFO', 'AWAITING_APPROVAL', 'HANDLED', 'PROBLEM'];
var TICKETING = ['NOT_BOOKED', 'PARTIALLY_BOOKED', 'BOOKED', 'AWAITING_TICKETING', 'PARTIALLY_TICKETED', 'FULLY_TICKETED', 'INDEPENDENT'];
var PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
var VISA_STATUSES = ['', 'APPLIED', 'APPROVED', 'REFUSED'];
var CABINS = ['', 'ECONOMY', 'PREMIUM', 'BUSINESS', 'FIRST'];
var LIVE_BOOKING = ['CONFIRMED', 'TICKETING', 'TICKETED'];
/** Details that belong to a PNR. They are emptied when a passenger leaves it. */
var FARE_FIELDS = ['ticketPrice', 'serviceFee', 'bookingClass', 'cabin', 'fareBasis', 'baggage'];

/* ---------- ownership ---------- */

function activeAgent_(db, id) { var a = db.find('Agents', id); return a && a.active && a.email ? a : null; }

/**
 * Only the agent who owns a group works on it. The check runs on the server for every action.
 *   kind DATA  passenger details, names, data problems, plan, split, merge: also open while nobody owns the group
 *   kind WORK  handling status, bookings, tickets: the group must have an owner
 * An administrator may step in, but only with a reason, which goes to the activity log and to the owner.
 */
function mayWork_(db, g, kind) {
  if (db.user.system) return;
  var owner = g.agentId ? activeAgent_(db, g.agentId) : null;
  if (!owner) {
    if (kind === 'DATA') return;
    throw err_('NEEDS_OWNER', 'Assign the group to an agent first.', { groupId: g.id });
  }
  if (owner.id === db.user.id) return;
  if (db.override) { overrideOwner_(db, g, owner); return; }
  throw err_('NOT_OWNER', owner.name + ' is handling this group. Ask for a transfer first.', { groupId: g.id, ownerId: owner.id, owner: owner.name, mayOverride: db.user.role === 'ADMIN' });
}

function overrideOwner_(db, g, owner) {
  var reason = cleanText_(db.override.reason).slice(0, 300);
  if (db.user.role !== 'ADMIN') throw err_('DENIED', 'Only an administrator can do this.');
  if (reason.length < 3) throw err_('INVALID', 'Enter a reason.');
  db.overridden = db.overridden || {};
  if (db.overridden[g.id]) return;
  db.overridden[g.id] = 1;
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'ADMIN_OVERRIDE', prev: owner.name, next: db.action, note: reason });
  notify_(db, owner.id, 'OVERRIDE', { groupId: g.id, text: reason });
}

/* ---------- notices ---------- */

/** One notice per event and group in one change; repeated events raise the counter instead of adding lines. */
function notify_(db, toAgentId, type, o) {
  o = o || {};
  if (!toAgentId || (toAgentId === db.user.id && !o.self) || !activeAgent_(db, toAgentId)) return;
  var key = o.key || '', same = db.notified.filter(function (n) { return n.toAgentId === toAgentId && n.type === type && n.groupId === (o.groupId || ''); })[0];
  if (same && !key) { same.count = Number(same.count || 1) + 1; return; }
  if (key && db.all('Notifications').some(function (n) { return n.key === key && n.toAgentId === toAgentId; })) return;
  db.notified.push(db.insert('Notifications', { ts: db.now, toAgentId: toAgentId, type: type, groupId: o.groupId || '', fromName: db.user.name, text: String(o.text || '').slice(0, 300), count: 1, key: key }));
}

function notificationsRead_(db, d) {
  db.all('Notifications').forEach(function (n) {
    if (n.toAgentId !== db.user.id) return;
    if (d.all ? !n.readAt : (d.ids || []).indexOf(n.id) >= 0) db.update('Notifications', n, { readAt: d.unread ? '' : db.now });
  });
}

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
      groupKey: want.key, origin: 'AUTO', handling: owner ? 'ASSIGNED' : 'UNASSIGNED', ticketing: 'NOT_BOOKED', priority: current ? current.priority : 'NORMAL' });
    if (!quiet) db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'GROUP_CREATED', next: groupTitle_(g) });
  }
  joinGroup_(db, p, g, quiet ? null : 'GROUP_MOVED');
  notify_(db, g.agentId, 'NEW_PASSENGER', { groupId: g.id });
  if (current) archiveIfEmpty_(db, current);
  return g;
}

function groupTitle_(g) { return (g.airport || g.country || '?') + ' ' + (g.outboundDate ? g.outboundDate + ' / ' + g.returnDate : 'set aside'); }

function joinGroup_(db, p, g, action) {
  // A newcomer in a group that is already handled still needs work. The group keeps its status; the passenger gets an open one.
  var before = p.groupId, late = g.handling === 'HANDLED' && before !== g.id;
  db.update('Passengers', p, { groupId: g.id, handling: late ? 'ASSIGNED' : g.handling, handlingOwn: late });
  if (action) db.log({ entity: 'Passengers', entityId: p.id, groupId: g.id, action: action, field: 'groupId', prev: before, next: g.id });
}

function archiveIfEmpty_(db, g) {
  if (activePax_(db, g.id).length || g.archived) return;
  if (db.all('Bookings').some(function (b) { return b.groupId === g.id && LIVE_BOOKING.indexOf(b.status) >= 0; })) return;
  db.update('TravelGroups', g, { archived: true }, { action: 'GROUP_CLOSED', note: 'No passengers left' });
}

/** Used by manual edits, issue resolution and re-imports alike, so grouping always follows the data. */
function changePassenger_(db, p, fields, log) {
  var keyBefore = travelKey_(p).key, group = db.find('TravelGroups', p.groupId);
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
  if (group) notify_(db, group.agentId, 'PASSENGER_CHANGED', { groupId: group.id });
  // A passenger who is already booked or ticketed is never moved automatically; the Data Quality Center raises it instead.
  if (travelKey_(p).key !== keyBefore && !p.bookingId && !p.ticketNumber && p.ticketSource !== 'OWN' && !p.archived) regroup_(db, p, false);
  return true;
}

var DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function cleanPassengerFields_(input, creating) {
  var allowed = ['no', 'fullName', 'country', 'airport', 'outboundDate', 'outboundTime', 'returnDate', 'returnTime', 'visa', 'visaStatus', 'passportExpiry', 'note', 'internalNotes', 'seatRequest', 'mealRequest', 'accessibility'], out = {};
  input = input || {};
  allowed.forEach(function (f) { if (input[f] !== undefined) out[f] = typeof input[f] === 'string' ? cleanText_(input[f]).slice(0, 3000) : input[f]; });
  if (out.airport !== undefined) {
    out.airport = String(out.airport).toUpperCase();
    if (out.airport && !/^[A-Z]{3}$/.test(out.airport)) throw err_('INVALID', 'An airport code has three letters.');
  }
  ['outboundDate', 'returnDate', 'passportExpiry'].forEach(function (f) {
    if (out[f] && (!DATE_RE.test(out[f]) || iso_.apply(null, out[f].split('-')) !== out[f])) throw err_('INVALID', 'This is not a valid date: ' + out[f]);
  });
  ['outboundTime', 'returnTime'].forEach(function (f) { if (out[f] && !TIME_RE.test(out[f])) throw err_('INVALID', 'This is not a valid time: ' + out[f]); });
  if (out.visa !== undefined && ['', 'Y', 'N'].indexOf(out.visa) < 0) throw err_('INVALID', 'Visa must be Y, N or empty.');
  if (out.visaStatus !== undefined && VISA_STATUSES.indexOf(out.visaStatus) < 0) throw err_('INVALID', 'Unknown visa status.');
  if (creating || out.fullName !== undefined) if (!out.fullName) throw err_('INVALID', 'Enter the passenger name.');
  if (creating || out.country !== undefined) if (!countryCode_(out.country)) throw err_('INVALID', 'Choose a country.');
  return out;
}

/** Reads a passenger, checks the version and that the user may work on the passenger's group. */
function ownPassenger_(db, it, kind) {
  var p = db.get('Passengers', it.id);
  checkVersion_(p, it.version, 'Passengers');
  mayWork_(db, db.get('TravelGroups', p.groupId), kind);
  return p;
}
function ownGroup_(db, d, kind) {
  var g = db.get('TravelGroups', d.id);
  if (g.archived) throw err_('INVALID', 'This group is closed.');
  mayWork_(db, g, kind);
  checkVersion_(g, d.version, 'TravelGroups');
  return g;
}
function ownBooking_(db, d) {
  var b = db.get('Bookings', d.id);
  mayWork_(db, db.get('TravelGroups', b.groupId), 'WORK');
  checkVersion_(b, d.version, 'Bookings');
  return b;
}

function passengerUpdate_(db, d) {
  // One passenger, or several who get the same values (for example, the dates of a whole country).
  var list = (d.items || [{ id: d.id, version: d.version }]).map(function (it) { return ownPassenger_(db, it, 'DATA'); });
  list.forEach(function (p) { changePassenger_(db, p, cleanPassengerFields_(d.fields), { note: d.reason }); });
}

/** Allocates several passengers to airports in one step, for a country whose workbook gives totals but no allocation. */
function passengerAirports_(db, d) {
  if (!(d.items || []).length) throw err_('INVALID', 'Choose at least one passenger.');
  d.items.map(function (it) { return { p: ownPassenger_(db, it, 'DATA'), f: cleanPassengerFields_({ airport: it.airport }) }; }).forEach(function (x) {
    if (!x.f.airport) throw err_('INVALID', 'Choose an airport for ' + x.p.fullName + '.');
    changePassenger_(db, x.p, x.f, { action: 'AIRPORT_ALLOCATED', note: d.reason });
  });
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
  f.lastName = n.last; f.firstName = n.first; f.middleNames = n.middle; f.nameConfidence = n.confidence; f.nameRule = n.rule;
  f.handling = 'UNASSIGNED'; f.ticketing = 'NOT_BOOKED'; f.source = { manual: true };
  var p = db.insert('Passengers', f);
  regroup_(db, p, true);
  db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'PASSENGER_ADDED', next: p.fullName });
  return { id: p.id };
}

function passengerArchive_(db, d) {
  var p = ownPassenger_(db, d, 'DATA');
  if (d.archive) {
    if (!cleanText_(d.reason)) throw err_('INVALID', 'Enter a reason.');
    if (p.bookingId || p.ticketNumber) throw err_('BOOKED', 'This passenger is on a booking. Take the passenger off the booking first.');
    var g = db.find('TravelGroups', p.groupId);
    db.update('Passengers', p, { archived: true, archivedReason: d.reason }, { action: 'PASSENGER_ARCHIVED', skip: ['archivedReason'], note: d.reason });
    if (g) archiveIfEmpty_(db, g);
  } else {
    var home = db.find('TravelGroups', p.groupId);
    if (home && home.archived && !home.mergedInto) db.update('TravelGroups', home, { archived: false }, { action: 'GROUP_REOPENED' });
    db.update('Passengers', p, { archived: false, archivedReason: '' }, { action: 'PASSENGER_RESTORED', skip: ['archivedReason'] });
    if (!home || home.archived) { p.groupId = ''; regroup_(db, p, false); }
  }
}

/** The review list of passengers who are no longer in the newest workbook. Nothing is ever deleted here. */
function passengerSource_(db, d) {
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'DATA');
    if (!p.sourceState) return;
    if (!cleanText_(d.note)) throw err_('INVALID', 'Write a note that explains why the passenger stays.');
    db.update('Passengers', p, { sourceState: 'KEPT', sourceNote: cleanText_(d.note).slice(0, 300) }, { action: 'KEPT_AFTER_REMOVAL', skip: ['sourceNote'], note: d.note });
  });
}

function namesSave_(db, d) {
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'DATA'), f = {}, clean = function (v) { return cleanText_(v).slice(0, 80); };
    ['lastName', 'firstName', 'middleNames', 'passportName'].forEach(function (k) { if (it[k] !== undefined) f[k] = clean(it[k]); });
    var changed = Object.keys(f).some(function (k) { return f[k] !== p[k]; });
    if (it.verified) {
      var last = f.lastName !== undefined ? f.lastName : p.lastName, first = f.firstName !== undefined ? f.firstName : p.firstName;
      if (!latin_(last) || !latin_(first)) throw err_('INVALID', 'Enter a last name and a first name before verifying.');
      f.nameVerified = true; f.nameVerifiedBy = db.user.name; f.nameVerifiedAt = db.now;
    } else if (it.verified === false || (changed && p.nameVerified)) { f.nameVerified = false; f.nameVerifiedBy = ''; f.nameVerifiedAt = ''; }
    db.update('Passengers', p, f, { entity: 'Passengers', action: f.nameVerified ? 'NAME_VERIFIED' : 'NAME_EDITED', skip: ['nameVerifiedBy', 'nameVerifiedAt'] });
  });
}

/* ---------- taking, transferring and releasing a group ---------- */

function groupAssign_(db, d) {
  var g = db.get('TravelGroups', d.id), agent = db.get('Agents', d.agentId), owner = g.agentId ? activeAgent_(db, g.agentId) : null;
  if (g.archived) throw err_('INVALID', 'This group is closed.');
  if (!activeAgent_(db, agent.id)) throw err_('INACTIVE', agent.name + ' has no active account, so a group cannot be assigned to this person.');
  checkVersion_(g, d.version, 'TravelGroups');
  if (g.agentId === agent.id) return;
  if (owner) {
    mayWork_(db, g, 'WORK');
    if (d.confirm !== true) throw err_('CONFIRM', 'Confirm the transfer from ' + owner.name + ' to ' + agent.name + '.', { groupId: g.id });
  }
  var prev = g.agentId ? db.get('Agents', g.agentId).name : '';
  db.update('TravelGroups', g, { agentId: agent.id, transferBy: '', transferAt: '', transferNote: '' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: prev ? 'TRANSFER' : 'ASSIGN', field: 'agentId', prev: prev, next: agent.name, note: d.note });
  notify_(db, agent.id, prev ? 'TRANSFERRED' : 'ASSIGNED', { groupId: g.id, text: d.note });
  if (g.handling === 'UNASSIGNED') applyHandling_(db, g, 'ASSIGNED');
}

function groupRelease_(db, d) {
  var g = ownGroup_(db, d, 'WORK');
  if (activePax_(db, g.id).some(function (p) { return p.bookingId || p.ticketNumber; })) {
    throw err_('BOOKED', 'This group has bookings or tickets, so it must have an owner. Transfer it instead of releasing it.');
  }
  var was = db.get('Agents', g.agentId);
  db.update('TravelGroups', g, { agentId: '', transferBy: '', transferAt: '', transferNote: '' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'RELEASE', field: 'agentId', prev: was.name, next: '', note: d.note });
  db.all('Agents').forEach(function (a) { if (a.id !== was.id) notify_(db, a.id, 'RELEASED', { groupId: g.id, text: d.note }); });
  activePax_(db, g.id).forEach(function (p) { db.update('Passengers', p, { handlingOwn: false }); });
  applyHandling_(db, g, 'UNASSIGNED');
}

/** "Please hand this group to me." The owner decides; nothing changes until then. */
function transferRequest_(db, d) {
  var g = db.get('TravelGroups', d.id), owner = g.agentId ? activeAgent_(db, g.agentId) : null;
  checkVersion_(g, d.version, 'TravelGroups');
  if (!owner) throw err_('INVALID', 'Nobody is handling this group. You can take it right away.');
  if (owner.id === db.user.id) throw err_('INVALID', 'You are already handling this group.');
  db.update('TravelGroups', g, { transferBy: db.user.id, transferAt: db.now, transferNote: cleanText_(d.note).slice(0, 300) });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'TRANSFER_REQUEST', prev: owner.name, next: db.user.name, note: d.note });
  notify_(db, owner.id, 'TRANSFER_REQUEST', { groupId: g.id, text: d.note });
}
function transferAnswer_(db, d) {
  var g = db.get('TravelGroups', d.id), by = g.transferBy;
  checkVersion_(g, d.version, 'TravelGroups');
  if (!by) throw err_('INVALID', 'There is no open transfer request for this group.');
  if (d.accept) return groupAssign_(db, { id: g.id, version: g.version, agentId: by, confirm: true, note: d.note });
  if (by !== db.user.id) mayWork_(db, g, 'WORK'); // the person who asked may withdraw the request
  db.update('TravelGroups', g, { transferBy: '', transferAt: '', transferNote: '' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'TRANSFER_DECLINED', next: db.get('Agents', by).name, note: d.note });
  notify_(db, by, 'TRANSFER_DECLINED', { groupId: g.id, text: d.note });
}

/* ---------- handling status ---------- */

/** Sets the handling status of a group and of the passengers who follow it. It says nothing about tickets. */
function applyHandling_(db, g, handling, note) {
  db.update('TravelGroups', g, { handling: handling }, { action: 'HANDLING', note: note });
  activePax_(db, g.id).forEach(function (p) {
    if (p.handlingOwn && handling !== 'UNASSIGNED') return;
    db.update('Passengers', p, { handling: handling, handlingOwn: false });
  });
}

function groupHandling_(db, d) {
  var g = ownGroup_(db, d, 'WORK'), next = d.handling, pax = activePax_(db, g.id);
  if (HANDLING.indexOf(next) < 0) throw err_('INVALID', 'Unknown status.');
  if (next === 'UNASSIGNED') throw err_('INVALID', 'Release the group instead.');
  if (next === 'HANDLED') {
    if (g.type === 'PENDING' && pax.some(function (p) { return p.ticketSource !== 'OWN'; })) throw err_('SET_ASIDE', 'These passengers are set aside because dates or an airport are missing. Complete the details first.');
    var open = pax.filter(function (p) { return p.handlingOwn && p.handling !== 'HANDLED'; });
    if (open.length && !d.includeAll) throw err_('PARTIAL', open.length + ' of ' + pax.length + ' passengers have their own open status.', { open: open.length, total: pax.length });
    open.forEach(function (p) { db.update('Passengers', p, { handlingOwn: false }); });
  }
  applyHandling_(db, g, next, d.note);
  if (next === 'PROBLEM') db.all('Agents').forEach(function (a) { notify_(db, a.id, 'URGENT', { groupId: g.id, text: d.note }); });
}

function passengerHandling_(db, d) {
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'WORK'), g = db.get('TravelGroups', p.groupId), follow = d.handling === 'FOLLOW', next = follow ? g.handling : d.handling;
    if (!follow && ['IN_PROGRESS', 'AWAITING_INFO', 'AWAITING_APPROVAL', 'HANDLED', 'PROBLEM'].indexOf(next) < 0) throw err_('INVALID', 'Unknown status.');
    db.update('Passengers', p, { handling: next, handlingOwn: next !== g.handling }, { action: 'PASSENGER_HANDLING', skip: ['handlingOwn'] });
  });
}

function groupUpdate_(db, d) {
  var g = ownGroup_(db, d, 'DATA'), f = {}, urgent = g.priority;
  ['label', 'nextAction', 'dueDate', 'specialRequests', 'notes', 'priority'].forEach(function (k) { if (d.fields && d.fields[k] !== undefined) f[k] = cleanText_(d.fields[k]).slice(0, 3000); });
  if (f.priority !== undefined && PRIORITIES.indexOf(f.priority) < 0) throw err_('INVALID', 'Unknown priority.');
  if (f.dueDate && !DATE_RE.test(f.dueDate)) throw err_('INVALID', 'This is not a valid date: ' + f.dueDate);
  db.update('TravelGroups', g, f, { action: 'GROUP_UPDATE' });
  if (f.priority === 'URGENT' && urgent !== 'URGENT') db.all('Agents').forEach(function (a) { notify_(db, a.id, 'URGENT', { groupId: g.id }); });
}

/** Comments are open to both agents, whoever owns the group. */
function groupComment_(db, d) {
  var g = db.get('TravelGroups', d.id), text = cleanText_(d.text).slice(0, 2000);
  if (!text) throw err_('INVALID', 'Write a comment first.');
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'COMMENT', next: text });
  db.all('Agents').forEach(function (a) { notify_(db, a.id, 'COMMENT', { groupId: g.id, text: text.slice(0, 160) }); });
}

function groupSplit_(db, d) {
  var g = ownGroup_(db, d, 'DATA'), ids = d.paxIds || [], reason = cleanText_(d.reason);
  if (!reason) throw err_('INVALID', 'Enter a reason.');
  var pax = activePax_(db, g.id), move = pax.filter(function (p) { return ids.indexOf(p.id) >= 0; });
  if (!move.length || move.length === pax.length) throw err_('INVALID', 'Choose some of the passengers, not all of them.');
  if (move.some(function (p) { return p.bookingId; })) throw err_('BOOKED', 'Some of these passengers are on a booking. Take them off the booking first.');
  var n = db.insert('TravelGroups', { type: g.type, airport: g.airport, country: g.country, outboundDate: g.outboundDate, returnDate: g.returnDate, groupKey: g.groupKey, label: cleanText_(d.label),
    origin: 'SPLIT', parentId: g.id, reason: reason, agentId: g.agentId, handling: g.agentId ? 'ASSIGNED' : 'UNASSIGNED', ticketing: 'NOT_BOOKED', priority: g.priority });
  move.forEach(function (p) { joinGroup_(db, p, n, 'GROUP_MOVED'); });
  db.update('TravelGroups', g, { reason: g.reason || 'Split' });
  db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'SPLIT', prev: String(pax.length), next: n.id + ' (' + move.length + ')', note: reason });
  db.log({ entity: 'TravelGroups', entityId: n.id, groupId: n.id, action: 'SPLIT', prev: g.id, next: String(move.length), note: reason });
  return { id: n.id };
}

function groupMerge_(db, d) {
  var target = ownGroup_(db, d, 'DATA'), reason = cleanText_(d.reason);
  if (!reason) throw err_('INVALID', 'Enter a reason.');
  if (!(d.sources || []).length) throw err_('INVALID', 'Choose another group to merge.');
  d.sources.forEach(function (s) {
    var g = ownGroup_(db, s, 'DATA');
    if (g.id === target.id) throw err_('INVALID', 'Choose another group to merge.');
    if (g.type !== target.type) throw err_('SET_ASIDE', 'Passengers who are set aside cannot be merged into a confirmed group. Complete their details and they move by themselves.');
    var pax = activePax_(db, g.id);
    pax.forEach(function (p) { joinGroup_(db, p, target, 'GROUP_MOVED'); });
    db.all('Passengers').forEach(function (p) { if (p.groupId === g.id) db.update('Passengers', p, { groupId: target.id }); }); // archived passengers follow, so they can be restored
    db.all('Bookings').filter(function (b) { return b.groupId === g.id; }).forEach(function (b) {
      db.update('Bookings', b, { groupId: target.id }, { action: 'BOOKING_MOVED' });
      db.all('FlightSegments').filter(function (x) { return x.bookingId === b.id; }).forEach(function (x) { db.update('FlightSegments', x, { groupId: target.id }); });
    });
    db.update('TravelGroups', g, { archived: true, mergedInto: target.id, reason: reason });
    db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'MERGE', prev: g.id, next: target.id, note: reason });
    db.log({ entity: 'TravelGroups', entityId: target.id, groupId: target.id, action: 'MERGE', prev: g.id + ' (' + pax.length + ')', next: target.id, note: reason });
  });
}

/* ---------- ticketing status: always calculated ---------- */

/** Why the booking of a passenger does not count, or '' when it does. Values typed into the spreadsheet by hand are checked like all others. */
function bookingProblem_(db, p) {
  if (!p.bookingId) return 'NO_BOOKING';
  var b = db.find('Bookings', p.bookingId);
  if (!b) return 'BOOKING_MISSING';
  if (LIVE_BOOKING.indexOf(b.status) < 0) return 'BOOKING_NOT_ACTIVE';
  if (!/^[A-Z0-9]{6}$/.test(b.pnr)) return 'BAD_PNR';
  if (b.groupId !== p.groupId || !db.find('TravelGroups', b.groupId)) return 'OTHER_GROUP';
  return '';
}

/** Why the ticket of a passenger does not count, or '' when it does or when there is no ticket. */
function ticketProblem_(db, p) {
  if (p.ticketSource === 'OWN') return cleanText_(p.ownTicketNote) ? '' : 'OWN_NO_NOTE';
  if (!p.ticketNumber) return '';
  if (!/^\d{13}$/.test(p.ticketNumber)) return 'BAD_NUMBER';
  if (db.all('Passengers').some(function (o) { return o !== p && o.ticketNumber === p.ticketNumber; })) return 'DUPLICATE';
  return bookingProblem_(db, p);
}

/**
 * TICKETED needs all of these: 13 digits, used once, and an active booking of the same travel group with a valid PNR.
 * A ticket that misses one of them is listed in the Data Quality Center and never counts.
 */
function ticketingOf_(db, p) {
  var wrong = ticketProblem_(db, p);
  if (p.ticketSource === 'OWN') return wrong ? 'NOT_BOOKED' : 'INDEPENDENT';
  if (p.ticketNumber && !wrong) return 'TICKETED';
  if (bookingProblem_(db, p)) return 'NOT_BOOKED';
  var b = db.find('Bookings', p.bookingId), g = db.find('TravelGroups', p.groupId);
  // Handling is finished but no ticket was issued: the passenger is waiting for the ticket, not done.
  return b.status === 'TICKETING' || (g && g.handling === 'HANDLED') ? 'AWAITING_TICKETING' : 'BOOKED';
}

function groupTicketingOf_(pax) {
  var list = pax.filter(function (p) { return p.ticketing !== 'INDEPENDENT'; }), n = function (s) { return list.filter(function (p) { return p.ticketing === s; }).length; };
  if (!pax.length) return 'NOT_BOOKED';
  if (!list.length) return 'INDEPENDENT';
  var done = n('TICKETED'), none = n('NOT_BOOKED');
  if (done === list.length) return 'FULLY_TICKETED';
  if (done) return 'PARTIALLY_TICKETED';
  if (none === list.length) return 'NOT_BOOKED';
  if (none) return 'PARTIALLY_BOOKED';
  return n('AWAITING_TICKETING') ? 'AWAITING_TICKETING' : 'BOOKED';
}

/** Runs before every save. No action of any kind can leave a ticketing status that its tickets do not support. */
function settleTicketing_(db) {
  var members = {};
  db.all('Passengers').forEach(function (p) {
    if (!p.archived) (members[p.groupId] = members[p.groupId] || []).push(p);
  });
  db.all('Bookings').forEach(function (b) {
    if (['TICKETING', 'TICKETED', 'CONFIRMED'].indexOf(b.status) < 0) return;
    var on = (members[b.groupId] || []).filter(function (p) { return p.bookingId === b.id; }), all = on.length && on.every(function (p) { return ticketingOf_(db, p) === 'TICKETED'; });
    if (all && b.status !== 'TICKETED') db.update('Bookings', b, { status: 'TICKETED' }, { action: 'BOOKING_STATUS' });
    if (!all && b.status === 'TICKETED') db.update('Bookings', b, { status: 'TICKETING' }, { action: 'BOOKING_STATUS' });
  });
  db.all('Passengers').forEach(function (p) { db.update('Passengers', p, { ticketing: ticketingOf_(db, p) }, { derived: true }); });
  db.all('TravelGroups').forEach(function (g) {
    var next = groupTicketingOf_(members[g.id] || []), prev = g.ticketing;
    if (db.update('TravelGroups', g, { ticketing: next }, { derived: true }) && prev) db.log({ entity: 'TravelGroups', entityId: g.id, groupId: g.id, action: 'TICKETING', field: 'ticketing', prev: prev, next: next });
  });
}

/** The same calculation for reading. It covers cells that somebody changed in the spreadsheet since the last save. Nothing is written. */
function freshTicketing_(db) {
  var members = {};
  db.all('Passengers').forEach(function (p) { p.ticketing = ticketingOf_(db, p); if (!p.archived) (members[p.groupId] = members[p.groupId] || []).push(p); });
  db.all('TravelGroups').forEach(function (g) { g.ticketing = groupTicketingOf_(members[g.id] || []); });
}

/** Everything that follows from a change is worked out here, once, before the change is saved. */
function afterChange_(db) {
  if (!db.refresh && !db.touched(['Passengers', 'TravelGroups', 'Bookings', 'FlightSegments', 'ImportHistory', 'Settings', 'Agents', 'Tasks'])) return;
  settleTicketing_(db);
  scanIssues_(db);
  syncTasks_(db);
}

/* ---------- tickets ---------- */

/** A passenger counts as ticketed only with a PNR and a 13-digit ticket number. */
function ticketsSave_(db, d) {
  var list = (d.items || []).map(function (it) { return { it: it, p: ownPassenger_(db, it, it.clear ? 'DATA' : 'WORK') }; }); // a wrong number can be removed while nobody owns the group
  if (!list.length) throw err_('INVALID', 'Choose at least one passenger.');
  list.forEach(function (x) {
    var p = x.p, number = cleanText_(x.it.ticketNumber || '').replace(/[\s-]/g, '');
    if (x.it.clear) {
      var loose = p.bookingId && bookingProblem_(db, p); // a link to a booking that is gone, cancelled or of another group
      if (!p.ticketNumber && !loose) return;
      if (!cleanText_(d.reason)) throw err_('INVALID', 'Enter a reason for removing the ticket.');
      if (loose && loose !== 'BAD_PNR') leaveBooking_(db, p, db.find('Bookings', p.bookingId) || { pnr: p.bookingId });
      db.update('Passengers', p, { ticketNumber: '', ticketSource: '', ticketedAt: '' }, { action: 'TICKET_REMOVED', skip: ['ticketedAt', 'ticketSource'], note: d.reason });
      return;
    }
    if (p.ticketSource === 'OWN') throw err_('INVALID', p.fullName + ' has an own ticket. Remove that mark first.');
    if (!/^\d{13}$/.test(number)) throw err_('INVALID', number ? 'A ticket number has 13 digits: ' + p.fullName : 'Enter the ticket number for ' + p.fullName + '.');
    if (bookingProblem_(db, p)) throw err_('NO_PNR', p.fullName + ' is not on a PNR yet. Add the PNR first.', { groupId: p.groupId });
    if (db.all('Passengers').some(function (o) { return o.id !== p.id && o.ticketNumber === number; })) throw err_('INVALID', 'This ticket number is already used: ' + number);
    db.update('Passengers', p, { ticketNumber: number, ticketSource: 'AGENCY', ownTicketNote: '', ticketedAt: p.ticketedAt || db.now }, { action: 'TICKETED', skip: ['ticketedAt', 'ticketSource', 'ownTicketNote'] });
  });
}

/** A ticket the passenger bought alone. It is a separate status and always needs an explanation. */
function ownTicket_(db, d) {
  var note = cleanText_(d.note).slice(0, 500);
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'DATA');
    if (d.clear) {
      if (p.ticketSource === 'OWN') db.update('Passengers', p, { ticketSource: '', ownTicketNote: '', ticketedAt: '' }, { action: 'OWN_TICKET_REMOVED', skip: ['ticketedAt', 'ownTicketNote'], note: note });
      return;
    }
    if (note.length < 5) throw err_('INVALID', 'Describe the own ticket: who confirmed it, and the flights if you know them.');
    if (p.bookingId || p.ticketNumber) throw err_('BOOKED', 'This passenger is on a booking. Take the passenger off the booking first.');
    db.update('Passengers', p, { ticketSource: 'OWN', ownTicketNote: note, ticketedAt: db.now }, { action: 'OWN_TICKET', skip: ['ticketedAt', 'ownTicketNote'], note: note });
  });
}

/* ---------- bookings ---------- */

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
function cabin_(v) {
  var c = cleanText_(v).toUpperCase();
  if (CABINS.indexOf(c) < 0) throw err_('INVALID', 'Unknown cabin class.');
  return c;
}
function classCode_(v) {
  var c = cleanText_(v).toUpperCase();
  if (c && !/^[A-Z]$/.test(c)) throw err_('INVALID', 'A booking class is one letter.');
  return c;
}

function bookingFields_(f) {
  f = f || {};
  var clean = {
    label: cleanText_(f.label).slice(0, 80), pnr: pnr_(f.pnr), airline: cleanText_(f.airline).toUpperCase().slice(0, 40), airlineLocator: cleanText_(f.airlineLocator).toUpperCase().slice(0, 60),
    quotedPrice: money_(f.quotedPrice, 'The quoted price'), confirmedPrice: money_(f.confirmedPrice, 'The ticket price'), currency: cleanText_(f.currency).toUpperCase().slice(0, 3), serviceFee: money_(f.serviceFee, 'The service fee'),
    bookingClass: classCode_(f.bookingClass), cabin: cabin_(f.cabin), fareBasis: cleanText_(f.fareBasis).toUpperCase().slice(0, 20), baggage: cleanText_(f.baggage).slice(0, 40),
    ticketingDeadline: cleanText_(f.ticketingDeadline), specialRequests: cleanText_(f.specialRequests).slice(0, 2000), notes: cleanText_(f.notes).slice(0, 2000)
  };
  if (clean.ticketingDeadline && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(clean.ticketingDeadline)) throw err_('INVALID', 'This is not a valid date: ' + clean.ticketingDeadline);
  if (!/^[A-Z]{3}$/.test(clean.currency)) throw err_('INVALID', 'Choose a currency.');
  return clean;
}

function bookingSave_(db, d) {
  var clean = bookingFields_(d.fields), b;
  if (!clean.airline && d.segments) clean.airline = d.segments.map(function (s) { return cleanText_(s.airline).toUpperCase(); }).filter(function (x, i, all) { return x && all.indexOf(x) === i; }).join(', ');
  if (d.id) {
    b = ownBooking_(db, d);
    if (LIVE_BOOKING.indexOf(b.status) >= 0 && !clean.pnr) throw err_('INVALID', 'A confirmed booking must keep its PNR.');
    db.update('Bookings', b, clean, { action: 'BOOKING_UPDATE' });
  } else {
    var g = db.get('TravelGroups', d.groupId);
    mayWork_(db, g, 'WORK');
    if (g.type === 'PENDING') throw err_('SET_ASIDE', 'These passengers are set aside because dates or an airport are missing. Complete the details first.');
    clean.groupId = g.id; clean.status = 'PROPOSED';
    b = db.insert('Bookings', clean);
    db.log({ entity: 'Bookings', entityId: b.id, groupId: g.id, action: 'BOOKING_ADDED', next: [clean.label, clean.airline, clean.pnr].filter(Boolean).join(' ') });
  }
  if (d.segments) saveSegments_(db, b, d.segments);
  return { id: b.id };
}

/** Add PNR in one step: the booking, its flights and its passengers are saved together or not at all. */
function bookingQuick_(db, d) {
  var id = bookingSave_(db, { groupId: d.groupId, fields: d.fields, segments: d.segments }).id, b = db.get('Bookings', id);
  bookingConfirm_(db, { id: id, version: b.version, paxIds: d.paxIds });
  return { id: id };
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
  var b = ownBooking_(db, d);
  if (['PROPOSED', 'CONFIRMED', 'TICKETING', 'TICKETED'].indexOf(b.status) < 0) throw err_('INVALID', 'Only a proposal can be confirmed.');
  var g = db.get('TravelGroups', b.groupId), pnr = pnr_(d.pnr !== undefined ? d.pnr : b.pnr);
  if (!pnr) throw err_('INVALID', 'Enter the PNR to confirm the booking.');
  var chosen = activePax_(db, g.id).filter(function (p) { return (d.paxIds || []).indexOf(p.id) >= 0; });
  if (!chosen.length) throw err_('INVALID', 'Choose the passengers on this PNR.');
  if (chosen.length !== (d.paxIds || []).length) throw err_('INVALID', 'Some of these passengers are not in this group any more. Reload and choose again.');
  if (db.all('Bookings').some(function (x) { return x.id !== b.id && x.pnr === pnr && LIVE_BOOKING.indexOf(x.status) >= 0; })) throw err_('INVALID', 'This PNR is already in the system: ' + pnr);
  chosen.forEach(function (p) {
    if (p.bookingId && p.bookingId !== b.id) throw err_('BOOKED', p.fullName + ' is already on another booking.');
    if (p.ticketSource === 'OWN') throw err_('BOOKED', p.fullName + ' has an own ticket. Remove that mark first.');
  });
  db.update('Bookings', b, { status: b.status === 'PROPOSED' ? 'CONFIRMED' : b.status, pnr: pnr, confirmedPrice: d.confirmedPrice !== undefined ? money_(d.confirmedPrice, 'The ticket price') : b.confirmedPrice, confirmedAt: b.confirmedAt || db.now, confirmedBy: b.confirmedBy || db.user.name },
    { action: 'BOOKING_CONFIRMED', skip: ['confirmedAt', 'confirmedBy'] });
  chosen.forEach(function (p) { if (p.bookingId !== b.id) db.update('Passengers', p, { bookingId: b.id }, { action: 'PNR_ALLOCATED', note: pnr }); });
  if (g.handling === 'ASSIGNED') applyHandling_(db, g, 'IN_PROGRESS');
}

/** "Everything is right, issue the tickets." The passengers then wait for their ticket numbers. */
function bookingTicketing_(db, d) {
  var b = ownBooking_(db, d);
  if (d.on ? b.status !== 'CONFIRMED' : b.status !== 'TICKETING') throw err_('INVALID', 'This booking is not in the right state for that.');
  if (d.on && !db.all('Passengers').some(function (p) { return p.bookingId === b.id; })) throw err_('INVALID', 'Choose the passengers on this PNR.');
  db.update('Bookings', b, { status: d.on ? 'TICKETING' : 'CONFIRMED' }, { action: 'BOOKING_STATUS' });
}

/** Passengers on one PNR may have different fares, classes, baggage and requests. */
function bookingFares_(db, d) {
  var b = db.get('Bookings', d.id);
  mayWork_(db, db.get('TravelGroups', b.groupId), 'WORK');
  (d.items || []).forEach(function (it) {
    var p = ownPassenger_(db, it, 'WORK'), f = {}, v = it.fields || {};
    if (p.bookingId !== b.id) throw err_('INVALID', p.fullName + ' is not on this booking.');
    if (v.ticketPrice !== undefined) f.ticketPrice = money_(v.ticketPrice, 'The ticket price');
    if (v.serviceFee !== undefined) f.serviceFee = money_(v.serviceFee, 'The service fee');
    if (v.bookingClass !== undefined) f.bookingClass = classCode_(v.bookingClass);
    if (v.cabin !== undefined) f.cabin = cabin_(v.cabin);
    if (v.fareBasis !== undefined) f.fareBasis = cleanText_(v.fareBasis).toUpperCase().slice(0, 20);
    ['baggage', 'seatRequest', 'mealRequest', 'accessibility'].forEach(function (k) { if (v[k] !== undefined) f[k] = cleanText_(v[k]).slice(0, 200); });
    db.update('Passengers', p, f, { action: 'FARE_UPDATE' });
  });
}

function leaveBooking_(db, p, b) {
  var f = { bookingId: '' };
  FARE_FIELDS.forEach(function (k) { f[k] = ''; });
  db.update('Passengers', p, f, { action: 'PNR_REMOVED', skip: FARE_FIELDS, note: b.pnr });
}

function bookingRemovePax_(db, d) {
  var b = ownBooking_(db, d);
  (d.paxIds || []).forEach(function (id) {
    var p = db.get('Passengers', id);
    if (p.bookingId !== b.id) return;
    if (p.ticketNumber) throw err_('TICKETED', p.fullName + ' is already ticketed. Remove the ticket first.');
    leaveBooking_(db, p, b);
  });
}

/** Bookings are cancelled only here, by a person, with a reason. Nothing in the system does it automatically. */
function bookingCancel_(db, d) {
  var b = ownBooking_(db, d), reason = cleanText_(d.reason);
  if (['CANCELLED', 'REJECTED'].indexOf(b.status) >= 0) return;
  if (b.status === 'PROPOSED') { db.update('Bookings', b, { status: 'REJECTED', cancelReason: reason }, { action: 'BOOKING_STATUS', skip: ['cancelReason'], note: reason }); return; }
  if (!reason) throw err_('INVALID', 'Enter a reason.');
  if (String(d.confirmText || '').toUpperCase() !== (b.pnr || b.id)) throw err_('INVALID', 'Type ' + (b.pnr || b.id) + ' to confirm the cancellation.');
  var pax = db.all('Passengers').filter(function (p) { return p.bookingId === b.id; });
  if (pax.some(function (p) { return p.ticketNumber; })) throw err_('TICKETED', 'This booking has issued tickets. Remove the tickets first, then cancel.');
  db.update('Bookings', b, { status: 'CANCELLED', cancelReason: reason }, { action: 'BOOKING_CANCELLED', skip: ['cancelReason'], note: reason });
  pax.forEach(function (p) { leaveBooking_(db, p, b); });
  var g = db.get('TravelGroups', b.groupId);
  if (g.handling === 'HANDLED') applyHandling_(db, g, 'IN_PROGRESS', 'Reopened: a booking was cancelled');
}
