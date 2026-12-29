/**
 * Builds a workbook with invented people, in the same layout as the real passenger list, including its quirks:
 * text dates with times, en spaces, merged notes, wrong totals, missing dates, an airport in the wrong country.
 * node tests/make-workbook.js out.xlsx
 */
const { zipSync, strToU8 } = require('fflate');
const FIRST = 'Nora Elias Mara Jonas Tilda Oskar Freya Ivo Selma Anton Greta Milo Astrid Hugo Lena Viktor Clara Emil Ines Rufus Dora Felix Alma Bruno Petra Simon Vera Tomas Judit Karl Edda Leo'.split(' ');
const LAST = 'Winterbourne Kestrel Alderly Quist Maddern Rosewall Thackeray Lindqvist Ostrander Penhallow Varga Holloway Brandt Castellan Fairweather Drummond Eskildsen Marlowe Norrgard Pellegrin Saltmarsh Tolliver Umbridge Whitlock Yarrow Ashdown Birchwood Corvin Delacroix Everhart Falkner Grimaldi'.split(' ');
let seed = 7; const pick = a => a[(seed = (seed * 48271) % 2147483647) % a.length];
const D = (m, d, y = 2027) => ({ date: Math.round(Date.UTC(y, m - 1, d) / 86400000) + 25569 });
module.exports = function make(opt = {}) {
  seed = 7; const used = new Set(), name = () => { let n; do n = pick(FIRST) + ' ' + pick(LAST); while (used.has(n)); used.add(n); return n; };
  const rows = {}, merges = []; let r = 6, no = 0;
  const set = (ref, v) => { (rows[ref.replace(/\D/g, '')] = rows[ref.replace(/\D/g, '')] || {})[ref.replace(/\d/g, '')] = v; };
  set('B3', 'Fictional delegation list (sample data)'); 'I5 J5 K5 L5'.split(' ').forEach((c, i) => set(c, 'Port of Departure (' + 'i'.repeat(i + 1) + ')')); set('M5', 'TOTAL'); set('N5', 'Visa?');
  set('A6', 'No.'); set('B6', 'NORTH AMERICA'); set('C6', 'Attendees'); set('D6', 'Departure from home country'); set('E6', 'Departure from TLV'); set('F6', 'Note'); set('G6', 'Passport Photo'); set('H6', 'Total'); set('N6', 'Y/N'); r = 7;
  const region = (label, total, visa) => { set('B' + r, label); set('M' + r, total); if (visa) set('N' + r, visa); r++; };
  const country = (label, total, airports, visa, pax) => {
    set('B' + r, label); set('H' + r, total); airports.forEach((a, i) => set('IJKL'[i] + r, a)); if (visa) set('N' + r, visa); r++;
    pax.forEach(p => { no++; set('A' + r, no); set('C' + r, p.name || name()); if (p.out) set('D' + r, p.out); if (p.ret) set('E' + r, p.ret); if (p.note) set('F' + r, p.note); if (p.pass) set('G' + r, p.pass); if (p.air) set((p.col || 'I') + r, p.air); r++; });
  };
  const n = (k, o) => Array.from({ length: k }, () => Object.assign({}, o)), T = { out: ' 25/01/2027 at 11:50 PM', ret: '05/02/2027 at 12:05 AM', air: 'New York (JFK)' };
  set('M6', 19);
  const first = r + 1; country('USA ', 13, ['New York (JFK) - 13'], 'N', n(10, T).concat(n(2, { out: ' 25/01/2027 ', ret: D(2, 5), air: 'New York (JFK)', note: 'Has a connecting domestic flight' }), n(1, T)));
  rows[first].F = 'Group flight, United preferred'; merges.push('F' + first + ':F' + (first + 9)); rows[first].C = rows[first].C.replace(' ', '\u2002');
  country('Canada', 4, ['Toronto (YYZ) - 4'], 'N', n(4, { out: D(1, 31), ret: D(2, 6), air: 'Toronto (YYZ)' }));
  country('Mexico', 2, ['Mexico City (MEX) - 1', 'Tuxtla Gtz. (TGZ) - 1'], 'N', [{ out: D(1, 21), ret: D(2, 15), air: 'Tuxtla Gtz. (TGZ)', col: 'J', name: 'Ines Amparo Castellan Varga' }, { out: D(1, 27), ret: D(2, 8), air: 'Mexico City (MEX)' }]);
  region('SOUTH AMERICA', 7); country('Brazil', 4, ['Sao Paulo  (GRU) -  2', 'Rio de Janeiro  (GIG)  - 2'], 'N', n(4, { note: 'Passport to follow' })); country('Peru', 3, ['Lima (LIM) - 3'], 'N', n(3, { out: D(1, 31), ret: D(2, 11), air: 'Lima (LIM)' }));
  region('EUROPE', 18, 'N'); country('Germany', 2, ['Frankfurt (FRA)  -  2'], '', [{ out: D(2, 1), ret: D(2, 7), air: 'Frankfurt (FRA)', note: 'Has already bought an own ticket' }, { out: D(2, 1), ret: D(2, 5), air: 'Frankfurt (FRA)', name: 'Bruno Grünwald' }]);
  country('Norway', 9, ['Oslo (OSL), Norway  - 9'], '', n(6, { out: D(2, 1), ret: D(2, 7), air: 'Oslo (OSL)', note: 'Passport No.\nExpiration Date', pass: '00000000\n17.07.30' }).concat(n(2, { out: D(2, 1), ret: D(2, 5), air: 'Oslo (OSL)', note: 'Passport No.\nExpiration Date', pass: 'XX000000\n26.03.2035' }), [{ out: D(2, 1), ret: D(2, 7), air: 'Oslo (OSL)', note: 'Passport No.\nExpiration Date', pass: '00000001\n10.11.2026', name: 'Astrid Kjærgaard' }]));
  country('Finland', 4, ['Helsinki (HEL)  - 4'], '', n(3, { out: D(1, 30), ret: D(2, 5), air: 'Helsinki (HEL)' }).concat([{ out: D(1, 31), ret: D(2, 5), air: 'Helsinki (HEL)', name: 'Hugo van der Meer', note: 'Departing in the morning' }]));
  country('Switzerland', 3, ['Zurich (ZHR) -3'], '', n(3, { out: D(1, 31), ret: D(2, 5), air: 'Zurich (ZHR) ' }));
  region('ASIA', 32); country('Singapore', 5, ['Singapore (SIN) - 5'], 'N', n(2, { out: D(1, 26), ret: D(2, 16), air: 'Singapore (SIN)' }).concat(n(3, { out: D(1, 26), ret: D(2, 5), air: 'Singapore (SIN)' }), []));
  country('Taiwan', 12, ['Taiwan (TPE)  - 12'], 'N', 'WEN-LI CHEN,MEI-FANG LIN,YU-TING WANG,CHIA-HAO HUANG,HSIN-YI CHANG,JUN-WEI TSAI,SHU-FEN LEE,TA-MING LU,PEI-SHAN HSU,KUO-HUA PENG,LI-CHUN YANG,AN-CHI SHEN '.split(',').map(x => ({ name: x, out: D(1, 28), ret: D(2, 5), air: 'Taiwan (TPE)' })));
  country('South Korea', 7, ['Incheon (ICN)  - 2'], 'N', 'Soomin Park,Jaehyun Lee,Minji Choi,Dae Ho Kim,Yuna Song'.split(',').map(x => ({ name: x, out: D(1, 31), ret: D(2, 9), air: 'Incheon (ICN)' })).concat('Hana Cho,Joon Son'.split(',').map(x => ({ name: x, out: D(2, 1), ret: D(2, 11), air: 'Incheon (ICN)' }))));
  country('Vietnam', 4, ['Hanoi (HAN) -  4'], 'Y', 'TRAN THI MAI,LE VAN HUNG,PHAM QUOC BAO,BUI THU HA'.split(',').map(x => ({ name: x, out: D(1, 31), ret: D(2, 7), air: 'Hanoi (HAN)', note: 'Arkia preferred' })));
  country('Hong Kong', 4, ['Hong Kong (HKG) - 4'], 'N', 'Wing Yan Chan,Mei Ling Lau,Chun Kit Wong,Ka Yee Leung'.split(',').map(x => ({ name: x, out: D(1, 27), ret: D(2, 5), air: 'Hanoi (HAN)' })));
  region('OCEANIA /PACIFIC', 12); country('Australia', 7, ['Sydney (SYD) - 3', 'Adelaide (ADL)-  2', 'Melbourne (MEL) -  2', 'Brisbane (BNE)'], 'N', n(2, { out: D(1, 29), ret: D(2, 7), air: 'Adelaide (ADL)', col: 'J' }).concat(n(3, { out: D(1, 30), ret: D(2, 7), air: 'Melbourne (MEL)', col: 'K' }), n(2, { out: D(1, 29), ret: D(2, 13), air: 'Brisbane (BNE)', col: 'L' })));
  country('New Zealand', 2, ['Auckland (AKL)- 2'], 'N', [{ out: D(1, 30), ret: D(2, 5), air: 'Auckland (AKL)' }, { out: D(1, 25), ret: D(2, 8), air: 'Wellington (WLG)', col: 'J' }]); country('Fiji', 3, ['Nadi (NAN) - 3'], '', n(2, { out: D(1, 30), ret: D(2, 12), air: 'Nadi (NAN)' }).concat(n(1, { out: D(1, 30), ret: D(2, 12), air: 'Nadi (NAN)', note: 'passport renewal under way' })));
  region('AFRICA', 12); country('South Africa', 8, ['Johannesburg (JNB) - 6', 'Cape Town (CPT) - 2'], 'N', n(2, { air: 'Cape Town (CPT) ', col: 'J' }).concat(n(6, { air: 'Johannesburg (JNB) ' }))); country('Ivory Coast', 4, ['Abidjan (ABJ) - 2 '], 'Y', n(4, { air: 'Abidjan (ABJ)', note: 'prefers to fly via Addis Ababa' })); country('Gabon', 2, ['Libreville (LBV) - 2'], 'Y', [{ name: 'Lionel MBOUMBA', air: 'Libreville (LBV)' }, { name: 'Cedric MBOUMBA ONDO', air: 'Libreville (LBV)' }]);
  set('B' + r, 'TOTAL'); r += 2; set('B' + r, 'RED - Embassy in Jerusalem');
  if (opt.edit) opt.edit(rows, no);
  const e = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'), strings = [], si = s => { let i = strings.indexOf(s); if (i < 0) i = strings.push(s) - 1; return i; };
  const cell = (ref, v) => typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : v.date ? `<c r="${ref}" s="1"><v>${v.date}</v></c>` : `<c r="${ref}" t="s"><v>${si(v)}</v></c>`;
  const body = Object.keys(rows).map(Number).sort((a, b) => a - b).map(k => `<row r="${k}">${Object.keys(rows[k]).sort().filter(c => rows[k][c] !== undefined).map(c => cell(c + k, rows[k][c])).join('')}</row>`).join('');
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/';
  const files = {
    '[Content_Types].xml': `${X}<Types xmlns="${P}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`,
    '_rels/.rels': `${X}<Relationships xmlns="${P}relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${X}<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="ENVISION2027" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${X}<Relationships xmlns="${P}relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId3" Type="${R}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    'xl/styles.xml': `${X}<styleSheet xmlns="${M}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="15" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `${X}<worksheet xmlns="${M}"><sheetData>${body}</sheetData><mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells></worksheet>`
  };
  files['xl/sharedStrings.xml'] = `${X}<sst xmlns="${M}" count="${strings.length}" uniqueCount="${strings.length}">${strings.map(s => `<si><t xml:space="preserve">${e(s)}</t></si>`).join('')}</sst>`;
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
};
if (require.main === module) require('fs').writeFileSync(process.argv[2] || 'sample.xlsx', module.exports());
