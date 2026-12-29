/**
 * Import.gs - reads the passenger workbook and compares it with the database.
 *
 * The .xlsx file is opened directly on the server (it is a zip of XML files). Nothing is sent to an outside service
 * and the file itself is not stored. Passport numbers and photos in column G are never stored: only an expiry date is kept.
 *
 *   readWorkbook_      file bytes  -> cells of the ENVISION2027 worksheet
 *   parsePassengers_   cells       -> passenger records, country headings, warnings
 *   planImport_        records     -> what is new, changed, unchanged, duplicated or missing (nothing is written)
 *   applyImport_       plan + the agent's choices -> database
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
  var hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
  return { files: files, hash: hash };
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
      ['I', 'J', 'K', 'L'].forEach(function (col) { var p = parseAirport_(text(col, r)); if (p) airports.push(p); });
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
    var g = text('G', r), expiry = passportExpiry_(g), visaP = text('N', r).toUpperCase(), noteCell = get('F', r);
    var visa = /^[YN]$/.test(visaP) ? visaP : country.visa || region.visa;
    var note = noteCell ? cleanText_(noteCell.v) : '';
    if (/^passport no\.?\s*expir\w* date\.?$/i.test(note)) note = ''; // only a caption for column G, not a request
    out.passengers.push({
      no: number, fullName: c.replace(/\n/g, ' ').replace(/ ?- ?/g, '-'), country: country.name, region: country.region,
      airport: codes.length === 1 ? codes[0] : '',
      outboundDate: dep.date, outboundTime: dep.time, returnDate: ret.date, returnTime: ret.time,
      note: note, visa: visa, passportExpiry: expiry,
      sourceKey: nameKey_(c) + '|' + country.name,
      source: {
        row: r, name: get('C', r).v, countryHeading: country.source, outbound: dep.raw, return: ret.raw,
        airport: airportsRow.map(function (p) { return p.raw; }).join(' | '), airportCodes: codes, note: noteCell ? cleanText_(noteCell.v) : '',
        noteMergedFrom: noteCell && noteCell.merged ? noteCell.merged : '', visa: visaP || country.visa || region.visa,
        visaFrom: visaP ? 'passenger row' : country.visa ? 'country heading' : region.visa ? 'region heading' : '',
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
    var diffs = [];
    IMPORT_FIELDS.forEach(function (f) {
      var before = importedValue_(p, f), incoming = rec[f];
      if (String(before) === String(incoming)) return;
      if (String(p[f]) === String(incoming)) return; // an agent already made this correction by hand
      var edited = String(p[f]) !== String(before), booked = !!(p.bookingId || p.status === 'COMPLETED');
      diffs.push({ field: f, source: before, current: p[f], incoming: incoming, editedByAgent: edited, booked: booked, suggested: !edited && !booked });
    });
    if (diffs.length) plan.changed.push({ id: p.id, no: p.no, fullName: p.fullName, renamed: x[2], archived: p.archived, diffs: diffs, rec: rec });
    else plan.unchanged.push({ id: p.id, rec: rec });
  });
  existing.forEach(function (p) { if (!p.archived && p.importId && !used[p.id]) plan.missing.push({ id: p.id, no: p.no, fullName: p.fullName, country: p.country, booked: !!p.bookingId }); });
  return plan;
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
  var miss = function (test) { return parsed.passengers.filter(test).length; };
  return {
    hash: up.hash, fileName: name, sheetName: book.sheetName, rows: parsed.passengers.length, countries: parsed.countries.length, dayFirst: parsed.dayFirst,
    added: plan.added.map(brief), changed: plan.changed.map(function (c) { return { id: c.id, no: c.no, fullName: c.fullName, renamed: c.renamed, archived: c.archived, row: c.rec.source.row, diffs: c.diffs }; }),
    unchanged: plan.unchanged.length, duplicates: plan.duplicates.map(function (d) { var b = brief(d.rec); b.firstRow = d.firstRow; return b; }),
    missing: plan.missing, warnings: plan.warnings, headings: headingChecks_(parsed),
    gaps: { dates: miss(function (p) { return !p.outboundDate || !p.returnDate; }), airport: miss(function (p) { return !p.airport; }), visa: miss(function (p) { return !p.visa; }) },
    alreadyImported: db.all('ImportHistory').some(function (h) { return h.fileHash === up.hash; })
  };
}

/** choices: { "PAX-0001": ["airport", "note"] } - only the fields the agent ticked are changed on existing passengers. */
function importApply_(user, name, base64, hash, choices) {
  var up = unzipUpload_(base64, name);
  if (up.hash !== hash) throw err_('INVALID', 'The file changed after the preview. Preview it again.');
  return withDb_(user, function (db) {
    var book = readWorkbook_(up.files, setting_(db, 'SHEET_NAME', 'ENVISION2027')), parsed = parsePassengers_(book), plan = planImport_(db, parsed), applied = 0;
    var checks = headingChecks_(parsed);
    var imp = db.insert('ImportHistory', { ts: db.now, userName: user.name, fileName: name, fileHash: hash, sheetName: book.sheetName, rows: parsed.passengers.length,
      added: plan.added.length, changed: 0, unchanged: plan.unchanged.length, duplicates: plan.duplicates.length, warnings: plan.warnings.length,
      headings: checks, summary: { countries: parsed.countries.map(function (c) { return { name: c.name, listed: c.listed, visa: c.visa, embassyInJerusalem: c.embassyInJerusalem }; }) } });
    var remember = function (rec) {
      var src = JSON.parse(JSON.stringify(rec.source)); src.imported = {};
      IMPORT_FIELDS.forEach(function (f) { src.imported[f] = rec[f]; });
      return src;
    };
    plan.added.forEach(function (rec) {
      var n = inferName_(rec.fullName, countryCode_(rec.country)), row = {};
      IMPORT_FIELDS.forEach(function (f) { row[f] = rec[f]; });
      row.region = rec.region; row.sourceKey = rec.sourceKey; row.source = remember(rec); row.importId = imp.id; row.status = 'UNASSIGNED';
      row.lastName = n.last; row.firstName = n.first; row.middleNames = n.middle; row.nameConfidence = n.confidence; row.nameRule = n.rule;
      regroup_(db, db.insert('Passengers', row), true);
    });
    plan.changed.forEach(function (c) {
      var p = db.get('Passengers', c.id), pick = (choices && choices[c.id]) || [], fields = {};
      c.diffs.forEach(function (d) { if (pick.indexOf(d.field) >= 0) fields[d.field] = d.incoming; });
      var refused = c.diffs.filter(function (d) { return pick.indexOf(d.field) < 0; }).map(function (d) { return d.field; });
      if (Object.keys(fields).length) {
        applied++;
        changePassenger_(db, p, fields, { action: 'IMPORT_UPDATE', note: name });
      }
      if (refused.length) db.log({ entity: 'Passengers', entityId: p.id, groupId: p.groupId, action: 'IMPORT_KEPT', field: refused.join(', '), note: 'Kept the current value; the new file has a different one.' });
      db.update('Passengers', p, { source: remember(c.rec), sourceKey: c.rec.sourceKey, importId: imp.id });
    });
    imp.changed = applied;
    db.log({ entity: 'Import', entityId: imp.id, action: 'IMPORT', next: plan.added.length + ' added, ' + applied + ' changed, ' + plan.unchanged.length + ' unchanged', note: name });
    var groups = db.all('TravelGroups').filter(function (g) { return g.rev === db.rev && g.version === 1; });
    if (plan.added.length && groups.length) db.log({ entity: 'Import', entityId: imp.id, action: 'GROUPS_CREATED', next: String(groups.length) });
    scanIssues_(db);
    return { importId: imp.id, added: plan.added.length, changed: applied, unchanged: plan.unchanged.length, groups: groups.length };
  });
}
