/** Builds a "pending passengers" workbook for the tests: the same three worksheets and headings, with invented rows only. */
const { zipSync, strToU8 } = require('fflate');
const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
module.exports = function (rows) {
  const L = 'ABCDEFGHIJK', cell = (v, j, r) => v === '' || v === undefined ? '' : /^\d{4}-\d{2}-\d{2}$/.test(v) ? `<c r="${L[j]}${r}" s="1"><v>${Date.parse(v) / 864e5 + 25569}</v></c>` : typeof v === 'number' ? `<c r="${L[j]}${r}"><v>${v}</v></c>` : `<c r="${L[j]}${r}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
  const sheet = list => '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + list.map((x, i) => `<row r="${i + 1}">${x.map((v, j) => cell(v, j, i + 1)).join('')}</row>`).join('') + '</sheetData></worksheet>';
  const names = ['בצד לטיפול', 'לבדיקה', 'סיכומים לא תואמים'], R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files = {
    'xl/workbook.xml': `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((n, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    'xl/styles.xml': '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0" fontId="0"/><xf numFmtId="14" fontId="0"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': sheet([['נוסעים שחסרים להם פרטים'], ["מס'", 'שם', 'מדינה', 'שדה בקובץ', 'מה חסר או לא ברור', 'תאריך הלוך', 'תאריך חזור', 'שדה נכון', 'מטפל', 'הערה בקובץ', 'שורה בקובץ']].concat(rows.map(r => [r.no, r.name, r.country, r.air, '', r.out, r.ret, r.fix, r.agent, r.note, 1]))),
    'xl/worksheets/sheet2.xml': sheet([['לבדיקה'], ["מס'", 'שם', 'מדינה', 'מה לבדוק'], [901, 'Never Import Me', 'Norway', 'x']]),
    'xl/worksheets/sheet3.xml': sheet([['סיכומים'], ['כותרת', 'רשום בכותרת'], ['Norway', 'OSL 9']])
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, x]) => [k, strToU8(x)])));
};
