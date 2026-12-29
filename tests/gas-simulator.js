/**
 * A small stand-in for the Google Apps Script services this project uses, so the real server code (src/*.gs)
 * can run on a normal computer for automated tests. It is not deployed to Google.
 *
 * It is deliberately strict about the things that go wrong in real sheets: a range outside the grid throws, text that
 * looks like a date or a number is converted unless the cell is formatted as plain text, and a value starting with "="
 * throws, because in a real sheet it would run as a formula.
 */
(function (root) {
  function createGas(options) {
    options = options || {};
    var owner = options.owner || 'owner@example.com', current = { user: owner, executeAs: 'USER_ACCESSING' };
    var books = {}, props = {}, cache = {}, lockHeld = false, stats = { reads: 0, writes: 0, denied: 0 }, dialogs = [], prompts = [], answers = [], mails = [], triggers = [], trashed = [], fault = null, nextBook = 1;

    function convert(v, format) {
      if (typeof v !== 'string') return v === undefined ? '' : v;
      if (v.charAt(0) === "'") return v.slice(1);
      if (v.charAt(0) === '=') throw new Error('A formula was written to the sheet: ' + v);
      if (format === '@' || v === '') return v;
      if (/^(true|false)$/i.test(v)) return v.toUpperCase() === 'TRUE';
      if (/^[+-]?\d+(\.\d+)?$/.test(v)) return Number(v);
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(v + 'T00:00:00Z');
      return v;
    }

    function Range(sheet, r, c, h, w) {
      if (r < 1 || c < 1 || h < 1 || w < 1 || r + h - 1 > sheet.maxRows || c + w - 1 > sheet.maxCols) throw new Error('The coordinates of the range are outside the dimensions of the sheet. (' + sheet.name + ' R' + r + 'C' + c + ' ' + h + 'x' + w + ', grid ' + sheet.maxRows + 'x' + sheet.maxCols + ')');
      var self = {
        getValues: function () { stats.reads++; var out = []; for (var i = 0; i < h; i++) { var row = []; for (var j = 0; j < w; j++) { var v = (sheet.data[r - 1 + i] || [])[c - 1 + j]; row.push(v === undefined ? '' : v); } out.push(row); } return out; },
        setValues: function (vals) {
          if (fault) fault('setValues', sheet.name, vals);
          stats.writes++;
          var guard = sheet.protections[0];
          if (guard && !guard.warning && effective() !== owner && guard.editors.indexOf(effective()) < 0) throw new Error('You are trying to edit a protected cell or object. (' + sheet.name + ')');
          if (vals.length !== h || vals.some(function (x) { return x.length !== w; })) throw new Error('The data does not match the range size.');
          vals.forEach(function (row, i) { row.forEach(function (v, j) { var y = r - 1 + i, x = c - 1 + j; if (!sheet.data[y]) sheet.data[y] = []; sheet.data[y][x] = convert(v, y === 0 ? '@' : sheet.formats[x]); }); });
          return self;
        },
        getValue: function () { return self.getValues()[0][0]; }, setValue: function (v) { return self.setValues([[v]]); },
        setNumberFormat: function (f) { for (var j = 0; j < w; j++) sheet.formats[c - 1 + j] = f; return self; },
        getSheet: function () { return sheet.api; }, getRow: function () { return r; }, getColumn: function () { return c; }, getNumRows: function () { return h; }, getNumColumns: function () { return w; }, getA1Notation: function () { return 'R' + r + 'C' + c; }
      };
      ['setFontWeight', 'setFontColor', 'setBackground', 'setVerticalAlignment', 'setWrap'].forEach(function (m) { self[m] = function () { return self; }; });
      return self;
    }

    function user(email) { return { getEmail: function () { return email; } }; }

    function makeSheet(book, name) {
      var s = { name: name, data: [], formats: {}, maxRows: 1000, maxCols: 26, protections: [] };
      s.api = {
        getName: function () { return s.name; }, setName: function (n) { s.name = n; return s.api; },
        getLastRow: function () { for (var i = s.data.length - 1; i >= 0; i--) if (s.data[i] && s.data[i].some(function (v) { return v !== '' && v !== undefined; })) return i + 1; return 0; },
        getLastColumn: function () { var m = 0; s.data.forEach(function (row) { if (row) row.forEach(function (v, j) { if (v !== '' && v !== undefined && j + 1 > m) m = j + 1; }); }); return m; },
        getMaxRows: function () { return s.maxRows; }, getMaxColumns: function () { return s.maxCols; },
        insertRowsAfter: function (at, n) { s.maxRows += n; return s.api; }, insertColumnsAfter: function (at, n) { s.maxCols += n; return s.api; },
        getRange: function (r, c, h, w) { return Range(s, r, c, h === undefined ? 1 : h, w === undefined ? 1 : w); },
        getDataRange: function () { return Range(s, 1, 1, Math.max(1, s.api.getLastRow()), Math.max(1, s.api.getLastColumn())); },
        clearContents: function () { s.data = []; return s.api; }, setFrozenRows: function () { return s.api; }, setTabColor: function () { return s.api; },
        getProtections: function () { return s.protections; }, protect: function () {
          var p = { warning: false, editors: book.editors.slice(), setDescription: function () { return p; }, setWarningOnly: function (v) { p.warning = v; return p; }, getEditors: function () { return p.editors.map(user); },
            removeEditors: function (l) { l.forEach(function (u) { var m = u.getEmail(); p.editors = p.editors.filter(function (x) { return x !== m; }); }); return p; }, addEditors: function (l) { p.editors = p.editors.concat(l); return p; }, canDomainEdit: function () { return true; }, setDomainEdit: function () { return p; } };
          s.protections.push(p); return p;
        },
        hideSheet: function () { s.hidden = true; return s.api; }, deleteRows: function (at, n) { s.data.splice(at - 1, n); s.maxRows -= n; return s.api; },
        copyTo: function (dest) { var n = dest._add('Copy of ' + s.name); n.data = s.data.map(function (r) { return r ? r.slice() : r; }); n.formats = Object.assign({}, s.formats); n.maxRows = s.maxRows; n.maxCols = s.maxCols; return n.api; }
      };
      return s;
    }

    function makeBook(name, editors) {
      var b = { id: 'book-' + nextBook++, name: name, sheets: [], editors: editors };
      b.api = {
        _add: function (n) { var s = makeSheet(b, n); b.sheets.push(s); return s; },
        getId: function () { return b.id; }, getName: function () { return b.name; },
        getSheetByName: function (n) { var s = b.sheets.filter(function (x) { return x.name === n; })[0]; return s ? s.api : null; },
        getSheets: function () { return b.sheets.map(function (s) { return s.api; }); },
        insertSheet: function (n) { return b.api._add(n).api; },
        deleteSheet: function (api) { b.sheets = b.sheets.filter(function (s) { return s.api !== api; }); },
        getOwner: function () { return user(b.editors[0]); }, getEditors: function () { return b.editors.map(user); }, getViewers: function () { return []; },
        removeEditor: function (e) { b.editors = b.editors.filter(function (x) { return x !== String(e).toLowerCase(); }); return b.api; },
        addEditor: function (e) { e = String(e).toLowerCase(); if (b.editors.indexOf(e) < 0) b.editors.push(e); return b.api; }
      };
      b.api._add('Sheet1');
      books[b.id] = b;
      return b;
    }
    var effective = function () { return current.executeAs === 'USER_ACCESSING' ? current.user : owner; };
    var open = function (b) { if (b.editors.indexOf(effective()) < 0) { stats.denied++; throw new Error('You do not have permission to access the requested document.'); } return b.api; };
    var bound = makeBook('ENVISION 2027', [owner]);

    var OK = 'OK', CANCEL = 'CANCEL';
    var ui = {
      Button: { OK: OK, CANCEL: CANCEL, YES: 'YES', NO: 'NO' }, ButtonSet: { OK: OK, OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO' },
      alert: function (t, m, set) { dialogs.push(m === undefined ? t : m); return set === 'YES_NO' ? answers.shift() || 'NO' : OK; },
      prompt: function (t) { var a = prompts.shift(); return { getSelectedButton: function () { return a === undefined ? CANCEL : OK; }, getResponseText: function () { return a || ''; }, title: t }; },
      createMenu: function () { var m = { addItem: function () { return m; }, addSeparator: function () { return m; }, addToUi: function () { } }; return m; }
    };

    var services = {
      SpreadsheetApp: { getActiveSpreadsheet: function () { return open(bound); }, openById: function (id) { if (!books[id]) throw new Error('Not found'); return open(books[id]); }, create: function (n) { return makeBook(n, [effective()]).api; }, flush: function () { }, getUi: function () { if (current.web) throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); return ui; }, ProtectionType: { SHEET: 'SHEET' } },
      PropertiesService: { getScriptProperties: function () { return { getProperty: function (k) { return k in props ? props[k] : null; }, setProperty: function (k, v) { if (fault) fault('setProperty', k, v); if (String(v).length > 9000) throw new Error('Argument too large: value'); props[k] = String(v); }, setProperties: function (o) { if (fault) fault('setProperties', Object.keys(o).join(), o); Object.keys(o).forEach(function (k) { props[k] = String(o[k]); }); }, deleteProperty: function (k) { delete props[k]; }, getProperties: function () { return Object.assign({}, props); } }; } },
      CacheService: { getScriptCache: function () { return { get: function (k) { return k in cache ? cache[k] : null; }, put: function (k, v) { cache[k] = v; }, remove: function (k) { delete cache[k]; } }; } },
      LockService: { getScriptLock: function () { return { tryLock: function () { if (lockHeld) return false; lockHeld = true; return true; }, releaseLock: function () { lockHeld = false; } }; } },
      Session: { getActiveUser: function () { return { getEmail: function () { return current.user; } }; }, getEffectiveUser: function () { return { getEmail: function () { return effective(); } }; } },
      HtmlService: options.html || {},
      Utilities: {
        DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF-8' },
        base64Decode: function (s) { var bin = options.atob(s), out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return Array.prototype.slice.call(out); },
        computeDigest: function (a, bytes) { if (typeof bytes === 'string') bytes = Array.prototype.slice.call(new TextEncoder().encode(bytes)); var h1 = 0x811c9dc5, h2 = 5381; bytes.forEach(function (b) { h1 = Math.imul(h1 ^ (b & 255), 16777619); h2 = (Math.imul(h2, 33) + (b & 255)) | 0; }); return [h1 >> 24, h1 >> 16, h1 >> 8, h1, h2 >> 24, h2 >> 16, h2 >> 8, h2].map(function (x) { return (x << 24) >> 24; }); },
        newBlob: function (bytes) { return { bytes: bytes }; },
        unzip: function (blob) { var files = options.unzip(Uint8Array.from(blob.bytes, function (b) { return b & 255; })); return Object.keys(files).map(function (n) { return { getName: function () { return n; }, getDataAsString: function () { return new TextDecoder('utf-8').decode(files[n]); } }; }); },
        formatDate: function (d, tz, f) { var p = {}; new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).forEach(function (x) { p[x.type] = x.value; }); return f.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute); }
      }
    };
    services.Drive = { Files: { update: function (o, id) { if (!books[id]) throw new Error('File not found: ' + id); if (o.trashed) { trashed.push(id); delete books[id]; } } } };
    services.MailApp = { sendEmail: function (m) { mails.push(m); }, getRemainingDailyQuota: function () { return 100; } };
    services.ScriptApp = {
      getService: function () { return { getUrl: function () { return 'https://script.google.com/a/example/exec'; } }; },
      getProjectTriggers: function () { return triggers.slice(); }, deleteTrigger: function (t) { triggers.splice(triggers.indexOf(t), 1); },
      newTrigger: function (fn) { var b = {}; ['timeBased', 'everyDays', 'atHour', 'inTimezone'].forEach(function (m) { b[m] = function () { return b; }; }); b.create = function () { var t = { id: 'trigger-' + Math.random().toString(36).slice(2), getHandlerFunction: function () { return fn; }, getUniqueId: function () { return t.id; } }; triggers.push(t); return t; }; return b; }
    };
    return { services: services, answers: answers, mails: mails, triggers: triggers, trashed: trashed,
      /** Makes Google fail on purpose: fn(kind, name, value) may throw. Kinds: setValues, setProperty, setProperties. */
      failOn: function (fn) { fault = fn; }, as: function (email) { current.user = email; return this; }, current: current, book: bound, books: books, props: props, cache: cache, stats: stats, dialogs: dialogs, prompts: prompts, holdLock: function (v) { lockHeld = v; }, lockIsHeld: function () { return lockHeld; } };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = createGas; else root.createGas = createGas;
})(typeof globalThis !== 'undefined' ? globalThis : this);
