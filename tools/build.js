/**
 * Makes two things out of src/, so that nobody has to edit them by hand:
 *   install/         the whole application in three files, for installing with copy and paste
 *   docs/demo.html   a demonstration that runs in the browser, with invented passengers only
 * node tools/build.js          write the files
 * node tools/build.js --check  only report whether they are up to date
 */
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..'), src = f => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
const scripts = fs.readdirSync(path.join(ROOT, 'src')).filter(f => f.endsWith('.gs')).sort((a, b) => (b === 'Code.gs') - (a === 'Code.gs') || (a < b ? -1 : 1));
const inline = html => html.replace(/ *<\?!= include_\('(\w+)'\) \?>\n?/g, (m, f) => src(f + '.html'));

const out = {
  'install/Code.gs': '/* ENVISION 2027 - every server file in one. Made by tools/build.js from src/. Change the files in src/, not this one. */\n\n' + scripts.map(f => '/* ===== ' + f + ' ===== */\n' + src(f).trim() + '\n').join('\n'),
  'install/Index.html': inline(src('Index.html')).replace('<head>', '<head>\n  <!-- Made by tools/build.js from src/. Change the files in src/, not this one. -->'),
  'install/appsscript.json': src('appsscript.json'),
  'docs/demo.html': demo()
};

