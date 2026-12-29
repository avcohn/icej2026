/** Every text of the interface and every message of the server needs a Hebrew translation. node tests/translations.js lists what is missing. */
const fs = require('fs'), path = require('path'), vm = require('vm'), SRC = path.join(__dirname, '../src'), read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
const js = f => read(f).split('\n').slice(1, -2).join('\n').replace(/<\/script>\s*$/, '');
const FILES = ['App', 'Screens', 'Dialogs', 'Reports', 'Start'], found = new Set();
const literals = s => [...s.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(m => m[1].replace(/\\'/g, "'"));
for (const f of FILES) {
  const s = js(f + '.html');
  for (const m of s.matchAll(/(^|[^\w.$])t\(/g)) { // the first argument of t(...), including both sides of a condition
    let i = m.index + m[0].length, depth = 0, quote = '', start = i;
    for (; i < s.length; i++) { const c = s[i]; if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; } if (c === "'" || c === '`') { quote = c; continue; } if ('([{'.includes(c)) depth++; if (')]}'.includes(c)) { if (!depth) break; depth--; } if (c === ',' && !depth) break; }
    const arg = s.slice(start, i); if (/^\s*'/.test(arg) || /[?{]/.test(arg)) literals(arg).filter(x => /^[A-Z{%a-z0-9]/.test(x) && !/^[A-Z_]+$/.test(x) && /[a-z]/.test(x)).forEach(x => found.add(x));
  }
  for (const m of s.matchAll(/'\w+:([^':]+)(?::n)?'/g)) if (/^[A-Z%]/.test(m[1]) && /[a-z.]/.test(m[1])) found.add(m[1]); // report columns
}
// Texts that live in tables.
const box = vm.createContext({ document: { addEventListener() { }, createElement: () => ({}) }, window: { addEventListener() { } }, google: undefined, setInterval() { }, console, Intl });
for (const f of ['Assets', 'I18n', 'App', 'Screens', 'Dialogs', 'Reports']) vm.runInContext(read(f + '.html').replace(/^<!--[\s\S]*?-->\s*/, '').replace(/^\s*<script>/, '').replace(/<\/script>\s*$/, ''), box, { filename: f });
const get = n => vm.runInContext(n, box), he = get('I18N_HE'), add = x => found.add(x);
['HANDLING_TEXT', 'TICKETING_TEXT', 'PRIORITY_TEXT', 'BOOKING_TEXT', 'CABIN_TEXT', 'VISA_TEXT', 'NOTICE_TEXT', 'FIELD_TEXT', 'ACTION_TEXT', 'TASK_TEXT', 'TASK_KIND', 'BACKUP_KIND', 'WHY_TEXT', 'TICKET_WHY', 'PEND_STATE', 'PEND_FLAG'].forEach(n => Object.values(get(n)).forEach(add));
Object.values(get('ISSUE_TEXT')).forEach(v => v.forEach(add)); Object.values(get('CHECK_LINE')).forEach(v => v.filter(Boolean).forEach(add)); Object.values(get('TASK_DO')).forEach(v => add(v[1])); Object.values(get('DEST_SORT')).forEach(v => add(v[0])); Object.values(get('CAL')).forEach(v => add(v[0]));
['NAV', 'NAV_MORE', 'KEYS', 'SEG', 'FLAGS'].forEach(n => get(n).forEach(v => v[1] && add(v[1]))); get('REPORTS').forEach(r => { add(r.title); add(r.part); if (r.empty) add(r.empty); });
for (const m of js('Screens.html').matchAll(/\['[A-Z_]+', '([A-Z][^']+)', '/g)) add(m[1]);
for (const m of js('Screens.html').matchAll(/fig\('[A-Z]+', '([^']+)'\)/g)) add(m[1]);
for (const m of js('Screens.html').matchAll(/: 'Row \{row\}[^']*'/g)) add(m[0].slice(3, -1));
['North America', 'South America', 'Europe', 'Asia', 'Oceania and Pacific', 'Africa', 'Quoted, not booked', 'Confirmed, not ticketed', 'Ticketed', 'Light', 'Dark'].forEach(add);
// Messages of the server: variable parts become {x}. The interface finds the matching pattern.
const server = new Set();
for (const f of fs.readdirSync(SRC).filter(f => f.endsWith('.gs') && f !== 'Setup.gs')) {
  const s = read(f);
  const grab = (re, group) => { for (const m of s.matchAll(re)) { const parts = m[group].split(/\s\+\s(?=(?:[^']*'[^']*')*[^']*$)/).map(p => p.trim()); server.add(parts.map(p => /^'.*'$/.test(p) ? p.slice(1, -1).replace(/\\'/g, "'") : '{x}').join('')); } };
  grab(/err_\('\w+', ((?:'(?:[^'\\]|\\.)*'|[^',;])+?)(?:, \{.*?\})?\)[;,\s:}]/g, 1);
  if (f === 'Maintenance.gs') grab(/add\('[A-Z_]+', [\w.]+, ('[^']*'(?: \+ [\w.\[\]]+)?)\)/g, 1);
  if (f === 'Code.gs') grab(/message: ('[^']+')/g, 1);
  if (f === 'Import.gs') grab(/note: ('Approved correction[^']+')/g, 1);
}
const shape = s => s.replace(/\{\w+\}/g, '{}'), known = new Set(Object.keys(he).map(shape));
const IGNORE = /^([A-Z_]+|passenger row|country heading|region heading|Flight \{x\}\{x\}|Type \{x\})$/; // keys of tables, and messages that are put together from translated parts
const missing = [...found].filter(k => he[k] === undefined && !IGNORE.test(k)), missingServer = [...server].filter(k => /[a-z]{3}/.test(k.replace(/\{x\}/g, '')) && !known.has(shape(k)) && !IGNORE.test(k));
const wrong = Object.keys(he).filter(k => (k.match(/\{\w+\}/g) || []).sort().join() !== (he[k].match(/\{\w+\}/g) || []).sort().join());
const shapes = new Set([...found, ...server].map(shape)), unused = Object.keys(he).filter(k => !shapes.has(shape(k)));
module.exports = { missing, missingServer, wrong, unused, total: found.size + server.size };
if (require.main === module) { console.log('Not translated:'); missing.concat(missingServer.map(x => '[server] ' + x)).forEach(x => console.log('  ' + JSON.stringify(x))); console.log('Placeholders that differ:', wrong); console.log('No longer used: ' + unused.length); if (process.argv[2] === 'unused') console.log(JSON.stringify(unused)); process.exit(missing.length + missingServer.length + wrong.length ? 1 : 0); }
