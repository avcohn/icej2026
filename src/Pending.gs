/**
 * Pending.gs - "Update pending passengers": reads the worksheet of passengers whose dates or airport are still missing,
 * after somebody completed it outside the system.
 *
 * It never creates a passenger. A row belongs to a passenger only when the number and the name agree. An empty cell
 * means "nothing new". Only dates, airport, agent and the note can change; PNRs, tickets and names are out of reach.
 *
 *   pendingPreview_   file            -> one line per row: what is new, what differs, what cannot be used (nothing is written)
 *   pendingCheck_     the agent's list -> tries it in memory and tells what would happen (nothing is written)
 *   pendingApply_     the same list    -> backup, then one journaled change
 */

var PENDING_SHEET = 'בצד לטיפול';
var PENDING_COLUMNS = { no: /^מס/, name: /^שם$/, country: /^מדינה$/, outboundDate: /^תאריך הלוך$/, returnDate: /^תאריך חזור$/, airport: /^שדה נכון$/, agent: /^מטפל$/, note: /^הערה/ };
var PENDING_FIELDS = ['outboundDate', 'returnDate', 'airport', 'note'];
var AGENT_ALIASES = { 'אבי': 'AVI', 'יאיר': 'YAIR' };

/** The rows of the first worksheet. The columns are found by their headings, so their order does not matter. */
function pendingRows_(book) {
  var cols = null, head = 0, out = [], r, letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  for (r = 1; r <= Math.min(book.maxRow, 15) && !cols; r++) {
    var found = {};
    letters.forEach(function (c) {
      var text = book.cells[c + r] ? cleanText_(book.cells[c + r].v) : '';
      Object.keys(PENDING_COLUMNS).forEach(function (k) { if (!found[k] && PENDING_COLUMNS[k].test(text)) found[k] = c; });
    });
    if (found.no && found.name) { cols = found; head = r; }
  }
  var lacking = cols && [['outboundDate', 'תאריך הלוך'], ['returnDate', 'תאריך חזור'], ['airport', 'שדה נכון'], ['agent', 'מטפל']].filter(function (x) { return !cols[x[0]]; })[0];
  if (!cols || lacking) throw err_('INVALID', 'The headings of the worksheet were changed. Download a fresh copy and copy the values into it.');
  for (r = head + 1; r <= book.maxRow; r++) {
    var cell = function (k) { return cols[k] ? book.cells[cols[k] + r] : null; }, text = function (k) { var c = cell(k); return c ? cleanText_(c.v) : ''; };
    if (!text('no') && !text('name')) continue;
    var a = parseDate_(cell('outboundDate'), book.epoch, true), b = parseDate_(cell('returnDate'), book.epoch, true), air = text('airport'), code = /\(\s*([A-Za-z]{3})\s*\)/.exec(air);
    out.push({ row: r, no: /^\d+$/.test(text('no')) ? Number(text('no')) : text('no'), name: text('name'), outboundDate: a.date, returnDate: b.date, badOut: a.invalid ? a.raw : '', badRet: b.invalid ? b.raw : '',
      airport: (code ? code[1] : air).toUpperCase(), agent: text('agent'), note: text('note').slice(0, 3000) });
  }
  return out;
}

function pendingAgent_(db, text) {
  var key = nameKey_(text), want = AGENT_ALIASES[text] || AGENT_ALIASES[text.split(' ')[0]] || key;
  if (!text) return null;
  var hits = db.all('Agents').filter(function (a) { var n = nameKey_(a.name); return a.active && a.email && (n === want || n.split(' ')[0] === want || a.id === text); });
  return hits.length === 1 ? hits[0] : null;
}

/** SAME, SIMILAR (one letter or a word differs) or '' when the name belongs to somebody else. */
function pendingName_(p, name) {
  var n = nameKey_(name), known = [p.fullName, p.source && p.source.name || p.fullName].map(nameKey_);
  if (known.indexOf(n) >= 0) return 'SAME';
  return n && known.some(function (k) { return similarNames_(k, n); }) ? 'SIMILAR' : '';
}

/** Why a passenger cannot be updated from this list, or ''. */
function pendingBlock_(db, p) {
  if (p.archived) return 'ARCHIVED';
  if (p.bookingId || p.ticketNumber || p.ticketSource === 'OWN') return 'BOOKED';
  var g = db.find('TravelGroups', p.groupId), owner = g && g.agentId ? activeAgent_(db, g.agentId) : null;
  return owner && owner.id !== db.user.id ? 'LOCKED' : '';
}