function demo() {
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8'), names = ['SpreadsheetApp', 'PropertiesService', 'CacheService', 'LockService', 'Session', 'HtmlService', 'Utilities', 'Drive', 'MailApp', 'ScriptApp'];
  const bar = `<style>
.demo{min-height:40px;display:flex;align-items:center;gap:12px;padding:0 14px;background:#FFF1D6;color:#3A2A08;font:500 13.5px/1.2 Inter,Heebo,Arial,sans-serif;direction:ltr;overflow-x:auto;white-space:nowrap}
.demo>*{flex:none}@media(max-width:820px){.demo .wide{display:none}}
.demo button{border:1px solid #B98A3A;background:#fff;color:#3A2A08;border-radius:7px;min-height:28px;padding:2px 10px;font:inherit;font-weight:600;cursor:pointer}.demo button[aria-pressed=true]{background:#14304F;color:#fff;border-color:#14304F}
.app{height:calc(100vh - 40px)!important;height:calc(100dvh - 40px)!important}@media(max-width:820px){.side{inset-block:0!important}}
</style>
<div class="demo"><b>Demo<span class="wide">nstration</span>, invented passengers<span class="wide"> and flights</span></b> <span class="wide">Nothing is saved. View as</span> <button type="button" data-who="avi@example.com" aria-pressed="true">Avi</button><button type="button" data-who="yair@example.com" aria-pressed="false">Yair</button> <span id="say" role="status"></span></div>`;
  const boot = `<script>
/* The real server code, running on an in-memory spreadsheet instead of Google Sheets. */
(function () {
var quiet = { log: function () { }, error: function () { } }, gas = createGas({ owner: 'avi@example.com', unzip: fflate.unzipSync, atob: function (s) { return atob(s); } });
var GS = (function (${names.join(', ')}, console) {
${scripts.map(f => src(f)).join('\n')}
return { api: api, setupDatabase: setupDatabase, authoriseAgents: authoriseAgents };
})(${names.map(n => (n === 'HtmlService' ? '{}' : 'gas.services.' + n)).join(', ')}, quiet);
var AVI = 'avi@example.com', YAIR = 'yair@example.com', me = AVI, reload = false, wb = (function () { var u = makeWorkbook(), x = ''; for (var i = 0; i < u.length; i++) x += String.fromCharCode(u[i]); return btoa(x); })();
function call(who, a, d) { gas.as(who); var r = JSON.parse(GS.api(a, JSON.stringify(d || {}))); if (!r.ok) console.warn(a, r.error.message); return r.data; }
gas.as(AVI); GS.setupDatabase(); gas.prompts.push(AVI, YAIR); GS.authoriseAgents();
var plan = call(AVI, 'import.preview', { name: 'sample-list.xlsx', base64: wb }); call(AVI, 'import.apply', { name: 'sample-list.xlsx', base64: wb, hash: plan.hash, rev: plan.rev, sign: plan.sign, versions: plan.versions, choices: {} });
function T() { return call(AVI, 'bootstrap').tables; }
function G(id) { return T().TravelGroups.filter(function (g) { return g.id === id; })[0]; }
function pax(id) { return T().Passengers.filter(function (p) { return p.groupId === id && !p.archived; }); }
function take(who, a, o, status, note) { var t = T(), g = t.TravelGroups.filter(function (x) { return !x.archived && x.airport === a && (!o || x.outboundDate === o); })[0], id = t.Agents.filter(function (x) { return x.email === who; })[0].id; call(who, 'group.assign', { id: g.id, version: g.version, agentId: id }); if (status) call(who, 'group.handling', { id: g.id, version: G(g.id).version, handling: status, includeAll: true, note: note }); return g.id; }
function pnr(who, id, f, segs, tickets) { call(who, 'booking.quick', { groupId: id, fields: f, segments: segs, paxIds: pax(id).map(function (p) { return p.id; }) }); if (tickets) call(who, 'pax.tickets', { items: pax(id).slice(0, tickets).map(function (x, i) { return { id: x.id, version: x.version, ticketNumber: String(1140000000000 + Number(f.serviceFee) * 1000000 + id.slice(3) * 1000 + i) }; }) }); }
function day(n) { return new Date(Date.now() + n * 864e5).toISOString().slice(0, 10); }
var S = function (d, a, n, c, f, t, dt, h, ad, ah) { return { direction: d, airline: a, flightNo: n, bookingClass: c, from: f, to: t, depDate: dt, depTime: h, arrDate: ad, arrTime: ah }; };
var j = take(AVI, 'JFK', '', 'IN_PROGRESS');
call(AVI, 'booking.save', { groupId: j, fields: { label: 'EL AL direct', quotedPrice: 1240, serviceFee: 40, currency: 'USD', ticketingDeadline: day(5) + 'T18:00' }, segments: [S('OUT', 'LY', '004', 'V', 'JFK', 'TLV', '2027-01-25', '23:50', '2027-01-26', '17:15'), S('RET', 'LY', '001', 'V', 'TLV', 'JFK', '2027-02-05', '00:05', '2027-02-05', '05:10')] });
call(AVI, 'booking.save', { groupId: j, fields: { label: 'Lufthansa via Frankfurt', quotedPrice: 985, serviceFee: 40, currency: 'USD', ticketingDeadline: day(3) + 'T12:00' }, segments: [S('OUT', 'LH', '401', 'K', 'JFK', 'FRA', '2027-01-25', '21:55', '2027-01-26', '11:20'), S('OUT', 'LH', '686', 'K', 'FRA', 'TLV', '2027-01-26', '13:05', '2027-01-26', '18:10'), S('RET', 'LH', '687', 'K', 'TLV', 'FRA', '2027-02-05', '16:00', '2027-02-05', '19:40'), S('RET', 'LH', '404', 'K', 'FRA', 'JFK', '2027-02-06', '10:50', '2027-02-06', '13:35')] });
pnr(AVI, take(AVI, 'YYZ', '', 'IN_PROGRESS'), { pnr: 'K7M2QD', airlineLocator: 'LY/QX81ZT', confirmedPrice: 1108, serviceFee: 41, currency: 'USD', cabin: 'ECONOMY', baggage: '1PC', ticketingDeadline: day(2) + 'T18:00' }, [S('OUT', 'LY', '030', 'Y', 'YYZ', 'TLV', '2027-01-31', '17:00', '2027-02-01', '10:30'), S('RET', 'LY', '029', 'Y', 'TLV', 'YYZ', '2027-02-06', '23:55', '2027-02-07', '05:20')], 2);
var lim = take(YAIR, 'LIM', '', 'IN_PROGRESS'); pnr(YAIR, lim, { pnr: 'R4TW9N', confirmedPrice: 1390, serviceFee: 42, currency: 'USD' }, [S('OUT', 'IB', '6650', 'Q', 'LIM', 'MAD', '2027-01-31', '20:00', '2027-02-01', '14:30'), S('OUT', 'IB', '3316', 'Q', 'MAD', 'TLV', '2027-02-01', '16:10', '2027-02-01', '21:45'), S('RET', 'IB', '3317', 'Q', 'TLV', 'MAD', '2027-02-11', '07:10', '2027-02-11', '11:40'), S('RET', 'IB', '6651', 'Q', 'MAD', 'LIM', '2027-02-11', '13:20', '2027-02-11', '19:10')], 3);
call(YAIR, 'group.handling', { id: lim, version: G(lim).version, handling: 'HANDLED', includeAll: true });
var osl = take(YAIR, 'OSL', '2027-02-01', 'IN_PROGRESS'); pnr(YAIR, osl, { pnr: 'P9XL3C', confirmedPrice: 410, serviceFee: 43, currency: 'EUR', ticketingDeadline: day(6) + 'T18:00' }, [S('OUT', 'DY', '1870', 'M', 'OSL', 'TLV', '2027-02-01', '15:10', '2027-02-01', '21:55'), S('RET', 'DY', '1871', 'M', 'TLV', 'OSL', '2027-02-07', '22:40', '2027-02-08', '03:35')]);
call(YAIR, 'group.handling', { id: osl, version: G(osl).version, handling: 'HANDLED', includeAll: true });
var tpe = take(AVI, 'TPE', '', 'AWAITING_INFO'); take(YAIR, 'ICN', '2027-01-31'); take(YAIR, 'HAN', '', 'AWAITING_APPROVAL'); take(AVI, 'JNB'); take(AVI, 'SIN', '2027-01-26', 'PROBLEM', 'No seats together on this date');
call(YAIR, 'group.requestTransfer', { id: tpe, version: G(tpe).version, note: 'I already speak with the airline in Taipei' });
call(AVI, 'pax.names', { items: pax(j).slice(0, 6).map(function (p) { return { id: p.id, version: p.version, verified: true }; }) });
call(YAIR, 'group.comment', { id: j, text: 'United can offer 13 seats from Newark. Do we want a third option?' });
window.google = { script: { run: (function () { function run(ok, no) { return { withSuccessHandler: function (f) { return run(f, no); }, withFailureHandler: function (f) { return run(ok, f); }, api: function (a, d) { setTimeout(function () { var r; try { gas.as(me); if (a === 'poll' && reload) { reload = false; r = JSON.stringify({ ok: true, data: { rev: 0, reload: true } }); } else r = GS.api(a, d); } catch (e) { return no(e); } ok(r); }, a === 'poll' ? 60 : 240); } }; } return run(function () { }, function () { }); })() } };
var say = document.getElementById('say'), timer; function tell(x) { say.textContent = x; clearTimeout(timer); timer = setTimeout(function () { say.textContent = ''; }, 6000); }
document.querySelectorAll('.demo button').forEach(function (b) { b.onclick = function () { me = b.dataset.who; reload = true; document.querySelectorAll('.demo button').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); document.dispatchEvent(new Event('visibilitychange')); }; });
document.addEventListener('click', function (e) { var el = e.target.closest('[data-act]'); if (el && /^(reportXlsx|exportGroup|exportPax|pendExport|exportLog|reportPrint)$/.test(el.dataset.act)) { e.stopPropagation(); e.preventDefault(); tell('Excel files and printing work in the installed system, not in this demonstration.'); } }, true);
})();
</script>`;
  const parts = '<script>' + read('node_modules/fflate/umd/index.js').replace(/<\/script/g, '<\\/script') + '</script>\n<script>' + read('tests/gas-simulator.js') + '</script>\n<script>\n/* Builds the invented passenger list. */\nvar makeWorkbook = (function (require, module) {\n' + read('tests/make-workbook.js') + '\nreturn module.exports; })(function () { return fflate; }, { exports: {} });\n</script>\n' + boot + '\n';
  return src('Index.html').replace('  <base target="_top">\n', '').replace('<meta charset="utf-8">', () => '<meta charset="utf-8">\n  <title>ENVISION 2027 flight desk (demonstration)</title>\n  <meta name="viewport" content="width=device-width, initial-scale=1">')
    .replace('<body>', () => '<body>' + bar).replace(/ *<\?!= include_\('(\w+)'\) \?>\n?/g, (m, f) => (f === 'App' ? parts : '') + src(f + '.html'));
}

const old = Object.keys(out).filter(f => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8') !== out[f]; } catch (e) { return true; } });
module.exports = { outdated: old };
if (require.main === module) {
  if (process.argv.includes('--check')) { console.log(old.length ? 'Out of date, run "npm run build": ' + old.join(', ') : 'install/ and docs/demo.html are up to date'); process.exit(old.length ? 1 : 0); }
  for (const f of Object.keys(out)) { fs.mkdirSync(path.dirname(path.join(ROOT, f)), { recursive: true }); fs.writeFileSync(path.join(ROOT, f), out[f]); }
  console.log(Object.keys(out).map(f => f + ' ' + Math.round(out[f].length / 1024) + ' KB').join('\n'));
}
