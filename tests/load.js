// Loads src/*.gs into one sandbox, the way Apps Script does, and serves src/*.html through a stand-in for HtmlService.
const fs = require('fs'), path = require('path'), vm = require('vm'), createGas = require('./gas-simulator.js');
const { unzipSync } = require('fflate');
module.exports = function load(options) {
  // options.src: another folder with the same kind of files, for example the three-file installation or version 1.
  const SRC = (options && options.src) || path.join(__dirname, '..', 'src');
  const read = f => fs.readFileSync(path.join((options && options.src && !gas.dir && options.src) || path.join(__dirname, '..', 'src'), f), 'utf8');
  const page = content => { const o = { getContent: () => content, setTitle: () => o, addMetaTag: (n, v) => { content = content.replace('<head>', `<head><meta name="${n}" content="${v}">`); return o; } }; return o; };
  let ctx, gas = {};
  const html = {
    createHtmlOutput: page, createHtmlOutputFromFile: n => page(read(n + '.html')),
    createTemplateFromFile: n => ({ evaluate: () => page(read(n + '.html').replace(/<\?!=\s*include_\('(\w+)'\)\s*\?>/g, (m, f) => vm.runInContext('include_', ctx)(f))) })
  };
  gas = createGas(Object.assign({ unzip: unzipSync, atob: s => Buffer.from(s, 'base64').toString('latin1'), html }, options));
  ctx = vm.createContext(Object.assign({ console: (options && options.console) || console, TextDecoder, Intl }, gas.services));
  for (const f of fs.readdirSync(SRC).filter(f => f.endsWith('.gs')).sort()) vm.runInContext(read(f), ctx, { filename: f });
  for (const f of (options && options.also) || []) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'), ctx, { filename: f });
  gas.ctx = ctx;
  /** Installs another version of the code over the same spreadsheet, the way an update does. */
  gas.install = dir => { gas.dir = dir; ctx = vm.createContext(Object.assign({ console: (options && options.console) || console, TextDecoder, Intl }, gas.services)); for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.gs')).sort()) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f }); gas.ctx = ctx; delete gas.cache.agents; };
  /** Calls the server exactly like the browser does. */
  gas.call = (email, action, data) => { gas.as(email); gas.current.web = true; try { return JSON.parse(vm.runInContext('api', ctx)(action, JSON.stringify(data || {}))); } finally { gas.current.web = false; } };
  /** Any server function, called from a web page instead of from the sheet. */
  gas.fromWeb = (email, name, ...args) => { gas.as(email); gas.current.web = true; try { return vm.runInContext(name, ctx)(...args); } finally { gas.current.web = false; } };
  gas.run = (name, ...args) => vm.runInContext(name, ctx)(...args);
  return gas;
};
