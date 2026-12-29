/**
 * Import.gs - reads the passenger workbook and compares it with the database.
 *
 * The .xlsx file is opened directly on the server (it is a zip of XML files). Nothing is sent to an outside service
 * and the file itself is not stored. Passport numbers and photos in column G are never stored: only an expiry date is kept.
 *
 *   readWorkbook_      file bytes  -> cells of the ENVISION2027 worksheet
 *   parsePassengers_   cells       -> passenger records, country headings, warnings
 *   planImport_        records     -> what is new, changed, unchanged, duplicated or missing (nothing is written)
 *   importApply_       plan + the agent's choices -> database
 */

/* ---------- step 1: the file ---------- */

function xmlText_(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { return String.fromCodePoint(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCodePoint(Number(d)); })
    .replace(/&amp;/g, '&').replace(/_x000D_/g, '').replace(/\r\n?/g, '\n');
}
function xmlAttr_(tag, name) { var m = new RegExp('(?:^|\\s)' + name + '="([^"]*)"').exec(tag); return m ? xmlText_(m[1]) : ''; }
function xmlRuns_(xml) {
  var out = '', re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, m, clean = xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '');
  while ((m = re.exec(clean))) out += m[1];
  return xmlText_(out);
}

function readWorkbook_(files, wantedSheet) {
  var workbook = files['xl/workbook.xml'], rels = files['xl/_rels/workbook.xml.rels'];
  if (!workbook || !rels) throw err_('INVALID', 'This is not an Excel workbook (.xlsx).');
  var sheets = (workbook.match(/<sheet\s[^>]*>/g) || []).map(function (t) { return { name: xmlAttr_(t, 'name'), rid: xmlAttr_(t, 'r:id') }; });
  var sheet = sheets.filter(function (s) { return s.name.trim().toUpperCase() === wantedSheet.toUpperCase(); })[0];
  if (!sheet) throw err_('INVALID', 'The workbook has no worksheet named "' + wantedSheet + '". Found: ' + sheets.map(function (s) { return s.name; }).join(', '));
  var rel = (rels.match(/<Relationship\s[^>]*>/g) || []).filter(function (t) { return xmlAttr_(t, 'Id') === sheet.rid; })[0];
  var target = xmlAttr_(rel || '', 'Target').replace(/^\//, '');
  var xml = files[target.indexOf('xl/') === 0 ? target : 'xl/' + target];
  if (!xml) throw err_('INVALID', 'The worksheet could not be read.');

  var strings = ((files['xl/sharedStrings.xml'] || '').match(/<si>[\s\S]*?<\/si>|<si\/>/g) || []).map(xmlRuns_);
  var styles = files['xl/styles.xml'] || '', custom = {};
  (styles.match(/<numFmt\s[^>]*>/g) || []).forEach(function (t) { custom[xmlAttr_(t, 'numFmtId')] = xmlAttr_(t, 'formatCode'); });
  var fonts = ((/<fonts[\s\S]*?<\/fonts>/.exec(styles) || [''])[0].match(/<font>[\s\S]*?<\/font>|<font\/>/g) || []);
  var xfs = ((/<cellXfs[\s\S]*?<\/cellXfs>/.exec(styles) || [''])[0].match(/<xf\s[^>]*>/g) || []).map(function (t) {
    var id = Number(xmlAttr_(t, 'numFmtId')), code = (custom[id] || '').replace(/\[[^\]]*\]|"[^"]*"|\\./g, '');
    return { date: (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[dmyh]/i.test(code), red: /<color rgb="FFFF0000"/i.test(fonts[Number(xmlAttr_(t, 'fontId'))] || '') };
  });
  var epoch = /date1904="(1|true)"/.test(workbook) ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);

  var cells = {}, maxRow = 0, re = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, m;
  while ((m = re.exec(xml))) {
    if (!m[2]) continue;
    var ref = xmlAttr_(m[1], 'r'), type = xmlAttr_(m[1], 't'), style = xfs[Number(xmlAttr_(m[1], 's') || 0)] || {};
    var v = /<v[^>]*>([\s\S]*?)<\/v>/.exec(m[2]), value;
    if (type === 's') value = strings[Number(v && v[1])] || '';
    else if (type === 'inlineStr') value = xmlRuns_(m[2]);
    else if (type === 'str' || type === 'e') value = v ? xmlText_(v[1]) : '';
    else value = v ? Number(v[1]) : '';
    if (value === '') continue;
    var row = Number(ref.replace(/\D/g, ''));
    if (row > maxRow) maxRow = row;
    cells[ref] = { v: value, date: typeof value === 'number' && !!style.date, red: !!style.red };
  }
  // A note merged over several rows belongs to every passenger in those rows, so the value is repeated.
  (xml.match(/<mergeCell\s[^>]*>/g) || []).forEach(function (t) {
    var p = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(xmlAttr_(t, 'ref'));
    if (!p || p[1] !== p[3] || p[2] === p[4] || !cells[p[1] + p[2]]) return;
    for (var r = Number(p[2]) + 1; r <= Number(p[4]); r++) cells[p[1] + r] = { v: cells[p[1] + p[2]].v, date: cells[p[1] + p[2]].date, merged: p[1] + p[2] };
  });
  return { sheetName: sheet.name, cells: cells, maxRow: maxRow, epoch: epoch };
}