function pendingPreview_(user, name, base64) {
  var up = unzipUpload_(base64, name), db = newDb_(user), rows = pendingRows_(readWorkbook_(up.files, PENDING_SHEET)), used = {};
  return { fileName: name, rev: db.baseRev, rows: rows.map(function (x) {
    var out = { row: x.row, no: x.no, name: x.name, state: 'OK', flags: [], edit: {}, pick: {} }, flag = function (field, code, value) { out.flags.push({ field: field, code: code, value: value || '' }); };
    var same = db.all('Passengers').filter(function (p) { return x.no !== '' && String(p.no) === String(x.no); }), named = same.filter(function (p) { return pendingName_(p, x.name); }), p = named.filter(function (q) { return !q.archived; })[0] || named[0];
    if (!p) {
      var other = db.all('Passengers').filter(function (q) { return !q.archived && pendingName_(q, x.name) === 'SAME'; })[0];
      out.state = same.length ? 'NAME' : 'UNMATCHED';
      out.hint = same.length ? same[0].fullName : other ? String(other.no) : '';
      return out;
    }
    var g = db.find('TravelGroups', p.groupId), owner = g && g.agentId ? activeAgent_(db, g.agentId) : null, similar = pendingName_(p, x.name) === 'SIMILAR';
    out.id = p.id; out.version = p.version; out.fullName = p.fullName; out.country = p.country; out.owner = owner ? owner.name : '';
    out.now = { outboundDate: p.outboundDate, returnDate: p.returnDate, airport: p.airport, note: p.note, agentId: owner ? owner.id : '' };
    if (used[p.id]) { out.state = 'REPEATED'; return out; }
    used[p.id] = 1;
    out.state = pendingBlock_(db, p) || 'OK';
    if (similar) flag('name', 'SIMILAR', p.fullName);
    if (x.badOut) flag('outboundDate', 'BAD_DATE', x.badOut);
    if (x.badRet) flag('returnDate', 'BAD_DATE', x.badRet);
    PENDING_FIELDS.forEach(function (f) {
      var v = x[f];
      if (!v || v === cleanText_(p[f])) return;
      var kept = cleanText_(p[f]), longer = f === 'note' && kept && v.indexOf(kept) >= 0, ok = (!kept || longer) && !similar;
      out.edit[f] = v;
      if (kept && !longer) flag(f, 'DIFFERENT', p[f]);
      if (f === 'airport') {
        if (!AIRPORTS[v]) { flag(f, 'UNKNOWN_AIRPORT', v); ok = false; } else if (AIRPORTS[v][1] !== countryCode_(p.country)) { flag(f, 'OTHER_COUNTRY', AIRPORTS[v][0]); ok = false; }
      }
      out.pick[f] = ok;
    });
    if (x.agent) {
      var a = pendingAgent_(db, x.agent);
      if (!a) flag('agentId', 'UNKNOWN_AGENT', x.agent);
      else if (owner && a.id !== owner.id) flag('agentId', 'OTHER_AGENT', owner.name);
      else if (!owner) { out.edit.agentId = a.id; out.pick.agentId = !similar; }
    }
    return out;
  }) };
}

/**
 * Carries out a list: d.items = [{ id, version, no, name, fields: { outboundDate, returnDate, airport, note, agentId } }].
 * Everything is checked again here, because the browser is never trusted. One mistake stops the whole list.
 * d.held = [{ id, field, value }] are values from the file that differ from the system and were not taken over. They go
 * to the Data Quality Center for a decision.
 */
