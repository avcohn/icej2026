/**
 * Runs the whole application on your own computer, without Google: node tests/serve.js [workbook.xlsx]
 * Then open http://localhost:8027/?as=avi@example.com and, in another window, ?as=yair@example.com
 * Without a workbook it starts with invented passengers. Data lives in memory and disappears when you stop it.
 * The "?as=" switch exists only here: on Google the account comes from Google.
 */
const http = require('http'), fs = require('fs'), load = require('./load.js');
const AVI = 'avi@example.com', YAIR = 'yair@example.com';
exports.start = function (o) {
  const quiet = { log() { }, error() { }, info() { }, warn() { } }, gas = load({ owner: AVI, src: o.src, console: o.quiet ? quiet : console });
  gas.as(AVI); gas.run('setupDatabase'); gas.prompts.push(AVI, YAIR); gas.run('authoriseAgents');
  if (o.workbook) {
    const base64 = Buffer.from(o.workbook).toString('base64'), p = gas.call(AVI, 'import.preview', { name: 'workbook.xlsx', base64 }).data;
    const r = gas.call(AVI, 'import.apply', { name: 'workbook.xlsx', base64, hash: p.hash, rev: p.rev, sign: p.sign, versions: p.versions, choices: {} });
    if (!o.quiet) console.log(r.ok ? r.data.result : r.error);
  }
  gas.sheetRows = n => gas.book.sheets.find(s => s.name === n).data.slice(1).filter(r => r && r[0]).length;
  gas.lastLog = a => { const s = gas.book.sheets.find(x => x.name === 'ActivityLog').data, h = s[0], r = s.slice(1).filter(x => x && x[h.indexOf('action')] === a).pop(); return r && Object.fromEntries(h.map((k, i) => [k, r[i]])); };
  const shim = as => `<script>window.google={script:{run:(function(){function runner(ok,no){return{withSuccessHandler:function(f){return runner(f,no)},withFailureHandler:function(f){return runner(ok,f)},api:function(a,j){fetch('/api?as=${encodeURIComponent(as)}',{method:'POST',body:JSON.stringify([a,j])}).then(function(r){return r.text()}).then(ok,no)}}}return runner(function(){},function(){})})()}};</script>`;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), as = (url.searchParams.get('as') || AVI).replace(/[^\w@.+-]/g, '');
    if (url.pathname === '/api') {
      let body = ''; req.on('data', d => body += d).on('end', () => { const [a, j] = JSON.parse(body); res.end(gas.fromWeb(as, 'api', a, j)); });
    } else if (url.pathname === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(gas.fromWeb(as, 'doGet').getContent().replace('<head>', () => '<head>' + shim(as)));
    } else { res.statusCode = 404; res.end(); }
  });
  return new Promise(done => server.listen(o.port || 0, () => done({ gas, url: 'http://localhost:' + server.address().port, close: () => server.close() })));
};
if (require.main === module) exports.start({ port: Number(process.env.PORT || 8027), workbook: process.argv[2] ? fs.readFileSync(process.argv[2]) : require('./make-workbook.js')() }).then(s => console.log(s.url + '/?as=' + AVI));