function unzipUpload_(base64, name) {
  if (!/\.xlsx$/i.test(name || '')) throw err_('INVALID', 'Choose an Excel file that ends with .xlsx');
  if (!base64 || base64.length > 14000000) throw err_('INVALID', 'The file is empty or larger than 10 MB.');
  var bytes = Utilities.base64Decode(base64), files = {}, blobs;
  try { blobs = Utilities.unzip(Utilities.newBlob(bytes, 'application/zip', 'upload.zip')); } catch (e) { throw err_('INVALID', 'The file could not be opened as an Excel workbook.'); }
  blobs.forEach(function (b) { if (/\.(xml|rels)$/i.test(b.getName()) && b.getName().indexOf('docProps') !== 0) files[b.getName()] = b.getDataAsString('UTF-8'); });
  return { files: files, hash: hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)) };
}

/* ---------- step 2: the passengers ---------- */

/** Ordinary, non-breaking, thin and zero-width spaces all become one normal space. */
function cleanText_(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').trim();
}
function nameKey_(name) {
  return cleanText_(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function iso_(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (y < 100) y += 2000;
  var t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return '';
  return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
}
var MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

/** Returns {date, time, raw, invalid}. Text such as "25/01/2027 at 11:50 PM" gives both a date and a time. */
function parseDate_(cell, epoch, dayFirst) {
  if (!cell) return { date: '', time: '', raw: '' };
  if (typeof cell.v === 'number') {
    if (cell.v < 20000 || cell.v > 80000) return { date: '', time: '', raw: String(cell.v), invalid: true };
    var t = new Date(epoch + Math.round(cell.v * 86400) * 1000), s = t.toISOString();
    return { date: s.slice(0, 10), time: cell.v % 1 ? s.slice(11, 16) : '', raw: s.slice(0, 10) + (cell.v % 1 ? ' ' + s.slice(11, 16) : '') };
  }
  var raw = cleanText_(cell.v), text = raw.toUpperCase(), m, date = '', time = '';
  if (!raw) return { date: '', time: '', raw: '' };
  if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(text))) date = iso_(m[1], m[2], m[3]);
  else if ((m = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})\b/.exec(text))) date = dayFirst === false ? iso_(m[3], m[1], m[2]) : iso_(m[3], m[2], m[1]);
  else if ((m = /\b(\d{1,2})(?:ST|ND|RD|TH)?[ \-]([A-Z]{3})[A-Z]*[ ,\-]+(\d{4}|\d{2})\b/.exec(text)) && MONTHS[m[2]]) date = iso_(m[3], MONTHS[m[2]], m[1]);
  else if ((m = /\b([A-Z]{3})[A-Z]* (\d{1,2})(?:ST|ND|RD|TH)?,? (\d{4})\b/.exec(text)) && MONTHS[m[1]]) date = iso_(m[3], MONTHS[m[1]], m[2]);
  var rest = m ? text.slice(m.index + m[0].length) : text, h = /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP])?\.?M?\b/.exec(rest);
  if (h) {
    var hour = Number(h[1]);
    if (h[3] === 'P' && hour < 12) hour += 12;
    if (h[3] === 'A' && hour === 12) hour = 0;
    if (hour < 24 && Number(h[2]) < 60) time = ('0' + hour).slice(-2) + ':' + h[2];
  }
  return { date: date, time: time, raw: raw, invalid: !date };
}