function pendingRun_(db, d) {
  var file = cleanText_(d.name).slice(0, 120), seen = {}, review = [], wanted = {}, changed = 0, moved = {}, total = db.all('Passengers').length;
  var list = (d.items || []).map(function (it) {
    var p = db.get('Passengers', it.id), raw = {}, f, who = p.no + ' ' + p.fullName;
    checkVersion_(p, it.version, 'Passengers');
    if (seen[p.id]) throw err_('INVALID', 'The same passenger appears twice: ' + who);
    seen[p.id] = 1;
    if (String(p.no) !== String(it.no) || !pendingName_(p, it.name)) throw err_('INVALID', 'The number and the name do not belong to the same passenger: ' + who);
    mayWork_(db, db.get('TravelGroups', p.groupId), 'DATA');
    if (['', 'LOCKED'].indexOf(pendingBlock_(db, p)) < 0) throw err_('BOOKED', 'This passenger is already booked or archived and cannot be changed from the list: ' + who);
    // An empty value never replaces anything.
    PENDING_FIELDS.forEach(function (k) { var v = (it.fields || {})[k]; if (v !== undefined && cleanText_(v)) raw[k] = v; });
    f = cleanPassengerFields_(raw);
    if (f.airport && !AIRPORTS[f.airport]) throw err_('INVALID', 'This airport code is not in the list: ' + f.airport);
    var a = f.outboundDate || p.outboundDate, b = f.returnDate || p.returnDate;
    if (a && b && b < a) throw err_('INVALID', 'The return is before the departure: ' + who);
    return { p: p, f: f, agentId: cleanText_((it.fields || {}).agentId) };
  });
  list.forEach(function (x) {
    var before = x.p.groupId, any = Object.keys(x.f).some(function (k) { return x.f[k] !== x.p[k]; });
    if (any && changePassenger_(db, x.p, x.f, { action: 'PENDING_UPDATE', note: file })) changed++;
    if (x.p.groupId !== before) moved[x.p.id] = 1;
    if (x.agentId) (wanted[x.p.groupId] = wanted[x.p.groupId] || []).push(x);
  });
  // An agent belongs to a whole travel group, so the wishes are settled after everybody is in the right group.
  var assigned = [];
  Object.keys(wanted).forEach(function (id) {
    var g = db.get('TravelGroups', id), owner = g.agentId ? activeAgent_(db, g.agentId) : null, ids = wanted[id].map(function (x) { return x.agentId; }).filter(function (a, i, all) { return all.indexOf(a) === i; });
    var ask = function (code) { review.push({ code: code, groupId: id, title: groupTitle_(g), owner: owner ? owner.name : '', names: wanted[id].map(function (x) { return x.p.fullName; }) }); };
    if (owner && ids.length === 1 && ids[0] === owner.id) return;
    if (owner) return ask('OWNED');
    if (ids.length > 1) return ask('TWO_AGENTS');
    groupAssign_(db, { id: id, version: g.version, agentId: ids[0], note: file });
    assigned.push({ groupId: id, title: groupTitle_(g), agent: db.get('Agents', ids[0]).name, n: activePax_(db, id).length, listed: wanted[id].length });
  });
  review.forEach(function (r) { db.log({ entity: 'TravelGroups', entityId: r.groupId, groupId: r.groupId, action: 'PENDING_REVIEW', field: 'agentId', prev: r.owner, next: r.names.join(', '), note: file }); });
  var held = 0;
  (d.held || []).forEach(function (x) {
    var p = db.find('Passengers', x.id), v = cleanText_(x.value).slice(0, 3000);
    if (!p || p.archived || PENDING_FIELDS.indexOf(x.field) < 0 || !v || !cleanText_(p[x.field]) || v === cleanText_(p[x.field]) || pendingBlock_(db, p) === 'LOCKED') return;
    if ((/Date$/.test(x.field) && !DATE_RE.test(v)) || (x.field === 'airport' && !AIRPORTS[v])) return;
    var src = JSON.parse(JSON.stringify(p.source || {}));
    src.pending = src.pending || {}; src.pending[x.field] = { previous: p[x.field], incoming: v, importId: '', why: 'EDITED' };
    db.update('Passengers', p, { source: src });
    db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'IMPORT_KEPT', field: x.field, prev: p[x.field], next: v, note: file });
    held++;
  });
  if (db.all('Passengers').length !== total) throw err_('INTEGRITY', 'The number of passengers changed. Nothing was saved.');
  var done = list.filter(function (x) { return x.p.outboundDate && x.p.returnDate && x.p.airport; }).length;
  return { passengers: list.length, changed: changed, complete: done, waiting: list.length - done, moved: Object.keys(moved).length, held: held, assigned: assigned, review: review,
    groups: list.filter(function (x) { return moved[x.p.id]; }).map(function (x) { return x.p.groupId; }).filter(function (g, i, all) { return all.indexOf(g) === i; }).map(function (id) { return { groupId: id, title: groupTitle_(db.get('TravelGroups', id)), n: activePax_(db, id).length }; }) };
}

function pendingCheck_(user, d) {
  if (!(d.items || []).length && !(d.held || []).length) throw err_('INVALID', 'There is nothing to change yet. Fill in at least one value.');
  var db = newDb_(user, { override: d._override || null });
  return pendingRun_(db, d);
}

function pendingApply_(user, d, opId) {
  ensureClean_(10000);
  var safety = null;
  if (!(opId && findOperation_(opId))) { pendingCheck_(user, d); safety = copyDatabase_(user, 'BEFORE_IMPORT', cleanText_(d.name).slice(0, 120)); }
  return withDb_(user, { action: 'pending.apply', opId: opId, override: d._override || null }, function (db) {
    if (safety) db.insert('Backups', safety);
    var r = pendingRun_(db, d);
    db.log({ entity: 'Import', action: 'PENDING_IMPORT', next: String(r.changed), note: cleanText_(d.name).slice(0, 120) + (Number(d.unmatched) ? ', ' + Number(d.unmatched) + ' rows without a matching passenger' : '') });
    return r;
  });
}