/** The workbook writes day/month/year. If any text date only makes sense as month/day, every text date is read that way. */
function dayFirst_(book) {
  var day = 0, month = 0;
  for (var r = 1; r <= book.maxRow; r++) ['D', 'E'].forEach(function (c) {
    var cell = book.cells[c + r], m = cell && typeof cell.v === 'string' && /(\d{1,2})[\/.\-](\d{1,2})[\/.\-]\d{2,4}/.exec(cell.v);
    if (m) { if (Number(m[1]) > 12) day++; if (Number(m[2]) > 12) month++; }
  });
  return !(month > 0 && day === 0);
}

function parseAirport_(text) {
  var t = cleanText_(text), m = /\(\s*([A-Za-z]{3})\s*\)/.exec(t);
  if (!t) return null;
  var after = m ? t.slice(m.index + m[0].length) : t, n = /(\d+)\s*$/.exec(after);
  return { code: m ? m[1].toUpperCase() : '', city: cleanText_(m ? t.slice(0, m.index) : t), count: n ? Number(n[1]) : null, raw: t };
}

/**
 * Corrections that Amsalem Tours approved for the original workbook (28 December 2026). They describe mistakes in the
 * file, not passengers. Every import applies them by itself, keeps the value that was in the file, and logs the change.
 * An empty country means: everywhere this code appears.
 */
var APPROVED_CORRECTIONS = [
  { id: 'ZRH', country: '', from: 'ZHR', to: 'ZRH', note: 'Approved correction: the code of Zurich is ZRH' },
  { id: 'HKG', country: 'Hong Kong', from: 'HAN', to: 'HKG', note: 'Approved correction: Hong Kong passengers depart from HKG, not from Hanoi' }
];
function correction_(country, code) {
  return APPROVED_CORRECTIONS.filter(function (c) { return c.from === code && (!c.country || c.country === country); })[0] || null;
}

/** Brings records that were imported before the corrections were approved in line. Safe to repeat: corrected records no longer match. */
function correctExisting_(db) {
  var n = 0;
  db.all('Passengers').forEach(function (p) {
    var c = !p.airportConfirmed && correction_(p.country, p.airport), src;
    if (!c || p.bookingId || p.ticketNumber) return;
    changePassenger_(db, p, { airport: c.to, airportConfirmed: true }, { action: 'CORRECTION', note: c.note });
    src = JSON.parse(JSON.stringify(p.source || {}));
    src.corrected = { field: 'airport', from: c.from, to: c.to, rule: c.id };
    db.update('Passengers', p, { source: src });
    n++;
  });
  return n;
}

function countryCode_(name) {
  var key = nameKey_(name);
  if (!key) return '';
  if (!countryCode_.index) {
    countryCode_.index = {};
    Object.keys(COUNTRIES).forEach(function (iso) { COUNTRIES[iso].forEach(function (n, i) { if (i !== 1) countryCode_.index[nameKey_(n)] = iso; }); });
  }
  return countryCode_.index[key] || '';
}

/** Column G may hold a passport number and an expiry date. The number is dropped here and never leaves this function. */
function passportExpiry_(value) {
  var m = /(\d{1,2})[.\/\-](\d{1,2})[.\/\-](\d{4}|\d{2})(?!\d)/.exec(cleanText_(value));
  return m ? iso_(m[3], m[2], m[1]) : '';
}

function parsePassengers_(book) {
  var get = function (c, r) { var x = book.cells[c + r]; return x === undefined ? null : x; };
  var text = function (c, r) { var x = get(c, r); return x ? cleanText_(x.v) : ''; };
  var out = { passengers: [], countries: [], regions: [], warnings: [], dayFirst: dayFirst_(book) };
  var region = null, country = null;

  for (var r = 1; r <= book.maxRow; r++) {
    var a = get('A', r), b = text('B', r), c = text('C', r), regionCode = REGION_HEADINGS[b.toLowerCase().replace(/[^a-z]/g, '')];
    if (regionCode) {
      var visaR = text('N', r).toUpperCase(), total = get('M', r);
      region = { code: regionCode, name: b, row: r, visa: /^[YN]$/.test(visaR) ? visaR : '', listed: total && typeof total.v === 'number' ? total.v : null };
      out.regions.push(region); country = null;
      continue;
    }
    if (b && !c && region) {
      if (/^(TOTAL|RED\b)/i.test(b)) { country = null; continue; }
      var iso = countryCode_(b), airports = [], h = get('H', r), visaC = text('N', r).toUpperCase();
      ['I', 'J', 'K', 'L'].forEach(function (col) {
        var p = parseAirport_(text(col, r)), fix = p && correction_(iso ? COUNTRIES[iso][0] : b, p.code);
        if (fix) { p.was = p.code; p.code = fix.to; }
        if (p) airports.push(p);
      });
      if (!iso && !h && !airports.length) continue;
      if (!iso) out.warnings.push({ code: 'UNKNOWN_COUNTRY', row: r, value: b });
      country = { iso: iso, name: iso ? COUNTRIES[iso][0] : b, source: b, row: r, region: region.code, listed: h && typeof h.v === 'number' ? h.v : null,
        airports: airports, visa: /^[YN]$/.test(visaC) ? visaC : '', embassyInJerusalem: !!get('B', r).red };
      out.countries.push(country);
      continue;
    }
    if (!c || !region || !country) continue; // titles, column headings, legends and blank rows
    var number = a && typeof a.v === 'number' ? a.v : (/^\d+$/.test(text('A', r)) ? Number(text('A', r)) : '');
    if (number === '') out.warnings.push({ code: 'NO_NUMBER', row: r, value: c });

    var dep = parseDate_(get('D', r), book.epoch, out.dayFirst), ret = parseDate_(get('E', r), book.epoch, out.dayFirst);
    if (dep.invalid) out.warnings.push({ code: 'INVALID_DATE', row: r, value: dep.raw });
    if (ret.invalid) out.warnings.push({ code: 'INVALID_DATE', row: r, value: ret.raw });
    var airportsRow = ['I', 'J', 'K', 'L'].map(function (col) { return parseAirport_(text(col, r)); }).filter(Boolean);
    var codes = airportsRow.map(function (p) { return p.code; }).filter(function (x, i, all) { return x && all.indexOf(x) === i; });
    var fix = codes.length === 1 ? correction_(country.name, codes[0]) : null;
    var g = text('G', r), expiry = passportExpiry_(g), visaP = text('N', r).toUpperCase(), noteCell = get('F', r);
    var visa = /^[YN]$/.test(visaP) ? visaP : country.visa || region.visa;
    var note = noteCell ? cleanText_(noteCell.v) : '';
    if (/^passport no\.?\s*expir\w* date\.?$/i.test(note)) note = ''; // only a caption for column G, not a request
    out.passengers.push({
      no: number, fullName: c.replace(/\n/g, ' ').replace(/ ?- ?/g, '-'), country: country.name, region: country.region,
      airport: fix ? fix.to : codes.length === 1 ? codes[0] : '', correction: fix ? fix.id : '',
      outboundDate: dep.date, outboundTime: dep.time, returnDate: ret.date, returnTime: ret.time,
      note: note, visa: visa, passportExpiry: expiry,
      sourceKey: nameKey_(c) + '|' + country.name,
      source: {
        row: r, name: get('C', r).v, countryHeading: country.source, outbound: dep.raw, return: ret.raw,
        airport: airportsRow.map(function (p) { return p.raw; }).join(' | '), airportCodes: codes, note: noteCell ? cleanText_(noteCell.v) : '',
        noteMergedFrom: noteCell && noteCell.merged ? noteCell.merged : '', visa: visaP || country.visa || region.visa,
        visaFrom: visaP ? 'passenger row' : country.visa ? 'country heading' : region.visa ? 'region heading' : '',
        corrected: fix ? { field: 'airport', from: fix.from, to: fix.to, rule: fix.id } : undefined,
        passport: g ? (expiry ? 'Expiry ' + expiry + ' (number not stored)' : 'Present in the file (not stored)') : ''
      }
    });
  }
  if (!out.passengers.length) throw err_('INVALID', 'No passenger rows were found in the worksheet.');
  return out;
}

/* ---------- step 3: comparison ---------- */

var IMPORT_FIELDS = ['no', 'fullName', 'country', 'airport', 'outboundDate', 'outboundTime', 'returnDate', 'returnTime', 'note', 'visa', 'passportExpiry'];

/**
 * The same person spelled differently: every word of the shorter name appears in the longer one, give or take one letter.
 * A shared surname alone is not enough, because couples and siblings travel together.
 */
function similarNames_(a, b) {
  var x = a.split(' '), y = b.split(' ');
  if (x.length > y.length) { var swap = x; x = y; y = swap; }
  if (x.length < 2) return editDistance_(a, b) <= 1;
  return x.every(function (w) { return y.some(function (v) { return w === v || (Math.min(w.length, v.length) >= 4 && editDistance_(w, v) <= 1); }); });
}
function editDistance_(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  var prev = [], i, j;
  for (j = 0; j <= b.length; j++) prev[j] = j;
  for (i = 1; i <= a.length; i++) {
    var cur = [i];
    for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Source values as they were imported last time, so that a later manual correction is recognised as a correction. */
function importedValue_(p, field) {
  var s = p.source && p.source.imported;
  return s && s[field] !== undefined ? s[field] : p[field];
}

function planImport_(db, parsed) {
  var existing = db.all('Passengers'), byKey = {}, byNo = {}, used = {}, seen = {};
  existing.forEach(function (p) {
    if (!byKey[p.sourceKey] || byKey[p.sourceKey].archived) byKey[p.sourceKey] = p;
    if (p.no !== '' && !p.archived) byNo[p.no] = p;
  });
  var plan = { added: [], changed: [], unchanged: [], duplicates: [], missing: [], warnings: parsed.warnings.slice() };
  var pending = [];
  parsed.passengers.forEach(function (rec) {
    if (seen[rec.sourceKey]) { plan.duplicates.push({ rec: rec, firstRow: seen[rec.sourceKey] }); return; }
    seen[rec.sourceKey] = rec.source.row;
    var p = byKey[rec.sourceKey];
    if (p) { used[p.id] = 1; pending.push([rec, p, false]); } else pending.push([rec, null, false]);
  });
  // A corrected spelling: same number and country, similar name, and nobody else matched that record.
  pending.forEach(function (x) {
    if (x[1]) return;
    var p = x[0].no !== '' && byNo[x[0].no];
    if (p && !used[p.id] && p.country === x[0].country && similarNames_(nameKey_(p.source && p.source.name || p.fullName), nameKey_(x[0].fullName))) { x[1] = p; x[2] = true; used[p.id] = 1; }
  });
  pending.forEach(function (x) {
    var rec = x[0], p = x[1];
    if (!p) { plan.added.push(rec); return; }
    var diffs = [], g = db.find('TravelGroups', p.groupId), owner = g && g.agentId ? activeAgent_(db, g.agentId) : null, locked = !!owner && owner.id !== db.user.id;
    IMPORT_FIELDS.forEach(function (f) {
      var before = importedValue_(p, f), incoming = rec[f];
      if (String(before) === String(incoming)) return;
      if (String(p[f]) === String(incoming)) return; // an agent already made this correction by hand
      // Why the program does not want to overwrite the value by itself. The first reason that applies is shown.
      // An approved correction replaces exactly the wrong value from the file, whoever owns the group. A booked passenger is never moved.
      if (f === 'airport' && rec.correction && String(p[f]) === rec.source.corrected.from && !p.bookingId && !p.ticketNumber) { diffs.push({ field: f, source: before, current: p[f], incoming: incoming, why: '', approved: true, suggested: true }); return; }
      var why = locked ? 'LOCKED' : p.bookingId || p.ticketNumber || p.ticketSource === 'OWN' ? 'BOOKED' : f === 'fullName' && p.nameVerified ? 'VERIFIED' : String(p[f]) !== String(before) ? 'EDITED' : '';
      diffs.push({ field: f, source: before, current: p[f], incoming: incoming, why: why, suggested: !why });
    });
    if (diffs.length) plan.changed.push({ id: p.id, no: p.no, fullName: p.fullName, renamed: x[2], archived: p.archived, version: p.version, owner: locked ? owner.name : '', diffs: diffs, rec: rec });
    else plan.unchanged.push({ id: p.id, rec: rec });
  });
  existing.forEach(function (p) {
    if (!p.archived && p.importId && !used[p.id]) plan.missing.push({ id: p.id, no: p.no, fullName: p.fullName, country: p.country, booked: !!(p.bookingId || p.ticketNumber), known: p.sourceState === 'KEPT', version: p.version });
  });
  return plan;
}

/** A fingerprint of everything the preview promised. If the data moved in a way that matters, the fingerprint differs. */
function planSign_(plan) {
  var text = JSON.stringify([plan.added.map(function (r) { return r.sourceKey; }), plan.changed.map(function (c) { return [c.id, c.owner, c.diffs.map(function (d) { return [d.field, d.current, d.incoming, d.why]; })]; }),
    plan.missing.map(function (m) { return [m.id, m.booked]; })]);
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)).slice(0, 32);
}

function headingChecks_(parsed) {
  // Totals typed into the headings compared with the rows below them.
  var out = [], count = function (test) { return parsed.passengers.filter(test).length; };
  parsed.regions.forEach(function (g) {
    var actual = count(function (p) { return p.region === g.code; });
    if (g.listed !== null && g.listed !== actual) out.push({ entity: 'Region', entityId: g.code, field: 'total', listed: String(g.listed), actual: String(actual), row: g.row });
  });
  parsed.countries.forEach(function (c) {
    var rows = parsed.passengers.filter(function (p) { return p.country === c.name; });
    if (c.listed !== null && c.listed !== rows.length) out.push({ entity: 'Country', entityId: c.name, field: 'total', listed: String(c.listed), actual: String(rows.length), row: c.row });
    var actual = {}, listed = {}, none = 0;
    rows.forEach(function (p) { if (p.airport) actual[p.airport] = (actual[p.airport] || 0) + 1; else none++; });
    c.airports.forEach(function (x) { if (x.code) listed[x.code] = x.count; });
    var codes = Object.keys(listed).concat(Object.keys(actual)).filter(function (x, i, all) { return all.indexOf(x) === i; });
    var wrong = codes.filter(function (x) { return !(x in listed) || (listed[x] === null ? !(codes.length === 1) : listed[x] !== (actual[x] || 0)); });
    if (!wrong.length) return;
    var show = function (map) { return codes.filter(function (x) { return x in map; }).map(function (x) { return x + ' ' + (map[x] === null ? '(no count)' : map[x]); }).join(', '); };
    out.push({ entity: 'Country', entityId: c.name, field: 'airports', listed: show(listed) || '-', actual: (show(actual) || '-') + (none ? (Object.keys(actual).length ? ', ' : '') + 'no airport ' + none : ''), row: c.row });
  });
  return out;
}

/* ---------- step 4: writing ---------- */

function importPreview_(user, name, base64) {
  var up = unzipUpload_(base64, name), db = newDb_(user);
  var book = readWorkbook_(up.files, setting_(db, 'SHEET_NAME', 'ENVISION2027')), parsed = parsePassengers_(book), plan = planImport_(db, parsed);
  var brief = function (p) { return { row: p.source.row, no: p.no, fullName: p.fullName, country: p.country, airport: p.airport, outboundDate: p.outboundDate, returnDate: p.returnDate }; };
  var miss = function (test) { return parsed.passengers.filter(test).length; }, versions = {};
  plan.changed.concat(plan.missing).forEach(function (c) { versions[c.id] = c.version; });
  return {
    hash: up.hash, rev: db.baseRev, sign: planSign_(plan), versions: versions,
    fileName: name, sheetName: book.sheetName, rows: parsed.passengers.length, countries: parsed.countries.length, dayFirst: parsed.dayFirst,
    corrections: APPROVED_CORRECTIONS.map(function (c) { return { from: c.from, to: c.to, note: c.note, n: miss(function (p) { return p.correction === c.id; }) }; }).filter(function (c) { return c.n; }),
    added: plan.added.map(brief), changed: plan.changed.map(function (c) { return { id: c.id, no: c.no, fullName: c.fullName, renamed: c.renamed, archived: c.archived, owner: c.owner, row: c.rec.source.row, diffs: c.diffs }; }),
    unchanged: plan.unchanged.length, duplicates: plan.duplicates.map(function (d) { var b = brief(d.rec); b.firstRow = d.firstRow; return b; }),
    missing: plan.missing, warnings: plan.warnings, headings: headingChecks_(parsed),
    gaps: { dates: miss(function (p) { return !p.outboundDate || !p.returnDate; }), airport: miss(function (p) { return !p.airport; }), visa: miss(function (p) { return !p.visa; }) },
    alreadyImported: db.all('ImportHistory').some(function (h) { return h.fileHash === up.hash; })
  };
}

function logCorrection_(db, p, rec) {
  var c = APPROVED_CORRECTIONS.filter(function (x) { return x.id === rec.correction; })[0];
  db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'CORRECTION', field: 'airport', prev: c.from, next: c.to, note: c.note + ' (row ' + rec.source.row + ': ' + rec.source.airport + ')' });
}

/**
 * d.choices: { "PAX-0001": ["airport", "note"] } - only the fields the agent ticked are changed on existing passengers.
 * d.rev, d.sign and d.versions come from the preview. If another agent changed something that the import would touch,
 * the import stops and asks for a new preview. Values that are not taken over are kept with the passenger, old and new.
 */
function importApply_(user, d, opId) {
  ensureClean_(10000);
  var up = unzipUpload_(d.base64, d.name), base = newDb_(user);
  if (up.hash !== d.hash) throw err_('INVALID', 'The file changed after the preview. Preview it again.');
  var read = function (db) {
    var book = readWorkbook_(up.files, setting_(db, 'SHEET_NAME', 'ENVISION2027')), parsed = parsePassengers_(book), plan = planImport_(db, parsed);
    if (planSign_(plan) !== d.sign) {
      var moved = plan.changed.concat(plan.missing).filter(function (c) { return !d.versions || Number(d.versions[c.id]) !== Number(c.version); }).map(function (c) { return { id: c.id, fullName: c.fullName, updatedBy: db.get('Passengers', c.id).updatedBy }; });
      throw err_('STALE_PREVIEW', 'The data changed after the preview, so nothing was imported. Look at the new preview and confirm again.', { moved: moved.slice(0, 50) });
    }
    return { book: book, parsed: parsed, plan: plan };
  };
  var first = opId && findOperation_(opId) ? null : read(base), safety = null;
  // A copy of the current state is made before every import that changes existing data.
  if (first && base.all('Passengers').length && first.plan.added.length + first.plan.changed.length + first.plan.missing.length) safety = copyDatabase_(user, 'BEFORE_IMPORT', d.name);
  return withDb_(user, { action: 'import.apply', opId: opId, override: d._override }, function (db) {
    var x = read(db), plan = x.plan, parsed = x.parsed, applied = 0, kept = 0, checks = headingChecks_(parsed), name = d.name;
    if (safety) db.insert('Backups', safety);
    var imp = db.insert('ImportHistory', { ts: db.now, userName: db.user.name, fileName: name, fileHash: d.hash, sheetName: x.book.sheetName, rows: parsed.passengers.length,
      added: plan.added.length, changed: 0, unchanged: plan.unchanged.length, duplicates: plan.duplicates.length, warnings: plan.warnings.length, removed: plan.missing.length,
      headings: checks, summary: { countries: parsed.countries.map(function (c) {
        return { name: c.name, listed: c.listed, visa: c.visa, embassyInJerusalem: c.embassyInJerusalem, airports: c.airports.map(function (a) { return { code: a.code, city: a.city, count: a.count }; }) };
      }) } });
    var remember = function (rec, p) {
      var src = JSON.parse(JSON.stringify(rec.source)), old = (p && p.source) || {}; src.imported = {};
      IMPORT_FIELDS.forEach(function (f) { src.imported[f] = rec[f]; });
      if (old.history) src.history = old.history;
      if (old.pending) src.pending = JSON.parse(JSON.stringify(old.pending));
      return src;
    };
    plan.added.forEach(function (rec) {
      var n = inferName_(rec.fullName, countryCode_(rec.country)), row = {};
      IMPORT_FIELDS.forEach(function (f) { row[f] = rec[f]; });
      row.region = rec.region; row.sourceKey = rec.sourceKey; row.source = remember(rec); row.importId = imp.id; row.handling = 'UNASSIGNED'; row.ticketing = 'NOT_BOOKED';
      row.lastName = n.last; row.firstName = n.first; row.middleNames = n.middle; row.nameConfidence = n.confidence; row.nameRule = n.rule;
      row.airportConfirmed = !!rec.correction;
      var made = db.insert('Passengers', row);
      regroup_(db, made, true);
      if (rec.correction) logCorrection_(db, made, rec);
    });
    plan.changed.forEach(function (c) {
      var p = db.get('Passengers', c.id), g = db.get('TravelGroups', p.groupId), pick = ((d.choices && d.choices[c.id]) || []).slice(), fields = {}, src = remember(c.rec, p), held = [];
      // Somebody else's group: nothing is changed there, unless an administrator gave a reason.
      if (c.owner && pick.length) { if (db.override) mayWork_(db, g, 'DATA'); else pick = []; }
      c.diffs.forEach(function (x) {
        var take = x.approved || pick.indexOf(x.field) >= 0;
        if (x.approved) { changePassenger_(db, p, { airport: x.incoming, airportConfirmed: true }, { action: 'CORRECTION', note: APPROVED_CORRECTIONS.filter(function (a) { return a.id === c.rec.correction; })[0].note }); }
        else if (take) fields[x.field] = x.incoming; else held.push(x.field);
        src.history = (src.history || []).concat([{ ts: db.now, by: db.user.name, field: x.field, previous: x.source, incoming: x.incoming, kept: take ? '' : String(x.current), decision: take ? 'TAKEN' : 'NOT_TAKEN', why: x.why, importId: imp.id }]).slice(-30);
        src.pending = src.pending || {};
        if (!take && (x.why === 'LOCKED' || x.why === 'BOOKED' || x.why === 'VERIFIED')) src.pending[x.field] = { previous: x.source, incoming: x.incoming, importId: imp.id, why: x.why };
        else delete src.pending[x.field];
      });
      if (Object.keys(fields).length || c.diffs.some(function (x) { return x.approved; })) applied++;
      if (Object.keys(fields).length) changePassenger_(db, p, fields, { action: 'IMPORT_UPDATE', note: name });
      if (held.length) {
        kept++;
        db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'IMPORT_KEPT', field: held.join(', '), prev: c.diffs.filter(function (x) { return held.indexOf(x.field) >= 0; }).map(function (x) { return x.current; }).join(' | '),
          next: c.diffs.filter(function (x) { return held.indexOf(x.field) >= 0; }).map(function (x) { return x.incoming; }).join(' | '), note: 'Kept the current value; the new file has a different one.' });
        if (c.owner) notify_(db, g.agentId, 'PASSENGER_CHANGED', { groupId: g.id });
      }
      db.update('Passengers', p, { source: src, sourceKey: c.rec.sourceKey, importId: imp.id, sourceState: '' });
    });
    plan.unchanged.forEach(function (u) { var p = db.get('Passengers', u.id); if (p.sourceState) db.update('Passengers', p, { sourceState: '', sourceNote: '' }, { action: 'BACK_IN_FILE', skip: ['sourceNote'], note: name }); });
    // Missing from the file is a question for a person, never a reason to delete, archive or cancel.
    plan.missing.forEach(function (m) { var p = db.get('Passengers', m.id); if (!p.sourceState) db.update('Passengers', p, { sourceState: 'REMOVED', sourceNote: name }, { action: 'NOT_IN_FILE', skip: ['sourceNote'], note: name }); });
    imp.changed = applied;
    db.log({ entity: 'Import', entityId: imp.id, action: 'IMPORT', next: plan.added.length + ' added, ' + applied + ' changed, ' + plan.unchanged.length + ' unchanged, ' + plan.missing.length + ' no longer in the file', note: name });
    var groups = db.all('TravelGroups').filter(function (g) { return g.rev === db.rev && g.version === 1; });
    if (plan.added.length && groups.length) db.log({ entity: 'Import', entityId: imp.id, action: 'GROUPS_CREATED', next: String(groups.length) });
    return { importId: imp.id, added: plan.added.length, changed: applied, kept: kept, unchanged: plan.unchanged.length, removed: plan.missing.length, groups: groups.length, safety: safety ? safety.name : '' };
  });
}
