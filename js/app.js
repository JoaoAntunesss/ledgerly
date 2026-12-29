/* Onyx — local-first invoices & expenses. Plain JS, no dependencies.
   Data lives in localStorage under KEY; use Settings → Backup to export/import it. */
(function () {
  'use strict';
  var KEY = 'ledgerly.v1';
  try { if (!localStorage.getItem('ledgerly.lang')) localStorage.setItem('ledgerly.lang', 'pt'); } catch (e) { }
  var LOCALE = (function () { try { return localStorage.getItem('ledgerly.lang') === 'pt' ? 'pt-PT' : undefined; } catch (e) { return undefined; } })();
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var view = $('#view'), dlg = $('#dlg');

  /* ---------- data ---------- */
  var DEFAULTS = { settings: { name: '', taxId: '', address: '', email: '', iban: '', currency: 'EUR', vat: 23, prefix: 'INV', terms: 30, footer: 'Thank you for your business.', people: 1, budgets: {} }, clients: [], invoices: [], expenses: [], bills: [], offers: {}, subs: [], income: [], loans: [], accounts: [], goals: [], nw: [], items: [], deadlines: [], groups: [] };
  var db;
  function load() {
    try { db = JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { db = null; }
    db = db || JSON.parse(JSON.stringify(DEFAULTS));
    db.settings = Object.assign({}, DEFAULTS.settings, db.settings);
    ['clients', 'invoices', 'expenses', 'bills', 'subs', 'income', 'loans', 'accounts', 'goals', 'nw', 'items', 'deadlines', 'groups'].forEach(function (k) { if (!Array.isArray(db[k])) db[k] = []; });
    if (!db.offers || typeof db.offers !== 'object' || Array.isArray(db.offers)) db.offers = {};
  }
  var warned = false;
  function save() { if (window.__afterSave) window.__afterSave(); clearTimeout(save.t); save.t = setTimeout(writeDueCache, 400); try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { if (!warned) { warned = true; toast('Could not save — browser storage is blocked or full. Export a backup!'); } } }
  load();

  /* ---------- helpers ---------- */
  var uid = function () { return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var today = function () { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  var addDays = function (iso, n) { var d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  function money(n, cur) { try { return new Intl.NumberFormat(LOCALE, { style: 'currency', currency: cur || db.settings.currency }).format(n || 0); } catch (e) { return (n || 0).toFixed(2) + ' ' + (cur || ''); } }
  var fdate = function (iso) { if (!iso) return '—'; var d = new Date(iso + 'T12:00:00'); return isNaN(d) ? iso : d.toLocaleDateString(LOCALE, { day: '2-digit', month: 'short', year: 'numeric' }); };
  var num = function (v) {            // "1 234,56", "1.234,56" and "1,234.56" are all 1234.56
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var s = String(v == null ? '' : v).replace(/[^\d.,\-]/g, ''), c = s.lastIndexOf(','), d = s.lastIndexOf('.');
    if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (s.split(',').length > 2 || s.split('.').length > 2) s = s.replace(/[.,]/g, '');
    else s = s.replace(',', '.');
    var n = parseFloat(s); return isFinite(n) ? n : 0;
  };
  var round2 = function (n) { return Math.round((n + Number.EPSILON) * 100) / 100; };
  function toast(t) { var e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { e.classList.remove('on'); }, 2400); }
  var clientOf = function (id) { return db.clients.filter(function (c) { return c.id === id; })[0]; };

  function totals(inv) {
    var net = 0, vat = 0;
    (inv.items || []).forEach(function (i) { var l = num(i.q) * num(i.p); net += l; vat += l * num(i.v) / 100; });
    net = round2(net); vat = round2(vat); return { net: net, vat: vat, gross: round2(net + vat) };
  }
  function addMonths(iso, n) { var d = new Date(iso + 'T12:00:00'), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function runRecurring() {            // creates draft copies of recurring invoices that are due
    var made = 0;
    db.invoices.slice().forEach(function (inv) {
      var n = 0; while (inv.rec && inv.rec.next <= today() && n++ < 12) {
        var c = JSON.parse(JSON.stringify(inv)); delete c.rec; delete c.paidOn; delete c.file; c.id = uid(); c.number = nextNumber(); c.status = 'draft'; c.issue = inv.rec.next; c.due = addDays(c.issue, +db.settings.terms || 30);
        db.invoices.push(c); made++; inv.rec.next = addMonths(inv.rec.next, inv.rec.every === 'month' ? 1 : inv.rec.every === 'quarter' ? 3 : 12);
        var day = +String(inv.issue || '').slice(8), y = +inv.rec.next.slice(0, 4), m = +inv.rec.next.slice(5, 7); // keep the 31st as the 31st after a short month
        if (day > 28) inv.rec.next = inv.rec.next.slice(0, 8) + String(Math.min(day, new Date(y, m, 0).getDate())).padStart(2, '0');
      }
    });
    if (made) { save(); setTimeout(function () { toast(made + ' recurring invoice' + (made > 1 ? 's' : '') + ' created as draft'); }, 400); }
  }
  function status(inv) { if (inv.status === 'sent' && inv.due && inv.due < today()) return 'overdue'; return inv.status; }
  function nextNumber() {
    var y = new Date().getFullYear(), p = db.settings.prefix + '-' + y + '-', max = 0;
    db.invoices.forEach(function (i) { if (i.number && i.number.indexOf(p) === 0) max = Math.max(max, parseInt(i.number.slice(p.length), 10) || 0); });
    return p + String(max + 1).padStart(3, '0');
  }
  function csv(rows, name) {
    var t = rows.map(function (r) { return r.map(function (c) { c = String(c == null ? '' : c); if (/^[=+\-@]/.test(c) && !/^-?\d+([.,]\d+)?$/.test(c)) c = "'" + c; return /[",\n;]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(','); }).join('\n');
    download(new Blob(['﻿' + t], { type: 'text/csv' }), name);
  }
  /* ---------- Android app (Capacitor): files, links and sign-in go through the phone, not the WebView ---------- */
  var APK = !!(window.LEDGERLY_APK && window.Capacitor && window.Capacitor.nativePromise);
  function nat(pl, m, o) { return window.Capacitor.nativePromise(pl, m, o || {}); }
  function blobB64(b) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1] || ''); }; r.onerror = function () { no(r.error); }; r.readAsDataURL(b); }); }
  function shareFile(blob, name) {
    var path = String(name || 'file').replace(/[^\w.\-]+/g, '_');
    return blobB64(blob).then(function (d) { return nat('Filesystem', 'writeFile', { path: path, data: d, directory: 'CACHE' }); })
      .then(function (r) { return nat('Share', 'share', { title: name, files: [r.uri], dialogTitle: name }); })
      .catch(function (e) { var m = (e && e.message) || String(e); if (!/cancel/i.test(m)) toast('Could not share the file: ' + m); });
  }
  function openUrl(u) { if (APK) return nat('Browser', 'open', { url: u }).catch(function () { location.href = u; }); window.open(u, '_blank', 'noopener'); }
  if (APK) document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="http"]'); if (!a) return;
    if (a.target === '_blank' || a.hostname !== location.hostname) { e.preventDefault(); openUrl(a.href); }
  }, true);
  // Updates for the Android app: the newest APK is published on GitHub as "Onyx build N"; this build knows its own N.
  var UPD = { url: 'https://github.com/JoaoAntunesss/ledgerly/releases/latest/download/Onyx.apk', api: 'https://api.github.com/repos/JoaoAntunesss/ledgerly/releases/latest', got: 0 };
  function checkUpdate(manual) {
    if (!APK) return Promise.resolve(0);
    return fetch(UPD.api, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      var n = j && parseInt(String(j.name || '').replace(/\D+/g, ' ').trim().split(' ').pop(), 10) || 0; UPD.got = n;
      var mine = +window.ONYX_BUILD || 0, newer = n > mine;
      var bar = $('#updbar'); if (bar) bar.remove();
      if (newer) {
        bar = document.createElement('div'); bar.id = 'updbar'; bar.className = 'updbar';
        bar.innerHTML = '<span><b>New version of Onyx</b> <span class="mut">available</span></span><button class="btn s p" id="updgo">Update</button><button class="btn s" id="updx" aria-label="Later">✕</button>';
        document.body.appendChild(bar);
        $('#updgo').onclick = function () { updInstall(bar); };
        $('#updx').onclick = function () { bar.remove(); };
      } else if (manual) toast('You have the latest version');
      return n;
    }).catch(function () { if (manual) toast('Could not check for updates'); return 0; });
  }
  /* Atualizar dentro da app: descarrega com barra de progresso e abre o instalador do Android por cima (sem browser nem GitHub). */
  function updInstall(bar) {
    var mb = function (x) { return (x / 1048576).toFixed(1).replace('.', ','); };
    var hasPl = window.Capacitor && window.Capacitor.PluginHeaders && window.Capacitor.PluginHeaders.some(function (h) { return h.name === 'AppUpdate'; });
    if (!hasPl) { toast('Downloading — open the file and tap Install'); openUrl(UPD.url); return; }
    bar.innerHTML = '<div class="updp"><b>' + T2('Updating Onyx', 'A atualizar o Onyx') + '</b><div class="upbar"><i style="width:0%"></i></div><small class="mut" id="updtxt">' + T2('Starting the download…', 'A iniciar a transferência…') + '</small></div>';
    var fill = bar.querySelector('.upbar i'), txt = bar.querySelector('#updtxt');
    try { window.Capacitor.nativeCallback('AppUpdate', 'addListener', { eventName: 'progress' }, function (d) { if (!d || !fill.isConnected) return; var p = d.total > 0 ? Math.min(100, Math.round(d.done / d.total * 100)) : 0; fill.style.width = p + '%'; txt.textContent = d.total > 0 ? p + '% · ' + mb(d.done) + ' / ' + mb(d.total) + ' MB' : mb(d.done) + ' MB'; }); } catch (e) { }
    var install = function () {
      return nat('AppUpdate', 'canInstall').then(function (r) {
        if (r && r.ok) return nat('AppUpdate', 'install').then(function () { bar.remove(); });
        txt.textContent = T2('Allow Onyx to install updates, then come back to the app.', 'Autoriza o Onyx a instalar atualizações e volta à app.');
        var back = function () { if (document.hidden) return; document.removeEventListener('visibilitychange', back); install(); };
        document.addEventListener('visibilitychange', back);
        return nat('AppUpdate', 'openInstallSettings');
      });
    };
    nat('AppUpdate', 'download', { url: UPD.url }).then(function () { fill.style.width = '100%'; txt.textContent = T2('Opening the installer…', 'A abrir o instalador…'); return install(); })
      .catch(function (e) { bar.innerHTML = '<span>' + T2('The download failed', 'A transferência falhou') + '</span><button class="btn s p" id="updgo">' + T2('Try again', 'Tentar de novo') + '</button><button class="btn s" id="updx" aria-label="Later">✕</button>'; $('#updgo').onclick = function () { updInstall(bar); }; $('#updx').onclick = function () { bar.remove(); }; });
  }
  if (APK) { setTimeout(checkUpdate, 4000); document.addEventListener('visibilitychange', function () { if (!document.hidden && Date.now() - (checkUpdate.t || 0) > 6 * 36e5) { checkUpdate.t = Date.now(); checkUpdate(); } }); }
  function download(blob, name) { if (APK) { shareFile(blob, name); return; } var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000); }

  /* ---------- tiny UI kit ---------- */
  var pendingPriv = null;
  function privField(x) { pendingPriv = x; return window.__famOn && window.__famOn() ? '<div><label>Visibility</label><select name="priv"><option value="0">Shared with family</option><option value="1" ' + (x.private ? 'selected' : '') + '>Private (only me)</option></select></div>' : ''; }
  function ask(html, onOk, okLabel) {
    var pp = pendingPriv; pendingPriv = null;
    dlg.innerHTML = '<form method="dialog">' + html + '<div class="row" style="justify-content:flex-end;margin-top:18px"><button class="btn" value="x" formnovalidate>Cancel</button><button class="btn p" value="ok">' + (okLabel || 'Save') + '</button></div></form>';
    dlg.onclose = function () { if (dlg.returnValue === 'ok') { var pv = dlg.querySelector('[name=priv]'); if (pp && pv) pp.private = pv.value === '1'; onOk(dlg); } dlg.returnValue = ''; };
    dlg.showModal();
  }
  var val = function (root, n) { var e = root.querySelector('[name="' + n + '"]'); return e ? e.value.trim() : ''; };
  function field(label, name, v, type, extra) { return '<div><label>' + label + '</label><input name="' + name + '" type="' + (type || 'text') + '" value="' + esc(v) + '" ' + (extra || '') + '></div>'; }

  /* ---------- views ---------- */
  var routes = { convite: convitePage, year: yearPage, budget: budgetPage, docs: docsPage, month: monthPage, irs: irsPage, warranties: warrantiesPage, dashboard: dashboard, spending: spending, invoices: invoices, invoice: invoiceDoc, edit: invoiceEdit, clients: clients, expenses: expenses, bills: bills, subs: subs, income: incomePage, loans: loansPage, wealth: wealth, reminders: reminders, split: split, vat: vatReport, settings: settings };
  function route() {
    var h = location.hash.replace(/^#\/?/, '').split('/'), name = h[0] || 'dashboard';
    if (!routes[name]) name = 'dashboard';
    document.querySelectorAll('#nav a').forEach(function (a) { a.classList.toggle('on', a.dataset.r === (name === 'invoice' || name === 'edit' ? 'invoices' : name)); });
    routes[name](h[1], h[2]); window.scrollTo(0, 0); view.dataset.page = name; document.title = 'Onyx'; tabOn(name); decorateEmpty(name); if (window.__fx) window.__fx.after(name);
  }
  var EMPTY_ICON = {"docs": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 13h4l1.5 3h5L16 13h4\"/><path d=\"M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z\"/></svg>", "bills": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M13 2 4 14h7l-1 8 9-12h-7z\"/></svg>", "subs": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M17 2l3 3-3 3\"/><path d=\"M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3\"/><path d=\"M20 13v2a4 4 0 0 1-4 4H4\"/></svg>", "income": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><ellipse cx=\"9\" cy=\"7\" rx=\"6\" ry=\"3\"/><path d=\"M3 7v5c0 1.7 2.7 3 6 3s6-1.3 6-3V7\"/><path d=\"M9 15v2c0 1.7 2.7 3 6 3s6-1.3 6-3v-5c0-1.6-2.4-2.9-5.5-3\"/></svg>", "loans": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M3 9.5 12 4l9 5.5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18\"/></svg>", "wealth": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><circle cx=\"12\" cy=\"12\" r=\"5\"/><circle cx=\"12\" cy=\"12\" r=\"1\"/></svg>", "split": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"9\" cy=\"8\" r=\"3.5\"/><path d=\"M2.5 20c.7-3.5 3.3-5.5 6.5-5.5s5.8 2 6.5 5.5\"/><path d=\"M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c2 .7 3.2 2.5 3.5 5.2\"/></svg>", "reminders": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M12 3 4.5 6v5.5c0 4.5 3.2 8.3 7.5 9.5 4.3-1.2 7.5-5 7.5-9.5V6z\"/><path d=\"m9 12 2 2 4-4\"/></svg>", "expenses": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M6 3h12v18l-3-2-3 2-3-2-3 2z\"/><path d=\"M9 8h6M9 12h6M9 16h3\"/></svg>", "invoices": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z\"/><path d=\"M14 3v5h5M9 13h6M9 17h4\"/></svg>", "clients": "<svg class=\"ic\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"8\" r=\"4\"/><path d=\"M4 21c.8-4 4-6 8-6s7.2 2 8 6\"/></svg>"};
  var EMPTY_TITLE = { docs: 'All caught up', bills: 'No bills yet', subs: 'No subscriptions yet', income: 'No income yet', loans: 'No loans yet', wealth: 'Nothing here yet', split: 'No shared groups yet', reminders: 'Nothing to remind you about', expenses: 'No expenses yet', invoices: 'No invoices yet', clients: 'No clients yet' };
  function decorateEmpty(name) {
    view.querySelectorAll('.card.empty').forEach(function (e) {
      if (e.dataset.done) return; e.dataset.done = 1;
      var ic = EMPTY_ICON[name] || EMPTY_ICON.docs; e.insertAdjacentHTML('afterbegin', '<div class="eico">' + ic + '</div><h3>' + (EMPTY_TITLE[name] || 'Nothing here yet') + '</h3>');
      var main = view.querySelector('.top .btn.p'), row = '<div class="ectas">';
      if (main) row += '<button class="btn p" data-ecta="main">' + main.textContent.replace(/^\+\s*/, '＋ ') + '</button>';
      var imp = Array.prototype.filter.call(view.querySelectorAll('.top .btn'), function (b) { return /photo|scan|import/i.test(b.textContent); })[0];
      if (imp) row += '<button class="btn" data-ecta="imp">' + imp.textContent + '</button>';
      row += '<button class="btn" data-ecta="demo">✨ Try with demo data</button></div>'; e.insertAdjacentHTML('beforeend', row);
      e.querySelectorAll('[data-ecta]').forEach(function (b) { b.onclick = function () { var k = b.dataset.ecta; if (k === 'main') main.click(); else if (k === 'imp') imp.click(); else { demo(); save(); route(); } }; });
    });
  }
  function tabOn(name) { document.querySelectorAll('#tabbar a').forEach(function (a) { a.classList.toggle('on', a.dataset.r === name || (a.dataset.r === 'wealth' && /^(income|loans|wealth|split)$/.test(name))); }); }
  window.addEventListener('hashchange', route);

  function kpi(label, v, cls) { return '<div class="card kpi ' + (cls || '') + '"><small>' + label + '</small><b>' + v + '</b></div>'; }

  function bizHtml() {
    if (!db.invoices.length && !db.expenses.length) return '';
    var y = new Date().getFullYear(), paid = 0, out = 0, over = 0, exp = 0, byM = [];
    for (var m = 0; m < 12; m++) byM.push({ inc: 0, exp: 0 });
    db.invoices.forEach(function (i) {
      var t = totals(i), s = status(i);
      if (s === 'paid') { if ((i.paidOn || i.issue || '').slice(0, 4) == y) { paid += t.gross; byM[+(i.paidOn || i.issue).slice(5, 7) - 1].inc += t.net; } }
      else if (s === 'overdue') { over += t.gross; out += t.gross; } else if (s === 'sent') out += t.gross;
    });
    db.expenses.forEach(function (e) { if ((e.date || '').slice(0, 4) == y) { exp += num(e.amount); byM[+e.date.slice(5, 7) - 1].exp += num(e.amount); } });
    var max = Math.max.apply(null, byM.map(function (b) { return Math.max(b.inc, b.exp); }).concat([1]));
    var mn = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
    var recent = db.invoices.slice().sort(function (a, b) { return (b.issue || '').localeCompare(a.issue || ''); }).slice(0, 5);
    return '<h2 class="sec2">Work</h2>' + '<div class="grid g4">' + kpi('Paid in ' + y, money(paid), 'ok" data-go="#/invoices') + kpi('Outstanding', money(out), '" data-go="#/invoices') + kpi('Overdue', money(over), (over ? 'bad' : '') + '" data-go="#/invoices') + kpi('Expenses in ' + y, money(exp), '" data-go="#/expenses') + (db.subs.length ? kpi('Subscriptions / month', money(db.subs.filter(function (x) { return x.active !== false; }).reduce(function (a, x) { return a + mineM(x); }, 0))) : '') + '</div>' +
      '<div class="card" style="margin-top:14px"><h2>Income vs expenses · ' + y + '</h2><div class="bar">' + byM.map(function (b, i) {
        return '<div><span class="bars"><i style="height:' + (b.inc / max * 100) + '%" title="Income ' + money(b.inc) + '"></i><i class="e" style="height:' + (b.exp / max * 100) + '%" title="Expenses ' + money(b.exp) + '"></i></span>' + mn[i] + '</div>';
      }).join('') + '</div><div class="legend"><span><i style="background:var(--acc)"></i>Income (net, by payment date)</span><span><i style="background:var(--line)"></i>Expenses</span></div></div>' +
      '<div class="card" style="margin-top:14px"><h2>Recent invoices</h2>' + (recent.length ? invTable(recent) : '<div class="empty">No invoices yet.</div>') + '</div>';
  }


  /* ---------- new home: summary, where the money goes, 6-month trend, next 30 days ---------- */
  function overviewData() {
    var inc = db.income.filter(function (x) { return x.active !== false; }).reduce(function (a, x) { return a + incM(x); }, 0), ppl = Math.max(1, +db.settings.people || 1);
    var bl = Object.keys(BT).reduce(function (a, t) { var l = byType(t); return a + (l.length ? annual(l).cost / 12 / ppl : 0); }, 0);
    var sb = db.subs.filter(function (x) { return x.active !== false; }).reduce(function (a, x) { return a + mineM(x); }, 0);
    var ln = db.loans.reduce(function (a, L) { var i = loanInfo(L); return a + (i.done ? 0 : i.pay); }, 0);
    var since = addDays(today(), -90), ex = db.expenses.filter(function (e) { return (e.date || '') >= since && !e.once; }).reduce(function (a, e) { return a + num(e.amount); }, 0) / 3;
    return { inc: inc, bl: bl, sb: sb, ln: ln, ex: ex, out: bl + sb + ln + ex, left: inc - bl - sb - ln - ex };
  }
  function donut(parts, centerTop, centerBottom) {
    var tot = parts.reduce(function (a, p) { return a + p.v; }, 0) || 1, R = 52, C = 2 * Math.PI * R, off = 0;
    return '<svg viewBox="0 0 140 140" class="donut" role="img" aria-label="Spending split"><circle cx="70" cy="70" r="' + R + '" fill="none" stroke="var(--bg)" stroke-width="18"/>' + parts.map(function (p) {
      var len = p.v / tot * C, el = '<circle cx="70" cy="70" r="' + R + '" fill="none" style="stroke:' + p.c + '" stroke-width="18" stroke-dasharray="' + Math.max(len - 1.5, 0) + ' ' + C + '" stroke-dashoffset="' + (-off) + '" transform="rotate(-90 70 70)"><title>' + esc(p.l) + ': ' + money(p.v) + '</title></circle>'; off += len; return el;
    }).join('') + '<text x="70" y="66" text-anchor="middle" font-size="9" fill="currentColor" opacity=".6">' + esc(centerTop) + '</text><text x="70" y="83" text-anchor="middle" font-size="15" font-weight="800" fill="currentColor">' + esc(centerBottom) + '</text></svg>';
  }
  function monthFlows(n) {
    var o = overviewData(), ppl = Math.max(1, +db.settings.people || 1), out = [], now = new Date();
    for (var i = n - 1; i >= 0; i--) {
      var d = new Date(now.getFullYear(), now.getMonth() - i, 1), k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      var inc = o.inc + db.invoices.filter(function (x) { return x.status === 'paid' && (x.paidOn || x.issue || '').slice(0, 7) === k; }).reduce(function (a, x) { return a + totals(x).net; }, 0);
      var bl = db.bills.filter(function (b) { return (b.date || '').slice(0, 7) === k; }).reduce(function (a, b) { return a + b.amount / ppl; }, 0);
      var ex = db.expenses.filter(function (e) { return (e.date || '').slice(0, 7) === k; }).reduce(function (a, e) { return a + num(e.amount); }, 0);
      out.push({ k: k, label: d.toLocaleDateString(LOCALE, { month: 'short' }), inc: inc, out: bl + ex + o.sb + o.ln });
    }
    return out;
  }
  function welcomeHtml() {
    return '<div class="card welcome"><h2 style="font-size:20px">Welcome to Onyx 👋</h2><p class="mut">Everything stays on your device unless you turn on sync. What do you want to manage?</p>' + (syncCfg() ? '' : '<p style="margin:0 0 14px"><button class="btn p" data-act="glogin">Sign in with Google</button> <span class="mut" style="font-size:13px">to bring your data from another device or join a shared account</span></p>') + '<div class="grid g3">' +
      '<button class="pick" data-mode="home"><b>🏠 Home & family</b><span>Bills, subscriptions, loans, savings, shared costs</span></button>' +
      '<button class="pick" data-mode="work"><b>💼 My business</b><span>Invoices, clients, expenses, VAT</span></button>' +
      '<button class="pick" data-mode="both"><b>✨ Both</b><span>Everything in one place</span></button></div>' +
      '<p style="margin:14px 0 0"><button class="btn" id="wdemo">Look around with demo data first</button> <button class="btn" data-act="family">👨‍👩‍👧 I have a family code</button></p></div>';
  }
  function daysLeft() { var n = new Date(); return Math.max(1, new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate() - n.getDate() + 1); }
  var SEARCH = { bills: ['#/bills', 'Utilities'], subs: ['#/subs', 'Subscriptions'], expenses: ['#/expenses', 'Expenses'], invoices: ['#/invoice/', 'Invoices'], clients: ['#/clients', 'Clients'], income: ['#/income', 'Income'], loans: ['#/loans', 'Loans'], items: ['#/reminders', 'Warranties'], deadlines: ['#/reminders', 'Deadlines'], accounts: ['#/wealth', 'Accounts'], goals: ['#/wealth', 'Goals'], groups: ['#/split', 'Split expenses'] };
  function searchSheet() {
    dlg.innerHTML = '<form method="dialog"><input class="sbox" id="sq" placeholder="Search bills, subscriptions, invoices, clients…" autocomplete="off"><div id="sres" style="margin-top:10px;max-height:50vh;overflow:auto"></div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" value="x">Close</button></div></form>';
    dlg.onclose = null; dlg.showModal(); var q = $('#sq'), res = $('#sres');
    function title(x) { return x.name || x.source || x.desc || x.description || x.vendor || x.provider || x.number || x.title || x.note || x.type || '—'; }
    q.oninput = function () {
      var t = q.value.trim().toLowerCase(); if (t.length < 2) { res.innerHTML = '<p class="mut">Type at least two letters.</p>'; return; }
      var out = []; Object.keys(SEARCH).forEach(function (c) { (db[c] || []).forEach(function (x) { var hay = JSON.stringify(x).toLowerCase(); if (hay.indexOf(t) > -1) out.push({ c: c, x: x }); }); });
      res.innerHTML = out.length ? out.slice(0, 30).map(function (r) { var S = SEARCH[r.c], href = S[0] + (r.c === 'invoices' ? r.x.id : ''), amt = r.x.amount != null ? money(r.x.amount) : (r.x.balance != null ? money(r.x.balance) : ''); return '<a class="srow" href="' + href + '"><b>' + esc(String(title(r.x))) + '</b><span class="mut">' + S[1] + (r.x.date ? ' · ' + fdate(r.x.date) : '') + '</span><small>' + amt + '</small></a>'; }).join('') : '<p class="mut">Nothing found.</p>';
      res.querySelectorAll('a').forEach(function (a) { a.onclick = function () { dlg.close('x'); }; });
    };
    q.focus();
  }
  document.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchSheet(); } });
  function greeting() { var h = new Date().getHours(); return h < 6 ? 'Good night' : h < 12 ? 'Good morning' : h < 20 ? 'Good afternoon' : 'Good evening'; }
  function quickChips() {
    return '<div class="chips"><button class="chip" data-q="purchase">🛒 Purchase</button><button class="chip" data-q="bill">＋ Bill</button><button class="chip" data-q="scan">📷 Receipt</button><button class="chip" data-q="expense">＋ Expense</button><button class="chip" data-q="income">＋ Income</button><button class="chip" data-q="sub">＋ Subscription</button><button class="chip" data-q="invoice">＋ Invoice</button></div>';
  }
  function dashboard() { return homeSimple(); }
  function dashboardOld() {
    var empty = !db.invoices.length && !db.expenses.length && !db.bills.length && !db.subs.length && !db.loans.length && !db.income.length && !db.accounts.length;
    var mode = db.settings.mode || 'both';
    var html = '<div class="top"><div><h1>' + greeting() + (db.settings.name ? ', ' + esc(db.settings.name.split(' ').length <= 2 ? db.settings.name : db.settings.name.split(' ')[0]) : '') + '</h1><div class="mut">' + new Date().toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }) + '</div></div></div>';
    if (empty) { view.innerHTML = html + welcomeHtml(); wireWelcome(); return; }
    html += quickChips(); var warn = backupBanner() + alertsHtml(alerts());
    var o = overviewData();
    if (db.income.length || db.loans.length || db.subs.length || db.bills.length) {
      var parts = [{ l: 'Loans', v: o.ln, c: 'var(--c1)', h: '#/loans' }, { l: 'Home bills', v: o.bl, c: 'var(--c2)', h: '#/bills' }, { l: 'Subscriptions', v: o.sb, c: 'var(--c3)', h: '#/subs' }, { l: 'Other expenses', v: o.ex, c: 'var(--c4)', h: '#/spending' }].filter(function (p) { return p.v > 0.5; });
      var flows = monthFlows(6), fmax = Math.max.apply(null, flows.map(function (f) { return Math.max(f.inc, f.out); }).concat([1]));
      html += '<div class="hero card"><div><small>' + (db.income.length ? 'Left over this month (estimate)' : 'Monthly costs (estimate)') + '</small><div class="big ' + (o.left < 0 && db.income.length ? 'neg' : '') + '">' + money(db.income.length ? o.left : o.out) + '</div>' +
        (db.income.length ? '<div class="mut">' + money(o.inc) + ' in · ' + money(o.out) + ' out · you keep ' + (o.inc ? Math.round(Math.max(0, o.left) / o.inc * 100) : 0) + '%' + '</div>' + (o.left > 0 ? '<div class="perday"><span>≈</span><b>' + money(o.left / daysLeft()) + '</b><span>per day to spend, until month end</span></div>' : '') : '<div class="mut">Add your <a href="#/income">income</a> to see what is left each month.</div>') + '</div>' +
        '<div class="stack" role="img" aria-label="Where this month goes">' + parts.map(function (p) { return '<i data-go="' + p.h + '" style="flex:' + p.v + ';background:' + p.c + '" title="' + esc(p.l) + ' ' + money(p.v) + '"></i>'; }).join('') + '</div></div>';
      html += '<div style="margin-top:14px">' + warn + '</div>'; warn = ''; html += '<div class="grid g2" style="margin-top:14px"><div class="card"><h2 style="display:flex;justify-content:space-between">Where your money goes<a href="#/spending" style="font-size:13px;font-weight:600">Details →</a></h2><div class="dn">' + donut(parts, 'per month', money(o.out)) + '<div class="lg">' + parts.map(function (p) { return '<div><a href="' + p.h + '"><i style="background:' + p.c + '"></i><span>' + esc(p.l) + '</span></a><b>' + money(p.v) + '</b><em>' + Math.round(p.v / (o.out || 1) * 100) + '%</em></div>'; }).join('') + '</div></div></div>' +
        '<div class="card"><h2>Last 6 months</h2><div class="bar" style="height:150px">' + flows.map(function (f) { return '<div><span class="bars"><i style="background:var(--c4);height:' + f.inc / fmax * 100 + '%" title="In ' + money(f.inc) + '"></i><i class="e" style="height:' + f.out / fmax * 100 + '%;background:var(--c2)" title="Out ' + money(f.out) + '"></i></span>' + f.label + '</div>'; }).join('') + '</div><div class="legend"><span><i style="background:var(--c4)"></i>Money in</span><span><i style="background:var(--c2)"></i>Money out</span></div></div></div>';
    }
    html += warn;
    var nw = db.accounts.length ? netWorth() : null;
    var small = [];
    if (nw != null) small.push(kpi('Net worth', money(nw), (nw >= 0 ? 'ok' : 'bad') + '" data-go="#/wealth'));
    if (db.goals.length) { var g = db.goals[0], r = Math.round(Math.min(1, g.saved / g.target) * 100); small.push(kpi('Goal: ' + esc(g.name), r + '%', '" data-go="#/wealth')); }
    if (db.loans.length) small.push(kpi('Still owed on loans', money(db.loans.reduce(function (a, L) { return a + loanInfo(L).bal; }, 0)), '" data-go="#/loans'));
    if (small.length) html += '<div class="grid g4" style="margin-top:14px">' + small.join('') + '</div>';
    html += upcomingHtml();
    if (mode !== 'home') html += bizHtml();
    view.innerHTML = html; wireWelcome();
    view.querySelectorAll('[data-go]').forEach(function (e) { e.onclick = function () { location.hash = e.dataset.go; }; });
  }
  /* ---------- Início simples: património, contas, casa, dia a dia, empréstimos, por pagar ---------- */
  function T2(en, pt) { return LOCALE ? pt : en; }
  /* ---------- Posso comprar? contas simples com o que já está registado, sem IA e sem gravar nada ---------- */
  function buyCalc(price, n) {
    var o = overviewData(), chk = db.accounts.filter(function (a) { return a.type !== 'savings' && a.type !== 'investment'; });
    var due = allDocs().filter(function (d) { return !isPaid(d.x) && (!d.x.due || d.x.due <= addDays(today(), 30)); }).reduce(function (a, d) { return a + (leftToPay(d.x) || num(d.x.amount)); }, 0);
    var free = chk.length ? chk.reduce(function (a, x) { return a + (+x.balance || 0); }, 0) - due : null, part = price / n, after = o.left - part;
    var r = { left: o.left, part: part, after: after, free: free, due: due };
    if (after >= 0) r.k = 'yes';
    else if (n === 1 && free != null && free - price >= 0) r.k = 'bank';
    else r.k = 'no';
    if (r.k === 'no' && o.left > 0) r.months = Math.ceil(price / o.left);
    return r;
  }
  function buyCard() {
    if (!db.income.length) return '';
    return '<section class="card hs buy"><div class="hs-h"><h2>' + T2('Can I buy it?', 'Posso comprar?') + '</h2></div><div class="buy-in"><label><span>' + T2('Price', 'Preço') + '</span><input id="byp" inputmode="decimal" autocomplete="off" placeholder="' + T2('e.g. 250', 'por exemplo, 250') + '"></label><label><span>' + T2('Pay', 'Pagar') + '</span><select id="byn">' +
      [1, 3, 6, 10, 12, 24, 36].map(function (n) { return '<option value="' + n + '">' + (n === 1 ? T2('in full', 'de uma vez') : T2('in ' + n + ' months', 'em ' + n + ' vezes')) + '</option>'; }).join('') + '</select></label></div><div id="byr" aria-live="polite"><p class="mut hs-e">' + T2('Write a price and see how the month ends.', 'Escreve um preço e vê como acaba o mês.') + '</p></div></section>';
  }
  function wireBuy() {
    var p = $('#byp'), n = $('#byn'), out = $('#byr'); if (!p) return; var first = out.innerHTML;
    function draw() {
      var price = num(p.value), k = +n.value; if (!(price > 0)) { out.innerHTML = first; return; }
      var c = buyCalc(price, k), t, sub;
      if (c.k === 'yes') { t = T2('Yes, it fits.', 'Sim, cabe.'); sub = k === 1 ? T2('You still keep about ', 'Ainda te sobram cerca de ') + '<b>' + money(c.after) + '</b>' + T2(' this month.', ' este mês.') : money(c.part) + T2(' a month. You still keep about ', ' por mês. Ainda te sobram cerca de ') + '<b>' + money(c.after) + '</b>' + T2(' each month.', ' em cada mês.'); }
      else if (c.k === 'bank') { t = T2('Only from what you have in the bank.', 'Só com o que tens no banco.'); sub = T2('What is left this month is not enough. Your current accounts would go down to ', 'O que sobra este mês não chega. Ficavas com ') + '<b>' + money(c.free - price) + '</b>' + T2(', with the bills due in 30 days already paid.', ' à ordem, já com as contas dos próximos 30 dias pagas.'); }
      else { t = T2('Not now.', 'Agora não.'); sub = (k === 1 ? T2('You would be short of ', 'Faltavam-te ') : T2('Each month you would be short of ', 'Em cada mês faltavam-te ')) + '<b>' + money(-c.after) + '</b>.' + (c.months ? ' ' + T2('Saving what is left, you get there in about ', 'A guardar o que te sobra, chegas lá em cerca de ') + c.months + (c.months === 1 ? T2(' month.', ' mês.') : T2(' months.', ' meses.')) : ''); }
      out.innerHTML = '<p class="buy-v ' + c.k + '">' + t + '</p><p class="buy-s">' + sub + '</p><p class="mut buy-n">' + T2('Estimate from your income and average costs.', 'Estimativa a partir dos teus rendimentos e gastos médios.') + (k > 1 ? ' ' + T2('Interest is not included.', 'Não inclui juros.') : '') + '</p>' + (c.k === 'yes' ? '' : '<button class="btn s" id="byg">' + T2('Save for it: create goal', 'Juntar para isto: criar objetivo') + '</button>');
      var g = $('#byg'); if (g) g.onclick = function () { location.hash = '#/wealth'; setTimeout(function () { goalForm(null, price); }, 80); };
    }
    p.oninput = draw; n.onchange = draw;
  }
  function convitePage() {
    var c = syncCfg();
    if (c && c.mode === 'acct') { location.replace('#/'); acctInvites(true).then(function (l) { if (!l || !l.length) toast(T2('No pending invitation for ' + (c.email || 'this account'), 'Não há convites para ' + (c.email || 'esta conta'))); }); return; }
    homeSimple();
    ask('<h2>' + T2('Invitation to a shared account', 'Convite para uma conta partilhada') + '</h2><p>' + T2('Sign in with the Google account that received the invitation. It appears right after.', 'Entra com a conta Google que recebeu o convite. O convite aparece logo a seguir.') + '</p>', function () { location.replace('#/'); acctLogin(); }, T2('Sign in with Google', 'Entrar com o Google'));
  }
  function homeSimple() {
    var name = db.settings.name ? ', ' + esc(db.settings.name.split(' ')[0]) : '';
    var mk = today().slice(0, 7), sum = function (l, f) { return l.reduce(function (a, x) { return a + (f ? f(x) : num(x.amount)); }, 0); };
    var acc = { checking: [], savings: [], investment: [] };
    db.accounts.forEach(function (a) { var k = a.type === 'savings' ? 'savings' : a.type === 'investment' ? 'investment' : 'checking'; acc[k].push(a); });
    var tOrd = sum(acc.checking, function (a) { return +a.balance || 0; }), tPraz = sum(acc.savings, function (a) { return +a.balance || 0; }), tInv = sum(acc.investment, function (a) { return +a.balance || 0; });
    var loans = db.loans.map(function (L) { return { L: L, i: loanInfo(L) }; }).filter(function (o) { return !o.i.done; }), tDebt = sum(loans, function (o) { return o.i.bal; });
    var isHouse = function (L) { return /habita|casa|hipotec|mortgage|home/i.test((L.name || '') + ' ' + (L.kind || '')); };
    var row = function (l, v, sub, go, cls) { return '<div class="hs-row"' + (go ? ' data-go="' + go + '"' : '') + '><div><b>' + l + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div><span class="' + (cls || '') + '">' + v + '</span></div>'; };
    var addBtn = function (q, l) { return '<button class="btn s" data-q="' + q + '">' + l + '</button>'; };
    var sec = function (title, total, body, btn) { return '<section class="card hs"><div class="hs-h"><h2>' + title + '</h2>' + (total != null ? '<b>' + total + '</b>' : '') + '</div>' + body + (btn ? '<div class="hs-f">' + btn + '</div>' : '') + '</section>'; };
    var emptyLine = function (t) { return '<p class="mut hs-e">' + t + '</p>'; };

    var h = '<div class="top"><div><h1>' + greeting() + name + '</h1><div class="mut">' + new Date().toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }) + '</div></div></div>';
    /* 1. cartão: o que sobra este mês (ou o património, enquanto não houver rendimentos) */
    var nw = tOrd + tPraz + tInv - tDebt, o = overviewData(), fresh = !db.accounts.length && !db.bills.length && !db.expenses.length && !db.income.length && !db.loans.length;
    var main = db.income.length ? { l: T2('Left this month (estimate)', 'Sobra este mês (estimativa)'), v: o.left, s: o.left > 0 ? money(o.left / daysLeft()) + T2(' a day until the end of the month', ' por dia até ao fim do mês') : T2('You are spending more than you earn', 'Os gastos estão acima do que entra') }
      : { l: T2('What you own minus what you owe', 'O que tens menos o que deves'), v: nw, s: T2('Add your income to see what is left each month', 'Junta o teu rendimento para veres quanto sobra por mês') };
    h += '<div class="hero card hs-hero"><small>' + main.l + '</small><div class="big ' + (main.v < 0 ? 'neg' : '') + '">' + money(main.v) + '</div><div class="hs-day">' + main.s + '</div></div>';
    if (db.income.length) h += '<div class="hs-flow" data-go="#/month"><div><span>' + T2('In ', 'Entra ') + '<b>' + money(o.inc) + '</b></span><span>' + T2('Out ', 'Sai ') + '<b>' + money(o.out) + '</b></span></div><i><u style="width:' + Math.min(100, o.inc ? o.out / o.inc * 100 : 100) + '%"></u></i></div>';
    h += '<div class="hs-act"><button class="btn p" data-act="adddoc">' + T2('Photo of a bill', 'Foto da fatura') + '</button><button class="btn" data-q="purchase">' + T2('Purchase', 'Compra') + '</button><button class="btn" data-q="income">' + T2('Income', 'Rendimento') + '</button><button class="btn" data-act="quick">' + T2('Other', 'Outro') + '</button></div>';
    if (!syncCfg() && fresh) h += '<div class="card hs hs-new"><p>' + T2('Using Onyx on another device, or got an invitation?', 'Já usas o Onyx noutro dispositivo ou recebeste um convite?') + '</p><div class="hs-f"><button class="btn" data-act="glogin">' + T2('Sign in with Google', 'Entrar com o Google') + '</button><button class="btn" id="wdemo">' + T2('See with demo data', 'Ver com dados de exemplo') + '</button></div></div>';


    /* 2. por pagar */
    var due = allDocs().filter(function (o) { return !isPaid(o.x); }).sort(function (a, b) { return (a.x.due || '9').localeCompare(b.x.due || '9'); });
    var dueBody = due.length ? due.slice(0, 6).map(function (o) {
      var x = o.x, D = x.doc || {}, late = x.due && x.due < today();
      var mb = D.ent && D.ref ? '<div class="mbref"><span>MB</span> <i>' + T2('Entity', 'Entidade') + '</i> <b data-cp="' + esc(D.ent) + '">' + esc(D.ent) + '</b> · <i>' + T2('Ref.', 'Ref.') + '</i> <b data-cp="' + esc(D.ref) + '">' + esc(D.ref) + '</b></div>' : '';
      return '<div class="hs-due' + (late ? ' late' : '') + '"><div class="hs-row" data-go="#/docs"><div><b>' + esc(docName(o)) + '</b><small>' + (x.due ? (late ? T2('Overdue since ', 'Em atraso desde ') : T2('Pay by ', 'Pagar até ')) + fdate(x.due) : T2('No due date', 'Sem data limite')) + '</small></div><span>' + money(leftToPay(x) || num(x.amount)) + '</span></div>' + mb + '</div>';
    }).join('') : emptyLine(T2('Nothing to pay right now.', 'Nada por pagar neste momento.'));
    h += sec(T2('To pay', 'Por pagar'), due.length ? money(sum(due, function (o) { return leftToPay(o.x) || num(o.x.amount); })) : null, dueBody, '<button class="btn s p" data-act="adddoc">' + T2('Add invoice', 'Adicionar fatura') + '</button>');

    var warnL = alerts(), bk = backupNote();
    if (warnL.length || bk) h += sec(T2('Worth a look', 'Atenção'), null, warnL.map(function (a) { return '<div class="hs-row"' + (a.t ? ' data-go="' + (a.t === 'subs' ? '#/subs' : '#/bills') + '"' : '') + '><div class="hs-w">' + esc(a.x) + '</div></div>'; }).join('') + (bk ? '<div class="hs-row" data-go="#/settings"><div><b>' + bk + '</b><small>' + T2('Your data only lives on this device. Tap to export a copy.', 'Os dados só existem neste dispositivo. Toca para exportar uma cópia.') + '</small></div></div>' : ''));
    h += buyCard();
    if (!fresh) h += sec(T2('What you own minus what you owe', 'O que tens menos o que deves'), money(nw), '<div class="hs-4"><div><small>' + T2('Current accounts', 'À ordem') + '</small><b>' + money(tOrd) + '</b></div><div><small>' + T2('Savings / term', 'A prazo e poupança') + '</small><b>' + money(tPraz) + '</b></div><div><small>' + T2('Investments', 'Investimentos') + '</small><b>' + money(tInv) + '</b></div><div><small>' + T2('Loans', 'Empréstimos') + '</small><b>' + (tDebt > 0 ? '−' : '') + money(tDebt) + '</b></div></div>');

    /* 3. contas */
    var accRows = function (l) { return l.map(function (a) { return row(esc(a.name), money(a.balance), esc(AT[a.type] || ''), '#/wealth'); }).join(''); };
    var accBody = db.accounts.length ? (acc.checking.length ? '<h3>' + T2('Current accounts', 'À ordem') + '</h3>' + accRows(acc.checking) : '') + (acc.savings.length ? '<h3>' + T2('Savings / term deposits', 'A prazo / poupança') + '</h3>' + accRows(acc.savings) : '') + (acc.investment.length ? '<h3>' + T2('Investments', 'Investimentos') + '</h3>' + accRows(acc.investment) : '') : emptyLine(T2('Add your bank accounts, savings and investments with their balance.', 'Junta as tuas contas do banco, poupanças e investimentos com o saldo.'));
    h += sec(T2('Accounts', 'Contas'), db.accounts.length ? money(tOrd + tPraz + tInv) : null, accBody, addBtn('account', T2('Add account', 'Adicionar conta')));

    /* 4. casa */
    var home = [], houseLoan = loans.filter(function (o) { return isHouse(o.L); });
    houseLoan.forEach(function (o) { home.push({ l: T2('Mortgage', 'Crédito habitação'), sub: esc(o.L.lender || o.L.name), v: o.i.pay, go: '#/loans' }); });
    ['rent', 'electricity', 'water', 'gas', 'internet', 'mobile', 'insurance'].forEach(function (t) {
      var l = byType(t); if (!l.length) return; var last = l[l.length - 1];
      var lbl = { rent: T2('Rent / condo', 'Renda / condomínio'), electricity: T2('Electricity', 'Luz'), water: T2('Water', 'Água'), gas: T2('Gas', 'Gás'), internet: T2('Internet / TV', 'Internet / TV'), mobile: T2('Mobile', 'Telemóvel'), insurance: T2('Insurance', 'Seguros') }[t];
      home.push({ l: lbl, sub: esc(last.provider || '') + ' · ' + T2('last bill ', 'última fatura ') + fdate(last.date), v: last.amount, go: '#/bills', tag: last.paid === false ? '<span class="tag overdue">' + T2('to pay', 'por pagar') + '</span> ' : '' });
    });
    var subs = db.subs.filter(function (x) { return x.active !== false; });
    if (subs.length) home.push({ l: T2('Subscriptions', 'Subscrições'), sub: subs.length + ' ' + T2('active', 'ativas'), v: sum(subs, mineM), go: '#/subs' });
    h += sec(T2('Home, per month', 'Casa, por mês'), home.length ? money(sum(home, function (r) { return r.v; })) : null,
      home.length ? home.map(function (r) { return row(r.l, (r.tag || '') + money(r.v), r.sub, r.go); }).join('') : emptyLine(T2('Rent or mortgage, electricity, water, gas, internet.', 'Renda ou crédito habitação, luz, água, gás, internet.')),
      addBtn('bill', T2('Add bill', 'Adicionar conta da casa')) + (houseLoan.length ? '' : ' ' + addBtn('loan', T2('Add mortgage', 'Adicionar crédito habitação'))));

    /* 5. dia a dia */
    var GRP = [{ l: T2('Groceries', 'Supermercado'), c: ['Groceries'] }, { l: T2('Restaurants & cafés', 'Restaurantes e cafés'), c: ['Food & drinks'] }, { l: T2('Fuel & car', 'Combustível e carro'), c: ['Fuel', 'Car'] }, { l: T2('Health', 'Saúde'), c: ['Health'] }, { l: T2('Shopping', 'Compras'), c: ['Shopping', 'Gifts', 'Home'] }, { l: T2('Leisure', 'Lazer'), c: ['Entertainment', 'Travel'] }];
    var mine = db.expenses.filter(function (e) { return (e.date || '').slice(0, 7) === mk; }), used = {};
    var gl = GRP.map(function (g) { var l = mine.filter(function (e) { return g.c.indexOf(e.cat) > -1; }); l.forEach(function (e) { used[e.id] = 1; }); return { l: g.l, v: sum(l), n: l.length }; });
    var rest = mine.filter(function (e) { return !used[e.id]; }); gl.push({ l: T2('Other', 'Outros'), v: sum(rest), n: rest.length });
    gl = gl.filter(function (g) { return g.n; }).sort(function (a, b) { return b.v - a.v; });
    var gmax = Math.max.apply(null, gl.map(function (g) { return g.v; }).concat([1]));
    h += sec(T2('Day to day, this month', 'Dia a dia, este mês'), gl.length ? money(sum(gl, function (g) { return g.v; })) : null,
      gl.length ? gl.map(function (g) { return '<div class="hs-bar" data-go="#/spending"><div><b>' + g.l + '</b><span>' + money(g.v) + '</span></div><i style="width:' + Math.max(3, g.v / gmax * 100) + '%"></i></div>'; }).join('') : emptyLine(T2('Supermarket, restaurants and other purchases appear here.', 'Supermercado, restaurantes e outras compras aparecem aqui.')),
      addBtn('purchase', T2('Add purchase', 'Adicionar compra')) + ' ' + addBtn('scan', T2('Receipt photo', 'Foto do talão')));

    /* 6. empréstimos */
    h += sec(T2('Loans', 'Empréstimos'), loans.length ? money(tDebt) : null,
      loans.length ? loans.map(function (o) { return row(esc(o.L.name), money(o.i.bal), money(o.i.pay) + T2(' per month', ' por mês') + (o.i.end ? ' · ' + T2('ends ', 'acaba em ') + fdate(o.i.end) : ''), '#/loans'); }).join('') : emptyLine(T2('No loans. Car, personal credit or cards go here.', 'Sem empréstimos. Carro, crédito pessoal ou cartões ficam aqui.')),
      addBtn('loan', T2('Add loan', 'Adicionar empréstimo')));

    /* 7. partilhar */
    var sc = syncCfg(), acctOn = sc && sc.mode === 'acct';
    h += sec(T2('Shared with', 'Partilhada com'), null, acctOn ? '<div id="apeople"><p class="mut">' + T2('Loading…', 'A carregar…') + '</p></div><div class="hs-inv"><input name="aemail" type="email" inputmode="email" autocomplete="off" placeholder="' + T2('Google email of the person', 'Email Google da pessoa') + '"><button class="btn s p" id="hsinv">' + T2('Invite', 'Convidar') + '</button></div><p class="mut hs-e" style="font-size:12.5px">' + T2('They sign in to Onyx with that Google account and the invitation appears.', 'A pessoa entra no Onyx com essa conta Google e o convite aparece-lhe.') + '</p>'
      : emptyLine(T2('Sign in with Google to share this account with someone by email.', 'Entra com o Google para partilhar esta conta com alguém pelo email.')), acctOn ? '' : '<button class="btn s p" data-act="glogin">' + T2('Sign in with Google', 'Entrar com o Google') + '</button>');
    view.innerHTML = h; wireBuy();
    if (acctOn) { acctLoadPeople(); $('#hsinv').onclick = function () { acctInvite($('[name=aemail]').value); }; }
    view.querySelectorAll('[data-go]').forEach(function (e) { e.onclick = function () { location.hash = e.dataset.go; }; });
    view.querySelectorAll('[data-q]').forEach(function (b) { b.onclick = function () { quickAdd(b.dataset.q); }; });
    view.querySelectorAll('[data-cp]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); copyTxt(b.dataset.cp); }; });
    var wd = $('#wdemo'); if (wd) wd.onclick = function () { demo(); save(); route(); };
  }
  function wireWelcome() {
    view.querySelectorAll('[data-mode]').forEach(function (b) { b.onclick = function () { db.settings.mode = b.dataset.mode; save(); applyMode(); location.hash = b.dataset.mode === 'work' ? '#/invoices' : '#/bills'; toast(b.dataset.mode === 'work' ? 'Add your business details in Settings, then create an invoice' : 'Add your first bill — or import a photo/PDF'); }; });
    var wd = $('#wdemo'); if (wd) wd.onclick = function () { demo(); save(); route(); };
    view.querySelectorAll('[data-q]').forEach(function (b) { b.onclick = function () { quickAdd(b.dataset.q); }; });
  }
  function applyMode() { var lb = $('#langbtn'); if (lb) lb.textContent = (LOCALE ? 'English' : 'Português'); document.body.dataset.mode = db.settings.mode || (db.invoices.length || db.clients.length ? 'both' : 'home'); }
  function quickAdd(k) {
    var go = function (hash, sel, wait) { if (location.hash !== hash) location.hash = hash; else route(); setTimeout(function () { var e = $(sel); if (e) e.click(); }, wait || 80); };
    if (dlg.open) dlg.close('x');
    if (k === 'bill') billForm(); else if (k === 'sub') subForm(); else if (k === 'income') incForm(); else if (k === 'invoice') location.hash = '#/edit/new';
    else if (k === 'purchase') purchaseForm(); else if (k === 'expense') go('#/expenses', '#new'); else if (k === 'scan') go('#/expenses', '#scan');
    else if (k === 'spending') location.hash = '#/spending'; else if (k === 'loan') loanForm(); else if (k === 'goal') { go('#/wealth', '#newg'); } else if (k === 'account') { go('#/wealth', '#newa'); }
  }
  function moreSheet() {
    var items = '<button type="button" class="mrow" data-act="search" style="text-align:left;background:none;font:inherit;grid-column:1/-1">🔍 Search</button>' + Array.prototype.map.call(document.querySelectorAll('#nav a'), function (a) { return '<a href="' + a.getAttribute('href') + '" class="mrow">' + a.innerHTML + '</a>'; }).join('');
    dlg.innerHTML = '<form method="dialog"><h2>All sections</h2><div class="mgrid">' + items + '</div>' + (window.__installEvt || isIOS() ? '<p style="margin-top:14px"><button type="button" class="btn p" id="inst" style="width:100%">📲 Install the app on this phone</button></p>' : '') + '<p style="margin-top:10px"><button type="button" class="btn p" data-act="family" style="width:100%;margin-bottom:8px">👨‍👩‍👧 Share with family · Google</button><button type="button" class="btn" data-act="theme" style="width:100%;margin-bottom:8px">🎨 Colours & themes</button><button type="button" class="btn" data-act="lang" style="width:100%;margin-bottom:8px">🌐 ' + (LOCALE ? 'English' : 'Português') + '</button><button type="button" class="btn" data-act="help" style="width:100%">' + T2('Help and feedback', 'Ajuda e sugestões') + '</button></p><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" value="x">Close</button></div></form>';
    dlg.onclose = null; dlg.showModal(); dlg.querySelectorAll('a.mrow').forEach(function (a) { a.onclick = function () { dlg.close('x'); }; });
    var i = dlg.querySelector('#inst'); if (i) i.onclick = installApp;
  }
  function quickSheet() {
    var b = function (k, t, d) { return '<button type="button" class="qa" data-qa="' + k + '"><b>' + t + '</b><span>' + d + '</span></button>'; };
    dlg.innerHTML = '<form method="dialog"><h2>Add something</h2><div class="qgrid">' + '<button type="button" class="qa" id="qdoc" style="grid-column:1/-1"><b>📷 Invoice or receipt</b><span>Photo or PDF of any invoice — the AI fills it in</span></button>' + b('bill', '🧾 Bill', 'Electricity, water, gas, internet…') + b('purchase', '🛒 Purchase', 'Shopping, food, anything') + b('scan', '📷 Receipt', 'Photo → expense, automatic') + b('expense', '💸 Expense', 'Type it in') + b('income', '💰 Income', 'Salary or other') + b('sub', '🔁 Subscription', 'Netflix, gym, IPTV…') + b('loan', '🏦 Loan', 'Mortgage, car, credit') + b('invoice', '📄 Invoice', 'Bill a client') + b('goal', '🎯 Savings goal', 'Holidays, emergency fund') + b('spending', '📊 Save more', 'See where to cut') + '</div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" value="x">Close</button></div></form>';
    dlg.onclose = null; dlg.showModal(); dlg.querySelectorAll('[data-qa]').forEach(function (b2) { b2.onclick = function () { quickAdd(b2.dataset.qa); }; }); var qd = dlg.querySelector('#qdoc'); if (qd) qd.onclick = function () { addDocSheet(); };
  }
  /* Help request, sent from inside the app to the AW support list. Never sends anything from the user's accounts. */
  function helpSheet() {
    if (dlg.open) dlg.close('x');
    dlg.innerHTML = '<form><h2>' + T2('Help and feedback', 'Ajuda e sugestões') + '</h2><label for="hpT">' + T2('What happened or what is missing?', 'O que aconteceu ou o que falta?') + '</label><textarea id="hpT" rows="5" maxlength="3000"></textarea><label for="hpC" style="margin-top:10px;display:block">' + T2('Email or phone so we can reply', 'Email ou telemóvel para te respondermos') + '</label><input id="hpC" maxlength="120" autocomplete="email"><p class="mut" id="hpS" role="status">' + T2('The app version and device model go with it. None of your accounts or amounts.', 'Vai junto a versão da app e o modelo do aparelho. Nada das tuas contas nem dos valores.') + '</p><div class="row" style="justify-content:flex-end;margin-top:12px"><button type="button" class="btn" id="hpX">' + T2('Cancel', 'Cancelar') + '</button><button class="btn p" id="hpG">' + T2('Send', 'Enviar') + '</button></div></form>';
    dlg.onclose = null; dlg.showModal();
    dlg.querySelector('#hpX').onclick = function () { dlg.close('x'); };
    dlg.querySelector('form').onsubmit = function (e) {
      e.preventDefault();
      var tx = dlg.querySelector('#hpT').value.trim(), st = dlg.querySelector('#hpS'), go = dlg.querySelector('#hpG'), dev = lsGet('ledgerly.dev');
      if (tx.length < 5) { st.textContent = T2('Write a little more, please.', 'Escreve um pouco mais, por favor.'); return; }
      if (!dev) { dev = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(8)), function (b) { return b.toString(16).padStart(2, '0'); }).join(''); lsSet('ledgerly.dev', dev); }
      go.disabled = true; st.textContent = T2('Sending…', 'A enviar…');
      fetch('https://europe-west1-aw-sites-e31c3.cloudfunctions.net/playerSuporte?app=onyx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto: tx, contacto: dlg.querySelector('#hpC').value.trim(), dev: dev, diag: { app: 'Onyx ' + (window.Capacitor ? 'Android' : 'web'), aparelho: ((/;\s*([^;)]+?)\s+Build\//.exec(navigator.userAgent) || [])[1] || navigator.platform || '').slice(0, 40) } }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw { m: j.erro }; }); })
        .then(function () { dlg.close('x'); toast(T2('Sent, thank you', 'Recebido, obrigado')); })
        .catch(function (x) { go.disabled = false; st.textContent = x.m || T2('Could not send. Check your connection and try again.', 'Não deu para enviar. Confirma a internet e tenta outra vez.'); });
    };
  }
  function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.navigator.standalone; }
  function installApp() {
    if (window.__installEvt) { window.__installEvt.prompt(); window.__installEvt = null; return; }
    ask('<h2>Install on your iPhone</h2><ol><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button.</li><li>Choose <b>Add to Home Screen</b>.</li></ol><p class="mut">It then opens like a normal app, full screen, and works offline.</p>', function () { }, 'Got it');
  }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); window.__installEvt = e; var b = $('#installbtn'); if (b) b.hidden = false; });
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]'); if (!t) return; var a = t.dataset.act;
    if (a === 'glogin') { if (dlg.open) dlg.close('x'); acctLogin(); } else if (a === 'theme') themeSheet(); else if (a === 'search') searchSheet(); else if (a === 'lang') { try { localStorage.setItem('ledgerly.lang', localStorage.getItem('ledgerly.lang') === 'pt' ? 'en' : 'pt'); } catch (e) { } location.reload(); } else if (a === 'quick') quickSheet(); else if (a === 'adddoc') addDocSheet(); else if (a === 'more') moreSheet(); else if (a === 'install') installApp(); else if (a === 'help') helpSheet(); else if (a === 'family') { if (dlg.open) dlg.close('x'); var jump = function () { var f = $('#family'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; if (location.hash !== '#/settings') { location.hash = '#/settings'; setTimeout(jump, 250); } else jump(); }
  });


  /* ---------- spending by month, by category, with a savings planner ---------- */
  var GRP = { bill: 'var(--c2)', sub: 'var(--c3)', loan: 'var(--c1)', buy: 'var(--c4)' };
  var spendMonth = null, picked = {}, openCat = null;
  function shiftMonth(k, n) { var d = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1 + n, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
  function monthName(k) { return new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, 1).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' }); }
  function monthData(k, skipOnce) {
    var ppl = Math.max(1, +db.settings.people || 1), cats = {}, total = 0, now = today().slice(0, 7);
    function add(label, grp, item) { var c = cats[label] || (cats[label] = { label: label, grp: grp, amt: 0, items: [] }); c.amt += item.a; c.items.push(item); total += item.a; }
    db.bills.forEach(function (b) { if ((b.date || '').slice(0, 7) === k) add((BT[b.type] || { l: 'Other bills' }).l, 'bill', { t: (BT[b.type] || { l: 'Bill' }).l + (b.provider ? ' · ' + b.provider : ''), d: b.date, a: b.amount / ppl, href: '#/bills' }); });
    if (k <= now) {
      db.subs.forEach(function (x) { if (x.active !== false && mineM(x) > 0) add('Subscriptions', 'sub', { t: x.name, d: null, a: mineM(x), href: '#/subs', sub: SC[x.cat] || '' }); });
      db.loans.forEach(function (L) { var i = loanInfo(L); if (!i.done) add('Loans', 'loan', { t: L.name || 'Loan', d: null, a: i.pay, href: '#/loans' }); });
    }
    db.expenses.forEach(function (e) { if ((e.date || '').slice(0, 7) === k && !(skipOnce && e.once)) add(e.cat || 'Other', 'buy', { t: e.vendor || e.note || 'Purchase', d: e.date, a: num(e.amount), href: '#/expenses' }); });
    return { cats: cats, total: total };
  }
  function pctD(a, b) { return b > 0.5 ? (a - b) / b * 100 : null; }
  var RATES = { 'Food & drinks': .25, Shopping: .2, Entertainment: .25, Travel: .2, Gifts: .2, Other: .15, Home: .1, Groceries: .08, Fuel: .06 };
  function savingIdeas() {
    var ideas = [], ppl = Math.max(1, +db.settings.people || 1), k0 = today().slice(0, 7), by = {};
    var act = db.subs.filter(function (x) { return x.active !== false && mineM(x) > 0; });
    act.forEach(function (x) { (by[x.cat] = by[x.cat] || []).push(x); });
    act.forEach(function (x) {
      var tags = [], h = x.history || [];
      if (x.trial) tags.push('free trial about to renew'); if (h.length > 1 && h[h.length - 1].a > h[h.length - 2].a) tags.push('price went up');
      if (by[x.cat].length > 1 && /^(streaming|iptv|music)$/.test(x.cat)) tags.push('you have ' + by[x.cat].length + ' in this group');
      ideas.push({ id: 's' + x.id, cat: 'Subscriptions', title: 'Cancel ' + x.name, save: mineM(x), why: tags.length ? tags.join(' · ') : 'Still using it?', prio: tags.length ? 1 : 2 });
    });
    Object.keys(BT).forEach(function (t) {
      var l = byType(t); if (l.length < 3) return; var last = l[l.length - 1].amount / ppl, pr = l.slice(Math.max(0, l.length - 7), l.length - 1), avg = pr.reduce(function (a, b) { return a + b.amount; }, 0) / pr.length / ppl;
      if (last - avg > 2) ideas.push({ id: 'b' + t, cat: BT[t].l, title: 'Bring ' + BT[t].l.toLowerCase() + ' back to your usual', save: last - avg, why: 'Last bill ' + money(last) + ' vs usual ' + money(avg), prio: 1 });
    });
    var avg = {}; for (var m = 1; m <= 3; m++) { var d = monthData(shiftMonth(k0, -m), true); Object.keys(d.cats).forEach(function (c) { if (d.cats[c].grp === 'buy') avg[c] = (avg[c] || 0) + d.cats[c].amt / 3; }); }
    Object.keys(avg).forEach(function (c) { var r = RATES[c]; if (r && avg[c] > 10) ideas.push({ id: 'v' + c, cat: c, title: 'Spend ' + Math.round(r * 100) + '% less on ' + c.toLowerCase(), save: avg[c] * r, why: 'You usually spend about ' + money(avg[c]) + ' a month', prio: 3 }); });
    return ideas.sort(function (a, b) { return a.prio - b.prio || b.save - a.save; });
  }
  function autoPick(ideas, target) { picked = {}; var sum = 0; ideas.forEach(function (i) { if (sum < target) { picked[i.id] = true; sum += i.save; } }); }
  function onceField(on) { return '<label class="row" style="gap:8px;margin-top:10px;font-size:14px"><input type="checkbox" name="once" style="width:auto;margin:0"' + (on ? ' checked' : '') + '> <span>One-off (a TV, a trip): does not count for your averages and saving tips</span></label>'; }
  function readOnce(d) { var c = d.querySelector('[name=once]'); return !!(c && c.checked); }
  function purchaseForm(pre) {
    var vend = {}; db.expenses.forEach(function (e) { if (e.vendor) vend[e.vendor.toLowerCase()] = e.cat; });
    var names = Object.keys(db.expenses.reduce(function (o, e) { if (e.vendor) o[e.vendor] = 1; return o; }, {}));
    ask('<h2>Add a purchase</h2><datalist id="vend">' + names.map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist><div class="f">' + field('Amount', 'amount', '', 'text', 'inputmode="decimal" required autofocus') + field('Where?', 'vendor', '', 'text', 'list="vend" placeholder="Supermarket, pharmacy…"') +
      catSelect('Groceries') + field('Date', 'date', today(), 'date') + '</div>' + onceField(false) + '<p class="mut" style="font-size:12px;margin:8px 0 0">Next time you pick the same shop, the category is filled in for you.</p>', function (d) {
      var a = num(val(d, 'amount')); if (!(a > 0)) { toast('Enter the amount'); return; }
      db.expenses.push({ id: uid(), date: val(d, 'date') || today(), vendor: val(d, 'vendor'), cat: readCat(d) || 'Other', amount: a, note: '', once: readOnce(d) || undefined }); save(); toast('Purchase added'); route();
    }, 'Add purchase');
    wireCat(); var v = dlg.querySelector('[name=vendor]'), c = dlg.querySelector('[name=cat]'); if (c) c.addEventListener('change', function () { c.dataset.touched = 1; }); if (v) v.oninput = v.onchange = function () { if (c.dataset.touched) return; var k = vend[v.value.trim().toLowerCase()]; if (k) c.value = k; else { var g = guessCat(v.value); if (g && CATS.indexOf(g) > -1) c.value = g; } };
  }
  function spending() {
    var k = spendMonth || today().slice(0, 7), cur = monthData(k), prev = monthData(shiftMonth(k, -1)), rows = Object.keys(cur.cats).map(function (c) { return cur.cats[c]; }).sort(function (a, b) { return b.amt - a.amt; });
    var dT = pctD(cur.total, prev.total), max = rows.length ? rows[0].amt : 1, grpT = { bill: 0, sub: 0, loan: 0, buy: 0 }; rows.forEach(function (r) { grpT[r.grp] += r.amt; });
    var GN = { bill: 'Home bills', sub: 'Subscriptions', loan: 'Loans', buy: 'Purchases' };
    var h = '<div class="top"><h1>Spending</h1><div class="row"><button class="btn" id="pm" aria-label="Previous month">‹</button><b style="min-width:130px;text-align:center;text-transform:capitalize">' + monthName(k) + '</b><button class="btn" id="nm" aria-label="Next month">›</button><a class="btn" href="#/year">Year in review</a><button class="btn" id="ckp" type="button">Import from Cockpit</button><button class="btn p" id="newp">+ Purchase</button></div></div>';
    h += '<div class="grid g4"><div class="card kpi"><small>Spent in ' + monthName(k) + '</small><b>' + money(cur.total) + '</b>' + (dT != null ? '<small class="' + (dT > 0 ? 'neg' : 'pos') + '">' + (dT > 0 ? '▲ ' : '▼ ') + Math.abs(Math.round(dT)) + '% vs ' + monthName(shiftMonth(k, -1)) + '</small>' : '') + '</div>' +
      Object.keys(grpT).filter(function (g) { return grpT[g] > 0; }).map(function (g) { return '<div class="card kpi"><small><i class="dot" style="background:' + GRP[g] + '"></i>' + GN[g] + '</small><b>' + money(grpT[g]) + '</b><small>' + Math.round(grpT[g] / (cur.total || 1) * 100) + '% of the month</small></div>'; }).join('') + '</div>';
    h += flowCard(k, cur, grpT);
    h += '<div class="card" style="margin-top:14px"><h2>By category</h2>' + (rows.length ? rows.map(function (r) {
      var pv = prev.cats[r.label] ? prev.cats[r.label].amt : 0, dd = pctD(r.amt, pv), items = r.items.slice().sort(function (a, b) { return b.a - a.a; });
      return '<details class="cat" data-cat="' + esc(r.label) + '"' + (openCat === r.label ? ' open' : '') + '><summary><i class="dot" style="background:' + GRP[r.grp] + '"></i><span class="cn">' + esc(r.label) + '</span><span class="cb"><i style="width:' + Math.max(3, r.amt / max * 100) + '%;background:' + GRP[r.grp] + '"></i></span><b>' + money(r.amt) + '</b><em class="' + (dd == null ? '' : dd > 0 ? 'neg' : 'pos') + '">' + (dd == null ? (pv ? '' : 'new') : Math.abs(dd) < 1 ? '—' : (dd > 0 ? '▲' : '▼') + Math.abs(Math.round(dd)) + '%') + '</em></summary>' +
        '<table><tbody>' + items.map(function (i) { return '<tr><td>' + esc(i.t) + (i.sub ? ' <span class="tag">' + esc(i.sub) + '</span>' : '') + '</td><td class="mut">' + (i.d ? fdate(i.d) : 'every month') + '</td><td class="r"><b>' + money(i.a) + '</b></td></tr>'; }).join('') + '</tbody></table><p class="mut" style="margin:6px 10px 10px;font-size:12px">' + items.length + ' item' + (items.length > 1 ? 's' : '') + ' · average ' + money(r.amt / items.length) + ' · <a href="' + items[0].href + '">open in ' + (r.grp === 'buy' ? 'expenses' : r.grp === 'bill' ? 'utilities' : r.grp === 'sub' ? 'subscriptions' : 'loans') + '</a></p></details>';
    }).join('') : '<div class="empty">Nothing recorded for this month yet. Add a purchase, a bill or a subscription.</div>') + '</div>';
    var T = +db.settings.saveTarget || 0, ideas = savingIdeas();
    if (T && !Object.keys(picked).length) autoPick(ideas, T);
    h += '<div class="card" style="margin-top:14px"><h2>🎯 Save more</h2><p class="mut" style="margin-top:-6px">How much would you like to save each month? Onyx looks at your subscriptions, bills and purchases and shows where to cut.</p><div class="row" style="margin-bottom:12px"><input id="tgt" inputmode="decimal" style="width:130px" placeholder="€ per month" value="' + (T || '') + '"><button class="btn p" id="plan">Find savings</button>' + [50, 100, 200].map(function (v) { return '<button class="btn s" data-t="' + v + '">' + money(v) + '</button>'; }).join('') + '</div><div id="planbox"></div></div>';
    view.innerHTML = h;
    function drawPlan() {
      var T2 = +db.settings.saveTarget || 0, box = $('#planbox'); if (!T2) { box.innerHTML = ''; return; }
      var sum = ideas.reduce(function (a, i) { return a + (picked[i.id] ? i.save : 0); }, 0), all = ideas.reduce(function (a, i) { return a + i.save; }, 0), pc = Math.min(100, sum / T2 * 100);
      box.innerHTML = '<div class="plan"><div class="pbar"><i style="width:' + pc + '%"></i></div><p><b>' + money(sum) + '</b> <span>of</span> ' + money(T2) + ' <span>a month</span> ' + (sum >= T2 ? '✅ <span>— that is</span> ' + money(sum * 12) + ' <span>a year.</span>' : '<span>selected.</span>') + '</p>' + (all < T2 ? '<p class="mut">Everything we found adds up to ' + money(all) + ' a month. To reach ' + money(T2) + ' you would also need to earn more or cut something bigger, such as a loan or rent.</p>' : '') +
        (ideas.length ? ideas.map(function (i) { return '<label class="idea"><input type="checkbox" data-id="' + esc(i.id) + '" ' + (picked[i.id] ? 'checked' : '') + '><span><b>' + esc(i.title) + '</b><small>' + esc(i.why) + '</small></span><b class="sv">' + money(i.save) + '</b><a href="#" data-see="' + esc(i.cat) + '">see</a></label>'; }).join('') : '<p class="mut">No ideas yet — add some bills, subscriptions or purchases first.</p>') + '</div>';
      box.querySelectorAll('[data-id]').forEach(function (cb) { cb.onchange = function () { picked[cb.dataset.id] = cb.checked; drawPlan(); }; });
      box.querySelectorAll('[data-see]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); openCat = a.dataset.see; var d = view.querySelector('details[data-cat="' + a.dataset.see.replace(/"/g, '') + '"]'); if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'center' }); } else toast('Not in this month — pick a month with ' + a.dataset.see); }; });
    }
    function setT(v) { db.settings.saveTarget = v; save(); picked = {}; autoPick(ideas, v); $('#tgt').value = v || ''; drawPlan(); }
    $('#plan').onclick = function () { var v = num($('#tgt').value); if (!(v > 0)) { toast('Enter an amount to save each month'); return; } setT(v); };
    $('#tgt').onkeydown = function (e) { if (e.key === 'Enter') $('#plan').click(); };
    view.querySelectorAll('[data-t]').forEach(function (b) { b.onclick = function () { setT(+b.dataset.t); }; });
    $('#pm').onclick = function () { spendMonth = shiftMonth(k, -1); spending(); }; $('#nm').onclick = function () { spendMonth = shiftMonth(k, 1); spending(); }; $('#newp').onclick = function () { purchaseForm(); }; $('#ckp').onclick = cockpitImport;
    view.querySelectorAll('details.cat').forEach(function (d) { d.ontoggle = function () { if (d.open) openCat = d.dataset.cat; }; });
    drawPlan();
  }

  function invTable(list) {
    return '<table><thead><tr><th>Number</th><th>Client</th><th>Issued</th><th>Due</th><th>Status</th><th class="r">Total</th></tr></thead><tbody>' + list.map(function (i) {
      var c = clientOf(i.clientId), s = status(i);
      return '<tr class="click" onclick="location.hash=\'#/invoice/' + i.id + '\'"><td><b>' + esc(i.number) + '</b></td><td>' + esc(c ? c.name : '—') + '</td><td class="mut">' + fdate(i.issue) + '</td><td class="mut">' + fdate(i.due) + '</td><td><span class="tag ' + s + '">' + s + '</span></td><td class="r">' + money(totals(i).gross, i.currency) + '</td></tr>';
    }).join('') + '</tbody></table>';
  }

  var invFilter = { q: '', s: 'all' };
  function invoices() {
    view.innerHTML = '<div class="top"><h1>Invoices</h1><div class="row"><button class="btn" id="exp">Export CSV</button><a class="btn p" href="#/edit/new">+ New invoice</a></div></div>' +
      '<div class="row" style="margin-bottom:14px"><input id="q" placeholder="Search number or client…" style="max-width:300px" value="' + esc(invFilter.q) + '"><select id="st" style="max-width:160px">' +
      ['all', 'draft', 'sent', 'overdue', 'paid'].map(function (s) { return '<option ' + (s === invFilter.s ? 'selected' : '') + '>' + s + '</option>'; }).join('') + '</select></div><div class="card" id="list"></div>';
    function draw() {
      var q = invFilter.q.toLowerCase(), l = db.invoices.filter(function (i) { var c = clientOf(i.clientId); return (invFilter.s === 'all' || status(i) === invFilter.s) && (!q || (i.number + ' ' + (c ? c.name : '')).toLowerCase().indexOf(q) > -1); })
        .sort(function (a, b) { return (b.issue || '').localeCompare(a.issue || '') || b.number.localeCompare(a.number); });
      $('#list').innerHTML = l.length ? invTable(l) : '<div class="empty">' + (db.invoices.length ? 'Nothing matches.' : 'No invoices yet. Create your first one!') + '</div>';
      draw.l = l;
    }
    $('#q').oninput = function (e) { invFilter.q = e.target.value; draw(); };
    $('#st').onchange = function (e) { invFilter.s = e.target.value; draw(); };
    $('#exp').onclick = function () {
      csv([['Number', 'Client', 'Issued', 'Due', 'Status', 'Paid on', 'Currency', 'Net', 'VAT', 'Total']].concat((draw.l || []).map(function (i) { var t = totals(i), c = clientOf(i.clientId); return [i.number, c ? c.name : '', i.issue, i.due, status(i), i.paidOn || '', i.currency, t.net, t.vat, t.gross]; })), 'invoices.csv');
    };
    draw();
  }

  function invoiceEdit(id) {
    var inv = id && id !== 'new' ? db.invoices.filter(function (i) { return i.id === id; })[0] : null;
    if (id && id !== 'new' && !inv) { location.hash = '#/invoices'; return; }
    inv = inv ? JSON.parse(JSON.stringify(inv)) : { id: uid(), number: nextNumber(), clientId: (db.clients[0] || {}).id || '', issue: today(), due: addDays(today(), +db.settings.terms || 30), status: 'draft', currency: db.settings.currency, items: [{ d: '', q: 1, p: '', v: db.settings.vat }], notes: db.settings.footer };
    var isNew = !db.invoices.some(function (i) { return i.id === inv.id; });
    view.innerHTML = '<div class="top"><h1>' + (isNew ? 'New invoice' : 'Edit ' + esc(inv.number)) + '</h1><div class="row"><a class="btn" href="#/invoices">Cancel</a><button class="btn p" id="save">Save</button></div></div>' +
      '<div class="card"><div class="f">' + field('Number', 'number', inv.number) +
      '<div><label>Client</label><select name="clientId">' + (db.clients.length ? db.clients.map(function (c) { return '<option value="' + c.id + '" ' + (c.id === inv.clientId ? 'selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') : '<option value="">— add a client first —</option>') + '</select></div>' +
      field('Issue date', 'issue', inv.issue, 'date') + field('Due date', 'due', inv.due, 'date') + field('Currency', 'currency', inv.currency, 'text', 'maxlength="3" style="text-transform:uppercase"') +
      '<div><label>Repeat</label><select name="rec">' + [['', 'Does not repeat'], ['month', 'Every month'], ['quarter', 'Every 3 months'], ['year', 'Every year']].map(function (o) { return '<option value="' + o[0] + '" ' + (((inv.rec || {}).every || '') === o[0] ? 'selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div><div><label>Status</label><select name="status">' + ['draft', 'sent', 'paid'].map(function (s) { return '<option ' + (s === inv.status ? 'selected' : '') + '>' + s + '</option>'; }).join('') + '</select></div></div></div>' +
      '<div class="card" style="margin-top:14px"><h2>Line items</h2><table class="items"><thead><tr><th>Description</th><th style="width:80px">Qty</th><th style="width:110px">Unit price</th><th style="width:80px">VAT %</th><th class="r" style="width:110px">Amount</th><th style="width:34px"></th></tr></thead><tbody id="items"></tbody></table>' +
      '<button class="btn s" id="add" style="margin-top:8px">+ Add line</button><div class="totals" id="tot"></div></div>' +
      '<div class="card" style="margin-top:14px"><label>Notes / payment info</label><textarea name="notes" rows="3">' + esc(inv.notes) + '</textarea></div>';
    function rows() {
      $('#items').innerHTML = inv.items.map(function (it, n) {
        return '<tr data-n="' + n + '"><td><input data-k="d" value="' + esc(it.d) + '" placeholder="Service or product"></td><td><input data-k="q" inputmode="decimal" value="' + esc(it.q) + '"></td><td><input data-k="p" inputmode="decimal" value="' + esc(it.p) + '"></td><td><input data-k="v" inputmode="decimal" value="' + esc(it.v) + '"></td><td class="r" data-amt>' + money(num(it.q) * num(it.p), inv.currency) + '</td><td><button class="btn s d" data-del title="Remove line" aria-label="Remove line">✕</button></td></tr>';
      }).join('');
      calc();
    }
    function calc() {
      var t = totals(inv), cur = inv.currency;
      $('#tot').innerHTML = '<div><span class="mut">Subtotal</span><span>' + money(t.net, cur) + '</span></div><div><span class="mut">VAT</span><span>' + money(t.vat, cur) + '</span></div><div class="t"><span>Total</span><span>' + money(t.gross, cur) + '</span></div>';
    }
    $('#items').oninput = function (e) {
      var tr = e.target.closest('tr'), k = e.target.dataset.k; if (!tr || !k) return;
      inv.items[+tr.dataset.n][k] = e.target.value; tr.querySelector('[data-amt]').textContent = money(num(inv.items[+tr.dataset.n].q) * num(inv.items[+tr.dataset.n].p), inv.currency); calc();
    };
    $('#items').onclick = function (e) { var b = e.target.closest('[data-del]'); if (!b) return; if (inv.items.length > 1) inv.items.splice(+b.closest('tr').dataset.n, 1); else inv.items[0] = { d: '', q: 1, p: '', v: db.settings.vat }; rows(); };
    $('#add').onclick = function () { inv.items.push({ d: '', q: 1, p: '', v: db.settings.vat }); rows(); var l = $('#items').querySelectorAll('tr'); l[l.length - 1].querySelector('input').focus(); };
    $('[name=currency]').oninput = function (e) { inv.currency = (e.target.value || db.settings.currency).toUpperCase(); rows(); };
    $('#save').onclick = function () {
      var g = function (n) { return val(view, n); };
      if (!db.clients.length || !g('clientId')) { toast('Add a client first (Clients page)'); return; }
      if (!g('number')) { toast('Invoice number is required'); return; }
      if (db.invoices.some(function (i) { return i.number === g('number') && i.id !== inv.id; })) { toast('That invoice number already exists'); return; }
      var prev = status(inv);
      inv.number = g('number'); inv.clientId = g('clientId'); inv.issue = g('issue') || today(); inv.due = g('due'); inv.currency = (g('currency') || db.settings.currency).toUpperCase().slice(0, 3);
      var ev = g('rec'); if (!ev) delete inv.rec; else if (!inv.rec || inv.rec.every !== ev) inv.rec = { every: ev, next: addMonths(inv.issue, ev === 'month' ? 1 : ev === 'quarter' ? 3 : 12) };
      inv.status = g('status'); inv.notes = view.querySelector('[name=notes]').value;
      if (inv.status === 'paid') inv.paidOn = inv.paidOn || today(); else delete inv.paidOn;
      inv.items = inv.items.filter(function (i) { return i.d || num(i.p); });
      if (!inv.items.length) { toast('Add at least one line item'); inv.items = [{ d: '', q: 1, p: '', v: db.settings.vat }]; rows(); return; }
      if (isNew) db.invoices.push(inv); else db.invoices[db.invoices.findIndex(function (i) { return i.id === inv.id; })] = inv;
      save(); toast('Invoice saved'); location.hash = '#/invoice/' + inv.id;
    };
    rows();
  }

  function invoiceDoc(id) {
    var inv = db.invoices.filter(function (i) { return i.id === id; })[0];
    if (!inv) { location.hash = '#/invoices'; return; }
    var c = clientOf(inv.clientId) || { name: '(deleted client)' }, s = db.settings, t = totals(inv), st = status(inv);
    view.innerHTML = '<div class="top noprint"><a href="#/invoices" class="btn">← Invoices</a><div class="row"><span class="tag ' + st + '">' + st + '</span>' +
      (st !== 'paid' ? '<button class="btn" id="paid">Mark as paid</button>' : '<button class="btn" id="unpaid">Mark unpaid</button>') +
      '<a class="btn" href="#/edit/' + inv.id + '">Edit</a><button class="btn" id="dup">Duplicate</button><button class="btn d" id="del">Delete</button><button class="btn p" id="print">Print / Save PDF</button></div></div>' +
      '<div class="doc"><div class="meta"><div><h1>Invoice</h1><div style="color:#667085">' + esc(inv.number) + '</div></div><div style="text-align:right"><b>' + esc(s.name || 'Your business') + '</b><pre>' + esc(s.address) + '</pre>' + (s.taxId ? '<div>Tax ID: ' + esc(s.taxId) + '</div>' : '') + (s.email ? '<div>' + esc(s.email) + '</div>' : '') + '</div></div>' +
      '<div class="meta"><div><small>Billed to</small><b>' + esc(c.name) + '</b><pre>' + esc(c.address || '') + '</pre>' + (c.taxId ? '<div>Tax ID: ' + esc(c.taxId) + '</div>' : '') + '</div><div><small>Issued</small>' + fdate(inv.issue) + '<br><small style="margin-top:8px">Due</small>' + fdate(inv.due) + '</div></div>' +
      '<table><thead><tr><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">VAT</th><th class="r">Amount</th></tr></thead><tbody>' + inv.items.map(function (i) {
        return '<tr><td>' + esc(i.d) + '</td><td class="r">' + esc(i.q) + '</td><td class="r">' + money(num(i.p), inv.currency) + '</td><td class="r">' + esc(i.v) + '%</td><td class="r">' + money(num(i.q) * num(i.p), inv.currency) + '</td></tr>';
      }).join('') + '</tbody></table><div class="totals"><div><span>Subtotal</span><span>' + money(t.net, inv.currency) + '</span></div><div><span>VAT</span><span>' + money(t.vat, inv.currency) + '</span></div><div class="t"><span>Total due</span><span>' + money(t.gross, inv.currency) + '</span></div></div>' +
      (s.iban ? '<p style="margin-top:28px"><small>Pay by bank transfer</small>IBAN ' + esc(s.iban) + ' · Ref. ' + esc(inv.number) + '</p>' : '') + (inv.notes ? '<pre style="margin-top:18px;color:#444">' + esc(inv.notes) + '</pre>' : '') + '</div>';
    var set = function (fn) { fn(); save(); route(); };
    var p = $('#paid'), u = $('#unpaid');
    if (p) p.onclick = function () { set(function () { inv.status = 'paid'; inv.paidOn = today(); }); toast('Marked as paid'); };
    if (u) u.onclick = function () { set(function () { inv.status = 'sent'; delete inv.paidOn; }); };
    $('#print').onclick = function () { if (APK) { invoicePdf(inv); return; } document.title = inv.number; window.print(); document.title = 'Onyx — invoices & expenses'; };
    $('#dup').onclick = function () { var n = JSON.parse(JSON.stringify(inv)); n.id = uid(); n.number = nextNumber(); n.status = 'draft'; n.issue = today(); n.due = addDays(today(), +s.terms || 30); delete n.paidOn; db.invoices.push(n); save(); location.hash = '#/edit/' + n.id; };
    $('#del').onclick = function () { ask('<h2>Delete ' + esc(inv.number) + '?</h2><p class="mut">This cannot be undone.</p>', function () { db.invoices = db.invoices.filter(function (i) { return i.id !== inv.id; }); save(); location.hash = '#/invoices'; }, 'Delete'); };
  }

  var h2pLoaded = null;
  function invoicePdf(inv) {
    var el = $('.doc'); if (!el) return; toast('Making the PDF…');
    h2pLoaded = h2pLoaded || loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js');
    h2pLoaded.then(function () {
      el.classList.add('pdfout');
      return window.html2pdf().set({ margin: 10, filename: inv.number + '.pdf', html2canvas: { scale: 2, backgroundColor: '#ffffff' }, jsPDF: { unit: 'mm', format: 'a4' } }).from(el).outputPdf('blob');
    }).then(function (b) { el.classList.remove('pdfout'); return shareFile(b, inv.number + '.pdf'); })
      .catch(function (e) { el.classList.remove('pdfout'); h2pLoaded = null; toast('Could not make the PDF: ' + ((e && e.message) || e)); });
  }
  function clients() {
    view.innerHTML = '<div class="top"><h1>Clients</h1><button class="btn p" id="new">+ New client</button></div><div class="card" id="c"></div>';
    function draw() {
      $('#c').innerHTML = db.clients.length ? '<table><thead><tr><th>Name</th><th>Email</th><th>Tax ID</th><th class="r">Billed</th><th></th></tr></thead><tbody>' + db.clients.map(function (c) {
        var tot = db.invoices.filter(function (i) { return i.clientId === c.id && status(i) !== 'draft'; }).reduce(function (a, i) { return a + totals(i).gross; }, 0);
        return '<tr><td><b>' + esc(c.name) + '</b></td><td class="mut">' + esc(c.email) + '</td><td class="mut">' + esc(c.taxId) + '</td><td class="r">' + money(tot) + '</td><td class="r"><button class="btn s" data-e="' + c.id + '">Edit</button></td></tr>';
      }).join('') + '</tbody></table>' : '<div class="empty">No clients yet.</div>';
    }
    function form(c) {
      c = c || { id: uid(), name: '', email: '', taxId: '', address: '' };
      var isNew = !clientOf(c.id);
      ask('<h2>' + (isNew ? 'New client' : 'Edit client') + '</h2><div class="f">' + field('Name *', 'name', c.name, 'text', 'required') + field('Email', 'email', c.email, 'email') + field('Tax ID', 'taxId', c.taxId) +
        '<div class="w"><label>Address</label><textarea name="address" rows="3">' + esc(c.address) + '</textarea></div></div>' + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete client</button></p>'), function (d) {
        var n = val(d, 'name'); if (!n) { toast('Name is required'); return; }
        c.name = n; c.email = val(d, 'email'); c.taxId = val(d, 'taxId'); c.address = d.querySelector('[name=address]').value.trim();
        if (isNew) db.clients.push(c); save(); draw(); toast('Client saved');
      });
      var rm = dlg.querySelector('#rm');
      if (rm) rm.onclick = function () {
        if (db.invoices.some(function (i) { return i.clientId === c.id; })) { toast('This client has invoices — delete those first'); return; }
        db.clients = db.clients.filter(function (x) { return x.id !== c.id; }); save(); dlg.close('x'); draw();
      };
    }
    $('#new').onclick = function () { form(); };
    $('#c').onclick = function (e) { var b = e.target.closest('[data-e]'); if (b) form(clientOf(b.dataset.e)); };
    draw();
  }

  var BASE_CATS = ['Groceries', 'Food & drinks', 'Shopping', 'Entertainment', 'Gifts', 'Fuel', 'Health', 'Home', 'Software', 'Equipment', 'Travel', 'Office', 'Marketing', 'Taxes & fees', 'Services', 'Car', 'Education', 'Other'], CATS = BASE_CATS.slice();
  function refreshCats() { var extra = (db.settings.cats || []).filter(function (c) { return BASE_CATS.indexOf(c) < 0; }); CATS.length = 0; BASE_CATS.slice(0, BASE_CATS.length - 1).concat(extra, ['Other']).forEach(function (c) { CATS.push(c); }); }
  function catSelect(cur) { return '<div><label>Category</label><select name="cat">' + CATS.map(function (c) { return '<option value="' + esc(c) + '" ' + (c === cur ? 'selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '<option value="__new">＋ New category…</option></select><input name="newcat" placeholder="Name of the new category" maxlength="28" hidden style="margin-top:6px"></div>'; }
  function wireCat() { var sel = dlg.querySelector('[name=cat]'), inp = dlg.querySelector('[name=newcat]'); if (sel && inp) sel.addEventListener('change', function () { sel.dataset.touched = 1; inp.hidden = sel.value !== '__new'; if (!inp.hidden) inp.focus(); }); }
  function readCat(d) { var v = val(d, 'cat'); if (v !== '__new') return v; var n = val(d, 'newcat').replace(/[<>]/g, '').slice(0, 28); if (!n) return 'Other'; db.settings.cats = db.settings.cats || []; if (BASE_CATS.indexOf(n) < 0 && db.settings.cats.indexOf(n) < 0) db.settings.cats.push(n); refreshCats(); return n; }
  function expenses() {
    var y = new Date().getFullYear();
    view.innerHTML = '<div class="top"><h1>Expenses</h1><div class="row"><label class="btn" style="margin:0">🏦 Import bank statement<input type="file" id="csvf" accept=".csv,.txt,text/csv" hidden></label><label class="btn" style="margin:0">📷 Scan receipts<input type="file" id="scan" accept="image/*,application/pdf" multiple hidden></label><button class="btn" id="rules">Rules</button><button class="btn" id="bud">Budgets</button><button class="btn" id="exp">Export CSV</button><button class="btn p" id="new">+ New expense</button></div></div><div id="bw"></div><div class="card" id="c"></div>';
    function draw() {
      if (typeof budgetBars === 'function') budgetBars();
      var l = db.expenses.slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
      var sum = l.filter(function (e) { return (e.date || '').slice(0, 4) == y; }).reduce(function (a, e) { return a + num(e.amount); }, 0);
      $('#c').innerHTML = l.length ? '<table><thead><tr><th>Date</th><th>Vendor</th><th>Category</th><th class="r">Amount</th><th></th></tr></thead><tbody>' + l.map(function (e) {
        return '<tr><td class="mut">' + fdate(e.date) + '</td><td><b>' + esc(e.vendor) + '</b>' + (e.paid === false ? ' <span class="tag sent">to pay' + (e.due ? ' ' + fdate(e.due) : '') + '</span>' : '') + (e.auto ? ' <span class="tag draft">auto – check</span>' : '') + (e.once ? ' <span class="tag">one-off</span>' : '') + (e.file ? ' <a href="#" data-f="' + e.id + '" title="Open attachment">📎</a>' : '') + '<div class="mut">' + esc(e.note) + '</div></td><td><span class="tag">' + esc(e.cat) + '</span></td><td class="r">' + money(num(e.amount)) + '</td><td class="r"><button class="btn s" data-e="' + e.id + '">Edit</button></td></tr>';
      }).join('') + '</tbody></table><p class="mut" style="margin:12px 10px 0">Total in ' + y + ': <b style="color:var(--text)">' + money(sum) + '</b></p>' : '<div class="empty">No expenses yet.</div>';
    }
    function form(x, file) {
      x = x || { id: uid(), date: today(), vendor: '', cat: 'Other', amount: '', note: '' };
      var isNew = !db.expenses.some(function (e) { return e.id === x.id; });
      ask('<h2>' + (isNew ? 'New expense' : 'Edit expense') + '</h2><div class="f">' + privField(x) + field('Date', 'date', x.date, 'date') + field('Amount (incl. VAT)', 'amount', x.amount, 'text', 'inputmode="decimal" required') + field('VAT % in this amount', 'vat', x.vat == null ? db.settings.vat : x.vat, 'text', 'inputmode="decimal"') + field('Vendor *', 'vendor', x.vendor, 'text', 'required') +
        catSelect(x.cat) + '<div class="w">' + field('Note', 'note', x.note) + '</div>' + attachField(x, file) + '</div>' + onceField(x.once) + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete expense</button></p>'), function (d) {
        if (!val(d, 'vendor') || !num(val(d, 'amount'))) { toast('Vendor and amount are required'); return; }
        x.date = val(d, 'date') || today(); x.amount = num(val(d, 'amount')); x.vendor = val(d, 'vendor'); x.cat = readCat(d); x.note = val(d, 'note'); x.vat = num(val(d, 'vat')); if (readOnce(d)) x.once = true; else delete x.once; saveAttach(x, d, file); delete x.auto;
        if (isNew) db.expenses.push(x); save(); draw(); toast('Expense saved');
      });
      wireCat(); var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.expenses = db.expenses.filter(function (e) { return e.id !== x.id; }); save(); dlg.close('x'); draw(); };
    }
    $('#csvf').onchange = function (ev) { var f = ev.target.files[0]; ev.target.value = ''; if (!f) return; f.text().then(function (t) { bankImport(t, draw); }); };
    $('#scan').onchange = function (ev) {
      var files = Array.prototype.slice.call(ev.target.files); ev.target.value = ''; if (!files.length) return;
      if (files.length === 1) { toast('Reading receipt…'); readFile(files[0]).then(function (t) { var r = parseReceipt(t); form(Object.assign({ id: uid(), date: today(), vendor: '', cat: 'Other', amount: '', note: '' }, r), files[0]); }).catch(function () { toast('Could not read it — fill in by hand'); form(null, files[0]); }); return; }
      var i = 0, added = 0; (function next() {
        if (i >= files.length) { save(); draw(); toast(added + ' of ' + files.length + ' receipts added — check the ones marked "auto"'); return; }
        toast('Reading receipt ' + (i + 1) + ' of ' + files.length + '…'); var f = files[i++];
        readFile(f).then(function (t) { var r = parseReceipt(t); if (r.amount) { var x = Object.assign({ id: uid(), date: today(), vendor: f.name, cat: 'Other', note: '', auto: true }, r); idbPut(x.id, f).catch(function () { }); x.file = { name: f.name, type: f.type }; db.expenses.push(x); added++; } }).catch(function () { }).then(next);
      })();
    };
    $('#rules').onclick = function () { rulesSheet(); };
    $('#bud').onclick = function () {
      var B = db.settings.budgets || {};
      ask('<h2>Monthly budgets</h2><p class="mut">Leave empty for no limit.</p><div class="f">' + CATS.map(function (c) { return field(c, 'b_' + c, B[c] || '', 'text', 'inputmode="decimal"'); }).join('') + '</div>', function (d) {
        var nb = {}; CATS.forEach(function (c) { var v = num(val(d, 'b_' + c)); if (v > 0) nb[c] = v; }); db.settings.budgets = nb; save(); budgetBars(); toast('Budgets saved');
      });
    };
    function budgetBars() {
      var B = db.settings.budgets || {}, ym = today().slice(0, 7), keys = Object.keys(B);
      $('#bw').innerHTML = keys.length ? '<div class="card" style="margin-bottom:14px"><h2>This month vs budget</h2>' + keys.map(function (c) {
        var sp = db.expenses.filter(function (e) { return e.cat === c && (e.date || '').slice(0, 7) === ym; }).reduce(function (a, e) { return a + num(e.amount); }, 0), r = sp / B[c];
        return '<div style="margin:10px 0"><div class="row" style="justify-content:space-between"><span>' + esc(c) + '</span><span class="mut">' + money(sp) + ' / ' + money(B[c]) + '</span></div><div style="height:8px;border-radius:9px;background:var(--bg);overflow:hidden"><div style="height:100%;width:' + Math.min(r, 1) * 100 + '%;background:' + (r > 1 ? 'var(--bad)' : r > .8 ? 'var(--warn)' : 'var(--ok)') + '"></div></div></div>';
      }).join('') + '</div>' : '';
    }
    budgetBars();
    $('#new').onclick = function () { form(); };
    $('#c').onclick = function (e) { var fa = e.target.closest('[data-f]'); if (fa) { e.preventDefault(); openAttach(fa.dataset.f); return; } var b = e.target.closest('[data-e]'); if (b) form(db.expenses.filter(function (x) { return x.id === b.dataset.e; })[0]); };
    $('#exp').onclick = function () { csv([['Date', 'Vendor', 'Category', 'Amount', 'Note']].concat(db.expenses.map(function (e) { return [e.date, e.vendor, e.cat, e.amount, e.note]; })), 'expenses.csv'); };
    draw();
  }


  function vatReport(yr) {
    var years = {}; db.invoices.forEach(function (i) { years[(i.issue || '').slice(0, 4)] = 1; }); db.expenses.forEach(function (e) { years[(e.date || '').slice(0, 4)] = 1; }); years[new Date().getFullYear()] = 1;
    var y = String(yr || new Date().getFullYear()), Q = [0, 1, 2, 3].map(function () { return { sales: 0, out: 0, spend: 0, inn: 0 }; });
    db.invoices.forEach(function (i) { if (i.status === 'draft' || (i.issue || '').slice(0, 4) !== y) return; var q = Math.floor((+i.issue.slice(5, 7) - 1) / 3), t = totals(i); Q[q].sales += t.net; Q[q].out += t.vat; });
    db.expenses.forEach(function (e) { if ((e.date || '').slice(0, 4) !== y) return; var q = Math.floor((+e.date.slice(5, 7) - 1) / 3), r = e.vat == null ? db.settings.vat : e.vat, a = num(e.amount); Q[q].spend += a; Q[q].inn += a - a / (1 + r / 100); });
    var tot = Q.reduce(function (a, q) { Object.keys(q).forEach(function (k) { a[k] = (a[k] || 0) + q[k]; }); return a; }, {});
    var row = function (n, q) { return '<tr><td><b>' + n + '</b></td><td class="r">' + money(q.sales) + '</td><td class="r">' + money(q.out) + '</td><td class="r">' + money(q.spend) + '</td><td class="r">' + money(q.inn) + '</td><td class="r"><b>' + money(q.out - q.inn) + '</b></td></tr>'; };
    view.innerHTML = '<div class="top"><h1>VAT report</h1><div class="row"><select id="yr" style="width:auto">' + Object.keys(years).sort().reverse().map(function (k) { return '<option ' + (k === y ? 'selected' : '') + '>' + k + '</option>'; }).join('') + '</select><button class="btn" id="vcsv">Export CSV</button></div></div>' +
      '<div class="card"><table><thead><tr><th></th><th class="r">Sales (net)</th><th class="r">VAT collected</th><th class="r">Expenses</th><th class="r">VAT deductible</th><th class="r">VAT to pay</th></tr></thead><tbody>' + Q.map(function (q, i) { return row('Q' + (i + 1), q); }).join('') + row('Year', tot).replace(/<tr>/, '<tr style="background:var(--bg)">') + '</tbody></table></div>' +
      '<p class="mut" style="margin-top:12px">Invoices count from the issue date, drafts are excluded. Expense VAT is taken from the "VAT %" you set on each expense. Amounts are summed as entered (no currency conversion). A summary to hand to your accountant — not a filing.</p>';
    $('#yr').onchange = function (e) { vatReport(e.target.value); };
    $('#vcsv').onclick = function () { csv([['Period', 'Sales net', 'VAT collected', 'Expenses', 'VAT deductible', 'VAT to pay']].concat(Q.map(function (q, i) { return ['Q' + (i + 1) + ' ' + y, round2(q.sales), round2(q.out), round2(q.spend), round2(q.inn), round2(q.out - q.inn)]; })).concat([['Year ' + y, round2(tot.sales), round2(tot.out), round2(tot.spend), round2(tot.inn), round2(tot.out - tot.inn)]]), 'vat-' + y + '.csv'); };
  }

  function settings() {
    var s = db.settings;
    view.innerHTML = '<div class="top"><h1>Settings</h1><button class="btn p" id="save">Save</button></div>' + '<div id="family" style="scroll-margin-top:12px">' + familyHtml() + '</div>' + aiSettingsHtml() + (APK ? '<div class="card" style="margin-top:14px"><h2>App version</h2><p class="mut" style="margin:0 0 10px">Build <b>' + (+window.ONYX_BUILD || 0) + '</b></p><button class="btn" id="updchk">Check for updates</button></div>' : '') +
      '<div class="card" style="margin-top:14px"><h2>Your business</h2><div class="f">' + '<div class="w"><label>What do you use Onyx for?</label><select name="mode"><option value="both" ' + ((s.mode || 'both') === 'both' ? 'selected' : '') + '>Home and business</option><option value="home" ' + (s.mode === 'home' ? 'selected' : '') + '>Home & family only</option><option value="work" ' + (s.mode === 'work' ? 'selected' : '') + '>My business only</option></select></div>' + field('Your name / business name', 'name', s.name) + field('Tax ID', 'taxId', s.taxId) + field('Email', 'email', s.email, 'email') + field('IBAN', 'iban', s.iban) + '<div class="w"><label>Address</label><textarea name="address" rows="3">' + esc(s.address) + '</textarea></div></div></div>' +
      '<div class="card" style="margin-top:14px"><h2>Invoice defaults</h2><div class="f">' + field('Currency (ISO code)', 'currency', s.currency, 'text', 'maxlength="3"') + field('Default VAT %', 'vat', s.vat, 'text', 'inputmode="decimal"') + field('People sharing the household bills', 'people', s.people, 'number', 'min="1"') + field('Number prefix', 'prefix', s.prefix) + field('Payment terms (days)', 'terms', s.terms, 'number') +
      '<div class="w"><label>Default invoice footer</label><textarea name="footer" rows="2">' + esc(s.footer) + '</textarea></div></div></div>' +
      '<div class="card" style="margin-top:14px"><h2>Backup & data</h2><p class="mut">Everything is stored in this browser only. Export a backup regularly, and use it to move to another device.</p><div class="row"><button class="btn" id="bk">Export backup (.json)</button><label class="btn" style="margin:0">Import backup<input type="file" id="im" accept="application/json" hidden></label><button class="btn" id="demo">Load demo data</button><button class="btn d" id="wipe">Erase everything</button></div></div>' + lookHtml() + extraSettingsHtml();
    $('#save').onclick = function () {
      var g = function (n) { return val(view, n); };
      db.settings = Object.assign(db.settings, { mode: g('mode') || 'both', name: g('name'), taxId: g('taxId'), email: g('email'), iban: g('iban'), address: view.querySelector('[name=address]').value.trim(), currency: (g('currency') || 'EUR').toUpperCase().slice(0, 3), vat: num(g('vat')), prefix: g('prefix') || 'INV', people: Math.max(1, parseInt(g('people'), 10) || 1), terms: Math.max(0, parseInt(g('terms'), 10) || 0), footer: view.querySelector('[name=footer]').value });
      save(); applyMode(); toast('Settings saved');
    };
    $('#bk').onclick = function () { download(new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' }), 'ledgerly-backup-' + today() + '.json'); db.settings.lastExport = today(); save(); };
    extraSettingsWire(); lookWire(); familyWire(); aiSettingsWire(); var uc = $('#updchk'); if (uc) uc.onclick = function () { checkUpdate(true); };
    $('#im').onchange = function (e) {
      var f = e.target.files[0]; if (!f) return; var r = new FileReader();
      r.onload = function () {
        try { var d = JSON.parse(r.result); if (!d || !Array.isArray(d.invoices) || !Array.isArray(d.clients)) throw 0; ask('<h2>Replace current data?</h2><p class="mut">This backup has ' + d.invoices.length + ' invoices and ' + d.clients.length + ' clients. Your current data will be overwritten.</p>', function () { db = d; load2(); save(); route(); toast('Backup imported'); }, 'Replace'); }
        catch (x) { toast('That file is not a Onyx backup'); }
      }; r.readAsText(f);
    };
    $('#demo').onclick = function () { ask('<h2>Load demo data?</h2><p class="mut">This replaces your current data with a fictional sample.</p>', function () { demo(); save(); location.hash = '#/'; route(); }, 'Load demo'); };
    $('#wipe').onclick = function () { ask('<h2>Erase everything?</h2><p class="mut">All invoices, clients, expenses and settings in this browser will be deleted.</p>', function () { db = JSON.parse(JSON.stringify(DEFAULTS)); save(); route(); toast('All data erased'); }, 'Erase'); };
  }
  function load2() { db.settings = Object.assign({}, DEFAULTS.settings, db.settings); ['clients', 'invoices', 'expenses', 'bills', 'subs', 'income', 'loans', 'accounts', 'goals', 'nw', 'items', 'deadlines', 'groups'].forEach(function (k) { if (!Array.isArray(db[k])) db[k] = []; }); if (!db.offers || typeof db.offers !== 'object' || Array.isArray(db.offers)) db.offers = {}; }


  /* ---------- utilities: bills, trends and "why did it go up" ---------- */
  var BT = { electricity: { l: 'Electricity', u: 'kWh', c: '#e8a400' }, water: { l: 'Water', u: 'm³', c: '#2f8ae8' }, gas: { l: 'Gas', u: 'm³', c: '#e8590c' }, internet: { l: 'Internet / TV', u: '', c: '#8a5cf5' }, mobile: { l: 'Mobile', u: '', c: '#16a394' }, insurance: { l: 'Insurance', u: '', c: '#d6336c' }, rent: { l: 'Rent / condo', u: '', c: '#5c7cfa' }, other: { l: 'Other', u: '', c: '#667085' } };
  var billsType = 'all';
  function billUnit(b) { return b.usage > 0 ? b.amount / b.usage : null; }
  function byType(t) { return db.bills.filter(function (b) { return b.type === t; }).sort(function (a, b) { return a.date.localeCompare(b.date); }); }
  function pct(a, b) { return b ? (a - b) / b * 100 : null; }
  var fp = function (v) { return v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%'; };
  function why(prev, cur) {          // splits the change into "paid more per unit" and "used more"
    var d = cur.amount - prev.amount, pu = billUnit(prev), cu = billUnit(cur);
    if (pu == null || cu == null) return { d: d, price: null, usage: null };
    var price = (cu - pu) * cur.usage, usage = (cur.usage - prev.usage) * pu;
    return { d: d, price: price, usage: usage };
  }
  function lineChart(list, key, color, fmt) {
    if (list.length < 2) return '<div class="empty" style="padding:20px">Add at least two bills to see a trend.</div>';
    var W = 600, H = 150, P = 8, v = list.map(key), mn = Math.min.apply(null, v), mx = Math.max.apply(null, v); if (mx === mn) { mx += 1; mn -= 1; }
    var pts = list.map(function (b, i) { return [P + i / (list.length - 1) * (W - 2 * P), H - P - (key(b) - mn) / (mx - mn) * (H - 2 * P)]; });
    return '<svg viewBox="0 0 ' + W + ' ' + (H + 18) + '" style="width:100%;height:auto"><polyline fill="none" stroke="' + color + '" stroke-width="2.5" stroke-linejoin="round" points="' + pts.map(function (p) { return p.join(','); }).join(' ') + '"/>' +
      pts.map(function (p, i) { return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="3.5" fill="' + color + '"><title>' + fdate(list[i].date) + ': ' + fmt(key(list[i])) + '</title></circle>'; }).join('') +
      '<text x="' + P + '" y="' + (H + 14) + '" font-size="11" fill="currentColor" opacity=".6">' + fdate(list[0].date) + '</text><text x="' + (W - P) + '" y="' + (H + 14) + '" font-size="11" text-anchor="end" fill="currentColor" opacity=".6">' + fdate(list[list.length - 1].date) + '</text></svg>';
  }
  function bills() {
    var types = Object.keys(BT).filter(function (t) { return db.bills.some(function (b) { return b.type === t; }); });
    if (billsType !== 'all' && types.indexOf(billsType) < 0) billsType = 'all';
    var shown = billsType === 'all' ? types : [billsType];
    view.innerHTML = '<div class="top"><h1>Utilities</h1><div class="row"><label class="btn" style="margin:0">📷 Import photo / PDF<input type="file" id="imp" accept="image/*,application/pdf" hidden></label><button class="btn p" id="new">+ Add bill</button></div></div>' +
      (types.length ? '<div class="row" style="margin-bottom:14px"><button class="btn s ' + (billsType === 'all' ? 'p' : '') + '" data-t="all">All</button>' + types.map(function (t) { return '<button class="btn s ' + (billsType === t ? 'p' : '') + '" data-t="' + t + '">' + BT[t].l + '</button>'; }).join('') + '</div>' : '') +
      alertsHtml(alerts().filter(function (a) { return billsType === 'all' || a.t === billsType; })) + (shown.length ? shown.map(billCard).join('') : '<div class="card empty">Add your water, electricity or gas bill, or import a photo or PDF, and see how it changes and <b>why</b>.</div>');
    $('#new').onclick = function () { billForm(); };
    $('#imp').onchange = function (e) { if (e.target.files[0]) importBill(e.target.files[0]); e.target.value = ''; };
    view.onclick = function (e) {
      var t = e.target.closest('[data-t]'); if (t) { billsType = t.dataset.t; bills(); return; }
      var fa = e.target.closest('[data-f]'); if (fa) { e.preventDefault(); openAttach(fa.dataset.f); return; }
      var fc = e.target.closest('[data-fc]'); if (fc) { forecastForm(fc.dataset.fc); return; }
      var o = e.target.closest('[data-o]'); if (o) { offerForm(o.dataset.o); return; }
      var b = e.target.closest('[data-e]'); if (b) billForm(db.bills.filter(function (x) { return x.id === b.dataset.e; })[0]);
    };
  }

  function annual(l) {               // yearly usage and cost estimated from the bills you entered
    var first = new Date(l[0].date), last = new Date(l[l.length - 1].date), gap = l.length > 1 ? (last - first) / 864e5 / (l.length - 1) : 30;
    var days = Math.max((last - first) / 864e5 + gap, 1), k = 365 / days;
    return { usage: l.reduce(function (a, b) { return a + (b.usage || 0); }, 0) * k, cost: l.reduce(function (a, b) { return a + b.amount; }, 0) * k, days: days };
  }
  function offerBox(t, l) {
    var T = BT[t], o = db.offers[t], a = annual(l), h = '<div class="card" style="margin-top:14px;background:var(--bg)"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Compare a cheaper offer</h2><button class="btn s" data-o="' + t + '">' + (o ? 'Edit offer' : 'Add offer') + '</button></div>';
    if (!o) return h + '<p class="mut" style="margin:8px 0 0">Found a better tariff in the <a href="https://www.erse.pt/simuladores/precos-de-energia/" target="_blank" rel="noopener">ERSE simulator</a>? Enter its price here to see what you would save per year with your real usage.</p></div>';
    if (!T.u || a.usage <= 0) return h + '<p class="mut">Add usage (' + (T.u || 'units') + ') to your bills to compare offers.</p></div>';
    var offer = a.usage * o.price + (o.fixed || 0) * 12, save = a.cost - offer;
    return h + '<p style="margin:10px 0 0"><b>' + esc(o.name || 'This offer') + '</b>: ' + o.price.toFixed(4) + ' per ' + T.u + (o.fixed ? ' + ' + money(o.fixed) + '/month' : '') + '</p><div class="grid g4" style="margin-top:10px">' +
      '<div class="card kpi"><small>You pay now (per year)</small><b>' + money(a.cost) + '</b></div><div class="card kpi"><small>With this offer</small><b>' + money(offer) + '</b></div><div class="card kpi ' + (save > 0 ? 'ok' : 'bad') + '"><small>' + (save > 0 ? 'You would save' : 'You would pay more') + '</small><b>' + money(Math.abs(save)) + '/yr</b></div></div>' +
      '<p class="mut" style="font-size:12px;margin:10px 0 0">Based on ~' + Math.round(a.usage) + ' ' + T.u + '/year (from ' + l.length + ' bills). Your current cost already includes taxes and fixed fees, so enter the offer\'s price <b>with VAT and taxes</b> (and its fixed fee) for a fair comparison. Estimate only; check the final terms.</p></div>';
  }
  function offerForm(t) {
    var o = db.offers[t] || { name: '', price: '', fixed: '' };
    ask('<h2>Offer for ' + BT[t].l.toLowerCase() + '</h2><div class="f">' + field('Supplier / tariff name', 'name', o.name) + field('Price per ' + (BT[t].u || 'unit') + ' (with VAT)', 'price', o.price, 'text', 'inputmode="decimal" required') + field('Fixed fee per month (with VAT)', 'fixed', o.fixed, 'text', 'inputmode="decimal"') + '</div>' + (db.offers[t] ? '<p><button type="button" class="btn s d" id="rm">Remove offer</button></p>' : ''), function (d) {
      if (!num(val(d, 'price'))) { toast('Price is required'); return; }
      db.offers[t] = { name: val(d, 'name'), price: num(val(d, 'price')), fixed: num(val(d, 'fixed')) }; save(); bills(); toast('Offer saved');
    });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { delete db.offers[t]; save(); dlg.close('x'); bills(); };
  }


  /* ---------- attachments (IndexedDB; not part of the JSON backup) ---------- */
  function idb() { return new Promise(function (ok, no) { var r = indexedDB.open('ledgerly-files', 1); r.onupgradeneeded = function () { r.result.createObjectStore('f'); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; }); }
  function idbPut(k, blob) { return idb().then(function (d) { return new Promise(function (ok, no) { var t = d.transaction('f', 'readwrite'); t.objectStore('f').put(blob, k); t.oncomplete = ok; t.onerror = function () { no(t.error); }; }); }); }
  function idbGet(k) { return idb().then(function (d) { return new Promise(function (ok, no) { var r = d.transaction('f').objectStore('f').get(k); r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; }); }); }
  function idbDel(k) { return idb().then(function (d) { d.transaction('f', 'readwrite').objectStore('f').delete(k); }).catch(function () { }); }
  function attachField(it, imported) {
    return '<div class="w"><label>Attachment (photo or PDF)</label>' + (imported ? '<p class="mut" style="margin:0 0 4px">📎 ' + esc(imported.name) + ' will be attached.</p>' : '') + (it.file ? '<p class="mut" style="margin:0 0 4px">Current: ' + esc(it.file.name) + ' <label style="display:inline"><input type="checkbox" name="rmfile" style="width:auto"> remove</label></p>' : '') + '<input type="file" name="file" accept="image/*,application/pdf"></div>';
  }
  function saveAttach(it, d, imported) {
    var inp = d.querySelector('[name=file]'), f = (inp && inp.files[0]) || imported;
    if (d.querySelector('[name=rmfile]') && d.querySelector('[name=rmfile]').checked) { idbDel(it.id); delete it.file; }
    if (f) { if (f.size > 8 * 1024 * 1024) { toast('Attachment is over 8 MB — not saved'); return; } it.file = { name: f.name, type: f.type }; idbPut(it.id, f).catch(function () { toast('Could not store the attachment'); }); }
  }
  function openAttach(id) {
    idbGet(id).then(function (b) { if (!b) { toast('Attachment not found on this device'); return; } if (APK) { shareFile(b, b.name || 'attachment'); return; } window.open(URL.createObjectURL(b), '_blank'); }).catch(function () { toast('Could not open the attachment'); });
  }

  /* ---------- alerts, upcoming payments, forecast ---------- */
  function alerts() {
    var out = [];
    Object.keys(BT).forEach(function (t) {
      var l = byType(t); if (l.length < 2) return; var c = l[l.length - 1], p = l[l.length - 2], T = BT[t];
      var ch = pct(c.amount, p.amount), uc = (c.usage && p.usage) ? pct(c.usage, p.usage) : null, up = billUnit(c), pp = billUnit(p), pc = (up && pp) ? pct(up, pp) : null;
      if (pc != null && pc > 5 && ch > 5) out.push({ t: t, l: 'warn', x: T.l + ': price per ' + T.u + ' rose ' + pc.toFixed(1) + '% (' + pp.toFixed(3) + ' → ' + up.toFixed(3) + '). Usage ' + (uc == null ? '' : (uc > 0 ? 'rose ' : 'fell ') + Math.abs(uc).toFixed(0) + '%') + ' — check for a tariff change.' });
      else if (uc == null && ch > 10) out.push({ t: t, l: 'warn', x: T.l + ': the last bill is ' + ch.toFixed(0) + '% higher (' + money(p.amount) + ' → ' + money(c.amount) + ').' });
      if (t === 'water' && l.length >= 4) { var avg = l.slice(-4, -1).reduce(function (a, b) { return a + (b.usage || 0); }, 0) / 3; if (avg && c.usage > avg * 1.4) out.push({ t: t, l: 'bad', x: 'Water: usage is ' + Math.round((c.usage / avg - 1) * 100) + '% above your recent average — possible leak or unusual use.' }); }
    });
    db.subs.forEach(function (x) { if (x.active !== false && x.history && x.history.length > 1) { var h = x.history, c = pct(h[h.length - 1].a, h[h.length - 2].a); if (c > 0.5 && h[h.length - 1].d >= addDays(today(), -90)) out.push({ t: 'subs', l: 'warn', x: x.name + ' went up ' + c.toFixed(0) + '% (' + money(h[h.length - 2].a) + ' → ' + money(h[h.length - 1].a) + ').' }); } });
    return out;
  }
  function alertsHtml(list) {
    return list.length ? '<div class="card" style="margin-bottom:14px;border-color:var(--warn)"><h2>⚠️ Heads up</h2>' + list.map(function (a) { return '<div style="padding:4px 0">• ' + esc(a.x) + '</div>'; }).join('') + '</div>' : '';
  }
  function upcoming() {
    var out = [];
    db.bills.forEach(function (b) { if (b.due && b.paid === false) out.push({ d: b.due, t: BT[b.type].l + (b.provider ? ' · ' + b.provider : ''), a: b.amount, href: '#/docs' }); });
    db.expenses.forEach(function (e) { if (e.due && e.paid === false) out.push({ d: e.due, t: (e.vendor || e.cat || 'Expense') + (e.method === 'dd' ? ' (direct debit)' : ''), a: num(e.amount), href: '#/docs' }); });
    db.invoices.forEach(function (i) { var st = status(i); if ((st === 'sent' || st === 'overdue') && i.due) { var c = clientOf(i.clientId); out.push({ d: i.due, t: 'Invoice ' + i.number + ' (to receive)' + (c ? ' · ' + c.name : ''), a: totals(i).gross, href: '#/invoice/' + i.id, inc: true }); } });
    db.subs.forEach(function (x) { if (x.active === false) return; var r = nextRenewal(x); if (r && r <= addDays(today(), 14)) out.push({ d: r, t: x.name + ' (subscription)', a: x.amount, href: '#/subs' }); });
    db.deadlines.forEach(function (x) { var d = nextDeadline(x); if (d && d <= addDays(today(), 30)) out.push({ d: d, t: x.name, a: x.amount || 0, href: '#/reminders' }); });
    db.items.forEach(function (x) { var e = warrantyEnd(x); if (e && e >= today() && e <= addDays(today(), 30)) out.push({ d: e, t: 'Warranty ends: ' + x.name, a: 0, href: '#/reminders' }); });
    return out.sort(function (a, b) { return a.d.localeCompare(b.d); });
  }
  function upcomingHtml() {
    var l = upcoming(); if (!l.length) return '';
    return '<div class="card" style="margin-top:14px"><h2>Upcoming & overdue</h2><table><tbody>' + l.slice(0, 8).map(function (u) {
      var late = u.d < today(); return '<tr class="click" onclick="location.hash=\'' + u.href + '\'"><td class="mut" style="width:120px">' + fdate(u.d) + '</td><td>' + esc(u.t) + '</td><td>' + (late ? '<span class="tag overdue">overdue</span>' : '') + '</td><td class="r"><b style="color:' + (u.inc ? 'var(--ok)' : 'inherit') + '">' + (u.a ? (u.inc ? '+' : '−') + money(u.a) : '') + '</b></td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  function forecastForm(t) {
    var T = BT[t], l = byType(t), last = l[l.length - 1]; if (!T.u || !last || !last.usage) { toast('Add usage to your bills first'); return; }
    var gap = l.length > 1 ? Math.round((new Date(last.date) - new Date(l[l.length - 2].date)) / 864e5) : 30;
    ask('<h2>Forecast the next ' + T.l.toLowerCase() + ' bill</h2><p class="mut">Read your meter now and compare with the reading at the start of the period.</p><div class="f">' + field(T.u + ' used so far', 'used', '', 'text', 'inputmode="decimal" required') + field('Days since the period started', 'days', '', 'number', 'min="1" required') + field('Days in a billing period', 'per', gap, 'number') + '</div><div id="fc" class="card kpi" style="margin-top:12px" hidden></div>', function (d) {
      var used = num(val(d, 'used')), days = Math.max(1, num(val(d, 'days'))), per = Math.max(days, num(val(d, 'per')) || 30);
      var proj = used / days * per, price = billUnit(last), cost = proj * price;
      toast('Estimated ' + Math.round(proj) + ' ' + T.u + ' ≈ ' + money(cost) + ' (last bill ' + money(last.amount) + ')');
    }, 'Estimate');
  }


  /* ---------- subscriptions: streaming, IPTV, apps, gym… ---------- */
  var SC = { streaming: 'Streaming (video)', iptv: 'IPTV / TV', music: 'Music / audio', software: 'Software / apps', cloud: 'Cloud / storage', gaming: 'Gaming', news: 'News / magazines', fitness: 'Gym / fitness', domain: 'Domains / hosting', vpn: 'VPN / security', donation: 'Donations / Patreon', other: 'Other' };
  var SN = { 'Netflix': 'streaming', 'Disney+': 'streaming', 'HBO Max': 'streaming', 'Prime Video / Amazon Prime': 'streaming', 'Apple TV+': 'streaming', 'SkyShowtime': 'streaming', 'Crunchyroll': 'streaming', 'YouTube Premium': 'streaming', 'DAZN': 'streaming', 'Spotify': 'music', 'Apple Music': 'music', 'Audible': 'music', 'IPTV': 'iptv', 'NOS / MEO / Vodafone TV': 'iptv', 'iCloud+': 'cloud', 'Google One': 'cloud', 'Dropbox': 'cloud', 'ChatGPT / Claude / AI': 'software', 'Microsoft 365': 'software', 'Adobe': 'software', 'Xbox Game Pass': 'gaming', 'PlayStation Plus': 'gaming', 'Nintendo Online': 'gaming', 'Gym': 'fitness', 'NordVPN / VPN': 'vpn', '1Password / Bitwarden': 'vpn', 'Domain / hosting': 'domain', 'Patreon / donations': 'donation' };
  var FORGET = [['Domain renewals', 'domain', 'yearly'], ['App Store / Google Play subscriptions', 'software', 'monthly'], ['Cloud storage (iCloud / Google One)', 'cloud', 'monthly'], ['VPN', 'vpn', 'yearly'], ['Password manager', 'vpn', 'yearly'], ['Gym / sports club', 'fitness', 'monthly'], ['Amazon Prime', 'streaming', 'yearly'], ['AI tools (ChatGPT, Claude…)', 'software', 'monthly'], ['Games (Game Pass, PS Plus…)', 'gaming', 'monthly'], ['Newspapers / magazines', 'news', 'monthly'], ['Donations / Patreon', 'donation', 'monthly'], ['Car insurance', 'other', 'yearly'], ['Annual car tax (IUC)', 'other', 'yearly'], ['Car inspection', 'other', 'yearly'], ['Health / life insurance', 'other', 'monthly'], ['Phone insurance / warranty', 'other', 'yearly']];
  var CY = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Every 3 months', yearly: 'Yearly' };
  function monthly(x) { var a = +x.amount || 0; return x.cycle === 'yearly' ? a / 12 : x.cycle === 'quarterly' ? a / 3 : x.cycle === 'weekly' ? a * 52 / 12 : a; }
  function stepDate(iso, cy) { return cy === 'weekly' ? addDays(iso, 7) : addMonths(iso, cy === 'yearly' ? 12 : cy === 'quarterly' ? 3 : 1); }
  function nextRenewal(x) { if (!x.next) return ''; var d = x.next, n = 0; while (d < today() && n++ < 600) d = stepDate(d, x.cycle); return d; }
  function share(x) { return Math.max(1, +x.people || 1); }
  var mineM = function (x) { return monthly(x) / share(x); };

  function subs() {
    var act = db.subs.filter(function (x) { return x.active !== false; }), off = db.subs.filter(function (x) { return x.active === false; });
    var m = act.reduce(function (a, x) { return a + mineM(x); }, 0), byCat = {};
    act.forEach(function (x) { byCat[x.cat] = (byCat[x.cat] || 0) + mineM(x); });
    var cats = Object.keys(byCat).sort(function (a, b) { return byCat[b] - byCat[a]; }), cmax = cats.length ? byCat[cats[0]] : 1;
    var tips = [], stream = act.filter(function (x) { return x.cat === 'streaming'; });
    if (stream.length >= 3) tips.push('You pay for ' + stream.length + ' video services (' + money(stream.reduce(function (a, x) { return a + mineM(x); }, 0)) + '/month). Rotating them month to month is a common way to save.');
    if (act.some(function (x) { return x.cat === 'iptv'; }) && stream.length) tips.push('You have IPTV and streaming at the same time — check for overlap.');
    act.forEach(function (x) { if (x.trial) tips.push(x.name + ': free trial — renews ' + fdate(nextRenewal(x)) + '. Cancel before if you do not want it.'); });
    var dueSoon = act.filter(function (x) { var r = nextRenewal(x); return r && r <= addDays(today(), 7); });
    if (dueSoon.length) tips.push('Renewing in the next 7 days: ' + dueSoon.map(function (x) { return x.name + ' (' + money(x.amount) + ')'; }).join(', ') + '.');
    view.innerHTML = '<div class="top"><h1>Subscriptions</h1><button class="btn p" id="new">+ Add subscription</button></div>' +
      (tips.length ? '<div class="card" style="margin-bottom:14px"><h2>💡 Worth a look</h2>' + tips.map(function (t) { return '<div style="padding:3px 0">• ' + esc(t) + '</div>'; }).join('') + '</div>' : '') +
      (act.length ? '<div class="grid g4"><div class="card kpi"><small>Per month</small><b>' + money(m) + '</b></div><div class="card kpi"><small>Per year</small><b>' + money(m * 12) + '</b></div><div class="card kpi"><small>Active</small><b>' + act.length + '</b></div>' + (off.length ? '<div class="card kpi ok"><small>Saved by cancelling</small><b>' + money(off.reduce(function (a, x) { return a + mineM(x); }, 0)) + '/mo</b></div>' : '') + '</div>' +
        '<div class="card" style="margin-top:14px"><h2>Where the money goes</h2>' + cats.map(function (c) { return '<div style="margin:9px 0"><div class="row" style="justify-content:space-between"><span>' + esc(SC[c] || c) + '</span><span class="mut">' + money(byCat[c]) + '/mo</span></div><div style="height:8px;border-radius:9px;background:var(--bg);overflow:hidden"><div style="height:100%;width:' + byCat[c] / cmax * 100 + '%;background:var(--acc)"></div></div></div>'; }).join('') + '</div>' +
        '<div class="card" style="margin-top:14px"><h2>Active</h2>' + subTable(act.sort(function (a, b) { return nextRenewal(a).localeCompare(nextRenewal(b)); })) + '</div>' : '<div class="card empty">Add the ones you know, then use the checklist below for the ones you may have forgotten.</div>') +
      (off.length ? '<div class="card" style="margin-top:14px"><h2>Cancelled</h2>' + subTable(off) + '</div>' : '') +
      '<div class="card" style="margin-top:14px"><h2>Did you forget any of these?</h2><div class="row">' + FORGET.map(function (f, i) { return '<button class="btn s" data-fg="' + i + '">+ ' + esc(f[0]) + '</button>'; }).join('') + '</div><p class="mut" style="font-size:12px;margin:10px 0 0">Tip: check your bank statements and the subscription lists in the App Store / Google Play — that is where forgotten ones hide.</p></div>';
    $('#new').onclick = function () { subForm(); };
    view.onclick = function (e) {
      var b = e.target.closest('[data-e]'); if (b) return subForm(db.subs.filter(function (x) { return x.id === b.dataset.e; })[0]);
      var f = e.target.closest('[data-fg]'); if (f) { var g = FORGET[+f.dataset.fg]; subForm(null, { name: g[0], cat: g[1], cycle: g[2] }); return; }
      var t = e.target.closest('[data-tg]'); if (t) { var x = db.subs.filter(function (y) { return y.id === t.dataset.tg; })[0]; x.active = x.active === false; if (x.active === false) x.cancelledOn = today(); else delete x.cancelledOn; save(); subs(); toast(x.active === false ? 'Marked as cancelled' : 'Reactivated'); }
    };
  }
  function subTable(l) {
    return '<table><thead><tr><th>Name</th><th>Category</th><th class="r">Price</th><th class="r">Per month</th><th>Next renewal</th><th></th></tr></thead><tbody>' + l.map(function (x) {
      var ch = x.history && x.history.length > 1 ? pct(x.history[x.history.length - 1].a, x.history[x.history.length - 2].a) : null;
      return '<tr><td><b>' + esc(x.name) + '</b>' + (x.trial ? ' <span class="tag draft">trial</span>' : '') + (share(x) > 1 ? ' <span class="tag">shared ÷' + share(x) + '</span>' : '') + (x.note ? '<div class="mut">' + esc(x.note) + '</div>' : '') + '</td><td class="mut">' + esc(SC[x.cat] || x.cat) + '</td><td class="r">' + money(x.amount) + '<div class="mut" style="font-size:12px">' + CY[x.cycle] + (ch ? ' · <span style="color:' + (ch > 0 ? 'var(--bad)' : 'var(--ok)') + '">' + fp(ch) + '</span>' : '') + '</div></td><td class="r">' + money(mineM(x)) + '</td><td class="mut">' + (x.active === false ? '—' : fdate(nextRenewal(x))) + '</td><td class="r"><button class="btn s" data-e="' + x.id + '">Edit</button> <button class="btn s ' + (x.active === false ? '' : 'd') + '" data-tg="' + x.id + '">' + (x.active === false ? 'Reactivate' : 'Cancel') + '</button></td></tr>';
    }).join('') + '</tbody></table>';
  }
  function subForm(x, pre) {
    x = x || Object.assign({ id: uid(), name: '', cat: 'streaming', amount: '', cycle: 'monthly', next: addDays(today(), 30), people: 1, active: true, trial: false, note: '', history: [] }, pre || {});
    var isNew = !db.subs.some(function (y) { return y.id === x.id; });
    ask('<h2>' + (isNew ? 'Add subscription' : 'Edit subscription') + '</h2>' + '<datalist id="subnames">' + Object.keys(SN).map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist><div class="f">' + privField(x) +
      field('Name *', 'name', x.name, 'text', 'list="subnames" required') + '<div><label>Category</label><select name="cat">' + Object.keys(SC).map(function (c) { return '<option value="' + c + '" ' + (c === x.cat ? 'selected' : '') + '>' + SC[c] + '</option>'; }).join('') + '</select></div>' +
      field('Price', 'amount', x.amount, 'text', 'inputmode="decimal" required') + '<div><label>Billed</label><select name="cycle">' + Object.keys(CY).map(function (c) { return '<option value="' + c + '" ' + (c === x.cycle ? 'selected' : '') + '>' + CY[c] + '</option>'; }).join('') + '</select></div>' +
      field('Next renewal date', 'next', x.next, 'date') + field('Shared between (people)', 'people', x.people, 'number', 'min="1"') +
      '<div><label>Free trial?</label><select name="trial"><option value="0">No</option><option value="1" ' + (x.trial ? 'selected' : '') + '>Yes — renews at this price</option></select></div>' + field('Note / login email', 'note', x.note) + '</div>' +
      (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete</button></p>'), function (d) {
      var n = val(d, 'name'), a = num(val(d, 'amount')); if (!n || !a) { toast('Name and price are required'); return; }
      var prev = x.history && x.history.length ? x.history[x.history.length - 1].a : null;
      x.name = n; x.cat = val(d, 'cat'); x.amount = a; x.cycle = val(d, 'cycle'); x.next = val(d, 'next') || today(); x.people = Math.max(1, parseInt(val(d, 'people'), 10) || 1); x.trial = val(d, 'trial') === '1'; x.note = val(d, 'note');
      x.history = x.history || []; if (prev !== a) x.history.push({ d: today(), a: a });
      if (isNew) db.subs.push(x); save(); subs(); toast(prev != null && prev !== a ? n + ': price changed ' + fp(pct(a, prev)) : 'Saved');
    });
    var nm = dlg.querySelector('[name=name]'); nm.addEventListener('input', function () { if (SN[nm.value]) dlg.querySelector('[name=cat]').value = SN[nm.value]; });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.subs = db.subs.filter(function (y) { return y.id !== x.id; }); save(); dlg.close('x'); subs(); };
  }


  function readFile(f) { return f.type === 'application/pdf' ? readPdf(f) : readImage(f); }
  function parseReceipt(text) {
    var r = parseBill(text), low = text.toLowerCase(), o = {};
    if (r.amount) o.amount = r.amount; if (r.date) o.date = r.date;
    var line = text.split(/\n/).map(function (l) { return l.trim(); }).filter(function (l) { return /[a-zà-ú]{3,}/i.test(l); })[0]; if (line) o.vendor = line.slice(0, 40);
    o.cat = /continente|pingo doce|lidl|aldi|minipre|mercadona|auchan|intermarch|supermerc|mercearia/.test(low) ? 'Groceries' : /galp|repsol|bp\b|prio|cepsa|combust|gas[oó]leo|gasolina/.test(low) ? 'Fuel' : /restaurante|caf[eé]|pastelaria|pizz|burger|mcdonald|starbucks|take.?away/.test(low) ? 'Food & drinks' : /farm[aá]cia|cl[ií]nica|hospital|sa[uú]de|m[eé]dic/.test(low) ? 'Health' : /leroy|ikea|aki\b|bricolage/.test(low) ? 'Home' : 'Other';
    var v = low.match(/(?:iva|vat)[^\d\n]{0,12}(6|13|23)\s*%?/) || low.match(/\b(6|13|23)\s*%/); if (v) o.vat = +v[1];
    return o;
  }

  /* ---------- income & loans ---------- */
  var IC = { monthly: 'Monthly', yearly: 'Yearly (e.g. holiday pay, bonus)', weekly: 'Weekly' };
  var incM = function (x) { var a = +x.amount || 0; return x.cycle === 'yearly' ? a / 12 : x.cycle === 'weekly' ? a * 52 / 12 : a; };
  function nextPay(x) { if (x.cycle !== 'monthly' || !x.day) return ''; var d = new Date(); var iso = function (dt) { return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0'); }; var last = function (y, m) { return new Date(y, m + 1, 0).getDate(); }; var c = new Date(d.getFullYear(), d.getMonth(), Math.min(x.day, last(d.getFullYear(), d.getMonth()))); if (iso(c) < today()) c = new Date(d.getFullYear(), d.getMonth() + 1, Math.min(x.day, last(d.getFullYear(), d.getMonth() + 1))); return iso(c); }
  function incomePage() {
    var l = db.income, m = l.filter(function (x) { return x.active !== false; }).reduce(function (a, x) { return a + incM(x); }, 0);
    view.innerHTML = '<div class="top"><h1>Income</h1><button class="btn p" id="new">+ Add income</button></div>' +
      (l.length ? '<div class="grid g4"><div class="card kpi ok"><small>Per month (average)</small><b>' + money(m) + '</b></div><div class="card kpi"><small>Per year</small><b>' + money(m * 12) + '</b></div></div><div class="card" style="margin-top:14px"><table><thead><tr><th>Source</th><th>Type</th><th class="r">Amount</th><th>Next payment</th><th></th></tr></thead><tbody>' + l.map(function (x) {
        return '<tr><td><b>' + esc(x.source) + '</b>' + (x.who ? ' <span class="tag">' + esc(x.who) + '</span>' : '') + (x.private ? ' <span class="tag">private</span>' : '') + (x.active === false ? ' <span class="tag">stopped</span>' : '') + (x.note ? '<div class="mut">' + esc(x.note) + '</div>' : '') + '</td><td class="mut">' + esc(IC[x.cycle] || x.cycle) + '</td><td class="r"><b>' + money(x.amount) + '</b></td><td class="mut">' + (x.active === false ? '—' : fdate(nextPay(x))) + '</td><td class="r"><button class="btn s" data-e="' + x.id + '">Edit</button></td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="card empty">Add your salary (net, what lands in your account) and any other income. The dashboard then shows what is left after bills, subscriptions and loans.</div>');
    $('#new').onclick = function () { incForm(); };
    view.onclick = function (e) { var b = e.target.closest('[data-e]'); if (b) incForm(db.income.filter(function (x) { return x.id === b.dataset.e; })[0]); };
  }
  function incForm(x) {
    x = x || { id: uid(), source: 'Salary', amount: '', cycle: 'monthly', day: 25, active: true, note: '' };
    var isNew = !db.income.some(function (y) { return y.id === x.id; });
    ask('<h2>' + (isNew ? 'Add income' : 'Edit income') + '</h2><div class="f">' + privField(x) + field('Source', 'source', x.source) + field('Whose? (e.g. Ana)', 'who', x.who || '') + field('Amount (net)', 'amount', x.amount, 'text', 'inputmode="decimal" required') +
      '<div><label>How often</label><select name="cycle">' + Object.keys(IC).map(function (c) { return '<option value="' + c + '" ' + (c === x.cycle ? 'selected' : '') + '>' + IC[c] + '</option>'; }).join('') + '</select></div>' + field('Day of the month it arrives', 'day', x.day || '', 'number', 'min="1" max="31"') +
      '<div><label>Status</label><select name="active"><option value="1">Active</option><option value="0" ' + (x.active === false ? 'selected' : '') + '>Stopped</option></select></div>' + field('Note', 'note', x.note) + '</div>' + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete</button></p>'), function (d) {
      var a = num(val(d, 'amount')); if (!a) { toast('Amount is required'); return; }
      x.source = val(d, 'source') || 'Income'; x.who = val(d, 'who'); x.amount = a; x.cycle = val(d, 'cycle'); x.day = Math.min(31, Math.max(0, parseInt(val(d, 'day'), 10) || 0)); x.active = val(d, 'active') !== '0'; x.note = val(d, 'note');
      if (isNew) db.income.push(x); save(); incomePage(); toast('Saved');
    });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.income = db.income.filter(function (y) { return y.id !== x.id; }); save(); dlg.close('x'); incomePage(); };
  }
  function loanInfo(L) {
    var P = +L.principal || 0, i = (+L.rate || 0) / 1200, n = +L.term || 0, pay = +L.payment || 0;
    if (!pay && n) pay = i ? P * i / (1 - Math.pow(1 + i, -n)) : P / n;
    var st = new Date((L.start || today()) + 'T12:00:00'), nw = new Date(), k = Math.max(0, (nw.getFullYear() - st.getFullYear()) * 12 + nw.getMonth() - st.getMonth() - (nw.getDate() < st.getDate() ? 1 : 0));
    var bal = P, paidInt = 0, m = 0; while (m < k && bal > 0) { var it = bal * i; paidInt += it; bal = bal + it - pay; m++; } bal = Math.max(bal, 0);
    var left = 0, intLeft = 0, b2 = bal, stuck = false; while (b2 > 0.005 && left < 1200) { var it2 = b2 * i; if (pay <= it2 && left === 0) { stuck = true; break; } intLeft += it2; b2 = b2 + it2 - pay; left++; }
    return { pay: pay, bal: bal, paidInt: paidInt, left: left, intLeft: intLeft, end: left ? addMonths(today(), left) : '', progress: P ? 1 - bal / P : 0, stuck: stuck, done: bal <= 0.005 };
  }
  function loansPage() {
    var act = db.loans.map(function (L) { return { L: L, i: loanInfo(L) }; }), tot = act.reduce(function (a, o) { return { bal: a.bal + o.i.bal, pay: a.pay + (o.i.done ? 0 : o.i.pay), int: a.int + o.i.intLeft }; }, { bal: 0, pay: 0, int: 0 });
    view.innerHTML = '<div class="top"><h1>Loans & credit</h1><button class="btn p" id="new">+ Add loan</button></div>' +
      (act.length ? '<div class="grid g4"><div class="card kpi"><small>Total still owed</small><b>' + money(tot.bal) + '</b></div><div class="card kpi"><small>Paid per month</small><b>' + money(tot.pay) + '</b></div><div class="card kpi bad"><small>Interest still to pay</small><b>' + money(tot.int) + '</b></div></div>' + act.map(function (o) {
        var L = o.L, I = o.i; return '<div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><h2 style="margin:0">' + esc(L.name) + (L.lender ? ' <span class="mut" style="font-weight:400">· ' + esc(L.lender) + '</span>' : '') + '</h2><button class="btn s" data-e="' + L.id + '">Edit</button></div>' +
          '<div style="height:10px;border-radius:9px;background:var(--bg);overflow:hidden;margin:12px 0 6px"><div style="height:100%;width:' + Math.min(100, I.progress * 100) + '%;background:var(--ok)"></div></div><div class="mut" style="font-size:12px">' + (I.progress * 100).toFixed(0) + '% repaid of ' + money(L.principal) + '</div>' +
          '<div class="grid g4" style="margin-top:12px"><div class="card kpi"><small>Still owed (estimate)</small><b>' + money(I.bal) + '</b></div><div class="card kpi"><small>Monthly payment</small><b>' + money(I.pay) + '</b></div><div class="card kpi"><small>' + (I.done ? 'Status' : 'Ends around') + '</small><b>' + (I.done ? 'Paid off 🎉' : I.stuck ? '—' : fdate(I.end)) + '</b></div><div class="card kpi"><small>Interest paid / still to pay</small><b style="font-size:17px">' + money(I.paidInt) + ' / ' + money(I.intLeft) + '</b></div></div>' +
          (I.stuck ? '<p style="color:var(--bad)">The payment does not cover the monthly interest — check the rate and payment.</p>' : '') + '</div>';
      }).join('') + '<p class="mut" style="margin-top:12px">Estimates assume a fixed rate and regular payments from the start date. For a variable-rate loan (e.g. Euribor) update the rate when it changes; your bank statement is the authority.</p>' : '<div class="card empty">Add mortgages, car loans, credit cards or personal credit to see how much is left, when it ends and how much interest you will pay.</div>');
    if (act.length) { view.insertAdjacentHTML('beforeend', payoffCard()); payoffWire(); }
    $('#new').onclick = function () { loanForm(); };
    view.onclick = function (e) { var b = e.target.closest('[data-e]'); if (b) loanForm(db.loans.filter(function (x) { return x.id === b.dataset.e; })[0]); };
  }
  function loanForm(x) {
    x = x || { id: uid(), name: '', lender: '', principal: '', rate: '', term: '', payment: '', start: today(), note: '' };
    var isNew = !db.loans.some(function (y) { return y.id === x.id; });
    ask('<h2>' + (isNew ? 'Add loan' : 'Edit loan') + '</h2><div class="f">' + field('Name * (e.g. Mortgage, Car)', 'name', x.name, 'text', 'required') + field('Lender', 'lender', x.lender) + field('Amount borrowed', 'principal', x.principal, 'text', 'inputmode="decimal" required') + field('Interest rate (% per year)', 'rate', x.rate, 'text', 'inputmode="decimal"') +
      field('Term (months)', 'term', x.term, 'number', 'min="1"') + field('Monthly payment (leave empty to calculate)', 'payment', x.payment, 'text', 'inputmode="decimal"') + field('Start date', 'start', x.start, 'date') + field('Note', 'note', x.note) + '</div>' + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete</button></p>'), function (d) {
      var P = num(val(d, 'principal')); if (!val(d, 'name') || !P) { toast('Name and amount are required'); return; }
      if (!num(val(d, 'payment')) && !num(val(d, 'term'))) { toast('Enter the monthly payment or the term in months'); return; }
      x.name = val(d, 'name'); x.lender = val(d, 'lender'); x.principal = P; x.rate = num(val(d, 'rate')); x.term = parseInt(val(d, 'term'), 10) || 0; x.payment = num(val(d, 'payment')); x.start = val(d, 'start') || today(); x.note = val(d, 'note');
      if (isNew) db.loans.push(x); save(); loansPage(); toast('Saved');
    });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.loans = db.loans.filter(function (y) { return y.id !== x.id; }); save(); dlg.close('x'); loansPage(); };
  }
  // ---- Monthly budget (envelopes): give every euro of the month a job ----
  var budMonth = null;
  function budgetPage() {
    var k = budMonth || today().slice(0, 7), P = db.settings.plan || (db.settings.plan = {}), plan = P[k] || {}, MD = {};
    var md = function (km) { return MD[km] || (MD[km] = monthData(km)); };
    var set = {}; [0, -1, -2, -3].forEach(function (m) { Object.keys(md(shiftMonth(k, m)).cats).forEach(function (c) { set[c] = 1; }); });
    Object.keys(plan).forEach(function (c) { if (c !== '__inc') set[c] = 1; });
    var cats = Object.keys(set).sort(function (a, b) { return (md(k).cats[b] ? md(k).cats[b].amt : 0) - (md(k).cats[a] ? md(k).cats[a].amt : 0) || a.localeCompare(b); });
    function carry(c) {
      if (!db.settings.rollover) return 0; var r = 0;
      for (var m = 12; m >= 1; m--) { var km = shiftMonth(k, -m), p = P[km]; if (!p || !(c in p)) continue; r += num(p[c]) - (md(km).cats[c] ? md(km).cats[c].amt : 0); if (r < 0) r = 0; }
      return r;
    }
    var inc = plan.__inc != null ? num(plan.__inc) : overviewData().inc, assigned = 0, spent = 0;
    var rows = cats.map(function (c) { var a = num(plan[c]), s = md(k).cats[c] ? md(k).cats[c].amt : 0, cr = carry(c); assigned += a; spent += s; return { c: c, a: a, s: s, cr: cr, left: a + cr - s, has: c in plan }; });
    var free = inc - assigned;
    view.innerHTML = '<div class="top"><h1>Budget</h1><div class="row"><button class="btn s" id="bpm" aria-label="Previous month">‹</button><b style="min-width:130px;text-align:center">' + esc(monthName(k)) + '</b><button class="btn s" id="bnm" aria-label="Next month">›</button></div></div>' +
      '<p class="mut" style="margin-top:-6px"><span>Give every euro of the month a job before you spend it. What you do not use can pass to next month.</span></p>' +
      '<div class="dkpi bkpi">' + kpi('<span>Income this month</span> <button class="btn s" id="binc" type="button">Change</button>', money(inc)) + kpi('Assigned', money(assigned)) + kpi('Left to assign', money(free), free < -0.005 ? 'bad' : free > 0.005 ? '' : 'ok') + kpi('Spent so far', money(spent)) + '</div>' +
      (free < -0.005 ? '<p style="color:var(--bad);margin-top:10px"><span>You assigned more than you earn this month. Take it from a category or raise the income.</span></p>' : free > 0.005 && assigned > 0 ? '<p class="mut" style="margin-top:10px"><span>Still to assign:</span> <b>' + money(free) + '</b> <span>— put it in savings or a goal.</span></p>' : '') +
      '<div class="row" style="margin:14px 0"><button class="btn s" id="bcopy" type="button">Copy last month</button><button class="btn s" id="bavg" type="button">Use the 3-month average</button><label class="row" style="gap:6px;font-size:13px"><input type="checkbox" id="broll" style="width:auto;margin:0"' + (db.settings.rollover ? ' checked' : '') + '> <span>Pass what is left to next month</span></label></div>' +
      '<div class="card"><table class="budt"><thead><tr><th>Category</th><th class="r">Budget</th><th class="r">Spent</th><th class="r">Left</th></tr></thead><tbody>' +
      (rows.length ? rows.map(function (r) {
        var tot = r.a + r.cr, pc = tot > 0 ? Math.min(100, r.s / tot * 100) : (r.s > 0 ? 100 : 0), over = r.left < -0.005;
        return '<tr><td><b>' + esc(r.c) + '</b>' + (r.cr > 0.005 ? '<div class="mut" style="font-size:12px"><span>From last month:</span> ' + money(r.cr) + '</div>' : '') + '<div class="bbar"><i style="width:' + pc + '%;background:' + (over ? 'var(--bad)' : pc > 85 ? 'var(--warn)' : 'var(--ok)') + '"></i></div></td>' +
          '<td class="r"><input class="bin" data-c="' + esc(r.c) + '" inputmode="decimal" value="' + (r.has ? r.a : '') + '" placeholder="0" aria-label="Budget for ' + esc(r.c) + '"></td><td class="r">' + money(r.s) + '</td><td class="r" style="font-weight:700;color:' + (over ? 'var(--bad)' : 'var(--ok)') + '">' + money(r.left) + '</td></tr>';
      }).join('') : '<tr><td colspan="4" class="mut">Add bills, subscriptions or purchases first — their categories appear here.</td></tr>') +
      '</tbody></table><div class="row" style="margin-top:12px"><input id="bnew" placeholder="New category" style="max-width:220px"><button class="btn s" id="badd" type="button">Add</button></div></div>';
    function setPlan(np) { P[k] = np; save(); budgetPage(); }
    $('#bpm').onclick = function () { budMonth = shiftMonth(k, -1); budgetPage(); }; $('#bnm').onclick = function () { budMonth = shiftMonth(k, 1); budgetPage(); };
    view.querySelectorAll('.bin').forEach(function (i) { i.onchange = function () { var np = Object.assign({}, plan); if (i.value.trim() === '') delete np[i.dataset.c]; else np[i.dataset.c] = round2(num(i.value)); setPlan(np); }; });
    $('#bcopy').onclick = function () { var prev = P[shiftMonth(k, -1)]; if (!prev) { toast('Last month has no budget'); return; } var np = Object.assign({}, prev); if (plan.__inc != null) np.__inc = plan.__inc; else delete np.__inc; setPlan(np); toast('Budget copied'); };
    $('#bavg').onclick = function () { var np = plan.__inc != null ? { __inc: plan.__inc } : {}; cats.forEach(function (c) { var s = 0; for (var m = 1; m <= 3; m++) { var d = monthData(shiftMonth(k, -m), true).cats[c]; s += d ? d.amt : 0; } if (s > 0) np[c] = Math.ceil(s / 3); }); setPlan(np); toast('Filled with your average'); };
    $('#broll').onchange = function () { db.settings.rollover = this.checked; save(); budgetPage(); };
    $('#binc').onclick = function () { ask('<h2>Income this month</h2><p class="mut">By default it is the sum of your active income. Change it for this month only, or leave it empty to go back.</p><div class="f">' + field('Amount', 'inc', plan.__inc != null ? plan.__inc : '', 'text', 'inputmode="decimal"') + '</div>', function (d) { var np = Object.assign({}, plan), v = val(d, 'inc'); if (v === '') delete np.__inc; else np.__inc = round2(num(v)); setPlan(np); }); };
    $('#badd').onclick = function () { var c = $('#bnew').value.trim(); if (!c) return; var np = Object.assign({}, plan); np[c] = np[c] || 0; setPlan(np); };
  }

  // ---- Paying off loans faster: snowball vs avalanche ----
  function payoffSim(loans, extra, order) {
    var L = loans.map(function (o) { return { n: o.n, b: o.b, r: o.r / 1200, p: o.p, end: 0 }; }), m = 0, intr = 0;
    while (L.some(function (x) { return x.b > 0.005; }) && m < 1200) {
      m++; var pool = extra;
      L.forEach(function (x) { if (x.b <= 0.005) { pool += x.p; return; } var it = x.b * x.r; intr += it; x.b += it; var pay = Math.min(x.p, x.b); x.b -= pay; pool += x.p - pay; });
      var live = L.filter(function (x) { return x.b > 0.005; });
      live.sort(order === 'snow' ? function (a, b) { return a.b - b.b; } : order === 'aval' ? function (a, b) { return b.r - a.r || a.b - b.b; } : function () { return 0; });
      if (order) live.forEach(function (x) { if (pool <= 0) return; var pay = Math.min(pool, x.b); x.b -= pay; pool -= pay; });
      L.forEach(function (x) { if (x.b <= 0.005 && !x.end) x.end = m; });
    }
    return { months: m, interest: intr, order: L.slice().sort(function (a, b) { return a.end - b.end; }) };
  }
  function payoffCard() {
    var act = db.loans.map(function (L) { var i = loanInfo(L); return { n: L.name || 'Loan', b: i.bal, r: +L.rate || 0, p: i.pay, done: i.done || i.stuck }; }).filter(function (o) { return !o.done && o.b > 0; });
    if (!act.length) return '';
    var ex = db.settings.extraPay || '';
    return '<div class="card" style="margin-top:14px" id="payoff"><h2>Pay off faster</h2><p class="mut" style="margin-top:-6px"><span>Put a little extra each month towards your loans. When one ends, its payment goes to the next.</span></p>' +
      '<div class="row"><input id="xtra" inputmode="decimal" value="' + esc(ex) + '" placeholder="Extra per month (€)" style="max-width:200px" aria-label="Extra per month"><button class="btn p" id="xgo" type="button">Calculate</button></div><div id="xres"></div></div>';
  }
  function payoffWire() {
    var b = $('#xgo'); if (!b) return;
    function run() {
      var extra = num($('#xtra').value); db.settings.extraPay = extra || ''; save();
      var loans = db.loans.map(function (L) { var i = loanInfo(L); return { n: L.name || 'Loan', b: i.bal, r: +L.rate || 0, p: i.pay, d: i.done || i.stuck }; }).filter(function (o) { return !o.d && o.b > 0; });
      var base = payoffSim(loans, 0, null), sn = payoffSim(loans, extra, 'snow'), av = payoffSim(loans, extra, 'aval');
      var col = function (t, s, sub, best) { return '<div class="card kpi' + (best ? ' ok' : '') + '"><small>' + t + '</small><b>' + fdate(addMonths(today(), s.months)) + '</b><div class="mut" style="font-size:13px;margin-top:4px"><span>Interest:</span> ' + money(s.interest) + '</div>' + (sub ? '<div style="font-size:13px;margin-top:2px;color:var(--ok)"><span>You save</span> ' + money(base.interest - s.interest) + ' · ' + (base.months - s.months) + ' <span>months sooner</span></div>' : '') + '</div>'; };
      var best = av.interest <= sn.interest ? av : sn, same = Math.abs(av.interest - sn.interest) < 1;
      $('#xres').innerHTML = '<div class="grid g3" style="margin-top:12px">' + col('Without extra', base) + col('Snowball (smallest first)', sn, extra > 0, extra > 0 && !same && best === sn) + col('Avalanche (highest rate first)', av, extra > 0, extra > 0 && !same && best === av) + '</div>' +
        (extra > 0 && Math.abs(av.interest - sn.interest) < 1 ? '<p style="margin-top:10px"><span>Here both methods give the same result. Order:</span> ' + best.order.map(function (x) { return esc(x.n); }).join(' → ') + '</p>' : extra > 0 ? '<p style="margin-top:10px"><b>' + (best === av ? 'Avalanche' : 'Snowball') + '</b> <span>saves the most. Order:</span> ' + best.order.map(function (x) { return esc(x.n); }).join(' → ') + '</p><p class="mut" style="font-size:13px"><span>The snowball pays less interest only when balances are close; many people still prefer it because the first loan ends sooner.</span></p>' : '<p class="mut" style="margin-top:10px">Enter an extra amount to compare the two methods.</p>');
    }
    b.onclick = run; $('#xtra').onkeydown = function (e) { if (e.key === 'Enter') run(); }; if (db.settings.extraPay) run();
  }
  // ---- Where the money went: income on the left, groups of spending and what is left on the right ----
  function monthIncome(k) {
    var P = (db.settings.plan || {})[k]; if (P && P.__inc != null) return num(P.__inc);
    var o = overviewData(); return o.inc + db.invoices.filter(function (x) { return x.status === 'paid' && (x.paidOn || x.issue || '').slice(0, 7) === k; }).reduce(function (a, x) { return a + totals(x).net; }, 0);
  }
  function flowCard(k, cur, grpT) {
    var inc = monthIncome(k); if (!(inc > 0) || !(cur.total > 0)) return '';
    var G = [['bill', 'Home bills', 'var(--c2)'], ['sub', 'Subscriptions', 'var(--c3)'], ['loan', 'Loans', 'var(--c1)'], ['buy', 'Purchases', 'var(--c4)']].filter(function (g) { return grpT[g[0]] > 0; }).map(function (g) { return { l: g[1], v: grpT[g[0]], c: g[2] }; });
    var left = inc - cur.total; if (left > 0.5) G.push({ l: 'Left over', v: left, c: 'var(--ok)', ok: true });
    var tot = Math.max(inc, cur.total), W = 640, H = 300, pad = 10, gap = 10, x0 = 175, x1 = 420, bw = 14, avail = H - gap * (G.length - 1);
    var lh = avail * inc / tot, y = 0, svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="flow" role="img" aria-label="Where the money went">';
    svg += '<rect x="' + (x0 - bw) + '" y="0" width="' + bw + '" height="' + lh + '" rx="4" fill="var(--acc)"/><text x="' + (x0 - bw - 10) + '" y="' + (lh / 2 - 6) + '" text-anchor="end" class="fl">Income</text><text x="' + (x0 - bw - 10) + '" y="' + (lh / 2 + 16) + '" text-anchor="end" class="fv">' + esc(money(inc)) + '</text>';
    var ly = 0;
    G.forEach(function (g) {
      var h = avail * g.v / tot, sh = Math.min(h, Math.max(0, lh - ly));
      if (sh > 0.5) svg += '<path d="M' + x0 + ' ' + ly + ' C' + (x0 + x1) / 2 + ' ' + ly + ' ' + (x0 + x1) / 2 + ' ' + y + ' ' + x1 + ' ' + y + ' L' + x1 + ' ' + (y + sh) + ' C' + (x0 + x1) / 2 + ' ' + (y + sh) + ' ' + (x0 + x1) / 2 + ' ' + (ly + sh) + ' ' + x0 + ' ' + (ly + sh) + 'Z" fill="' + g.c + '" opacity=".28"/>';
      ly += sh;
      svg += '<rect x="' + x1 + '" y="' + y + '" width="' + bw + '" height="' + Math.max(2, h) + '" rx="4" fill="' + g.c + '"/>';
      g.cy = y + h / 2; y += h + gap;
    });
    var lastY = -1e9; G.forEach(function (g) { var ty = Math.max(g.cy, lastY + 52, 22); lastY = ty; g.ty = ty; });
    var over = lastY + 24 - H; if (over > 0) { var top = 12; G.slice().reverse().forEach(function (g, i, arr) { var lim = H - 26 - i * 52; if (g.ty > lim) g.ty = lim; }); }
    G.forEach(function (g) { svg += '<text x="' + (x1 + bw + 10) + '" y="' + (g.ty - 2) + '" class="fl">' + esc(g.l) + '</text><text x="' + (x1 + bw + 10) + '" y="' + (g.ty + 21) + '" class="fv">' + esc(money(g.v)) + ' · ' + Math.round(g.v / inc * 100) + '%</text>'; });
    svg += '</svg>';
    return '<div class="card" style="margin-top:14px"><h2>Where the money went</h2>' + svg + (left < -0.5 ? '<p style="color:var(--bad);margin:8px 0 0"><span>You spent more than came in this month:</span> ' + money(-left) + '</p>' : '') + '</div>';
  }

  // ---- Year in review ----
  var revYear = null;
  function yearPage() {
    var y = revYear || new Date().getFullYear(), nowK = today().slice(0, 7), months = [];
    for (var m = 1; m <= 12; m++) { var k = y + '-' + String(m).padStart(2, '0'); if (k > nowK) break; var d = monthData(k); months.push({ k: k, inc: monthIncome(k), out: d.total, d: d }); }
    var inc = months.reduce(function (a, x) { return a + x.inc; }, 0), out = months.reduce(function (a, x) { return a + x.out; }, 0), kept = inc - out;
    var cats = {}; months.forEach(function (x) { Object.keys(x.d.cats).forEach(function (c) { cats[c] = (cats[c] || 0) + x.d.cats[c].amt; }); });
    var topC = Object.keys(cats).map(function (c) { return { c: c, v: cats[c] }; }).sort(function (a, b) { return b.v - a.v; }).slice(0, 6);
    var shops = {}; db.expenses.forEach(function (e) { if ((e.date || '').slice(0, 4) == y && e.vendor) { var n = e.vendor.trim(); shops[n] = (shops[n] || 0) + num(e.amount); } });
    var topS = Object.keys(shops).map(function (n) { return { n: n, v: shops[n] }; }).sort(function (a, b) { return b.v - a.v; }).slice(0, 5);
    var once = db.expenses.filter(function (e) { return e.once && (e.date || '').slice(0, 4) == y; }).sort(function (a, b) { return num(b.amount) - num(a.amount); });
    var worst = months.slice().sort(function (a, b) { return b.out - a.out; })[0], best = months.slice().sort(function (a, b) { return (b.inc - b.out) - (a.inc - a.out); })[0];
    var subsY = db.subs.filter(function (x) { return x.active !== false; }).reduce(function (a, x) { return a + mineM(x) * 12; }, 0), max = Math.max.apply(null, months.map(function (x) { return Math.max(x.inc, x.out); }).concat([1]));
    view.innerHTML = '<div class="top"><h1><span>Year in review</span> ' + y + '</h1><div class="row"><button class="btn s" id="yp" aria-label="Previous year">‹</button><button class="btn s" id="yn" aria-label="Next year">›</button></div></div>' +
      (!months.length || out <= 0 ? '<div class="card empty">Nothing recorded in ' + y + ' yet.</div>' :
      '<div class="dkpi bkpi">' + kpi('Came in', money(inc)) + kpi('Went out', money(out)) + kpi('You kept', money(kept), kept >= 0 ? 'ok' : 'bad') + kpi('Saving rate', inc > 0 ? Math.round(kept / inc * 100) + '%' : '—') + '</div>' +
      '<div class="card" style="margin-top:14px"><h2>Month by month</h2><div class="bar" style="height:150px">' + months.map(function (x) { return '<div title="' + esc(monthName(x.k)) + '"><span class="bars"><i style="height:' + (x.inc / max * 100) + '%;background:var(--c4)"></i><i style="height:' + (x.out / max * 100) + '%;background:var(--c2)"></i></span><span>' + esc(monthName(x.k).slice(0, 3)) + '</span></div>'; }).join('') + '</div>' +
      '<p class="mut" style="font-size:13px;margin-top:8px"><span>Most expensive month:</span> <b>' + esc(monthName(worst.k)) + '</b> (' + money(worst.out) + ') · <span>Best month for saving:</span> <b>' + esc(monthName(best.k)) + '</b> (' + money(best.inc - best.out) + ')</p></div>' +
      '<div class="grid g2" style="margin-top:14px"><div class="card"><h2>Where most of it went</h2><table><tbody>' + topC.map(function (x) { return '<tr><td>' + esc(x.c) + '</td><td class="r">' + money(x.v) + '</td><td class="r mut">' + Math.round(x.v / out * 100) + '%</td></tr>'; }).join('') + '</tbody></table></div>' +
      '<div class="card"><h2>Shops where you spent the most</h2>' + (topS.length ? '<table><tbody>' + topS.map(function (x) { return '<tr><td>' + esc(x.n) + '</td><td class="r">' + money(x.v) + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="mut">Add purchases to see this.</p>') + '</div></div>' +
      '<div class="grid g2" style="margin-top:14px"><div class="card"><h2>Subscriptions per year</h2><div style="font:600 28px var(--fd)">' + money(subsY) + '</div><p class="mut">' + money(subsY / 12) + ' <span>per month, at today\'s prices</span></p></div>' +
      '<div class="card"><h2>One-off purchases</h2>' + (once.length ? '<table><tbody>' + once.slice(0, 6).map(function (e) { return '<tr><td>' + esc(e.vendor) + ' <span class="mut">' + fdate(e.date) + '</span></td><td class="r">' + money(num(e.amount)) + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="mut">Mark a purchase as one-off (a TV, a trip) so it does not spoil your averages.</p>') + '</div></div>');
    $('#yp').onclick = function () { revYear = y - 1; yearPage(); }; $('#yn').onclick = function () { revYear = y + 1; yearPage(); };
  }

  function overviewHtml() {
    if (!db.income.length && !db.loans.length) return '';
    var inc = db.income.filter(function (x) { return x.active !== false; }).reduce(function (a, x) { return a + incM(x); }, 0), ppl = Math.max(1, +db.settings.people || 1);
    var bl = Object.keys(BT).reduce(function (a, t) { var l = byType(t); return a + (l.length ? annual(l).cost / 12 / ppl : 0); }, 0);
    var sb = db.subs.filter(function (x) { return x.active !== false; }).reduce(function (a, x) { return a + mineM(x); }, 0);
    var ln = db.loans.reduce(function (a, L) { var i = loanInfo(L); return a + (i.done ? 0 : i.pay); }, 0);
    var since = addDays(today(), -90), ex = db.expenses.filter(function (e) { return (e.date || '') >= since && !e.once; }).reduce(function (a, e) { return a + num(e.amount); }, 0) / 3;
    var left = inc - bl - sb - ln - ex, row = function (n, v, c) { return '<tr><td>' + n + '</td><td class="r" style="color:' + (c || 'inherit') + '">' + money(v) + '</td></tr>'; };
    return '<div class="card" style="margin-bottom:14px"><h2>Your month at a glance</h2><table><tbody>' + row('Income', inc, 'var(--ok)') + row('Household bills (your share)', -bl) + row('Subscriptions', -sb) + row('Loan payments', -ln) + row('Other expenses (avg of last 3 months)', -ex) +
      '<tr style="background:var(--bg)"><td><b>Left over</b></td><td class="r"><b style="color:' + (left < 0 ? 'var(--bad)' : 'var(--ok)') + '">' + money(left) + '</b></td></tr></tbody></table><p class="mut" style="font-size:12px;margin:8px 0 0">Averages from the bills and expenses you registered. <a href="#/income">Income</a> · <a href="#/loans">Loans</a></p></div>';
  }


  /* ---------- security (PIN), automatic backup, notifications ---------- */
  var PINKEY = 'ledgerly.pin', LANGKEY = 'ledgerly.lang';
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { } }
  function hashPin(pin, salt) {
    var str = salt + ':' + pin;
    if (window.crypto && crypto.subtle) return crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return x.toString(16).padStart(2, '0'); }).join(''); });
    var h = 5381; for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return Promise.resolve('x' + (h >>> 0).toString(16));
  }
  var lockEl, idleT;
  function pinData() { try { return JSON.parse(lsGet(PINKEY)); } catch (e) { return null; } }
  function lock() {
    var pd = pinData(); if (!pd || lockEl) return;
    lockEl = document.createElement('div'); lockEl.className = 'lock';
    lockEl.innerHTML = '<form><div class="logo"><span>L</span>edgerly</div><p class="mut">Enter your PIN</p><input type="password" inputmode="numeric" autocomplete="off" maxlength="8" aria-label="PIN" autofocus><p class="err" role="alert"></p><button class="btn p" style="width:100%">Unlock</button></form>';
    document.body.appendChild(lockEl); document.body.style.overflow = 'hidden';
    var inp = lockEl.querySelector('input'); inp.focus();
    lockEl.querySelector('form').onsubmit = function (e) {
      e.preventDefault(); hashPin(inp.value, pd.salt).then(function (h) {
        if (h === pd.hash) { lockEl.remove(); lockEl = null; document.body.style.overflow = ''; armIdle(); }
        else { lockEl.querySelector('.err').textContent = 'Wrong PIN'; inp.value = ''; inp.focus(); }
      });
    };
  }
  function armIdle() {
    clearTimeout(idleT); if (!pinData()) return; idleT = setTimeout(lock, 5 * 60 * 1000);
  }
  ['pointerdown', 'keydown', 'scroll'].forEach(function (ev) { window.addEventListener(ev, function () { if (!lockEl) armIdle(); }, { passive: true }); });
  document.addEventListener('visibilitychange', function () { if (document.hidden && pinData() && !lockEl && Date.now()) { /* lock when you come back after 1 min away */ lock.hiddenAt = Date.now(); } else if (!document.hidden && lock.hiddenAt && Date.now() - lock.hiddenAt > 60000) { lock(); lock.hiddenAt = 0; } });

  // automatic backup into a folder you choose (Chrome/Edge). Point it at a Drive/Dropbox/OneDrive folder to get sync-like behaviour.
  var dirH = null, bkT, bkState = 'off';
  function fsOk() { return typeof window.showDirectoryPicker === 'function'; }
  function bkPerm(h, ask) { return h.queryPermission({ mode: 'readwrite' }).then(function (p) { return p === 'granted' ? p : (ask ? h.requestPermission({ mode: 'readwrite' }) : p); }); }
  function bkWrite() {
    if (!dirH) return Promise.resolve(); return bkPerm(dirH, false).then(function (p) {
      if (p !== 'granted') { bkState = 'needs-permission'; return; }
      return dirH.getFileHandle('ledgerly-backup.json', { create: true }).then(function (fh) { return fh.createWritable(); }).then(function (w) { return w.write(JSON.stringify(db, null, 2)).then(function () { return w.close(); }); }).then(function () { bkState = 'on'; db.settings.lastExport = today(); try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { } });
    }).catch(function () { bkState = 'error'; });
  }
  window.__afterSave = function () { if (!dirH) return; clearTimeout(bkT); bkT = setTimeout(bkWrite, 2500); };
  if (fsOk()) idbGet('__dir').then(function (h) { if (h) { dirH = h; bkPerm(h, false).then(function (p) { bkState = p === 'granted' ? 'on' : 'needs-permission'; }); } }).catch(function () { });


  /* ---------- themes: gallery, custom colours, light/dark, little decorations ---------- */
  var THEMES = [
    { id: 'onyx', n: 'Onyx', e: '🖤', dark: true, l: { bg: '#0a0a0a', card: '#131313', text: '#ece6da', acc: '#c9a96a', h1: '#0d0d0d', h2: '#2b2b2b' } },
    { id: 'caramel', n: 'Caramel', e: '🍯', l: { bg: '#f7f0e6', card: '#fffaf4', text: '#3a2a1d', acc: '#a65f1e', h1: '#4a2f1c', h2: '#9c5f2a' }, d: { bg: '#1d1510', card: '#271d16', text: '#f3e8da', acc: '#e3a566', h1: '#2e1d11', h2: '#7a4a22' } },
    { id: 'forest', n: 'Forest', e: '🌲', l: { bg: '#f3f5f1', card: '#ffffff', text: '#15201b', acc: '#0f6b55', h1: '#0b3b31', h2: '#136b56' }, d: { bg: '#0e1411', card: '#16201b', text: '#e8efe9', acc: '#4fd1a5', h1: '#0a2a23', h2: '#14594a' } },
    { id: 'christmas', n: 'Christmas', e: '🎄', deco: ['❄️', '❄️', '✨', '🎄'], mode: 'fall', l: { bg: '#fbf4ee', card: '#fffdfb', text: '#2f1a1a', acc: '#b3202a', h1: '#5c0f16', h2: '#1f6b3a' }, d: { bg: '#15100f', card: '#211a19', text: '#f6ebe6', acc: '#ff6b73', h1: '#3b0a10', h2: '#124a2a' } },
    { id: 'halloween', n: 'Halloween', e: '🎃', deco: ['🎃', '🦇', '👻'], mode: 'rise', l: { bg: '#f8f1ea', card: '#fffaf5', text: '#2a1a2e', acc: '#c2530a', h1: '#2a1a3a', h2: '#c2530a' }, d: { bg: '#130e18', card: '#1d1626', text: '#f1e6f5', acc: '#ff8a3d', h1: '#1d1030', h2: '#8a3a08' } },
    { id: 'ocean', n: 'Ocean', e: '🌊', deco: ['🫧', '🫧', '🐠'], mode: 'rise', l: { bg: '#eef5f8', card: '#ffffff', text: '#10252e', acc: '#0b6e8a', h1: '#0b3c5d', h2: '#2a8fb0' }, d: { bg: '#0a1419', card: '#111f26', text: '#e4f1f6', acc: '#5cc8e6', h1: '#08283d', h2: '#17627f' } },
    { id: 'lavender', n: 'Lavender', e: '💜', l: { bg: '#f4f0fa', card: '#ffffff', text: '#251a3a', acc: '#6b46c1', h1: '#3b2a6b', h2: '#8b6bd6' }, d: { bg: '#130f1d', card: '#1c1630', text: '#eee8fa', acc: '#b79cff', h1: '#2a1f55', h2: '#5a3fb0' } },
    { id: 'sakura', n: 'Sakura', e: '🌸', deco: ['🌸', '🌸', '🌷'], mode: 'fall', l: { bg: '#fdf1f4', card: '#fffafb', text: '#3a1a26', acc: '#c2456b', h1: '#7a2a45', h2: '#e07a9a' }, d: { bg: '#1a0f13', card: '#25161b', text: '#f8e8ee', acc: '#ff8fb0', h1: '#4a1a2c', h2: '#a8456a' } },
    { id: 'toys', n: 'Cartoon', e: '🧸', style: 'chunky', deco: ['🐻', '🐼', '🦊', '🐰', '🐸', '🐱'], mode: 'rise', l: { bg: '#fff3c4', card: '#ffffff', text: '#2b2250', acc: '#e0386f', h1: '#5b4bd6', h2: '#ff7ab6' }, d: { bg: '#1b1636', card: '#262050', text: '#fff1c9', acc: '#ff7ab6', h1: '#3a2f90', h2: '#c2408a' } },
    { id: 'neotokyo', n: 'Neon Tokyo', e: '🌃', deco: ['🌸', '✨', '🏮'], mode: 'fall', dark: true, l: { bg: '#0c0a1c', card: '#151230', text: '#f1ecff', acc: '#ff4fa3', h1: '#2a0e5a', h2: '#00b8e6' } },
{ id: 'kawaii', n: 'Kawaii', e: '🍡', deco: ['🍡', '🌸', '⭐', '🐰', '☁️', '🍓'], mode: 'rise', style: 'chunky', l: { bg: '#fff1f8', card: '#fffafd', text: '#4a2a48', acc: '#d63f8a', h1: '#ff8ac2', h2: '#a78bfa' } },
{ id: 'shonen', n: 'Shōnen sunset', e: '🔥', deco: ['⚡', '🔥', '💥'], mode: 'rise', style: 'chunky', l: { bg: '#fff4e6', card: '#fffdf9', text: '#1f1a2e', acc: '#d9480f', h1: '#1c2a6b', h2: '#ff7a1a' } },
{ id: 'spirit', n: 'Spirit forest', e: '🍃', deco: ['🍃', '🌿', '✨', '🌱'], mode: 'fall', l: { bg: '#eef4e6', card: '#fbfdf7', text: '#22301f', acc: '#4a7c3a', h1: '#2d5a3d', h2: '#8fc07a' } },
{ id: 'ramen', n: 'Ramen night', e: '🍜', deco: ['🍜', '🥢', '🏮', '🍥'], mode: 'rise', dark: true, l: { bg: '#1a0f0c', card: '#26160f', text: '#fbeee0', acc: '#ff6a3d', h1: '#5a1409', h2: '#d9531e' } },
{ id: 'sky', n: 'Sky', e: '☁️', deco: ['☁️', '☁️', '🕊️'], mode: 'rise', l: { bg: '#eaf4ff', card: '#ffffff', text: '#14304d', acc: '#2f7de1', h1: '#2f6fd6', h2: '#7ec8ff' } },
{ id: 'retro', n: 'Retro arcade', e: '🕹️', deco: ['👾', '🕹️', '⭐'], mode: 'twinkle', style: 'chunky', dark: true, l: { bg: '#120a22', card: '#1c1236', text: '#e8ffe8', acc: '#39ff88', h1: '#3b0f6b', h2: '#ff2d95' } },
{ id: 'azulejo', n: 'Azulejo', e: '🔷', l: { bg: '#f4f7fb', card: '#ffffff', text: '#0f2a5a', acc: '#1d4fa8', h1: '#123a85', h2: '#4f86d6' } },
{ id: 'portugal', n: 'Portugal', e: '⚽', deco: ['⚽', '🏆'], mode: 'rise', l: { bg: '#f8f3ec', card: '#fffdf9', text: '#2a1a1a', acc: '#b3121f', h1: '#0b6b3a', h2: '#c4161c' } },
{ id: 'valentine', n: 'Valentine', e: '💘', deco: ['💘', '💗', '🌹'], mode: 'rise', l: { bg: '#fff0f2', card: '#fffafb', text: '#3d1020', acc: '#d0204f', h1: '#8c1236', h2: '#ff6b8b' } },
{ id: 'autumn', n: 'Autumn', e: '🍂', deco: ['🍂', '🍁', '🍂'], mode: 'fall', l: { bg: '#f8efe2', card: '#fffaf2', text: '#33200f', acc: '#b5461a', h1: '#6b2c0f', h2: '#d98b2b' } },
{ id: 'summer', n: 'Summer', e: '🏖️', deco: ['☀️', '🌴', '🍉'], mode: 'rise', l: { bg: '#fff8e5', card: '#fffdf5', text: '#17323a', acc: '#0a8f8f', h1: '#ff9d2e', h2: '#17a6a6' } },
{ id: 'space', n: 'Space', e: '🚀', deco: ['✨', '🪐', '🚀', '⭐'], mode: 'twinkle', dark: true, l: { bg: '#070816', card: '#0f1128', text: '#e6e9ff', acc: '#a78bfa', h1: '#1a1050', h2: '#5b2ea6' } },
{ id: 'matcha', n: 'Matcha', e: '🍵', deco: ['🍵', '🍃'], mode: 'fall', l: { bg: '#f1f4e6', card: '#fbfcf5', text: '#26301a', acc: '#5d7a2a', h1: '#3f5a1c', h2: '#9bb560' } },
{ id: 'coffee', n: 'Coffee', e: '☕', deco: ['☕', '🫘'], mode: 'rise', l: { bg: '#efe6dc', card: '#faf5ee', text: '#2d1e14', acc: '#6f4a2d', h1: '#3a2415', h2: '#7a5233' } },
{ id: 'newyear', n: 'New Year', e: '🎆', deco: ['🎆', '✨', '🥂', '🎉'], mode: 'rise', dark: true, l: { bg: '#0e0d14', card: '#17151f', text: '#f7efd9', acc: '#f2c14e', h1: '#1a1630', h2: '#7a5c10' } },
    { id: 'midnight', n: 'Midnight', e: '🌙', deco: ['✨', '⭐'], mode: 'twinkle', dark: true, l: { bg: '#0f1220', card: '#171b30', text: '#e9ecfa', acc: '#8fa8ff', h1: '#1b2150', h2: '#3b4bb0' }, d: { bg: '#0f1220', card: '#171b30', text: '#e9ecfa', acc: '#8fa8ff', h1: '#1b2150', h2: '#3b4bb0' } }
  ];
  var hx = function (h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
  var toHex = function (r) { return '#' + r.map(function (v) { return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'); }).join(''); };
  var mixc = function (a, b, t) { var x = hx(a), y = hx(b); return toHex([0, 1, 2].map(function (i) { return x[i] * (1 - t) + y[i] * t; })); };
  var lumc = function (h) { var c = hx(h).map(function (v) { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  function buildVars(q, dark) {
    var o = { '--bg': q.bg, '--card': q.card, '--text': q.text, '--acc': q.acc, '--mut': mixc(q.text, q.bg, .45), '--line': mixc(q.bg, q.text, .14), '--acc2': mixc(q.card, q.acc, dark ? .24 : .14), '--onacc': lumc(q.acc) > .42 ? '#241506' : '#ffffff', '--hero1': q.h1, '--hero2': q.h2, '--heroink': lumc(q.h1) > .5 ? '#2a2118' : '#fff7ea', 'color-scheme': dark ? 'dark' : 'light' };
    if (dark) { o['--ok'] = '#8fd19e'; o['--okb'] = '#1d3524'; o['--warn'] = '#ffb067'; o['--warnb'] = '#3a2612'; o['--bad'] = '#ff8a7a'; o['--badb'] = '#3b1a1d'; o['--c1'] = '#6f8cf0'; o['--c2'] = '#d9a443'; o['--c3'] = '#b86ad6'; o['--c4'] = '#2fa87c'; }
    else { o['--ok'] = '#2f7d4f'; o['--okb'] = '#e4f2e8'; o['--warn'] = '#a85a05'; o['--warnb'] = '#fff1e0'; o['--bad'] = '#b3372b'; o['--badb'] = '#fbe5e0'; o['--c1'] = '#3556c9'; o['--c2'] = '#b87400'; o['--c3'] = '#9333b8'; o['--c4'] = '#0f8a63'; }
    return o;
  }
  function deriveDark(l) { return { bg: mixc('#101010', l.acc, .1), card: mixc('#171717', l.acc, .14), text: '#f2eadf', acc: mixc(l.acc, '#ffffff', .4), h1: mixc(l.h1, '#000000', .35), h2: mixc(l.h2, '#000000', .25) }; }
  var GROUPS = [['Premium', ['onyx']], ['Everyday', ['caramel', 'forest', 'ocean', 'lavender', 'matcha', 'coffee', 'azulejo', 'sky']], ['Anime-inspired', ['neotokyo', 'kawaii', 'shonen', 'spirit', 'ramen', 'retro']], ['Seasons & occasions', ['christmas', 'halloween', 'sakura', 'valentine', 'autumn', 'summer', 'newyear', 'portugal']], ['Fun & night', ['toys', 'midnight', 'space']]];
  function customTheme() {
    var c = Object.assign({ acc: '#a65f1e', bg: '#f7f0e6', h1: '#4a2f1c', h2: '#9c5f2a' }, db.settings.custom || {});
    var l = { bg: c.bg, card: mixc(c.bg, '#ffffff', .7), text: mixc('#1c1510', c.acc, .12), acc: c.acc, h1: c.h1, h2: c.h2 };
    var d = { bg: mixc('#101010', c.acc, .1), card: mixc('#171717', c.acc, .14), text: '#f2eadf', acc: mixc(c.acc, '#ffffff', .4), h1: mixc(c.h1, '#000000', .35), h2: mixc(c.h2, '#000000', .25) };
    return { id: 'custom', n: 'Custom', e: '🎨', l: l, d: d };
  }
  function curTheme() { var id = db.settings.theme || 'onyx'; if (id === 'custom') return customTheme(); return THEMES.filter(function (t) { return t.id === id; })[0] || THEMES[0]; }
  function applyTheme() {
    var T = curTheme(), sch = db.settings.scheme || 'auto'; if (T.dark) sch = 'dark'; if (!T.d) T.d = deriveDark(T.l);
    var css = function (o) { return Object.keys(o).map(function (k) { return k + ':' + o[k]; }).join(';'); }, L = css(buildVars(T.l, false)), D = css(buildVars(T.d, true)), out;
    out = sch === 'light' ? 'html[data-t]{' + L + '}' : sch === 'dark' ? 'html[data-t]{' + D + '}' : 'html[data-t]{' + L + '}@media (prefers-color-scheme:dark){html[data-t]{' + D + '}}';
    var st = document.getElementById('thm'); if (!st) { st = document.createElement('style'); st.id = 'thm'; document.head.appendChild(st); } st.textContent = out;
    var h = document.documentElement; h.setAttribute('data-t', T.id); h.dataset.theme = T.id; if (T.style) h.dataset.style = T.style; else delete h.dataset.style;
    var m = document.querySelector('meta[name=theme-color]'); if (m) m.content = T.l.acc;
    drawDeco(T);
  }
  function drawDeco(T) {
    var old = document.getElementById('deco'); if (old) old.remove();
    if (!T.deco || db.settings.deco === false || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    var n = innerWidth < 700 ? 9 : 16, box = document.createElement('div'); box.id = 'deco'; box.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < n; i++) { var e = document.createElement('span'); e.textContent = T.deco[i % T.deco.length]; var dur = 10 + Math.random() * 14; e.style.cssText = 'left:' + Math.random() * 98 + '%;font-size:' + (14 + Math.random() * 14) + 'px;animation:d' + T.mode + ' ' + dur + 's linear ' + (-Math.random() * dur) + 's infinite'; box.appendChild(e); }
    document.body.appendChild(box);
  }
  function themePickerHtml() {
    var cur = db.settings.theme || 'onyx', c = Object.assign({ acc: '#a65f1e', bg: '#f7f0e6', h1: '#4a2f1c', h2: '#9c5f2a' }, db.settings.custom || {}), all = THEMES.concat([customTheme()]);
    var byId = {}; all.forEach(function (t) { byId[t.id] = t; }); return GROUPS.map(function (g) { return '<p class="tg">' + g[0] + '</p><div class="tiles">' + g[1].map(function (id) { return byId[id]; }).filter(Boolean).map(function (t) { return '<button type="button" class="tile' + (cur === t.id ? ' on' : '') + '" data-th="' + t.id + '"><span class="sw" style="background:linear-gradient(135deg,' + t.l.h1 + ',' + t.l.h2 + ')"><i style="background:' + t.l.acc + '"></i><i style="background:' + t.l.bg + '"></i></span><b>' + t.e + ' ' + t.n + '</b></button>'; }).join('') + '</div>'; }).join('') + '<p class="tg">Your own</p><div class="tiles">' + [byId.custom].map(function (t) { return '<button type="button" class="tile' + (cur === t.id ? ' on' : '') + '" data-th="' + t.id + '"><span class="sw" style="background:linear-gradient(135deg,' + t.l.h1 + ',' + t.l.h2 + ')"><i style="background:' + t.l.acc + '"></i><i style="background:' + t.l.bg + '"></i></span><b>' + t.e + ' ' + t.n + '</b></button>'; }).join('') + '</div>'
      +
      (cur === 'custom' ? '<div class="f" style="margin-top:12px"><div><label>Main colour</label><input type="color" data-cc="acc" value="' + c.acc + '"></div><div><label>Background</label><input type="color" data-cc="bg" value="' + c.bg + '"></div><div><label>Header colour 1</label><input type="color" data-cc="h1" value="' + c.h1 + '"></div><div><label>Header colour 2</label><input type="color" data-cc="h2" value="' + c.h2 + '"></div></div>' : '') +
      '<div class="f" style="margin-top:12px"><div><label>Light or dark</label><select data-sch><option value="auto" ' + ((db.settings.scheme || 'auto') === 'auto' ? 'selected' : '') + '>Follow my device</option><option value="light" ' + (db.settings.scheme === 'light' ? 'selected' : '') + '>Always light</option><option value="dark" ' + (db.settings.scheme === 'dark' ? 'selected' : '') + '>Always dark</option></select></div><div><label>Little decorations (snow, petals, friends…)</label><select data-deco><option value="1" ' + (db.settings.deco !== false ? 'selected' : '') + '>On</option><option value="0" ' + (db.settings.deco === false ? 'selected' : '') + '>Off</option></select></div></div>';
  }
  function themeWire(root, redraw) {
    root.querySelectorAll('[data-th]').forEach(function (b) { b.onclick = function () { db.settings.theme = b.dataset.th; save(); applyTheme(); redraw(); }; });
    root.querySelectorAll('[data-cc]').forEach(function (i) { i.oninput = function () { db.settings.custom = Object.assign({}, db.settings.custom || {}); db.settings.custom[i.dataset.cc] = i.value; applyTheme(); }; i.onchange = function () { save(); redraw(); }; });
    var sc = root.querySelector('[data-sch]'); if (sc) sc.onchange = function () { db.settings.scheme = sc.value; save(); applyTheme(); };
    var dc = root.querySelector('[data-deco]'); if (dc) dc.onchange = function () { db.settings.deco = dc.value === '1'; save(); applyTheme(); };
  }
  function themeSheet() {
    function draw() { dlg.innerHTML = '<form method="dialog"><h2>🎨 Choose your look</h2><div id="tp">' + themePickerHtml() + '</div><div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn p" value="x">Done</button></div></form>'; themeWire(dlg, draw); }
    dlg.onclose = null; draw(); dlg.showModal();
  }

  function lookHtml() {
    var th = db.settings.theme || 'onyx', mine = db.settings.cats || [];
    return '<div class="card" style="margin-top:14px"><h2>Look & categories</h2><div id="thpick">' + themePickerHtml() + '</div>' +
      '<p style="margin:16px 0 6px"><b>Your categories</b></p><p class="mut" style="margin:0 0 8px;font-size:13px">The built-in categories stay. Add your own for purchases and expenses — they also appear when you add a purchase.</p><div class="row" id="mycats">' + (mine.length ? mine.map(function (c, i) { return '<span class="tag">' + esc(c) + ' <a href="#" data-rc="' + i + '" title="Remove" style="text-decoration:none">✕</a></span>'; }).join('') : '<span class="mut">None yet</span>') + '</div>' +
      '<div class="row" style="margin-top:10px"><input id="ncat" placeholder="New category, e.g. Pets" maxlength="28" style="max-width:240px"><button class="btn" id="acat">Add category</button></div></div>';
  }
  function lookWire() {
    function dp() { $('#thpick').innerHTML = themePickerHtml(); themeWire($('#thpick'), dp); } themeWire($('#thpick'), dp);
    $('#acat').onclick = function () { var n = ($('#ncat').value || '').replace(/[<>]/g, '').trim(); if (!n) return; db.settings.cats = db.settings.cats || []; if (BASE_CATS.indexOf(n) > -1 || db.settings.cats.indexOf(n) > -1) { toast('That category already exists'); return; } db.settings.cats.push(n); save(); refreshCats(); settings(); };
    view.querySelectorAll('[data-rc]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); var n = db.settings.cats[+a.dataset.rc]; db.settings.cats.splice(+a.dataset.rc, 1); save(); refreshCats(); toast('Removed “' + n + '”. Past entries keep it.'); settings(); }; });
  }
  function extraSettingsHtml() {
    var pd = pinData(), lang = lsGet(LANGKEY) || 'pt', nperm = ('Notification' in window) ? Notification.permission : 'unsupported';
    return '<div class="card" style="margin-top:14px"><h2>Security & automatic backup</h2>' +
      '<div class="row"><button class="btn" id="pin">' + (pd ? 'Change / remove PIN' : 'Set a PIN lock') + '</button>' + (fsOk() ? '<button class="btn" id="autobk">' + (dirH ? 'Change backup folder' : 'Choose backup folder') + '</button>' + (dirH && bkState === 'needs-permission' ? '<button class="btn p" id="regrant">Re-enable auto backup</button>' : '') : '') + '</div>' +
      '<p class="mut" style="margin:10px 0 0;font-size:12px">The PIN hides the app after 5 minutes idle or when you return after a minute away. It is a screen lock, not encryption — anyone with access to this browser profile could still read the stored data, so also lock your device.' +
      (fsOk() ? ' Auto backup rewrites <code>ledgerly-backup.json</code> in the chosen folder after every change (' + (dirH ? bkState.replace('-', ' ') : 'not set') + '). Pick a folder that your cloud drive syncs to keep two devices roughly in step (import the file on the other device).' : ' Automatic folder backup needs Chrome or Edge on a computer; elsewhere you will get a monthly reminder to export.') + '</p></div>' +
      '<div class="card" style="margin-top:14px"><h2>Notifications & language</h2><div class="row"><button class="btn" id="notif">' + (nperm === 'granted' ? 'Notifications are on ✓' : nperm === 'denied' ? 'Blocked in browser settings' : nperm === 'unsupported' ? 'Not supported here' : 'Turn on reminders') + '</button>' +
      '<select id="lang" style="width:auto"><option value="en" ' + (lang === 'en' ? 'selected' : '') + '>English</option><option value="pt" ' + (lang === 'pt' ? 'selected' : '') + '>Português</option></select></div><p class="mut" style="margin:10px 0 0;font-size:12px">Reminders appear while the app is open (or installed and running) for things due within 2 days. Real push notifications when the app is closed would need a server, which this app deliberately does not have.</p></div>';
  }
  function extraSettingsWire() {
    $('#pin').onclick = function () {
      var pd = pinData();
      ask('<h2>' + (pd ? 'Change or remove PIN' : 'Set a PIN') + '</h2><div class="f">' + (pd ? field('Current PIN', 'old', '', 'password', 'inputmode="numeric" maxlength="8"') : '') + field('New PIN (4–8 digits)', 'nw', '', 'password', 'inputmode="numeric" maxlength="8"') + '</div><p class="mut">' + (pd ? 'Leave the new PIN empty to remove the lock.' : '') + '</p>', function (d) {
        var nw = val(d, 'nw'), old = val(d, 'old');
        var apply = function () { if (!nw) { lsSet(PINKEY, null); clearTimeout(idleT); toast('PIN removed'); settings(); return; } if (!/^\d{4,8}$/.test(nw)) { toast('Use 4 to 8 digits'); return; } var salt = uid(); hashPin(nw, salt).then(function (h) { lsSet(PINKEY, JSON.stringify({ salt: salt, hash: h })); armIdle(); toast('PIN saved'); settings(); }); };
        if (pd) hashPin(old, pd.salt).then(function (h) { if (h !== pd.hash) toast('Current PIN is wrong'); else apply(); }); else apply();
      });
    };
    var ab = $('#autobk'); if (ab) ab.onclick = function () {
      window.showDirectoryPicker({ mode: 'readwrite' }).then(function (h) { dirH = h; return idbPut('__dir', h).catch(function () { }); }).then(function () { return bkWrite(); }).then(function () { toast('Backup folder set — backup written'); settings(); }).catch(function (e) { if (e && e.name !== 'AbortError') toast('Could not use that folder'); });
    };
    var rg = $('#regrant'); if (rg) rg.onclick = function () { bkPerm(dirH, true).then(function () { return bkWrite(); }).then(function () { toast('Auto backup is on'); settings(); }); };
    $('#notif').onclick = function () { if (!('Notification' in window)) return; Notification.requestPermission().then(function () { notifyDue(); armBackground(); settings(); }); };
    $('#lang').onchange = function (e) { lsSet(LANGKEY, e.target.value); location.reload(); };
  }
  function backupNote() {
    var has = db.invoices.length + db.expenses.length + db.bills.length + db.subs.length + db.loans.length + db.income.length > 0; if (!has || dirH || syncCfg()) return '';
    var last = db.settings.lastExport, days = last ? (new Date(today()) - new Date(last)) / 864e5 : 999; if (days < 30) return '';
    return last ? T2('Your last backup was ' + Math.round(days) + ' days ago', 'A última cópia de segurança foi há ' + Math.round(days) + ' dias') : T2('No backup yet', 'Ainda não há cópia de segurança');
  }
  function backupBanner() {
    var has = db.invoices.length + db.expenses.length + db.bills.length + db.subs.length + db.loans.length + db.income.length > 0; if (!has || dirH) return '';
    var last = db.settings.lastExport, days = last ? (new Date(today()) - new Date(last)) / 864e5 : 999; if (days < 30) return '';
    return '<div class="card" style="margin-bottom:14px;border-color:var(--acc)">💾 ' + (last ? 'Your last backup was ' + Math.round(days) + ' days ago.' : 'You have not backed up yet.') + ' Your data only lives in this browser — <a href="#/settings">export a backup</a>.</div>';
  }
  function notifyDue() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    var seen; try { seen = JSON.parse(lsGet('ledgerly.notified') || '[]'); } catch (e) { seen = []; }
    upcoming().filter(function (u) { return u.d <= addDays(today(), 2); }).forEach(function (u) {
      var k = u.t + '|' + u.d; if (seen.indexOf(k) > -1) return; seen.push(k);
      try { new Notification(u.d < today() ? 'Overdue: ' + u.t : u.d === today() ? 'Due today: ' + u.t : 'Due soon: ' + u.t, { body: fdate(u.d) + ' · ' + money(u.a), tag: k }); } catch (e) { }
    });
    lsSet('ledgerly.notified', JSON.stringify(seen.slice(-200)));
  }
  setInterval(notifyDue, 30 * 60 * 1000);


  /* ---------- wealth: accounts, goals, net worth ---------- */
  var AT = { checking: 'Current account', savings: 'Savings', investment: 'Investments', cash: 'Cash', other: 'Other asset' };
  function netWorth() { return db.accounts.reduce(function (a, x) { return a + (+x.balance || 0); }, 0) - db.loans.reduce(function (a, L) { return a + loanInfo(L).bal; }, 0); }
  function snapNW() { var m = today().slice(0, 7), v = round2(netWorth()); if (!db.accounts.length && !db.loans.length) return; db.nw.forEach(function (x) { if (!x.id) x.id = x.m; }); var e = db.nw.filter(function (x) { return x.m === m; })[0]; if (e) e.v = v; else db.nw.push({ id: m, m: m, v: v }); db.nw.sort(function (a, b) { return a.m.localeCompare(b.m); }); save(); }
  function wealth() {
    snapNW();
    var assets = db.accounts.reduce(function (a, x) { return a + (+x.balance || 0); }, 0), debt = db.loans.reduce(function (a, L) { return a + loanInfo(L).bal; }, 0), nw = assets - debt;
    view.innerHTML = '<div class="top"><h1>Wealth & goals</h1><div class="row"><button class="btn" id="newg">+ Goal</button><button class="btn p" id="newa">+ Account</button></div></div>' +
      ((db.accounts.length || db.loans.length) ? '<div class="grid g4"><div class="card kpi"><small>Assets</small><b>' + money(assets) + '</b></div><div class="card kpi bad"><small>Debts (loans)</small><b>' + money(debt) + '</b></div><div class="card kpi ' + (nw >= 0 ? 'ok' : 'bad') + '"><small>Net worth</small><b>' + money(nw) + '</b></div></div>' : '') +
      (db.nw.length > 1 ? '<div class="card" style="margin-top:14px"><h2>Net worth over time</h2>' + lineChart(db.nw.map(function (x) { return { date: x.m + '-01', v: x.v }; }), function (b) { return b.v; }, '#12805c', money) + '<p class="mut" style="font-size:12px;margin:6px 0 0">One snapshot per month, taken whenever you open this page or update an account.</p></div>' : '') +
      '<div class="card" style="margin-top:14px"><h2>Accounts</h2>' + (db.accounts.length ? '<table><tbody>' + db.accounts.map(function (x) { return '<tr><td><b>' + esc(x.name) + '</b><div class="mut">' + esc(AT[x.type] || x.type) + '</div></td><td class="r"><b>' + money(x.balance) + '</b></td><td class="r" style="width:70px"><button class="btn s" data-ea="' + x.id + '">Edit</button></td></tr>'; }).join('') + '</tbody></table>' : '<div class="empty" style="padding:16px">Add your current accounts, savings and investments (balances only — nothing is connected to your bank).</div>') + '</div>' +
      '<div class="card" style="margin-top:14px"><h2>Goals</h2>' + (db.goals.length ? db.goals.map(function (g) {
        var r = Math.min(1, (+g.saved || 0) / (+g.target || 1)), left = Math.max(0, g.target - g.saved), mo = g.by ? Math.max(1, Math.round((new Date(g.by) - new Date()) / 2629800000)) : 0;
        return '<div style="margin:14px 0"><div class="row" style="justify-content:space-between"><b>' + esc(g.name) + '</b><span class="mut">' + money(g.saved) + ' / ' + money(g.target) + ' <button class="btn s" data-eg="' + g.id + '">Edit</button></span></div><div style="height:9px;border-radius:9px;background:var(--bg);overflow:hidden;margin:6px 0"><div style="height:100%;width:' + r * 100 + '%;background:var(--acc)"></div></div><div class="mut" style="font-size:12px">' + (left <= 0 ? 'Reached 🎉' : (g.by ? 'Save ' + money(left / mo) + '/month for ' + mo + ' months to reach it by ' + fdate(g.by) : money(left) + ' to go')) + '</div></div>';
      }).join('') : '<div class="empty" style="padding:16px">Emergency fund, holidays, a new car… set a target and see what to save per month.</div>') + '</div>';
    $('#newa').onclick = function () { accForm(); }; $('#newg').onclick = function () { goalForm(); };
    view.onclick = function (e) { var a = e.target.closest('[data-ea]'); if (a) return accForm(db.accounts.filter(function (x) { return x.id === a.dataset.ea; })[0]); var g = e.target.closest('[data-eg]'); if (g) goalForm(db.goals.filter(function (x) { return x.id === g.dataset.eg; })[0]); };
  }
  function accForm(x) {
    x = x || { id: uid(), name: '', type: 'checking', balance: '' }; var isNew = !db.accounts.some(function (y) { return y.id === x.id; });
    ask('<h2>' + (isNew ? 'Add account' : 'Edit account') + '</h2><div class="f">' + privField(x) + field('Name *', 'name', x.name, 'text', 'required') + '<div><label>Type</label><select name="type">' + Object.keys(AT).map(function (k) { return '<option value="' + k + '" ' + (k === x.type ? 'selected' : '') + '>' + AT[k] + '</option>'; }).join('') + '</select></div>' + field('Balance today', 'balance', x.balance, 'text', 'inputmode="decimal"') + '</div>' + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete</button></p>'), function (d) {
      if (!val(d, 'name')) { toast('Name is required'); return; } x.name = val(d, 'name'); x.type = val(d, 'type'); x.balance = num(val(d, 'balance')); if (isNew) db.accounts.push(x); save(); wealth(); toast('Saved');
    });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.accounts = db.accounts.filter(function (y) { return y.id !== x.id; }); save(); dlg.close('x'); wealth(); };
  }
  function goalForm(x, target) {
    x = x || { id: uid(), name: '', target: target || '', saved: 0, by: '' }; var isNew = !db.goals.some(function (y) { return y.id === x.id; });
    ask('<h2>' + (isNew ? 'Add goal' : 'Edit goal') + '</h2><div class="f">' + privField(x) + field('Goal *', 'name', x.name, 'text', 'required') + field('Target amount', 'target', x.target, 'text', 'inputmode="decimal" required') + field('Saved so far', 'saved', x.saved, 'text', 'inputmode="decimal"') + field('Reach it by (optional)', 'by', x.by, 'date') + '</div>' + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete</button></p>'), function (d) {
      if (!val(d, 'name') || !num(val(d, 'target'))) { toast('Name and target are required'); return; } x.name = val(d, 'name'); x.target = num(val(d, 'target')); x.saved = num(val(d, 'saved')); x.by = val(d, 'by'); if (isNew) db.goals.push(x); save(); wealth(); toast('Saved');
    });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.goals = db.goals.filter(function (y) { return y.id !== x.id; }); save(); dlg.close('x'); wealth(); };
  }

  /* ---------- reminders: warranties and fixed deadlines ---------- */
  function warrantyEnd(x) { return x.bought && x.months ? addMonths(x.bought, +x.months) : ''; }
  function nextDeadline(x) { if (!x.date) return ''; var d = x.date, n = 0; if (x.repeat === 'yearly') while (d < today() && n++ < 100) d = addMonths(d, 12); return d; }
  var DL = [['IRS tax return', 'yearly', '06-30'], ['IMI (property tax)', 'yearly', '04-30'], ['IUC (car tax)', 'yearly', ''], ['Car inspection', 'yearly', ''], ['Car insurance renewal', 'yearly', ''], ['Home insurance renewal', 'yearly', ''], ['Passport / ID card renewal', 'none', ''], ['Driving licence renewal', 'none', '']];
  function reminders() {
    var W = db.items.map(function (x) { return { x: x, e: warrantyEnd(x) }; }).sort(function (a, b) { return a.e.localeCompare(b.e); });
    var D = db.deadlines.map(function (x) { return { x: x, d: nextDeadline(x) }; }).sort(function (a, b) { return a.d.localeCompare(b.d); });
    view.innerHTML = '<div class="top"><h1>Warranties & deadlines</h1><div class="row"><button class="btn" id="newd">+ Deadline</button><button class="btn p" id="newi">+ Warranty</button></div></div>' +
      '<div class="card"><h2>Deadlines</h2>' + (D.length ? '<table><tbody>' + D.map(function (o) { var late = o.d < today(); return '<tr><td><b>' + esc(o.x.name) + '</b>' + (o.x.note ? '<div class="mut">' + esc(o.x.note) + '</div>' : '') + '</td><td class="mut">' + (o.x.repeat === 'yearly' ? 'every year' : 'once') + '</td><td>' + fdate(o.d) + (late ? ' <span class="tag overdue">past</span>' : o.d <= addDays(today(), 30) ? ' <span class="tag draft">soon</span>' : '') + '</td><td class="r"><button class="btn s" data-ed="' + o.x.id + '">Edit</button></td></tr>'; }).join('') + '</tbody></table>' : '<div class="empty" style="padding:14px">Nothing yet.</div>') +
      '<div class="row" style="margin-top:12px">' + DL.map(function (d, i) { return '<button class="btn s" data-pd="' + i + '">+ ' + esc(d[0]) + '</button>'; }).join('') + '</div></div>' +
      '<div class="card" style="margin-top:14px"><h2>Warranties</h2>' + (W.length ? '<table><tbody>' + W.map(function (o) { var x = o.x, st = o.e < today() ? '<span class="tag overdue">expired</span>' : o.e <= addDays(today(), 60) ? '<span class="tag draft">ends soon</span>' : '<span class="tag paid">valid</span>'; return '<tr><td><b>' + esc(x.name) + '</b>' + (x.file || x.docId ? ' <a href="#" data-f="' + (x.file ? x.id : x.docId) + '">📎</a>' : '') + '<div class="mut">' + esc(x.store || '') + (x.price ? ' · ' + money(x.price) : '') + '</div></td><td>Until ' + fdate(o.e) + '</td><td>' + st + '</td><td class="r"><button class="btn s" data-ei="' + x.id + '">Edit</button></td></tr>'; }).join('') + '</tbody></table>' : '<div class="empty" style="padding:14px">Add appliances and electronics with the purchase date — attach the receipt photo so you have it when something breaks.</div>') + '</div>';
    $('#newd').onclick = function () { dlForm(); }; $('#newi').onclick = function () { itemForm(); };
    view.onclick = function (e) {
      var f = e.target.closest('[data-f]'); if (f) { e.preventDefault(); return openAttach(f.dataset.f); }
      var a = e.target.closest('[data-ed]'); if (a) return dlForm(db.deadlines.filter(function (x) { return x.id === a.dataset.ed; })[0]);
      var b = e.target.closest('[data-ei]'); if (b) return itemForm(db.items.filter(function (x) { return x.id === b.dataset.ei; })[0]);
      var c = e.target.closest('[data-pd]'); if (c) { var d = DL[+c.dataset.pd], y = new Date().getFullYear(); dlForm(null, { name: d[0], repeat: d[1], date: d[2] ? y + '-' + d[2] : addDays(today(), 60) }); }
    };
  }
  function dlForm(x, pre) {
    x = x || Object.assign({ id: uid(), name: '', date: addDays(today(), 30), repeat: 'yearly', amount: '', note: '' }, pre || {}); var isNew = !db.deadlines.some(function (y) { return y.id === x.id; });
    ask('<h2>' + (isNew ? 'Add deadline' : 'Edit deadline') + '</h2><div class="f">' + field('What *', 'name', x.name, 'text', 'required') + field('Date', 'date', x.date, 'date') + '<div><label>Repeats</label><select name="repeat"><option value="yearly" ' + (x.repeat === 'yearly' ? 'selected' : '') + '>Every year</option><option value="none" ' + (x.repeat === 'none' ? 'selected' : '') + '>Once</option></select></div>' + field('Amount (optional)', 'amount', x.amount, 'text', 'inputmode="decimal"') + '<div class="w">' + field('Note', 'note', x.note) + '</div></div>' + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete</button></p>'), function (d) {
      if (!val(d, 'name')) { toast('Name is required'); return; } x.name = val(d, 'name'); x.date = val(d, 'date') || today(); x.repeat = val(d, 'repeat'); x.amount = num(val(d, 'amount')); x.note = val(d, 'note'); if (isNew) db.deadlines.push(x); save(); reminders(); toast('Saved');
    });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.deadlines = db.deadlines.filter(function (y) { return y.id !== x.id; }); save(); dlg.close('x'); reminders(); };
  }
  function itemForm(x) {
    x = x || { id: uid(), name: '', store: '', bought: today(), months: 24, price: '' }; var isNew = !db.items.some(function (y) { return y.id === x.id; });
    ask('<h2>' + (isNew ? 'Add warranty' : 'Edit warranty') + '</h2><div class="f">' + field('Item *', 'name', x.name, 'text', 'required') + field('Store', 'store', x.store) + field('Purchase date', 'bought', x.bought, 'date') + field('Warranty (months)', 'months', x.months, 'number', 'min="1"') + field('Price', 'price', x.price, 'text', 'inputmode="decimal"') + attachField(x) + '</div>' + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete</button></p>'), function (d) {
      if (!val(d, 'name')) { toast('Name is required'); return; } x.name = val(d, 'name'); x.store = val(d, 'store'); x.bought = val(d, 'bought') || today(); x.months = parseInt(val(d, 'months'), 10) || 24; x.price = num(val(d, 'price')); saveAttach(x, d); if (isNew) db.items.push(x); save(); route(); toast('Saved');
    });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.items = db.items.filter(function (y) { return y.id !== x.id; }); idbDel(x.id); save(); dlg.close('x'); route(); };
  }

  /* ---------- split: shared expenses ---------- */
  var splitSel = null;
  function balances(g) {
    var bal = {}; g.people.forEach(function (n) { bal[n] = 0; });
    g.expenses.forEach(function (e) { var among = (e.among && e.among.length ? e.among : g.people).filter(function (n) { return n in bal; }); if (!among.length || !(e.who in bal)) return; bal[e.who] += e.amount; among.forEach(function (n) { bal[n] -= e.amount / among.length; }); });
    return bal;
  }
  function settle(bal) {
    var pos = [], neg = [], out = []; Object.keys(bal).forEach(function (n) { var v = round2(bal[n]); if (v > 0.005) pos.push([n, v]); else if (v < -0.005) neg.push([n, -v]); });
    pos.sort(function (a, b) { return b[1] - a[1]; }); neg.sort(function (a, b) { return b[1] - a[1]; });
    while (pos.length && neg.length) { var m = Math.min(pos[0][1], neg[0][1]); out.push([neg[0][0], pos[0][0], round2(m)]); pos[0][1] = round2(pos[0][1] - m); neg[0][1] = round2(neg[0][1] - m); if (pos[0][1] < 0.005) pos.shift(); if (neg[0][1] < 0.005) neg.shift(); }
    return out;
  }
  function split() {
    var g = db.groups.filter(function (x) { return x.id === splitSel; })[0];
    if (!g) {
      view.innerHTML = '<div class="top"><h1>Split expenses</h1><button class="btn p" id="newg">+ New group</button></div>' + (db.groups.length ? '<div class="grid g2">' + db.groups.map(function (x) { var t = x.expenses.reduce(function (a, e) { return a + e.amount; }, 0); return '<div class="card click" data-g="' + x.id + '" style="cursor:pointer"><h2 style="margin:0">' + esc(x.name) + '</h2><div class="mut">' + x.people.map(esc).join(', ') + '</div><b style="font-size:20px">' + money(t) + '</b> <span class="mut">in ' + x.expenses.length + ' expenses</span></div>'; }).join('') + '</div>' : '<div class="card empty">Trips, flatmates, dinners — add a group, log who paid what, and see who owes whom.</div>');
      $('#newg').onclick = function () { groupForm(); }; view.onclick = function (e) { var c = e.target.closest('[data-g]'); if (c) { splitSel = c.dataset.g; split(); } }; return;
    }
    var bal = balances(g), pay = settle(bal);
    view.innerHTML = '<div class="top"><div><a href="#" id="back" class="mut">← All groups</a><h1>' + esc(g.name) + '</h1></div><div class="row"><button class="btn" id="eg">Edit group</button><button class="btn p" id="ne">+ Expense</button></div></div>' +
      '<div class="grid g2"><div class="card"><h2>Balances</h2>' + g.people.map(function (n) { var v = round2(bal[n]); return '<div class="row" style="justify-content:space-between;padding:4px 0"><span>' + esc(n) + '</span><b style="color:' + (v > 0 ? 'var(--ok)' : v < 0 ? 'var(--bad)' : 'inherit') + '">' + (v > 0 ? 'is owed ' : v < 0 ? 'owes ' : 'settled ') + (v ? money(Math.abs(v)) : '') + '</b></div>'; }).join('') + '</div>' +
      '<div class="card"><h2>To settle up</h2>' + (pay.length ? pay.map(function (p) { return '<div style="padding:4px 0"><b>' + esc(p[0]) + '</b> pays <b>' + esc(p[1]) + '</b> ' + money(p[2]) + '</div>'; }).join('') : '<div class="mut">All square 🎉</div>') + '</div></div>' +
      '<div class="card" style="margin-top:14px"><h2>Expenses</h2>' + (g.expenses.length ? '<table><tbody>' + g.expenses.slice().reverse().map(function (e) { return '<tr><td class="mut" style="width:110px">' + fdate(e.date) + '</td><td><b>' + esc(e.desc) + '</b><div class="mut">paid by ' + esc(e.who) + (e.among && e.among.length && e.among.length < g.people.length ? ' · split between ' + e.among.map(esc).join(', ') : ' · split equally') + '</div></td><td class="r"><b>' + money(e.amount) + '</b></td><td class="r"><button class="btn s d" data-x="' + e.id + '" aria-label="Delete">✕</button></td></tr>'; }).join('') + '</tbody></table>' : '<div class="empty" style="padding:14px">No expenses yet.</div>') + '</div>';
    $('#back').onclick = function (e) { e.preventDefault(); splitSel = null; split(); };
    $('#eg').onclick = function () { groupForm(g); }; $('#ne').onclick = function () { splitExpForm(g); };
    view.onclick = function (e) { var x = e.target.closest('[data-x]'); if (x) { g.expenses = g.expenses.filter(function (y) { return y.id !== x.dataset.x; }); save(); split(); } };
  }
  function groupForm(g) {
    g = g || { id: uid(), name: '', people: [], expenses: [] }; var isNew = !db.groups.some(function (y) { return y.id === g.id; });
    ask('<h2>' + (isNew ? 'New group' : 'Edit group') + '</h2><div class="f">' + field('Group name *', 'name', g.name, 'text', 'required') + '<div class="w">' + field('People (comma separated, include yourself) *', 'people', g.people.join(', '), 'text', 'required') + '</div></div>' + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete group</button></p>'), function (d) {
      var pl = val(d, 'people').split(',').map(function (x) { return x.trim(); }).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
      if (!val(d, 'name') || pl.length < 2) { toast('Add a name and at least two people'); return; } g.name = val(d, 'name'); g.people = pl; if (isNew) db.groups.push(g); save(); splitSel = g.id; split(); toast('Saved');
    });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.groups = db.groups.filter(function (y) { return y.id !== g.id; }); splitSel = null; save(); dlg.close('x'); split(); };
  }
  function splitExpForm(g) {
    ask('<h2>New expense</h2><div class="f">' + field('What was it? *', 'desc', '', 'text', 'required') + field('Amount *', 'amount', '', 'text', 'inputmode="decimal" required') + '<div><label>Paid by</label><select name="who">' + g.people.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('') + '</select></div>' + field('Date', 'date', today(), 'date') +
      '<div class="w"><label>Split between</label><div class="row">' + g.people.map(function (n) { return '<label style="display:flex;gap:6px;align-items:center;margin:0;font-weight:500"><input type="checkbox" style="width:auto" name="am" value="' + esc(n) + '" checked> ' + esc(n) + '</label>'; }).join('') + '</div></div></div>', function (d) {
      var a = num(val(d, 'amount')); if (!val(d, 'desc') || !a) { toast('Add a description and amount'); return; }
      var am = Array.prototype.map.call(d.querySelectorAll('[name=am]:checked'), function (c) { return c.value; }); if (!am.length) { toast('Pick who shares it'); return; }
      g.expenses.push({ id: uid(), desc: val(d, 'desc'), amount: a, who: val(d, 'who'), date: val(d, 'date') || today(), among: am }); save(); split(); toast('Added');
    });
  }


  /* ---------- bank statement (CSV) import ---------- */
  function splitCSV(text) {
    var first = text.split(/\r?\n/).slice(0, 15).join('\n'), best = ';', bc = -1; [';', ',', '\t', '|'].forEach(function (d) { var c = first.split(d).length; if (c > bc) { bc = c; best = d; } });
    var rows = [], row = [], cur = '', q = false, i = 0; text = text.replace(/^﻿/, '');
    for (; i < text.length; i++) { var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true; else if (ch === best) { row.push(cur); cur = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); if (row.some(function (c) { return c.trim(); })) rows.push(row); row = []; cur = ''; } else cur += ch; }
    row.push(cur); if (row.some(function (c) { return c.trim(); })) rows.push(row); return rows;
  }
  function parseAmt(x) { x = String(x || '').replace(/[^\d,.\-+]/g, ''); if (!/\d/.test(x)) return null; var neg = /^-/.test(x) || /-$/.test(x); x = x.replace(/[+\-]/g, ''); if (/,\d{1,2}$/.test(x)) x = x.replace(/\./g, '').replace(',', '.'); else x = x.replace(/,/g, ''); var v = parseFloat(x); return isFinite(v) ? (neg ? -v : v) : null; }
  function parseDay(x) { x = String(x || '').trim(); var m = x.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/); if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0'); m = x.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/); if (m) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0'); return ''; }
  function guessCat(t) {
    var low = t.toLowerCase();
    return /continente|pingo doce|lidl|aldi|minipre|mercadona|auchan|intermarch|supermerc|mercearia/.test(low) ? 'Groceries' : /galp|repsol|\bbp\b|prio|cepsa|combust|gas[oó]leo|gasolina|via verde/.test(low) ? 'Fuel' : /restaurante|caf[eé]|pastelaria|pizz|burger|mcdonald|starbucks|uber ?eats|glovo|bolt food|take.?away/.test(low) ? 'Food & drinks' : /farm[aá]cia|cl[ií]nica|hospital|sa[uú]de|m[eé]dic|dent/.test(low) ? 'Health' : /leroy|ikea|aki\b|bricolage|conforama|worten|edp|[aá]gua|epal|goldenergy|endesa|iberdrola|condom[ií]nio/.test(low) ? 'Home' : /netflix|spotify|disney|hbo|prime video|youtube|apple\.com|google \*|microsoft|adobe|openai|github|dropbox|icloud|nos |meo |vodafone|nowo/.test(low) ? 'Software' : /iva|imposto|segura[cç][aã]o social|finan[cç]as|comiss[aã]o|anuidade|juros/.test(low) ? 'Taxes & fees' : /uber|bolt|cp |comboio|metro|ryanair|tap |airbnb|booking|hotel/.test(low) ? 'Travel' : 'Other';
  }
  function bankImport(text, done) {
    var rows = splitCSV(text); if (rows.length < 2) { toast('That file looks empty'); return; }
    var width = Math.max.apply(null, rows.slice(0, 30).map(function (r) { return r.length; })), dateCol = -1, hits = 0;
    for (var c = 0; c < width; c++) { var h = rows.filter(function (r) { return parseDay(r[c]); }).length; if (h > hits) { hits = h; dateCol = c; } }
    if (dateCol < 0 || hits < 1) { toast('Could not find a date column — export as CSV with dates'); return; }
    var head = rows.filter(function (r) { return !parseDay(r[dateCol]); }).slice(-1)[0] || [], hd = head.map(function (x) { return String(x).toLowerCase(); });
    var iDeb = hd.findIndex(function (x) { return /d[eé]bito|debit|sa[ií]da|withdraw/.test(x); }), iCre = hd.findIndex(function (x) { return /cr[eé]dito|credit|entrada|deposit/.test(x); });
    var isDateCol = function (k) { return /^data|^date|data /.test(hd[k] || '') || rows.filter(function (r) { return parseDay(r[k]); }).length > rows.length / 2; };
    var iAmt = (iDeb >= 0 && iCre >= 0) ? -1 : hd.findIndex(function (x, k) { return k !== dateCol && !isDateCol(k) && /montante|amount|valor|import/.test(x); });
    var data = rows.filter(function (r) { return parseDay(r[dateCol]); });
    if (iAmt < 0 && (iDeb < 0 || iCre < 0)) { var bestN = 0; for (var k = 0; k < width; k++) { if (k === dateCol || isDateCol(k)) continue; var n = data.filter(function (r) { return parseAmt(r[k]) != null; }).length; if (n > bestN) { bestN = n; iAmt = k; } } }
    var iDesc = hd.findIndex(function (x, k) { return k !== dateCol && /descri|movim|detalhe|merchant|narrative|memo|benefici/.test(x); });
    if (iDesc < 0) { var bl = 0; for (var k2 = 0; k2 < width; k2++) { if (k2 === dateCol || k2 === iAmt || k2 === iDeb || k2 === iCre) continue; var len = data.reduce(function (a, r) { return a + (parseAmt(r[k2]) == null || /[a-z]{3}/i.test(r[k2] || '') ? String(r[k2] || '').length : 0); }, 0); if (len > bl) { bl = len; iDesc = k2; } } }
    var items = data.map(function (r) {
      var a = iAmt >= 0 ? parseAmt(r[iAmt]) : ((parseAmt(r[iCre]) || 0) - Math.abs(parseAmt(r[iDeb]) || 0)); if (a == null) return null;
      var desc = String(r[iDesc] || '').replace(/\s+/g, ' ').trim(), ru = ruleFor(desc); return { date: parseDay(r[dateCol]), desc: desc, name: ru && ru.name || '', amt: a, cat: ru ? ru.cat : guessCat(desc), ruled: !!ru, cat0: ru ? ru.cat : guessCat(desc) };
    }).filter(Boolean);
    if (!items.length) { toast('No transactions found'); return; }
    var dup = function (x) { return db.expenses.some(function (e) { return e.date === x.date && Math.abs(num(e.amount) - Math.abs(x.amt)) < 0.005 && (e.vendor || '').toLowerCase() === x.desc.toLowerCase(); }); };
    var spend = items.filter(function (x) { return x.amt < 0; });
    ask('<h2>Import bank statement</h2><p class="mut">' + spend.length + ' payments found' + (items.length > spend.length ? ' (' + (items.length - spend.length) + ' incoming rows ignored)' : '') + '. Untick what you do not want, fix categories, then import. Rows already in Expenses are unticked.</p><div style="max-height:52vh;overflow:auto"><table><thead><tr><th></th><th>Date</th><th>Description</th><th class="r">Amount</th><th>Category</th></tr></thead><tbody>' +
      spend.slice(0, 400).map(function (x, i) { return '<tr><td><input type="checkbox" style="width:auto" data-i="' + i + '" ' + (dup(x) ? '' : 'checked') + '></td><td class="mut">' + fdate(x.date) + '</td><td>' + esc((x.name || x.desc).slice(0, 60)) + (x.ruled ? ' <span class="tag paid">rule</span>' : '') + (dup(x) ? ' <span class="tag">already added</span>' : '') + '</td><td class="r">' + money(-x.amt) + '</td><td><select data-c="' + i + '" style="padding:5px">' + CATS.map(function (c) { return '<option value="' + esc(c) + '" ' + (c === x.cat ? 'selected' : '') + '>' + c + '</option>'; }).join('') + '</select></td></tr>'; }).join('') + '</tbody></table></div>' + (spend.length > 400 ? '<p class="mut">Showing the first 400 of ' + spend.length + '.</p>' : ''), function (d) {
      var n = 0; spend.slice(0, 400).forEach(function (x, i) { var cb = d.querySelector('[data-i="' + i + '"]'); if (!cb || !cb.checked) return; var cat = d.querySelector('[data-c="' + i + '"]').value; db.expenses.push({ id: uid(), date: x.date, vendor: (x.name || x.desc).slice(0, 60) || 'Bank payment', cat: cat, amount: round2(-x.amt), note: x.name ? x.desc.slice(0, 80) : '', vat: 0, auto: true, bank: true }); n++; if (cat !== x.cat0) learnRule(x.desc, cat); });
      save(); if (done) done(); toast(n + ' expenses imported');
    }, 'Import');
    dlg.style.width = 'min(920px,96vw)'; dlg.addEventListener('close', function () { dlg.style.width = ''; }, { once: true });
    var h2 = dlg.querySelector('h2'); if (h2) h2.insertAdjacentHTML('afterend', '<div class="row" style="margin:-4px 0 8px"><button type="button" class="btn s" id="aicat">Sort with AI</button><span class="mut" style="font-size:12px">' + (db.settings.bankRules || []).length + ' <span>rules remembered</span> · <span>categories you change are remembered for next time</span></span></div>');
    var ab = dlg.querySelector('#aicat'); if (ab) ab.onclick = function () {
      if (!aiOn()) { toast('Turn on the AI in Settings first.'); return; }
      var rowsU = spend.slice(0, 400).map(function (x, i) { return { x: x, i: i }; }).filter(function (o) { return !o.x.ruled; }), uniq = [];
      rowsU.forEach(function (o) { if (uniq.indexOf(o.x.desc) < 0) uniq.push(o.x.desc); }); uniq = uniq.slice(0, 150);
      if (!uniq.length) { toast('Everything already has a rule'); return; }
      ab.disabled = true; ab.textContent = 'Thinking…';
      groqCall('Classifica cada descrição de um movimento bancário português numa destas categorias (usa exatamente o nome): ' + CATS.join(', ') + '. Responde só com JSON no formato {"descrição": "categoria"}.\n' + JSON.stringify(uniq), false, true).then(function (map) {
        var n = 0; rowsU.forEach(function (o) { var c = map && map[o.x.desc]; if (c && CATS.indexOf(c) > -1) { var sel = dlg.querySelector('[data-c="' + o.i + '"]'); if (sel) { sel.value = c; n++; } } });
        ab.textContent = n + ' ✓'; toast(n + ' payments sorted by the AI — check before importing');
      }).catch(function () { ab.disabled = false; ab.textContent = 'Sort with AI'; toast('The AI did not answer. Try again.'); });
    };
  }
  function merchantKey(desc) { return String(desc).toLowerCase().replace(/\b(compra|pagamento|pag|trf|transf\w*|mb way|mbway|cartao|cart\w*|debito|d[eé]b\.?|pos|ref\.?|data)\b/g, ' ').replace(/[0-9]+[\/.\-:][0-9]+([\/.\-:][0-9]+)?/g, ' ').replace(/\d{3,}/g, ' ').replace(/[^a-zà-ú ]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 3).join(' '); }
  function ruleFor(desc) { var low = String(desc).toLowerCase(); return (db.settings.bankRules || []).filter(function (r) { return r.k && low.indexOf(r.k) > -1; }).sort(function (a, b) { return b.k.length - a.k.length; })[0]; }
  function learnRule(desc, cat) { var k = merchantKey(desc); if (k.length < 3) return; var R = db.settings.bankRules || (db.settings.bankRules = []), r = R.filter(function (x) { return x.k === k; })[0]; if (r) r.cat = cat; else R.push({ k: k, cat: cat, name: '' }); }
  function rulesSheet(back) {
    var R = db.settings.bankRules || (db.settings.bankRules = []);
    ask('<h2>Bank statement rules</h2><p class="mut">When a description contains the text, the payment gets this category (and name). Rules are also created when you change a category while importing.</p><div style="max-height:46vh;overflow:auto"><table><thead><tr><th>Contains</th><th>Category</th><th>Name</th><th></th></tr></thead><tbody>' +
      (R.length ? R.map(function (r, i) { return '<tr><td><b>' + esc(r.k) + '</b></td><td>' + esc(r.cat) + '</td><td>' + esc(r.name || '—') + '</td><td class="r"><button type="button" class="btn s d" data-rr="' + i + '">Delete</button></td></tr>'; }).join('') : '<tr><td colspan="4" class="mut">No rules yet.</td></tr>') +
      '</tbody></table></div><h2 style="margin-top:14px">New rule</h2><div class="f">' + field('Description contains (e.g. mb way ana)', 'rk', '') + catSelect('Home') + field('Show as (optional, e.g. Rent)', 'rn', '') + '</div>', function (d) {
      var k = val(d, 'rk').toLowerCase(); if (!k) return; R.push({ k: k, cat: readCat(d) || 'Other', name: val(d, 'rn') }); save(); toast('Rule saved'); if (back) back();
    }, 'Save rule');
    wireCat(); dlg.querySelectorAll('[data-rr]').forEach(function (b) { b.onclick = function () { R.splice(+b.dataset.rr, 1); save(); dlg.close('x'); rulesSheet(back); }; });
  }
  window.__ledgerly
 = window.__ledgerly || {}; window.__ledgerly.bankParse = function (t) { return splitCSV(t); }; window.__ledgerly.parseAmt = parseAmt;


  /* ---------- Cockpit (car app): bring fuel, services and car costs into Onyx ---------- */
  // Cockpit keeps a copy of its data in its own Firebase project (diarioBordo/<uid>/snapshot). Signing in with the same
  // Google account there lets Onyx read that copy (read only). The web config comes from js/config.js (window.ONYX_COCKPIT).
  function cockpitCfg() { var c = window.ONYX_COCKPIT || {}; return c.apiKey && c.apiKey.indexOf('__') !== 0 ? c : null; }
  function cockpitRead() {
    var c = cockpitCfg(); if (!c) return Promise.reject(new Error('Cockpit is not set up in this version yet'));
    fbLoaded = fbLoaded || loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js').then(function () { return loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js'); });
    return fbLoaded.then(function () {
      var F = window.firebase, app = F.apps.filter(function (a) { return a.name === 'cockpit'; })[0] || F.initializeApp({ apiKey: c.apiKey, authDomain: c.projectId + '.firebaseapp.com', projectId: c.projectId }, 'cockpit'), au = app.auth();
      var p = new F.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
      return (au.currentUser ? Promise.resolve({ user: au.currentUser }) : au.signInWithPopup(p)).then(function (r) {
        return r.user.getIdToken().then(function (tok) { return fetch(c.url + '/diarioBordo/' + r.user.uid + '/snapshot.json?auth=' + encodeURIComponent(tok)); });
      });
    }).then(function (res) { if (!res.ok) throw new Error('Cockpit did not answer (' + res.status + ')'); return res.json(); })
      .then(function (j) { if (!j) throw new Error('No Cockpit copy in the cloud for this Google account. In Cockpit, turn on the cloud copy first.'); return typeof j === 'string' ? JSON.parse(j) : j; });
  }
  function cockpitRows(s) {
    var iso = function (d) { var t = new Date(Math.round(+d) * 86400000); return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(t.getUTCDate()).padStart(2, '0'); };
    var car = {}; (s.vehicles || []).forEach(function (v) { car[v.id] = v.name || ((v.brand || '') + ' ' + (v.model || '')).trim(); });
    var rows = [];
    (s.fuelings || []).forEach(function (f) { if (+f.total > 0) rows.push({ src: 'cockpit:f:' + f.id, date: iso(f.date), vendor: f.station || (f.electric ? 'Charging' : 'Fuel station'), cat: 'Fuel', amount: round2(+f.total), note: (car[f.vehicleId] ? car[f.vehicleId] + ' · ' : '') + (+f.liters || 0) + (f.electric ? ' kWh' : ' L') + ' · ' + (+f.km || 0) + ' km' }); });
    (s.services || []).forEach(function (x) { var a = (+x.parts || 0) + (+x.labor || 0); if (a > 0) rows.push({ src: 'cockpit:s:' + x.id, date: iso(x.date), vendor: x.shop || (x.byMe ? 'Done myself' : 'Workshop'), cat: 'Car', amount: round2(a), note: (car[x.vehicleId] ? car[x.vehicleId] + ' · ' : '') + (x.title || x.category || 'Service') }); });
    (s.expenses || []).forEach(function (x) { if (+x.amount > 0) rows.push({ src: 'cockpit:e:' + x.id, date: iso(x.date), vendor: x.type || 'Car', cat: /iuc/i.test(x.type || '') ? 'Taxes & fees' : 'Car', amount: round2(+x.amount), note: car[x.vehicleId] || '' }); });
    return rows.sort(function (a, b) { return a.date.localeCompare(b.date); });
  }
  function cockpitImport() {
    toast('Opening Cockpit…');
    cockpitRead().then(function (s) {
      var rows = cockpitRows(s), have = {}; db.expenses.forEach(function (e) { if (e.src) have[e.src] = e; });
      var fresh = rows.filter(function (r) { return !have[r.src]; }), changed = rows.filter(function (r) { var e = have[r.src]; return e && (num(e.amount) !== r.amount || e.date !== r.date); });
      var by = { Fuel: 0, Car: 0, 'Taxes & fees': 0 }; fresh.forEach(function (r) { by[r.cat] = (by[r.cat] || 0) + r.amount; });
      if (!fresh.length && !changed.length) { toast('Everything from Cockpit is already here'); return; }
      ask('<h2>Import from Cockpit</h2><p class="mut">' + fresh.length + ' new · ' + changed.length + ' changed</p><table><tbody>' +
        '<tr><td>Fuel</td><td class="r">' + money(by.Fuel) + '</td></tr><tr><td>Services & other car costs</td><td class="r">' + money(by.Car) + '</td></tr><tr><td>IUC</td><td class="r">' + money(by['Taxes & fees']) + '</td></tr></tbody></table>' +
        '<p class="mut" style="font-size:13px">They go into Spending as purchases. Importing again only brings what is new, so nothing is counted twice.</p>', function () {
        fresh.forEach(function (r) { db.expenses.push(Object.assign({ id: uid() }, r)); });
        changed.forEach(function (r) { var e = have[r.src]; e.amount = r.amount; e.date = r.date; e.note = r.note; });
        db.settings.cockpitAt = new Date().toISOString(); save(); route(); toast((fresh.length + changed.length) + ' car costs imported');
      }, 'Import');
    }).catch(function (e) { toast(String(e && e.message || e).replace('Firebase: ', '')); });
  }
  /* ---------- family space: optional end-to-end encrypted sync through YOUR Firebase project ---------- */
  var SYNCKEY = 'ledgerly.sync', METAKEY = 'ledgerly.syncmeta';
  // Onyx's own Firebase project (Google sign-in + encrypted storage). Data is encrypted on the device before upload.
  var BUILTIN = { apiKey: 'AIzaSyDdev3wpZAoyiZ8HvEje5hxcuSyUR_FyRw', projectId: 'ledgerly-cb5ce', url: 'https://ledgerly-cb5ce-default-rtdb.europe-west1.firebasedatabase.app' };
  var SHARE_ALL = { bills: 'Utilities', subs: 'Subscriptions', loans: 'Loans', accounts: 'Accounts', goals: 'Goals', items: 'Warranties', deadlines: 'Deadlines', groups: 'Split groups', income: 'Income', expenses: 'Expenses', invoices: 'Invoices', clients: 'Clients' };
  var SHARE_DEFAULT = ['bills', 'subs', 'loans', 'accounts', 'goals', 'items', 'deadlines', 'groups'];
  function syncCfg() { try { return JSON.parse(lsGet(SYNCKEY)); } catch (e) { return null; } }
  function syncMeta() { try { return JSON.parse(lsGet(METAKEY)) || {}; } catch (e) { return {}; } }
  var syncStatus = '', syncBusy = false, syncTok = null;
  var b64 = function (u8) { var s2 = ''; for (var i = 0; i < u8.length; i++) s2 += String.fromCharCode(u8[i]); return btoa(s2); };
  var unb64 = function (t) { var s2 = atob(t), u = new Uint8Array(s2.length); for (var i = 0; i < s2.length; i++) u[i] = s2.charCodeAt(i); return u; };
  function sha(t) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return x.toString(16).padStart(2, '0'); }).join(''); }); }
  var keyCache = {};
  function aesKey(code) {
    if (keyCache[code]) return Promise.resolve(keyCache[code]);
    return crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveKey']).then(function (m) { return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: new TextEncoder().encode('ledgerly-family-v1'), iterations: 120000, hash: 'SHA-256' }, m, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }).then(function (k) { keyCache[code] = k; return k; });
  }
  function enc(code, obj) { return aesKey(code).then(function (k) { var iv = crypto.getRandomValues(new Uint8Array(12)); return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(JSON.stringify(obj))).then(function (ct) { var all = new Uint8Array(12 + ct.byteLength); all.set(iv); all.set(new Uint8Array(ct), 12); return b64(all); }); }); }
  function dec(code, txt) { return aesKey(code).then(function (k) { var all = unb64(txt); return crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, k, all.slice(12)); }).then(function (pt) { return JSON.parse(new TextDecoder().decode(pt)); }); }
  function hsh(o) { var t = JSON.stringify(o), h = 5381; for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + t.length; }
  var fbLoaded = null;
  function loadScript(u) { return new Promise(function (ok, no) { var e = document.createElement('script'); e.src = u; e.onload = ok; e.onerror = function () { no(new Error('Could not load Firebase (offline?)')); }; document.head.appendChild(e); }); }
  function fbAuth(cfg) {
    fbLoaded = fbLoaded || loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js').then(function () { return loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js'); });
    return fbLoaded.then(function () { var F = window.firebase; if (!F.apps.length) F.initializeApp({ apiKey: cfg.apiKey, authDomain: cfg.projectId + '.firebaseapp.com', projectId: cfg.projectId }); return F.auth(); });
  }
  function googleToken(cfg) {
    return fbAuth(cfg).then(function (au) { return new Promise(function (ok) { var u = au.onAuthStateChanged(function (user) { u(); ok(user); }); }); }).then(function (user) { if (!user) throw new Error('Signed out of Google — sign in again in Settings'); return user.getIdToken(); });
  }
  function authUser(au) { return new Promise(function (ok) { var u = au.onAuthStateChanged(function (user) { u(); ok(user); }); }); }
  // In the Android app the Google window cannot open inside the app, so sign-in happens in Chrome (onyx-auth.html)
  // and Chrome hands a one-time Google token back to the app through the onyx:// link.
  var AUTH_PAGE = 'https://joaoantunesss.github.io/ledgerly/auth.html', authWait = null;
  function onAppUrl(u) {
    if (!u || u.indexOf('onyx://auth') !== 0 || !authWait) return;
    var m = /[?#&]t=([^&#]+)/.exec(u), w = authWait; authWait = null;
    try { nat('Browser', 'close'); } catch (e) { }
    if (m) w.ok(decodeURIComponent(m[1])); else w.no(new Error('Sign-in was cancelled'));
  }
  if (APK) {
    try { window.Capacitor.nativeCallback('App', 'addListener', { eventName: 'appUrlOpen' }, function (d) { onAppUrl(d && d.url); }); } catch (e) { }
  }
  function apkGoogleToken() {
    return new Promise(function (ok, no) {
      authWait = { ok: ok, no: no }; setTimeout(function () { if (authWait && authWait.ok === ok) { authWait = null; no(new Error('Sign-in took too long — try again')); } }, 300000);
      location.href = AUTH_PAGE + '#app';   // external page → the app opens it in Chrome
    });
  }
  function googleLogin(cfg) {
    return fbAuth(cfg).then(function (au) {
      return authUser(au).then(function (user) {
        if (user) return { user: user };
        if (APK) return nat('FirebaseAuthentication', 'signInWithGoogle', {}).then(function (r) { var t = r && r.credential && r.credential.idToken; if (!t) throw new Error('no token'); return t; }, function (e) {
            var m = (e && e.message) || ''; if (/cancel/i.test(m)) throw new Error('Sign-in was cancelled'); return apkGoogleToken();   // phone sign-in not available → Chrome
          }).then(function (t) { return au.signInWithCredential(window.firebase.auth.GoogleAuthProvider.credential(t)); });
        var p = new window.firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); return au.signInWithPopup(p);
      });
    }).then(function (r) { return { uid: r.user.uid, email: r.user.email, name: r.user.displayName }; });
  }
  function fbToken(cfg) {
    if (cfg.mode === 'google' || cfg.google) return googleToken(cfg);
    if (syncTok && syncTok.exp > Date.now() + 60000) return Promise.resolve(syncTok.t);
    return fetch('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + encodeURIComponent(cfg.apiKey), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) }).then(function (r) { if (!r.ok) throw new Error('Firebase sign-in failed — is Anonymous sign-in enabled and the API key right?'); return r.json(); }).then(function (j) { syncTok = { t: j.idToken, exp: Date.now() + (+j.expiresIn || 3600) * 1000 }; return syncTok.t; });
  }
  function fbUrl(cfg, tok, path) { return cfg.url.replace(/\/$/, '') + '/' + (cfg.mode === 'google' ? 'users' : 'households') + '/' + cfg.hid + path + '.json?auth=' + encodeURIComponent(tok); }
  function runSync(manual) {
    var cfg = syncCfg(); if (!cfg || syncBusy) return Promise.resolve(); if (!(window.crypto && crypto.subtle)) { syncStatus = 'Sync needs https (or localhost).'; return Promise.resolve(); }
    syncBusy = true; var meta = syncMeta(), now = Date.now(), push = {}, applied = 0;
    return fbToken(cfg).then(function (tok) {
      return (cfg.google && cfg.mode !== 'google' && cfg.uid ? fetch(fbUrl(cfg, tok, '/members/' + cfg.uid), { method: 'PUT', body: JSON.stringify({ e: cfg.email || '', t: Date.now() }) }).then(function (r) { if (!r.ok) throw new Error('Could not join the family space'); return tok; }) : Promise.resolve(tok));
    }).then(function (tok) {
      return fetch(fbUrl(cfg, tok, '/items')).then(function (r) { if (!r.ok) throw new Error('Could not read the family space (check the database rules)'); return r.json(); }).then(function (remote) {
        remote = remote || {}; var jobs = [];
        cfg.cols.forEach(function (c) {
          meta[c] = meta[c] || {}; var local = {}, every = {}; db[c].forEach(function (x) { every[x.id] = 1; if (!x.private) local[x.id] = x; });
          Object.keys(local).forEach(function (id) { var m = meta[c][id], h = hsh(local[id]); if (!m) m = meta[c][id] = { h: '', t: 0 }; if (m.del) { m.del = false; m.h = ''; } if (m.h !== h) { m.h = h; m.t = now; m.dirty = true; } });
          Object.keys(meta[c]).forEach(function (id) { if (!local[id] && !meta[c][id].del) { meta[c][id].del = true; meta[c][id].t = now; meta[c][id].dirty = true; } });
          var ids = {}; Object.keys(meta[c]).forEach(function (i) { ids[i] = 1; }); Object.keys(remote).forEach(function (k) { if (k.indexOf(c + '_') === 0) ids[k.slice(c.length + 1)] = 1; });
          Object.keys(ids).forEach(function (id) {
            var rk = c + '_' + id, r = remote[rk], m = meta[c][id] || (meta[c][id] = { h: '', t: 0 });
            if (every[id] && !local[id] && r && r.t > m.t) return;   // private item: never overwritten by the family copy
            if (r && r.t > m.t) {                                   // remote is newer → take it
              if (r.d == null) { db[c] = db[c].filter(function (x) { return x.id !== id; }); m.del = true; m.t = r.t; m.dirty = false; applied++; }
              else jobs.push(dec(cfg.code, r.d).then(function (obj) { var i = db[c].findIndex(function (x) { return x.id === id; }); if (i < 0) db[c].push(obj); else db[c][i] = obj; m.h = hsh(obj); m.t = r.t; m.del = false; m.dirty = false; applied++; }).catch(function () { }));
            } else if (m.dirty || (!r && m.t && !m.del)) {            // ours is newer / not uploaded yet
              var o = m.del ? null : (db[c].filter(function (x) { return x.id === id; })[0]); var t = m.t;
              jobs.push((o ? enc(cfg.code, o) : Promise.resolve(null)).then(function (d) { push[rk] = { t: t, d: d }; m.dirty = false; }));
            }
          });
        });
        return Promise.all(jobs).then(function () { return tok; });
      }).then(function (tok) {
        if (!Object.keys(push).length) return;
        return fetch(fbUrl(cfg, tok, '/items'), { method: 'PATCH', body: JSON.stringify(push) }).then(function (r) { if (!r.ok) throw new Error('Could not write to the family space (check the database rules)'); });
      });
    }).then(function () {
      lsSet(METAKEY, JSON.stringify(meta)); cfg.last = Date.now(); lsSet(SYNCKEY, JSON.stringify(cfg)); syncStatus = 'Synced ' + new Date().toLocaleTimeString() + (applied ? ' · ' + applied + ' change' + (applied > 1 ? 's' : '') + ' received' : '');
      if (applied) { var keep = window.__afterSave; window.__afterSave = null; try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { } window.__afterSave = keep; if (!dlg.open) route(); }
    }).catch(function (e) { syncStatus = 'Sync problem: ' + e.message; if (manual) toast(syncStatus); }).then(function () { syncBusy = false; });
  }
  var prevAfter = window.__afterSave, syncT;
  window.__afterSave = function () { if (prevAfter) prevAfter(); if (syncCfg()) { clearTimeout(syncT); syncT = setTimeout(runSync, 2000); } };
  setInterval(function () { if (!document.hidden) runSync(); }, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) runSync(); });
  function newCode(all) { var a = crypto.getRandomValues(new Uint8Array(16)), al = 'abcdefghjkmnpqrstuvwxyz23456789', o = ''; for (var i = 0; i < 16; i++) { o += al[a[i] % al.length]; if (i % 4 === 3 && i < 15) o += '-'; } return (all ? 'e' : 'h') + o.slice(1); }   // first letter remembers the sharing preset: e = everything, h = household
  var PERSONAL = Object.keys(SHARE_ALL).concat(['nw']);
  function googleHtml() {
    var c = syncCfg();
    if (c && c.mode === 'google') return '<div class="card" style="margin-top:14px"><h2>☁️ Google account sync <span class="tag paid">on</span></h2><p>Signed in as <b>' + esc(c.email || '') + '</b>. Everything you enter is encrypted on this device and backed up to your Google-protected space, so the same data appears on your phone and computer.</p><div class="row"><button class="btn p" id="gsync">Sync now</button><button class="btn d" id="gout">Sign out</button></div><p class="mut" style="font-size:12px;margin:10px 0 0" id="gstat">' + esc(syncStatus || (c.last ? 'Last sync ' + new Date(c.last).toLocaleString() : 'Not synced yet')) + '</p></div>';
    if (c) return '';
    if (!(window.crypto && crypto.subtle)) return '';
    return '<div class="card" style="margin-top:14px"><h2>☁️ Sign in with Google (optional)</h2><p class="mut">Use the app on your phone <i>and</i> your computer with the same data. Sign in with your Google account; your data is <b>encrypted with a password only you know</b> before it is stored online.</p><div class="f">' + (BUILTIN ? '' : field('Firebase Web API key', 'gkey', '') + field('Firebase project ID', 'gproj', '') + field('Database URL', 'gurl', '', 'url', 'placeholder="https://your-project-default-rtdb.europe-west1.firebasedatabase.app"')) + field('Encryption password (use the same on every device)', 'gpass', '', 'password') + '</div><div class="row" style="margin-top:10px"><button class="btn p" id="glogin">Sign in with Google</button></div>' + (BUILTIN ? '</div>' :
      '<details style="margin-top:12px"><summary class="mut" style="cursor:pointer">One-time Firebase setup</summary><ol class="mut" style="font-size:13px"><li>Firebase console → Authentication → Sign-in method → enable <b>Google</b>.</li><li>Authentication → Settings → Authorized domains → add the address where you host this app.</li><li>Realtime Database → Rules → add:<pre style="background:var(--bg);padding:10px;border-radius:8px;overflow:auto">"users": { "$uid": { ".read": "auth.uid === $uid", ".write": "auth.uid === $uid" } }</pre></li><li>Project settings → copy the Web API key, project ID and database URL here.</li></ol><p class="mut" style="font-size:12px">If you lose the encryption password the cloud copy cannot be recovered.</p></details></div>');
  }
  function googleWire() {
    var c = syncCfg();
    if (c && c.mode === 'google') {
      $('#gsync').onclick = function () { syncStatus = 'Syncing…'; $('#gstat').textContent = syncStatus; runSync(true).then(function () { var e = $('#gstat'); if (e) e.textContent = syncStatus; }); };
      $('#gout').onclick = function () { ask('<h2>Sign out?</h2><p class="mut">Your data stays on this device; it just stops syncing.</p>', function () { fbAuth(c).then(function (a) { return a.signOut(); }).catch(function () { }); lsSet(SYNCKEY, null); lsSet(METAKEY, null); settings(); }, 'Sign out'); };
      return;
    }
    var b = $('#glogin'); if (!b) return;
    // Hosted on Firebase Hosting? Then the project's config is served at /__/firebase/init.json — no copy/paste needed.
    fetch('__/firebase/init.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.apiKey || !j.projectId) return; var url = j.databaseURL || ('https://' + j.projectId + '-default-rtdb.firebaseio.com');
      [['gkey', j.apiKey], ['gproj', j.projectId], ['gurl', url]].forEach(function (p) { var e = $('[name=' + p[0] + ']'); if (e) { e.value = p[1]; var w = e.closest('div'); if (w) w.hidden = true; } });
      var n = document.createElement('p'); n.className = 'mut'; n.style.fontSize = '13px'; n.textContent = '✅ This app is hosted on your Firebase project, so it is already connected. Just choose an encryption password.'; b.parentNode.parentNode.insertBefore(n, b.parentNode);
    }).catch(function () { });
    b.onclick = function () {
      var fv = function (n, d) { var e = $('[name=' + n + ']'); return e ? e.value.trim() : d; };
      var key = fv('gkey', BUILTIN.apiKey), proj = fv('gproj', BUILTIN.projectId), url = fv('gurl', BUILTIN.url), pass = $('[name=gpass]').value;
      if (!key || !proj || !/^https:\/\//.test(url) || pass.length < 6) { toast(BUILTIN ? 'Choose a password with at least 6 characters' : 'Fill in all four fields (password: at least 6 characters)'); return; }
      var cfg = { mode: 'google', apiKey: key, projectId: proj, url: url, code: pass };
      googleLogin(cfg).then(function (u) { cfg.hid = u.uid; cfg.email = u.email; cfg.cols = PERSONAL.slice(); lsSet(SYNCKEY, JSON.stringify(cfg)); lsSet(METAKEY, null); syncStatus = 'Syncing…'; settings(); return runSync(true).then(function () { settings(); }); }).catch(function (e) { toast('Google sign-in failed: ' + (e.message || e)); });
    };
  }
  /* ---------- Onyx account: Google sign-in + one shared space that you can invite people to by email ---------- */
  function ekey(e) { return String(e || '').trim().toLowerCase().replace(/\./g, ','); }
  function rtdb(path, tok, method, body) {
    return fetch(BUILTIN.url + '/' + path + '.json?auth=' + encodeURIComponent(tok), { method: method || 'GET', body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (r) { if (!r.ok) { var e = new Error('database ' + r.status); e.status = r.status; throw e; } return r.json(); });
  }
  function acctBase() { return { mode: 'acct', google: true, url: BUILTIN.url, apiKey: BUILTIN.apiKey, projectId: BUILTIN.projectId }; }
  var acctBusy = false, acctPeople = null, acctInv = [];
  function acctLogin() {
    if (acctBusy) return; acctBusy = true; var base = acctBase(); toast('Opening Google…');
    return googleLogin(base).then(function (u) {
      return googleToken(base).then(function (tok) {
        return rtdb('users/' + u.uid + '/acct', tok).then(function (a) {
          if (a && a.code) return a;
          var code = newCode(true);
          return sha(code).then(function (hid) {
            return rtdb('households/' + hid + '/members/' + u.uid, tok, 'PUT', { e: u.email || '', n: u.name || '', t: Date.now(), o: 1 })
              .then(function () { return rtdb('users/' + u.uid + '/acct', tok, 'PUT', { code: code, hid: hid }); }).then(function () { return { code: code, hid: hid }; });
          });
        }).then(function (a) {
          lsSet(SYNCKEY, JSON.stringify(Object.assign(base, { code: a.code, hid: a.hid, uid: u.uid, email: u.email, name: u.name || '', cols: PERSONAL.slice() }))); lsSet(METAKEY, null);
          syncStatus = 'Syncing…'; acctRefresh();
          return runSync(true).then(function () { toast('Signed in as ' + u.email); acctRefresh(); return acctInvites(true); });
        });
      });
    }).catch(function (e) { toast('Google sign-in failed: ' + ((e && e.message) || e)); }).then(function () { acctBusy = false; });
  }
  function acctRefresh() { if (dlg.open) return; if (location.hash.indexOf('#/settings') === 0) settings(); else route(); }
  function acctInvites(show) {
    var c = syncCfg(); if (!c || c.mode !== 'acct') return Promise.resolve([]);
    return googleToken(c).then(function (tok) { return rtdb('invites/' + ekey(c.email), tok); }).catch(function () { return null; }).then(function (inv) {
      inv = inv || {}; acctInv = Object.keys(inv).filter(function (h) { return h !== c.hid && inv[h] && inv[h].code; }).map(function (h) { return Object.assign({ hid: h }, inv[h]); });
      if (acctInv.length && show && !dlg.open) inviteAsk(acctInv[0]);
      return acctInv;
    });
  }
  function inviteAsk(i) {
    ask('<h2>Invitation to a shared account</h2><p><b>' + esc(i.fromName || i.from || '') + '</b> <span class="mut">' + esc(i.from || '') + '</span></p><p>invited you to share their Onyx account. You will both see and edit the same bills, expenses, income and goals.</p><p class="mut" style="font-size:13px">What you have now is joined with their data. Items you mark as Private (only me) stay yours.</p><p><button type="button" class="btn s d" id="idecl">Decline</button></p>', function () { inviteAccept(i); }, 'Join account');
    var d = dlg.querySelector('#idecl'); if (d) d.onclick = function () { var c = syncCfg(); dlg.close('x'); googleToken(c).then(function (tok) { return rtdb('invites/' + ekey(c.email) + '/' + i.hid, tok, 'DELETE'); }).then(function () { toast('Invitation declined'); acctInv = acctInv.filter(function (x) { return x.hid !== i.hid; }); acctRefresh(); }).catch(function (e) { toast(e.message); }); };
  }
  function inviteAccept(i) {
    var c = syncCfg(); if (!c) return;
    sha(i.code).then(function (h) { if (h !== i.hid) throw new Error('This invitation is not valid'); return googleToken(c); }).then(function (tok) {
      var me = { e: c.email || '', n: c.name || '', t: Date.now() }, old = c.hid, k = ekey(c.email), skip = function () { };
      return rtdb('households/' + i.hid + '/members/' + c.uid, tok, 'PUT', me)
        .then(function () { return rtdb('users/' + c.uid + '/acct', tok, 'PUT', { code: i.code, hid: i.hid }); })
        .then(function () { return rtdb('households/' + old + '/members/' + c.uid, tok, 'DELETE').catch(skip); })
        .then(function () { return rtdb('invites/' + k + '/' + i.hid, tok, 'DELETE').catch(skip); })
        .then(function () { return rtdb('households/' + i.hid + '/invited/' + k, tok, 'DELETE').catch(skip); });
    }).then(function () {
      c.code = i.code; c.hid = i.hid; c.cols = PERSONAL.slice(); lsSet(SYNCKEY, JSON.stringify(c)); lsSet(METAKEY, null); acctPeople = null;
      acctInv = acctInv.filter(function (x) { return x.hid !== i.hid; }); syncStatus = 'Syncing…'; acctRefresh();
      return runSync(true).then(function () { toast('Shared account joined'); acctRefresh(); });
    }).catch(function (e) { toast('Could not join: ' + ((e && e.message) || e)); });
  }
  function acctLoadPeople() {
    var c = syncCfg(); if (!c || c.mode !== 'acct') return;
    googleToken(c).then(function (tok) { return Promise.all([rtdb('households/' + c.hid + '/members', tok), rtdb('households/' + c.hid + '/invited', tok)]); }).then(function (r) {
      acctPeople = { m: r[0] || {}, i: r[1] || {} }; var box = $('#apeople'); if (box) { box.innerHTML = acctPeopleHtml(c); acctPeopleWire(c); }
    }).catch(function () { acctPeople = { m: {}, i: {} }; var box = $('#apeople'); if (box) box.innerHTML = '<p class="mut">Could not load the people in this account.</p>'; });
  }
  function acctPeopleHtml(c) {
    if (!acctPeople) return '<p class="mut">Loading…</p>';
    var m = acctPeople.m, rows = Object.keys(m).map(function (u) { var x = m[u] || {}; return '<tr><td><b>' + esc(x.n || x.e || 'Member') + '</b>' + (u === c.uid ? ' <span class="tag">you</span>' : '') + '<div class="mut">' + esc(x.e || '') + '</div></td><td class="r">' + (u === c.uid ? '' : '<button class="btn s d" data-rmm="' + esc(u) + '">Remove</button>') + '</td></tr>'; });
    Object.keys(acctPeople.i).forEach(function (k) { var x = acctPeople.i[k] || {}; rows.push('<tr><td><b>' + esc(x.e || k.replace(/,/g, '.')) + '</b> <span class="tag sent">invited</span><div class="mut">Waiting for them to sign in with this email</div></td><td class="r"><button class="btn s" data-rmi="' + esc(k) + '">Cancel</button></td></tr>'); });
    return rows.length ? '<table><tbody>' + rows.join('') + '</tbody></table>' : '<p class="mut">Only you for now.</p>';
  }
  function acctPeopleWire(c) {
    view.querySelectorAll('[data-rmm]').forEach(function (b) { b.onclick = function () { ask('<h2>Remove this person?</h2><p class="mut">They stop receiving changes. What they already have on their phone stays there.</p>', function () { googleToken(c).then(function (tok) { return rtdb('households/' + c.hid + '/members/' + b.dataset.rmm, tok, 'DELETE'); }).then(function () { toast('Removed'); acctLoadPeople(); }).catch(function (e) { toast(e.message); }); }, 'Remove'); }; });
    view.querySelectorAll('[data-rmi]').forEach(function (b) { b.onclick = function () { var k = b.dataset.rmi; googleToken(c).then(function (tok) { return rtdb('invites/' + k + '/' + c.hid, tok, 'DELETE').catch(function () { }).then(function () { return rtdb('households/' + c.hid + '/invited/' + k, tok, 'DELETE'); }); }).then(function () { toast('Invitation cancelled'); acctLoadPeople(); }).catch(function (e) { toast(e.message); }); }; });
  }
  function acctInvite(email) {
    var c = syncCfg(); email = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Enter a valid email'); return; }
    if (email === String(c.email || '').toLowerCase()) { toast('That is your own email'); return; }
    var k = ekey(email);
    googleToken(c).then(function (tok) {
      return rtdb('invites/' + k + '/' + c.hid, tok, 'PUT', { code: c.code, from: c.email || '', fromName: c.name || '', t: Date.now() })
        .then(function () { return rtdb('households/' + c.hid + '/invited/' + k, tok, 'PUT', { e: email, t: Date.now() }); });
    }).then(function () {
      acctLoadPeople(); var inp = $('[name=aemail]'); if (inp) inp.value = '';
      var msg = 'Convidei-te para a minha conta no Onyx. Abre https://joaoantunesss.github.io/ledgerly/#/convite (ou instala a app em https://awdigital.pt/onyx/) e entra com o Google usando ' + email + '. O convite aparece logo a seguir.';
      ask('<h2>Invitation sent</h2><p>Tell them to install Onyx and <b>sign in with Google</b> using:</p><p><b>' + esc(email) + '</b></p><p class="mut">The invitation shows up as soon as they sign in.</p>', function () {
        if (APK) nat('Share', 'share', { text: msg, dialogTitle: 'Send the invitation' }).catch(function () { });
        else if (navigator.share) navigator.share({ text: msg }).catch(function () { });
        else if (navigator.clipboard) navigator.clipboard.writeText(msg).then(function () { toast('Message copied'); });
      }, 'Send them a message');
    }).catch(function (e) { toast(e.status === 401 || e.status === 403 ? 'Invitations are not switched on in the database yet' : 'Could not invite: ' + e.message); });
  }
  function acctHtml(c) {
    if (!c) return '<div class="card acct" style="margin-top:14px"><h2>☁️ Onyx account</h2><p class="mut">Sign in with Google to keep the same data on your phone and computer, and to share the account with your partner or family by email.</p><div class="row"><button class="btn p" data-act="glogin">Sign in with Google</button></div><p class="mut" style="font-size:12px;margin:10px 0 0">Optional. Without an account everything stays only on this device.</p></div>';
    return '<div class="card acct" style="margin-top:14px"><h2>☁️ Onyx account <span class="tag paid">on</span></h2><p class="mut" style="margin:0 0 10px">Signed in as <b>' + esc(c.email || '') + '</b></p>' +
      (acctInv.length ? '<div class="card" style="margin:0 0 12px;border-color:var(--acc)"><b>' + esc(acctInv[0].fromName || acctInv[0].from) + '</b> <span>invited you to their account.</span> <button class="btn s p" id="ainv">See invitation</button></div>' : '') +
      '<h2 style="font-size:15px;margin:6px 0">People in this account</h2><div id="apeople">' + acctPeopleHtml(c) + '</div>' +
      '<div class="row" style="margin-top:12px;align-items:flex-end"><div style="flex:1;min-width:200px"><label>Invite by email</label><input name="aemail" type="email" inputmode="email" autocomplete="off" placeholder="name@gmail.com"></div><button class="btn p" id="ainvite">Invite</button></div>' +
      '<p class="mut" style="font-size:12px;margin:8px 0 12px">The other person signs in to Onyx with that Google email and accepts. From then on you both see the same data. Mark single items as Private (only me) to keep them out.</p>' +
      '<div class="row"><button class="btn" id="async">Sync now</button><button class="btn d" id="aout">Sign out</button></div><p class="mut" style="font-size:12px;margin:10px 0 0" id="astat">' + esc(syncStatus || (c.last ? 'Last sync ' + new Date(c.last).toLocaleString() : 'Not synced yet')) + '</p></div>';
  }
  function acctWire(c) {
    if (!c) return;
    if (!acctPeople) acctLoadPeople(); else acctPeopleWire(c);
    var ai = $('#ainv'); if (ai) ai.onclick = function () { inviteAsk(acctInv[0]); };
    $('#ainvite').onclick = function () { acctInvite($('[name=aemail]').value); };
    $('#async').onclick = function () { syncStatus = 'Syncing…'; $('#astat').textContent = syncStatus; runSync(true).then(function () { var e = $('#astat'); if (e) e.textContent = syncStatus; return acctInvites(false); }).then(function (l) { if (l && l.length) settings(); }); };
    $('#aout').onclick = function () { ask('<h2>Sign out?</h2><p class="mut">Your data stays on this device; it just stops syncing.</p>', function () { fbAuth(c).then(function (a) { return a.signOut(); }).catch(function () { }); if (APK) nat('FirebaseAuthentication', 'signOut').catch(function () { }); lsSet(SYNCKEY, null); lsSet(METAKEY, null); acctPeople = null; acctInv = []; settings(); }, 'Sign out'); };
  }
  function familyHtml() {
    var c = syncCfg(), secure = !!(window.crypto && crypto.subtle);
    if (c && c.mode === 'acct') return acctHtml(c);
    if (c && c.mode === 'google') return googleHtml();
    if (!c) return acctHtml(null) + (secure ? '<details style="margin-top:12px"><summary class="mut" style="cursor:pointer">Other ways to sync (family code, password)</summary>' + familyHtml2(c, secure) + googleHtml() + '</details>' : '');
    return familyHtml2(c, secure);
  }
  function familyHtml2(c, secure) {
    if (c) return '<div class="card" style="margin-top:14px"><h2>👨‍👩‍👧 Family space <span class="tag paid">on</span></h2>' + (c.email ? '<p class="mut" style="margin:0 0 6px">Signed in as <b>' + esc(c.email) + '</b></p>' : '') + '<p>Family code: <code style="font-size:15px">' + esc(c.code) + '</code> <button class="btn s" id="fcopy">Copy</button></p><p class="mut" style="font-size:12px;margin:6px 0">Share it only through a private channel. Anyone with the code can read and edit the shared data.</p>' +
      '<div class="row" style="margin:10px 0">' + Object.keys(SHARE_ALL).map(function (k) { return '<label style="display:flex;gap:6px;align-items:center;margin:0;font-weight:500"><input type="checkbox" style="width:auto" data-sc="' + k + '" ' + (c.cols.indexOf(k) > -1 ? 'checked' : '') + '> ' + SHARE_ALL[k] + '</label>'; }).join('') + '</div>' +
      '<div class="row" style="margin-bottom:10px"><button class="btn s" data-preset="all">Share everything (couple)</button><button class="btn s" data-preset="house">Household only</button></div><p class="mut" style="font-size:12px;margin:0 0 10px">You can still mark single items as <b>Private (only me)</b> — a surprise gift, a personal account — and they will not sync.</p>' +
      '<div class="row"><button class="btn p" id="fsync">Sync now</button><button class="btn d" id="fleave">Leave family space</button></div><p class="mut" style="font-size:12px;margin:10px 0 0" id="fstat">' + esc(syncStatus || (c.last ? 'Last sync ' + new Date(c.last).toLocaleString() : 'Not synced yet')) + '</p></div>';
    return '<div class="card" style="margin-top:14px"><h2>👨‍👩‍👧 Family space (optional)</h2><p class="mut">Share household bills, subscriptions, loans, goals and more with your family on all your devices. Data is <b>encrypted on your device</b> before it is stored online, so the database only ever sees scrambled text. You choose how much to share: just the household, or <b>everything including salaries</b> if you manage money together as a couple.</p>' +
      (secure ? '<div class="f">' + (BUILTIN ? '' : field('Firebase Realtime Database URL', 'fburl', '', 'url', 'placeholder="https://your-project-default-rtdb.europe-west1.firebasedatabase.app"') + field('Firebase Web API key', 'fbkey', '')) + '<div class="w"><label>What do you share?</label><select name="fpreset"><option value="house">Household only — bills, subscriptions, loans, goals… (salary and business stay private)</option><option value="all">Everything — we share it all, salaries included (couples)</option></select></div></div><div class="row" style="margin-top:10px"><button class="btn p" id="fcreate">' + (BUILTIN ? 'Sign in with Google and create' : 'Create family space') + '</button><button class="btn" id="fjoin">' + (BUILTIN ? 'Sign in with Google and join with a code' : 'Join with a code') + '</button></div>' + (BUILTIN ? '<p class="mut" style="font-size:12px;margin:10px 0 0">Each person signs in with their own Google account. Only people who have the family code can open the shared space, and everything is encrypted with that code.</p>' :
        '<details style="margin-top:12px"><summary class="mut" style="cursor:pointer">One-time Firebase setup</summary><ol class="mut" style="font-size:13px"><li>Firebase console → Authentication → Sign-in method → enable <b>Anonymous</b>.</li><li>Realtime Database → Rules → add: <pre style="background:var(--bg);padding:10px;border-radius:8px;overflow:auto">"households": { "$hid": { ".read": "auth != null", ".write": "auth != null" } }</pre></li><li>Project settings → copy the Web API key and the database URL here.</li></ol></details>') : '<p class="mut">Family sync needs this page to be served over https (for example GitHub Pages).</p>') + '</div>';
  }
  function familyWire() {
    var c = syncCfg(); if (c && c.mode === 'acct') { acctWire(c); return; } googleWire(); if (c && c.mode === 'google') return;
    if (c) {
      $('#fcopy').onclick = function () { (navigator.clipboard ? navigator.clipboard.writeText(c.code) : Promise.reject()).then(function () { toast('Code copied'); }, function () { prompt('Copy the code', c.code); }); };
      $('#fsync').onclick = function () { syncStatus = 'Syncing…'; $('#fstat').textContent = syncStatus; runSync(true).then(function () { var e = $('#fstat'); if (e) e.textContent = syncStatus; }); };
      view.querySelectorAll('[data-sc]').forEach(function (cb) { cb.onchange = function () { var cols = []; view.querySelectorAll('[data-sc]').forEach(function (x) { if (x.checked) cols.push(x.dataset.sc); }); c.cols = cols; lsSet(SYNCKEY, JSON.stringify(c)); toast('Saved — applies on the next sync'); }; });
      view.querySelectorAll('[data-preset]').forEach(function (b) { b.onclick = function () { c.cols = b.dataset.preset === 'all' ? Object.keys(SHARE_ALL) : SHARE_DEFAULT.slice(); lsSet(SYNCKEY, JSON.stringify(c)); toast('Saved — applies on the next sync'); settings(); }; });
      $('#fleave').onclick = function () { ask('<h2>Leave the family space?</h2><p class="mut">Your data stays on this device; it just stops syncing. Other members keep theirs.</p>', function () { if (c.google) fbAuth(c).then(function (a) { return a.signOut(); }).catch(function () { }); lsSet(SYNCKEY, null); lsSet(METAKEY, null); settings(); }, 'Leave'); };
      return;
    }
    var go = function (code) {
      var cols = code.charAt(0) === 'e' ? Object.keys(SHARE_ALL) : SHARE_DEFAULT.slice();
      if (BUILTIN) {
        var base = { url: BUILTIN.url, apiKey: BUILTIN.apiKey, projectId: BUILTIN.projectId, google: true };
        googleLogin(base).then(function (u) { return sha(code).then(function (hid) { lsSet(SYNCKEY, JSON.stringify(Object.assign(base, { code: code, hid: hid, cols: cols, uid: u.uid, email: u.email }))); lsSet(METAKEY, null); syncStatus = 'Syncing…'; settings(); return runSync(true).then(function () { settings(); }); }); }).catch(function (e) { toast('Google sign-in failed: ' + (e.message || e)); });
        return;
      }
      var url = ($('[name=fburl]').value || '').trim(), key = ($('[name=fbkey]').value || '').trim(); if (!/^https:\/\/.+/.test(url) || !key) { toast('Enter the database URL and the API key first'); return; }
      sha(code).then(function (hid) { lsSet(SYNCKEY, JSON.stringify({ url: url, apiKey: key, code: code, hid: hid, cols: cols })); lsSet(METAKEY, null); syncStatus = 'Syncing…'; settings(); return runSync(true).then(function () { settings(); }); });
    };
    $('#fcreate').onclick = function () { go(newCode($('[name=fpreset]').value === 'all')); };
    $('#fjoin').onclick = function () { ask('<h2>Join a family space</h2><div class="f">' + field('Family code', 'code', '', 'text', 'placeholder="xxxx-xxxx-xxxx-xxxx" required') + '</div>', function (d) { var cd = val(d, 'code').toLowerCase().replace(/\s/g, ''); if (cd.length < 12) { toast('That code looks too short'); return; } go(cd); }, 'Join'); };
  }
  setTimeout(function () { var c = syncCfg(); if (c) runSync().then(function () { if (c.mode === 'acct') return acctInvites(true).then(function (l) { if (l.length) acctRefresh(); }); }); }, 1200);
  window.__ledgerly = window.__ledgerly || {}; window.__ledgerly.runSync = runSync; window.__famOn = function () { return !!syncCfg(); };

  function billCard(t) {
    var l = byType(t), T = BT[t], last = l[l.length - 1], prev = l[l.length - 2];
    var yoyB = l.filter(function (b) { var d = (new Date(last.date) - new Date(b.date)) / 864e5; return d > 330 && d < 400; }).pop();
    var h = '<div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between"><h2 style="margin:0;color:' + T.c + '">' + T.l + '</h2><span class="mut">' + l.length + ' bills' + (T.u ? ' · <a href="#" data-fc="' + t + '" onclick="return false">Forecast next bill</a>' : '') + '</span></div>';
    var summary = [];
    if (prev) { var w = why(prev, last), c = pct(last.amount, prev.amount); summary.push('<div class="card kpi ' + (c > 0.5 ? 'bad' : c < -0.5 ? 'ok' : '') + '"><small>Last bill vs previous</small><b>' + fp(c) + '</b><small>' + (w.d >= 0 ? '+' : '') + money(w.d) + (w.price != null ? ' · ' + (w.price >= 0 ? '+' : '') + money(w.price) + ' from price per ' + T.u + ', ' + (w.usage >= 0 ? '+' : '') + money(w.usage) + ' from usage' : '') + '</small></div>'); }
    if (yoyB) { var cy = pct(last.amount, yoyB.amount); summary.push('<div class="card kpi ' + (cy > 0.5 ? 'bad' : cy < -0.5 ? 'ok' : '') + '"><small>vs a year ago</small><b>' + fp(cy) + '</b><small>' + money(yoyB.amount) + ' → ' + money(last.amount) + '</small></div>'); }
    if (billUnit(last) != null) { var u0 = l.filter(function (b) { return billUnit(b) != null; })[0], cu = pct(billUnit(last), billUnit(u0)); summary.push('<div class="card kpi ' + (cu > 0.5 ? 'bad' : '') + '"><small>Price per ' + T.u + ' now</small><b>' + money(billUnit(last)) + '</b><small>' + fp(cu) + ' since ' + fdate(u0.date) + '</small></div>'); }
    if (db.settings.people > 1) summary.push('<div class="card kpi"><small>Last bill per person (' + db.settings.people + ')</small><b>' + money(last.amount / db.settings.people) + '</b></div>');
    h += '<div class="grid g4" style="margin:12px 0">' + summary.join('') + '</div>';
    h += '<div class="grid g2"><div><small class="mut">Amount per bill</small>' + lineChart(l, function (b) { return b.amount; }, T.c, money) + '</div>' +
      (T.u && l.filter(function (b) { return billUnit(b) != null; }).length > 1 ? '<div><small class="mut">Price per ' + T.u + ' (what you really pay, fees included)</small>' + lineChart(l.filter(function (b) { return billUnit(b) != null; }), billUnit, '#c0262d', function (v) { return v.toFixed(3); }) + '</div>' : '') + '</div>';
    h += '<table style="margin-top:10px"><thead><tr><th>Date</th><th>Provider</th>' + (T.u ? '<th class="r">' + T.u + '</th><th class="r">Per ' + T.u + '</th>' : '') + '<th class="r">Amount</th><th class="r">Change</th><th></th></tr></thead><tbody>' + l.slice().reverse().map(function (b, i, arr) {
      var pv = arr[i + 1], c = pv ? pct(b.amount, pv.amount) : null;
      return '<tr><td class="mut">' + fdate(b.date) + '</td><td>' + esc(b.provider) + (b.file ? ' <a href="#" data-f="' + b.id + '" title="Open attachment">📎</a>' : '') + (b.due && b.paid === false ? ' <span class="tag ' + (b.due < today() ? 'overdue' : 'sent') + '">due ' + fdate(b.due) + '</span>' : '') + '</td>' + (T.u ? '<td class="r">' + (b.usage || '—') + '</td><td class="r">' + (billUnit(b) != null ? billUnit(b).toFixed(3) : '—') + '</td>' : '') + '<td class="r"><b>' + money(b.amount) + '</b></td><td class="r"><span class="tag ' + (c > 0.5 ? 'overdue' : c < -0.5 ? 'paid' : '') + '">' + fp(c) + '</span></td><td class="r"><button class="btn s" data-e="' + b.id + '">Edit</button></td></tr>';
    }).join('') + '</tbody></table></div>';
    return h.replace(/<\/div>$/, offerBox(t, l) + '</div>');
  }
  function billForm(b, pre, file) {
    if (file) { pre = pre || {}; pre._file = file; }
    b = b || Object.assign({ id: uid(), type: 'electricity', provider: '', date: today(), amount: '', usage: '', note: '' }, pre ? { type: pre.type, provider: pre.provider, date: pre.date, amount: pre.amount, usage: pre.usage } : {});
    var isNew = !db.bills.some(function (x) { return x.id === b.id; });
    ask('<h2>' + (isNew ? 'Add bill' : 'Edit bill') + '</h2>' + (pre ? '<p class="mut">Read from your file — please check the values.</p>' : '') + '<div class="f"><div><label>Type</label><select name="type">' + Object.keys(BT).map(function (t) { return '<option value="' + t + '" ' + (t === b.type ? 'selected' : '') + '>' + BT[t].l + '</option>'; }).join('') + '</select></div>' +
      field('Bill date', 'date', b.date, 'date') + field('Payment due (optional)', 'due', b.due || '', 'date') + field('Provider', 'provider', b.provider) + field('Total amount', 'amount', b.amount, 'text', 'inputmode="decimal" required') + field('Usage (kWh / m³)', 'usage', b.usage, 'text', 'inputmode="decimal"') + field('Note', 'note', b.note) + '<div><label>Paid?</label><select name="paid"><option value="1" ' + (b.paid !== false ? 'selected' : '') + '>Paid</option><option value="0" ' + (b.paid === false ? 'selected' : '') + '>Not paid yet</option></select></div>' + attachField(b, pre && pre._file) + '</div>' +
      '<p class="mut" style="font-size:12px">Tip: enter the <b>total you paid</b>, fixed fees included — the price per unit then shows what you really pay.</p>' + (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete bill</button></p>'), function (d) {
      if (!num(val(d, 'amount'))) { toast('Amount is required'); return; }
      b.type = val(d, 'type'); b.date = val(d, 'date') || today(); b.provider = val(d, 'provider'); b.amount = num(val(d, 'amount')); b.usage = num(val(d, 'usage')); b.note = val(d, 'note'); b.due = val(d, 'due'); b.paid = val(d, 'paid') !== '0';
      saveAttach(b, d, pre && pre._file);
      if (isNew) db.bills.push(b); save(); bills(); toast('Bill saved');
    });
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { db.bills = db.bills.filter(function (x) { return x.id !== b.id; }); save(); dlg.close('x'); bills(); };
  }

  /* Import: PDFs are read as text (pdf.js); photos / scanned pages go through OCR (Tesseract.js). Both run in the browser.
     The libraries load from a CDN the first time you use the button. */
  function loadScript(src) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { no(new Error('Could not load ' + src)); }; document.head.appendChild(s); }); }
  function parseBill(text) {
    var t = text.replace(/ /g, ' '), low = t.toLowerCase(), o = {};
    o.type = /kwh|eletric|electric|\bluz\b|energia/.test(low) ? 'electricity' : /m3|m³|[aá]gua|water|saneamento|epal|[aá]guas/.test(low) ? (/\bg[aá]s\b|natural/.test(low) && !/[aá]gua/.test(low) ? 'gas' : 'water') : /\bg[aá]s\b/.test(low) ? 'gas' : /internet|fibra|\btv\b/.test(low) ? 'internet' : 'other';
    var n = '(\\d{1,3}(?:[.\\s]\\d{3})*(?:[.,]\\d{1,3})?|\\d+(?:[.,]\\d+)?)', toNum = function (x) { x = x.replace(/\s/g, ''); if (/,\d{1,3}$/.test(x)) x = x.replace(/\./g, '').replace(',', '.'); else x = x.replace(/,/g, ''); return parseFloat(x); };
    var u = t.match(new RegExp(n + '\\s*(kwh|m3|m³)', 'i')); if (u) o.usage = toNum(u[1]);
    var tot = null, re = new RegExp('(total(?:\\s+a\\s+pagar|\\s+due|\\s+fatura)?|a\\s+pagar|amount\\s+due|valor\\s+a\\s+pagar)[^\\d\\n]{0,25}' + n + '\\s*(?:€|eur)?', 'ig'), m;
    while ((m = re.exec(t))) { var v = toNum(m[2]); if (v > 0 && (tot == null || v > tot)) tot = v; }
    if (tot == null) { var all = (t.match(new RegExp(n + '\\s*(?:€|eur)', 'ig')) || []).map(function (x) { return toNum(x.replace(/[^\d.,\s]/g, '').trim()); }).filter(function (x) { return x > 0; }); if (all.length) tot = Math.max.apply(null, all); }
    if (tot != null) o.amount = tot;
    var d = t.match(/(\d{4})[-\/.](\d{2})[-\/.](\d{2})/), d2 = t.match(/(\d{2})[-\/.](\d{2})[-\/.](\d{4})/);
    if (d) o.date = d[1] + '-' + d[2] + '-' + d[3]; else if (d2) o.date = d2[3] + '-' + d2[2] + '-' + d2[1];
    var prov = low.match(/edp|endesa|iberdrola|galp|goldenergy|su eletricidade|epal|[aá]guas de [a-zà-ú]+|nos|meo|vodafone|nowo/); if (prov) o.provider = prov[0].replace(/^./, function (c) { return c.toUpperCase(); });
    return o;
  }
  function importBill(file) {
    toast('Reading ' + file.name + '…');
    var job = file.type === 'application/pdf' ? readPdf(file) : readImage(file);
    job.then(function (text) {
      var r = parseBill(text); if (!r.amount && !r.usage) toast('Could not find the amounts — fill them in by hand');
      billForm(null, r, file);
    }).catch(function (e) { console.error(e); toast('Could not read that file. You can add the bill by hand.'); billForm(null, null, file); });
  }
  function readPdf(file) {
    var V = '3.11.174', B = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + V + '/';
    return loadScript(B + 'pdf.min.js').then(function () {
      pdfjsLib.GlobalWorkerOptions.workerSrc = B + 'pdf.worker.min.js';
      return file.arrayBuffer();
    }).then(function (buf) { return pdfjsLib.getDocument({ data: buf }).promise; }).then(function (pdf) {
      var pages = []; for (var i = 1; i <= Math.min(pdf.numPages, 4); i++) pages.push(pdf.getPage(i).then(function (p) { return p.getTextContent(); }).then(function (c) { return c.items.map(function (x) { return x.str; }).join(' '); }));
      return Promise.all(pages);
    }).then(function (t) { return t.join('\n'); });
  }
  function readImage(file) {
    return loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js').then(function () { return Tesseract.recognize(file, 'por+eng'); }).then(function (r) { return r.data.text; });
  }

  /* ---------- My bills: any invoice or receipt, read locally (QR code) and by AI, waiting until you mark it paid ----------
     1. The Portuguese tax QR code (Portaria 195/2020) is read on the device: issuer NIF, buyer NIF, document type, date, nº,
        ATCUD, VAT and total — exact and private. 2. The Groq AI reads what the QR does not have (kind of bill, kWh, policy nº,
        Multibanco reference, due date, products with warranty). 3. Rules remembered per company fill in the rest.
     Home utilities are stored as bills (Utilities charts keep working); everything else as an expense. */
  var DK = {
    electricity: { l: 'Electricity', i: '💡', bill: 'electricity', irs: 'geral' }, water: { l: 'Water', i: '💧', bill: 'water', irs: 'geral' }, gas: { l: 'Gas', i: '🔥', bill: 'gas', irs: 'geral' },
    internet: { l: 'Internet / TV', i: '📡', bill: 'internet', irs: 'geral' }, mobile: { l: 'Mobile', i: '📱', bill: 'mobile', irs: 'geral' }, insurance: { l: 'Insurance', i: '🛡️', bill: 'insurance', irs: 'geral' },
    rent: { l: 'Rent / condo', i: '🏠', bill: 'rent', irs: 'habitacao' }, tax: { l: 'Taxes', i: '🏛️', cat: 'Taxes & fees', irs: 'nao' }, health: { l: 'Health', i: '🩺', cat: 'Health', irs: 'saude' },
    education: { l: 'Education', i: '🎓', cat: 'Education', irs: 'educacao' }, groceries: { l: 'Groceries', i: '🛒', cat: 'Groceries', irs: 'geral' }, food: { l: 'Restaurants', i: '🍽️', cat: 'Food & drinks', irs: 'iva_rest' },
    fuel: { l: 'Fuel', i: '⛽', cat: 'Fuel', irs: 'geral' }, shopping: { l: 'Shopping', i: '🛍️', cat: 'Shopping', irs: 'geral' }, car: { l: 'Car', i: '🚗', cat: 'Car', irs: 'iva_auto' },
    services: { l: 'Services', i: '🧰', cat: 'Services', irs: 'geral' }, travel: { l: 'Transport & travel', i: '🚆', cat: 'Travel', irs: 'geral' }, other: { l: 'Other', i: '📄', cat: 'Other', irs: 'geral' }
  };
  var DKI = {"electricity": "<path d=\"M13 2 4 14h7l-1 8 9-12h-7z\"/>", "water": "<path d=\"M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.500 10 12 3 12 3z\"/>", "gas": "<path d=\"M12 21a6.500 6.500 0 0 0 6.500-6.500C18.500 9 13 8 13.500 3 9 5 8.500 9 9 11.500 7.500 11 7 9.500 7 9.500c-1 1.500-1.500 3-1.500 5A6.500 6.500 0 0 0 12 21z\"/>", "internet": "<path d=\"M2.500 9a14 14 0 0 1 19 0M6 12.700a9 9 0 0 1 12 0M9.300 16.300a4.200 4.200 0 0 1 5.400 0\"/><circle cx=\"12\" cy=\"19.500\" r=\".6\"/>", "mobile": "<rect x=\"7\" y=\"2.500\" width=\"10\" height=\"19\" rx=\"2.200\"/><path d=\"M11 18.500h2\"/>", "insurance": "<path d=\"M12 3 4.500 6v5.500c0 4.500 3.200 8.300 7.500 9.500 4.300-1.200 7.500-5 7.500-9.500V6z\"/>", "rent": "<path d=\"M3 10.500 12 3l9 7.500V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z\"/>", "tax": "<path d=\"M3 9.500 12 4l9 5.500M5 10v8M9.500 10v8M14.500 10v8M19 10v8M3 21h18\"/>", "health": "<path d=\"M9 3h6v6h6v6h-6v6H9v-6H3V9h6z\"/>", "education": "<path d=\"M2 9l10-5 10 5-10 5z\"/><path d=\"M6 11.500V17c3 2.500 9 2.500 12 0v-5.500\"/>", "groceries": "<path d=\"M3 4h2.500l2.200 11h10l2-8H6.500\"/><circle cx=\"9\" cy=\"19.500\" r=\"1.300\"/><circle cx=\"16.500\" cy=\"19.500\" r=\"1.300\"/>", "food": "<path d=\"M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21v-7h-3V7c0-2.500 1.500-4 3-4z\"/>", "fuel": "<path d=\"M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10\"/><path d=\"M14 13h2a1.500 1.500 0 0 1 1.500 1.500V17a1.500 1.500 0 0 0 3 0V9l-3-3\"/>", "shopping": "<path d=\"M5 8h14l1 13H4z\"/><path d=\"M8.500 8a3.500 3.500 0 0 1 7 0\"/>", "car": "<path d=\"M4 16v-4l2-5.500A2 2 0 0 1 8 5h8a2 2 0 0 1 2 1.500l2 5.500v4M3 16h18v2.500H3zM4 12h16\"/>", "services": "<path d=\"M14.500 6.500a4 4 0 0 0 5 5L11 20l-3-3-3-3z\" /><path d=\"M14.500 6.500 17 4l3 3-2.500 2.500\"/>", "travel": "<rect x=\"5\" y=\"3\" width=\"14\" height=\"14\" rx=\"3\"/><path d=\"M5 11h14M8 21l1.500-4M16 21l-1.500-4\"/>", "other": "<path d=\"M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z\"/><path d=\"M14 3v5h5M9 13h6M9 17h4\"/>"};
  function dkIcon(k) { var id = Object.keys(DK).filter(function (x) { return DK[x] === k; })[0]; return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + (DKI[id] || DKI.other) + '</svg>'; }
  /* IRS sectors (e-Fatura). Estimates are simplified on purpose: the Portal das Finanças has the final numbers. */
  var IRS = {
    geral: { l: 'General family expenses', r: .35, cap: 250, per: 'person' }, saude: { l: 'Health', r: .15, cap: 1000 }, educacao: { l: 'Education', r: .30, cap: 800 },
    habitacao: { l: 'Housing (rent)', r: .15, cap: 0 }, lares: { l: 'Care homes', r: .25, cap: 403.75 },
    iva_rest: { l: 'VAT: restaurants & hotels', iva: 1 }, iva_cab: { l: 'VAT: hairdressers & beauty', iva: 1 }, iva_auto: { l: 'VAT: car & motorbike repairs', iva: 1 },
    iva_vet: { l: 'VAT: vets', iva: 1 }, iva_passes: { l: 'VAT: public transport passes', iva: 1 }, iva_gin: { l: 'VAT: gyms', iva: 1 },
    cultura: { l: 'Culture (books, shows)', est: 0 }, nao: { l: 'Does not count for IRS', est: 0 }
  };
  function rentCap(y) { return +y >= 2026 ? 900 : 700; }
  var AI_TYPES = { luz: 'electricity', agua: 'water', gas: 'gas', internet: 'internet', telemovel: 'mobile', seguro: 'insurance', renda: 'rent', condominio: 'rent', imposto: 'tax', saude: 'health', educacao: 'education', supermercado: 'groceries', restaurante: 'food', combustivel: 'fuel', compras: 'shopping', carro: 'car', servicos: 'services', transportes: 'travel', outro: 'other' };
  var BILL2K = { electricity: 'electricity', water: 'water', gas: 'gas', internet: 'internet', mobile: 'mobile', insurance: 'insurance', rent: 'rent', other: 'other' };
  function catKind(cat) { for (var k in DK) if (DK[k].cat === cat) return k; return 'other'; }
  function docKind(o) { return o.src === 'bill' ? (o.x.kind || BILL2K[o.x.type] || 'other') : (o.x.kind || catKind(o.x.cat)); }
  function allDocs() { return db.bills.map(function (x) { return { src: 'bill', x: x }; }).concat(db.expenses.map(function (x) { return { src: 'exp', x: x }; })); }
  function isPaid(x) { return x.paid !== false; }
  function paidSoFar(x) { return (x.payments || []).reduce(function (a, p) { return a + num(p.a); }, 0); }
  function leftToPay(x) { return Math.max(0, round2(num(x.amount) - paidSoFar(x))); }
  function docName(o) { return o.src === 'bill' ? (o.x.provider || BT[o.x.type].l) : (o.x.vendor || o.x.note || 'Expense'); }
  function docDate(o) { return o.x.date || ''; }
  function docIrs(o) { return o.x.irs || (DK[docKind(o)] || DK.other).irs; }
  function autoDebits() {            // direct debits pay themselves on the due date
    var n = 0; allDocs().forEach(function (o) { var x = o.x; if (x.paid === false && x.method === 'dd' && x.due && x.due <= today()) { x.paid = true; x.paidOn = x.due; n++; } });
    if (n) save(); return n;
  }
  function daysTo(iso) { return Math.round((new Date(iso + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 864e5); }
  function dueTag(x) {
    if (isPaid(x)) return '<span class="tag paid"><span>paid</span>' + (x.paidOn ? ' ' + fdate(x.paidOn) : '') + '</span>';
    if (!x.due) return '<span class="tag sent">to pay</span>';
    var d = daysTo(x.due);
    if (x.method === 'dd') return '<span class="tag sent"><span>direct debit</span> ' + fdate(x.due) + '</span>';
    return d < 0 ? '<span class="tag overdue"><span>overdue by</span> ' + (-d) + ' <span>' + (d === -1 ? 'day' : 'days') + '</span></span>' : d === 0 ? '<span class="tag overdue">due today</span>' : '<span class="tag ' + (d <= 7 ? 'draft' : 'sent') + '">' + d + ' <span>' + (d === 1 ? 'day left' : 'days left') + '</span></span>';
  }
  function findDoc(id) { return allDocs().filter(function (o) { return o.x.id === id; })[0]; }
  function copyTxt(s) { try { navigator.clipboard.writeText(s.replace(/\s/g, '')); toast('Copied ✓'); } catch (e) { toast(s); } }
  function markPaid(id) { var o = findDoc(id); if (!o) return false; o.x.paid = true; o.x.paidOn = today(); save(); writeDueCache(); return true; }

  /* the same bill usually arrives every month: tell when one is late */
  function missingBills() {
    var by = {}, out = [];
    allDocs().forEach(function (o) { if (!o.x.doc && o.src !== 'bill') return; var k = docName(o).toLowerCase() + '|' + docKind(o); (by[k] = by[k] || []).push(o); });
    Object.keys(by).forEach(function (k) {
      var l = by[k].sort(function (a, b) { return docDate(a).localeCompare(docDate(b)); }); if (l.length < 2) return;
      var gaps = []; for (var i = 1; i < l.length; i++) gaps.push(daysTo(docDate(l[i])) - daysTo(docDate(l[i - 1])));
      var avg = gaps.slice(-3).reduce(function (a, g) { return a + g; }, 0) / Math.min(3, gaps.length); if (avg < 20 || avg > 40) return;
      var last = l[l.length - 1], exp = addDays(docDate(last), Math.round(avg));
      if (daysTo(exp) < -7) out.push({ n: docName(last), k: docKind(last), exp: exp });
    });
    return out;
  }
  function eFaturaBanner() {
    var m = +today().slice(5, 7); if (m > 2) return '';
    var y = +today().slice(0, 4) - 1, need = allDocs().filter(function (o) { var s = docIrs(o); return (docDate(o)).slice(0, 4) == y && s !== 'nao' && s !== 'geral'; }).length;
    return '<div class="card notice"><b>🧾 e-Fatura: <span>validate last year\'s invoices</span></b><div class="mut"><span>Until the end of February (check the exact date on the Portal), confirm in e-Fatura that health, education, rent and VAT invoices are in the right sector.</span>' + (need ? ' ' + need + ' <span>invoices of that kind here.</span>' : '') + ' <a href="#/irs">IRS →</a></div></div>';
  }

  var docsTab = 'pay', docsFilter = { k: '', m: '', q: '' };
  function docsPage(arg, id) {
    if (arg === 'pay' && id) { if (markPaid(id)) toast('Marked as paid ✓'); location.replace('#/docs'); return; }
    if (arg === 'shared') { takeShared(); location.replace('#/docs'); return; }
    autoDebits();
    var L = allDocs(), unpaid = L.filter(function (o) { return !isPaid(o.x); }).sort(function (a, b) { return (a.x.due || '9999').localeCompare(b.x.due || '9999'); });
    var mk = today().slice(0, 7), month = L.filter(function (o) { return docDate(o).slice(0, 7) === mk; });
    var late = unpaid.filter(function (o) { return o.x.due && o.x.due < today() && o.x.method !== 'dd'; });
    var sumU = unpaid.reduce(function (a, o) { return a + leftToPay(o.x); }, 0), sumM = month.reduce(function (a, o) { return a + num(o.x.amount); }, 0);
    var list;
    if (docsTab === 'pay') list = unpaid;
    else {
      var q = docsFilter.q.toLowerCase();
      list = L.filter(function (o) { return (!docsFilter.k || docKind(o) === docsFilter.k) && (!docsFilter.m || docDate(o).slice(0, 7) === docsFilter.m) && (!q || (docName(o) + ' ' + (o.x.note || '') + ' ' + ((o.x.doc || {}).number || '')).toLowerCase().indexOf(q) > -1); })
        .sort(function (a, b) { return docDate(b).localeCompare(docDate(a)); }).slice(0, 200);
    }
    var months = {}; L.forEach(function (o) { var m = docDate(o).slice(0, 7); if (m) months[m] = 1; });
    var miss = missingBills();
    view.innerHTML = '<div class="top"><div><h1>My bills</h1><div class="mut">Every invoice and receipt in one place</div></div></div>' +
      '<div class="docadd card"><div><b>Add an invoice or receipt</b><div class="mut">Photo or PDF. The QR code and the AI fill everything in.</div></div><div class="row">' +
      '<label class="btn p" style="margin:0">📷 Take photo<input type="file" id="dcam" accept="image/*" capture="environment" hidden></label>' +
      '<label class="btn" style="margin:0">📎 Choose files<input type="file" id="dfile" accept="image/*,application/pdf" multiple hidden></label></div></div>' +
      eFaturaBanner() +
      miss.map(function (m) { return '<div class="card notice warn">' + (DK[m.k] || DK.other).i + ' <b><span>No new invoice yet from</span> ' + esc(m.n) + '</b> <span class="mut"><span>it usually arrives around</span> ' + fdate(m.exp) + '.</span></div>'; }).join('') +
      '<div class="dkpi">' + kpi('To pay', money(sumU), sumU ? '' : 'ok') + kpi('Overdue', String(late.length), late.length ? 'bad' : 'ok') + kpi('This month', money(sumM)) + '</div>' +
      '<div class="row" style="margin-bottom:12px">' + [['pay', '<span>To pay</span> (' + unpaid.length + ')'], ['all', 'All']].map(function (t) { return '<button class="btn s ' + (docsTab === t[0] ? 'p' : '') + '" data-dt="' + t[0] + '">' + t[1] + '</button>'; }).join('') +
      '<a class="btn s" href="#/month">📅 Calendar</a><a class="btn s" href="#/irs">🏛️ IRS</a><a class="btn s" href="#/warranties">🛡️ Warranties</a></div>' +
      (docsTab === 'all' ? '<div class="row filt"><select id="fk"><option value="">All types</option>' + Object.keys(DK).map(function (k) { return '<option value="' + k + '" ' + (docsFilter.k === k ? 'selected' : '') + '>' + DK[k].i + ' ' + DK[k].l + '</option>'; }).join('') + '</select>' +
        '<select id="fm"><option value="">All months</option>' + Object.keys(months).sort().reverse().map(function (m) { return '<option value="' + m + '" ' + (docsFilter.m === m ? 'selected' : '') + '>' + monthName(m) + '</option>'; }).join('') + '</select>' +
        '<input id="fq" placeholder="Search…" value="' + esc(docsFilter.q) + '"></div>' : '') +
      (list.length ? '<div class="doclist">' + list.map(docCard).join('') + '</div>' : '<div class="card empty">' + (docsTab === 'pay' ? 'Nothing to pay. 🎉 Take a photo of the next invoice that arrives and it waits here until you pay it.' : 'Nothing found.') + '</div>');
    $('#dcam').onchange = function (e) { readDocs(e.target.files); e.target.value = ''; };
    $('#dfile').onchange = function (e) { readDocs(e.target.files); e.target.value = ''; };
    var fk = $('#fk'); if (fk) { fk.onchange = function () { docsFilter.k = fk.value; docsPage(); }; $('#fm').onchange = function () { docsFilter.m = $('#fm').value; docsPage(); }; var fq = $('#fq'); fq.onchange = function () { docsFilter.q = fq.value.trim(); docsPage(); }; }
    view.onclick = function (e) {
      var t = e.target.closest('[data-dt]'); if (t) { docsTab = t.dataset.dt; docsPage(); return; }
      var c = e.target.closest('[data-cp]'); if (c) { e.preventDefault(); copyTxt(c.dataset.cp); return; }
      var f = e.target.closest('[data-f]'); if (f) { e.preventDefault(); openAttach(f.dataset.f); return; }
      var p = e.target.closest('[data-pay]'); if (p) { if (markPaid(p.dataset.pay)) { docsPage(); toast('Marked as paid ✓'); } return; }
      var pp = e.target.closest('[data-part]'); if (pp) { partForm(pp.dataset.part); return; }
      var u = e.target.closest('[data-unpay]'); if (u) { var o2 = findDoc(u.dataset.unpay); if (o2) { o2.x.paid = false; delete o2.x.paidOn; o2.x.payments = []; save(); writeDueCache(); docsPage(); } return; }
      var ed = e.target.closest('[data-ed]'); if (ed) { var o3 = findDoc(ed.dataset.ed); if (o3) docReview(null, o3); }
    };
  }
  function partForm(id) {
    var o = findDoc(id); if (!o) return; var x = o.x;
    ask('<h2>Partial payment</h2><p class="mut">' + esc(docName(o)) + ' · <span>total</span> ' + money(num(x.amount)) + ' · <span>still to pay</span> ' + money(leftToPay(x)) + '</p><div class="f">' + field('Amount paid now', 'a', '', 'text', 'inputmode="decimal" required autofocus') + field('Date', 'd', today(), 'date') + '</div>', function (d) {
      var a = num(val(d, 'a')); if (!(a > 0)) return;
      x.payments = x.payments || []; x.payments.push({ d: val(d, 'd') || today(), a: a });
      if (leftToPay(x) <= 0.005) { x.paid = true; x.paidOn = val(d, 'd') || today(); toast('Fully paid ✓'); } else toast('Payment saved');
      save(); writeDueCache(); docsPage();
    }, 'Save payment');
  }
  function docCard(o) {
    var x = o.x, k = DK[docKind(o)] || DK.other, D = x.doc || {}, part = paidSoFar(x);
    var ref = !isPaid(x) && D.ent && D.ref ? '<div class="mbref"><span>MB</span> <i>Entity</i> <b data-cp="' + esc(D.ent) + '">' + esc(D.ent) + '</b> · <i>Ref.</i> <b data-cp="' + esc(D.ref) + '">' + esc(D.ref) + '</b> <small class="mut">tap to copy</small></div>' : D.iban && !isPaid(x) ? '<div class="mbref">IBAN <b data-cp="' + esc(D.iban) + '">' + esc(D.iban) + '</b></div>' : '';
    var extra = (D.fields || []).slice(0, 4).map(function (f) { return '<span>' + esc(f.n) + ': <b>' + esc(f.v) + '</b></span>'; }).join('');
    var irs = docIrs(o);
    return '<div class="card doc ' + (isPaid(x) ? 'is-paid' : x.due && x.due < today() && x.method !== 'dd' ? 'is-late' : '') + '"><div class="dico">' + dkIcon(k) + '</div><div class="dmain">' +
      '<div class="dtop"><b>' + esc(docName(o)) + '</b><b class="damt">' + money(num(x.amount)) + '</b></div>' +
      '<div class="mut"><span>' + k.l + '</span>' + (D.number ? ' · Nº ' + esc(D.number) : '') + ' · ' + fdate(docDate(o)) + (x.due && !isPaid(x) ? ' · <span>pay by</span> ' + fdate(x.due) : '') + ' ' + dueTag(x) +
      (D.qr ? ' <span class="tag paid" title="Checked with the invoice QR code">QR ✓</span>' : '') + (irs !== 'nao' && irs !== 'geral' ? ' <span class="tag">IRS: <span>' + IRS[irs].l + '</span></span>' : '') + (D.noNif ? ' <span class="tag draft">without your NIF</span>' : '') + '</div>' +
      (part && !isPaid(x) ? '<div class="mut" style="font-size:13px"><span>Paid so far</span> ' + money(part) + ' · <span>still to pay</span> <b>' + money(leftToPay(x)) + '</b></div>' : '') +
      (extra ? '<div class="dext">' + extra + '</div>' : '') + ref +
      '<div class="row dact">' + (isPaid(x) ? '<button class="btn s" data-unpay="' + x.id + '">Not paid after all</button>' : '<button class="btn s p" data-pay="' + x.id + '">✓ I paid it</button><button class="btn s" data-part="' + x.id + '">Paid part</button>') +
      (x.file ? '<a href="#" class="btn s" data-f="' + x.id + '">📎 Open</a>' : '') + '<button class="btn s" data-ed="' + x.id + '">Edit</button></div></div></div>';
  }

  /* --- the tax QR code (read on the device) --- */
  function parseATQR(s) {
    if (!/^A:\d{9}\*B:/.test(s || '')) return null;
    var o = {}; s.split('*').forEach(function (p) { var i = p.indexOf(':'); if (i > 0) o[p.slice(0, i)] = p.slice(i + 1); });
    var d = o.F || '', iso = d.length === 8 ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) : '';
    return { nif: o.A, buyer: o.B, type: o.D, status: o.E, date: iso, number: o.G, atcud: o.H, vat: +o.N || 0, total: +o.O || 0 };
  }
  function qrFromCanvas(c) {
    if ('BarcodeDetector' in window) {
      return new BarcodeDetector({ formats: ['qr_code'] }).detect(c).then(function (r) { for (var i = 0; i < r.length; i++) { var p = parseATQR(r[i].rawValue); if (p) return p; } return jsqrScan(c); }).catch(function () { return jsqrScan(c); });
    }
    return jsqrScan(c);
  }
  function jsqrScan(c) {
    return loadScript('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js').then(function () {
      var x = c.getContext('2d'), tries = [[0, 0, c.width, c.height]], half = [[0, c.height / 2, c.width, c.height / 2], [0, 0, c.width, c.height / 2]];
      tries = tries.concat(half);
      for (var i = 0; i < tries.length; i++) { var t = tries[i].map(Math.round), im = x.getImageData(t[0], t[1], t[2], t[3]), r = jsQR(im.data, im.width, im.height); if (r) { var p = parseATQR(r.data); if (p) return p; } }
      return null;
    }).catch(function () { return null; });
  }
  function imageCanvas(file, max) {
    return new Promise(function (ok, no) {
      var img = new Image(), u = URL.createObjectURL(file);
      img.onload = function () { var s = Math.min(1, (max || 1600) / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c); };
      img.onerror = function () { URL.revokeObjectURL(u); no(new Error('image')); }; img.src = u;
    });
  }
  function pdfCanvases(file) {          // first and last page: the QR is on one of them
    var V = '3.11.174', B = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + V + '/';
    return loadScript(B + 'pdf.min.js').then(function () { pdfjsLib.GlobalWorkerOptions.workerSrc = B + 'pdf.worker.min.js'; return file.arrayBuffer(); })
      .then(function (buf) { return pdfjsLib.getDocument({ data: buf }).promise; }).then(function (pdf) {
        var pages = [1]; if (pdf.numPages > 1) pages.push(pdf.numPages);
        return Promise.all(pages.map(function (n) { return pdf.getPage(n).then(function (p) { var vp = p.getViewport({ scale: 2.2 }), c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; return p.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise.then(function () { return c; }); }); }));
      });
  }

  /* --- the AI --- */
  var GROQ_MODELS_V = ['meta-llama/llama-4-scout-17b-16e-instruct', 'meta-llama/llama-4-maverick-17b-128e-instruct', 'qwen/qwen3.8-27b', 'qwen/qwen3.6-27b'];
  var GROQ_MODELS_T = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'meta-llama/llama-4-scout-17b-16e-instruct'];
  function groqKey() { var k = lsGet('ledgerly.groq') || ''; return /^__/.test(k) ? '' : k; }
  function aiProxy() { var c = syncCfg(); return !groqKey() && window.ONYX_IA_URL && c && c.google ? c : null; }
  function aiOn() { return !!(groqKey() || aiProxy()); }
  var groqHave = null;
  function groqModels() {
    if (groqHave) return Promise.resolve(groqHave);
    return fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + groqKey() } }).then(function (r) { return r.json(); }).then(function (j) { groqHave = (j.data || []).map(function (m) { return m.id; }); return groqHave; }).catch(function () { return []; });
  }
  function pickModel(list, have) { return list.filter(function (m) { return have.indexOf(m) > -1; })[0] || list[0]; }
  function groqCall(content, vision, json) {
    var px = aiProxy();
    var pedido = px ? googleToken(px).then(function (tok) {
      return fetch(window.ONYX_IA_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ content: content, vision: !!vision }) });
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.erro || ('IA ' + r.status)); return { choices: [{ message: { content: j.texto || '' } }] }; }); }) : null;
    return (pedido || groqModels().then(function (have) {
      return fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + groqKey() },
        body: JSON.stringify({ model: pickModel(vision ? GROQ_MODELS_V : GROQ_MODELS_T, have), temperature: 0.1, messages: [{ role: 'user', content: content }] })
      });
    }).then(function (r) { if (!r.ok) throw new Error('groq ' + r.status); return r.json(); })).then(function (j) {
      var t = String(((j.choices || [])[0] || {}).message ? j.choices[0].message.content : '').replace(/<think>[\s\S]*?<\/think>/g, '');
      if (!json) return t.trim();
      t = t.replace(/```json|```/g, ''); var a = t.indexOf('{'), b = t.lastIndexOf('}'); return JSON.parse(a >= 0 && b > a ? t.slice(a, b + 1) : t);
    });
  }
  var DOC_PROMPT = 'És um assistente de contabilidade doméstica em Portugal. Lê este documento (fatura, fatura-recibo, recibo, talão, nota de cobrança, aviso de pagamento) e extrai os dados importantes PARA ESTE TIPO de documento.\n' +
    'Tipos: luz, agua, gas, internet (inclui TV/fibra), telemovel, seguro, renda, condominio, imposto (IMI, IUC, IRS, Segurança Social, coimas), saude (farmácia, clínica, hospital, ótica), educacao (escola, propinas, explicações, creche, livros escolares), supermercado, restaurante, combustivel, compras, carro (oficina, portagens, estacionamento, inspeção), servicos, transportes, outro.\n' +
    'Campos específicos a pôr em "campos" (só os que aparecerem, no máximo 6, nome curto em português): luz: consumo kWh, potência contratada (kVA), CPE, período; agua: consumo m³, nº de cliente, contador, período; gas: consumo, CUI, período; internet/telemovel: nº de cliente, nº de telefone ou serviço, período; seguro: apólice, ramo, objeto seguro (matrícula, morada), período coberto; renda/condominio: mês, fração ou morada; imposto: imposto, ano, nº do documento/nota de cobrança; saude: utente, comparticipação; supermercado/restaurante/compras: nº de artigos, forma de pagamento; combustivel: combustível, litros, preço por litro; carro: matrícula, serviço.\n' +
    'Setor do IRS (e-Fatura): "saude", "educacao", "habitacao" (só rendas de casa), "lares", "iva_rest" (restauração e alojamento), "iva_cab" (cabeleireiros e institutos de beleza), "iva_auto" (reparação de automóveis e motos), "iva_vet" (veterinários), "iva_passes" (passes de transportes), "iva_gin" (ginásios), "cultura" (livros, espetáculos), "geral" (despesas gerais familiares: tudo o resto com NIF), "nao" (impostos, coimas, multas).\n' +
    'Garantia: se forem compras de bens duradouros (eletrodomésticos, eletrónica, telemóveis, computadores, móveis, ferramentas), lista em "garantia" cada artigo com nome curto e preço.\n' +
    'Estado do pagamento: "pago" se for fatura-recibo, recibo, talão de compra ou disser pago/liquidado; "debito_direto" se disser débito direto/débito em conta/cobrança automática; senão "por_pagar".\n' +
    'Datas em AAAA-MM-DD. Valores em número com ponto decimal. Não inventes: o que não estiver no documento fica "" ou 0.\n' +
    'Responde APENAS com JSON: {"tipo":"","emissor":"","nif_emissor":"","numero":"","data":"","data_limite":"","total":0,"iva":0,"estado":"por_pagar|pago|debito_direto","mb_entidade":"","mb_referencia":"","iban":"","consumo":0,"setor_irs":"","campos":[{"nome":"","valor":""}],"garantia":[{"artigo":"","preco":0}],"resumo":"uma frase curta"}';
  function aiRead(file, canvases) {
    var img = function (c) { return [{ type: 'text', text: DOC_PROMPT }, { type: 'image_url', image_url: { url: c.toDataURL('image/jpeg', .85) } }]; };
    if (file.type === 'application/pdf') {
      return readPdf(file).then(function (text) {
        if (text && text.replace(/\s/g, '').length > 120) return groqCall(DOC_PROMPT + '\n\nTexto do PDF:\n' + text.slice(0, 14000), false, true);
        return groqCall(img(canvases[0]), true, true);
      });
    }
    var c = canvases[0], s = Math.min(1, 1600 / Math.max(c.width, c.height));
    if (s < 1) { var d = document.createElement('canvas'); d.width = c.width * s; d.height = c.height * s; d.getContext('2d').drawImage(c, 0, 0, d.width, d.height); c = d; }
    return groqCall(img(c), true, true);
  }
  function isoOk(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : ''; }
  function fromAI(r) {
    r = r || {}; var k = AI_TYPES[String(r.tipo || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')] || 'other';
    var est = String(r.estado || ''), irs = String(r.setor_irs || '');
    return {
      kind: k, emitter: String(r.emissor || '').trim(), nif: String(r.nif_emissor || '').replace(/\D/g, ''), number: String(r.numero || '').trim(),
      date: isoOk(r.data) || today(), due: isoOk(r.data_limite), amount: +r.total || '', vatAmt: +r.iva || 0, usage: +r.consumo || '', irs: IRS[irs] ? irs : '',
      status: est === 'pago' ? 'paid' : est === 'debito_direto' ? 'dd' : 'topay', ent: String(r.mb_entidade || '').replace(/\D/g, ''), ref: String(r.mb_referencia || '').replace(/[^\d ]/g, '').trim(), iban: String(r.iban || '').replace(/\s+/g, ' ').trim(),
      fields: (Array.isArray(r.campos) ? r.campos : []).filter(function (f) { return f && f.nome && f.valor; }).slice(0, 6).map(function (f) { return { n: String(f.nome).slice(0, 30), v: String(f.valor).slice(0, 60) }; }),
      warranty: (Array.isArray(r.garantia) ? r.garantia : []).filter(function (g) { return g && g.artigo; }).slice(0, 5).map(function (g) { return { n: String(g.artigo).slice(0, 60), p: +g.preco || '' }; }),
      summary: String(r.resumo || '')
    };
  }
  function fromOCR(text) {                   // fallback without AI: the old rules
    var b = parseBill(text), rc = parseReceipt(text), isBill = b.type && b.type !== 'other';
    return { kind: isBill ? BILL2K[b.type] : catKind(rc.cat), emitter: b.provider || rc.vendor || '', date: b.date || rc.date || today(), amount: b.amount || rc.amount || '', usage: b.usage || '', status: isBill ? 'topay' : 'paid', fields: [], warranty: [], due: '', ent: '', ref: '', iban: '', nif: '', number: '' };
  }
  function myNifs() { return String(db.settings.nifs || '').split(/[^\d]+/).filter(function (n) { return n.length === 9; }); }
  function mergeQR(p, q) {
    if (!q) return p;
    p.nif = q.nif || p.nif; p.number = q.number || p.number; p.date = q.date || p.date; if (q.total) p.amount = q.total; if (q.vat) p.vatAmt = q.vat;
    p.qr = { type: q.type, atcud: q.atcud, buyer: q.buyer };
    if (q.type === 'FR' || q.type === 'FS') p.status = p.status === 'dd' ? 'dd' : 'paid';
    if (q.type === 'NC') p.amount = -Math.abs(num(p.amount));
    var mine = myNifs(); p.noNif = q.buyer === '999999990' || (mine.length && mine.indexOf(q.buyer) < 0);
    return p;
  }
  /* what you told the app about each company, applied to the next invoices */
  function ruleKey(p) { return p.nif ? 'nif:' + p.nif : 'n:' + String(p.emitter || '').toLowerCase().trim(); }
  function applyRule(p) {
    var r = (db.rules || {})[ruleKey(p)] || (p.nif && p.emitter ? (db.rules || {})['n:' + p.emitter.toLowerCase().trim()] : null); if (!r) return p;
    p.kind = r.kind || p.kind; if (r.irs) p.irs = r.irs; if (r.method === 'dd' && p.status !== 'paid') p.status = 'dd'; if (r.name) p.emitter = r.name; p.ruled = true; return p;
  }

  var docQueue = [];
  function readDocs(files) {
    files = Array.prototype.slice.call(files || []); if (!files.length) return;
    docQueue = docQueue.concat(files); if (docQueue.length === files.length) nextDoc();
  }
  function nextDoc() {
    var f = docQueue[0]; if (!f) return;
    var left = docQueue.length;
    busy('Reading the invoice…', f.name + (left > 1 ? ' · ' + left : ''));
    var canv = f.type === 'application/pdf' ? pdfCanvases(f).catch(function () { return []; }) : imageCanvas(f, 2400).then(function (c) { return [c]; }).catch(function () { return []; });
    canv.then(function (cs) {
      var qr = cs.reduce(function (pr, c) { return pr.then(function (q) { return q || qrFromCanvas(c); }); }, Promise.resolve(null));
      return qr.then(function (q) {
        var job = aiOn() ? aiRead(f, cs).then(fromAI) : (f.type === 'application/pdf' ? readPdf(f) : readImage(f)).then(fromOCR);
        return job.catch(function (e) { if (!q) throw e; return { kind: 'other', date: today(), status: 'topay', fields: [], warranty: [], aiFail: String(e && e.message) }; }).then(function (p) { return applyRule(mergeQR(p, q)); });
      });
    }).then(function (p) { busy(); docReview(p, null, f); }).catch(function (e) {
      console.error(e); busy();
      toast(String(e && e.message).indexOf('429') > -1 ? 'Too many requests to the AI. Wait a minute.' : 'Could not read it. Fill it in by hand.');
      docReview({ kind: 'other', date: today(), status: 'topay', fields: [], warranty: [] }, null, f);
    });
  }
  function doneDoc() { docQueue.shift(); if (docQueue.length) setTimeout(nextDoc, 300); else { var h = (location.hash || '#/').replace(/^#\/?/, ''); if (/^docs/.test(h)) docsPage(); else if (/^warranties/.test(h)) warrantiesPage(); } }
  function busy(msg, small) {
    var b = $('#busy'); if (!b) { b = document.createElement('div'); b.id = 'busy'; document.body.appendChild(b); }
    if (!msg) { b.classList.remove('on'); return; } b.innerHTML = '<div><i></i><p style="margin:0">' + esc(msg) + (small ? '<br><small class="mut">' + esc(small) + '</small>' : '') + '</p></div>'; b.classList.add('on');
  }
  /* review / edit: same form for a new read and for editing a saved bill or expense */
  function docReview(p, o, file) {
    var x = o ? o.x : null, isNew = !o;
    if (o) { var D = x.doc || {}; p = { kind: docKind(o), emitter: docName(o), nif: D.nif || '', number: D.number || '', date: x.date, due: x.due || '', amount: x.amount, usage: x.usage || '', vatAmt: x.vatAmt || 0, status: isPaid(x) ? 'paid' : x.method === 'dd' ? 'dd' : 'topay', ent: D.ent || '', ref: D.ref || '', iban: D.iban || '', fields: D.fields || [], note: x.note || '', irs: x.irs || '', qr: D.qr, noNif: D.noNif, warranty: [] }; }
    var irs = p.irs || (DK[p.kind] || DK.other).irs;
    var dup = isNew && allDocs().filter(function (q) { var D = q.x.doc || {}; return (p.number && D.number === p.number && (!p.nif || D.nif === p.nif)) || (p.amount && num(q.x.amount) === +p.amount && docDate(q) === p.date && docName(q).toLowerCase() === String(p.emitter || '').toLowerCase()); })[0];
    var fl = (p.fields || []).concat([{ n: '', v: '' }, { n: '', v: '' }]).slice(0, 8), W = p.warranty || [];
    ask('<h2>' + (isNew ? 'Check the invoice' : 'Edit') + '</h2>' + (isNew ? '<p class="mut" style="margin-top:-6px"><span>' + (aiOn() ? 'Read by AI. Check the values before saving.' : 'Read without AI (turn it on in Settings for better results). Check the values.') + '</span>' + (p.summary ? '<br><i>' + esc(p.summary) + '</i>' : '') + '</p>' : '') +
      (p.qr ? '<p class="okbox">✓ <span>NIF, date, number, VAT and total read from the invoice QR code.</span></p>' : '') + (p.ruled ? '<p class="okbox">✓ <span>Filled in with what you saved for this company.</span></p>' : '') +
      (p.noNif ? '<p class="warnbox">⚠️ <span>This invoice does not have your NIF, so it does not count for IRS.</span></p>' : '') + (p.aiFail ? '<p class="warnbox"><span>The AI could not read the rest; the QR code data is filled in.</span></p>' : '') +
      (dup ? '<p class="warnbox"><span>⚠️ This looks like one you already have:</span> ' + esc(docName(dup)) + ' · ' + money(num(dup.x.amount)) + ' · ' + fdate(docDate(dup)) + '</p>' : '') +
      '<div class="f"><div><label>Type</label><select name="kind">' + Object.keys(DK).map(function (k) { return '<option value="' + k + '" ' + (k === p.kind ? 'selected' : '') + '>' + DK[k].i + ' ' + DK[k].l + '</option>'; }).join('') + '</select></div>' +
      field('From (company / shop)', 'emitter', p.emitter || '') + field('Total', 'amount', p.amount || '', 'text', 'inputmode="decimal" required') +
      '<div><label>Status</label><select name="status"><option value="topay" ' + (p.status === 'topay' ? 'selected' : '') + '>To pay</option><option value="dd" ' + (p.status === 'dd' ? 'selected' : '') + '>Direct debit (pays itself)</option><option value="paid" ' + (p.status === 'paid' ? 'selected' : '') + '>Already paid</option></select></div>' +
      field('Date', 'date', p.date || today(), 'date') + field('Pay by', 'due', p.due || '', 'date') +
      '<div><label>IRS sector (e-Fatura)</label><select name="irs">' + Object.keys(IRS).map(function (k) { return '<option value="' + k + '" ' + (k === irs ? 'selected' : '') + '>' + IRS[k].l + '</option>'; }).join('') + '</select></div>' + field('VAT in this invoice (€)', 'vatAmt', p.vatAmt || '', 'text', 'inputmode="decimal"') +
      field('Invoice nº', 'number', p.number || '') + field('Issuer VAT nº (NIF)', 'nif', p.nif || '', 'text', 'inputmode="numeric"') +
      field('Multibanco entity', 'ent', p.ent || '', 'text', 'inputmode="numeric"') + field('Multibanco reference', 'ref', p.ref || '', 'text', 'inputmode="numeric"') +
      field('IBAN (transfer)', 'iban', p.iban || '') + field('Usage (kWh / m³)', 'usage', p.usage || '', 'text', 'inputmode="decimal"') +
      '<div class="w"><label>Details for this type</label><div class="kv">' + fl.map(function (f, i) { return '<input name="fn' + i + '" value="' + esc(f.n) + '" placeholder="e.g. Policy nº"><input name="fv' + i + '" value="' + esc(f.v) + '" placeholder="value">'; }).join('') + '</div></div>' +
      (isNew ? '<div class="w"><label>🛡️ Warranty</label><p class="mut" style="margin:0 0 6px;font-size:12px">Tick the products to keep in Warranties with this invoice (3 years by default for goods bought in Portugal).</p><div class="wl">' +
        W.concat([{ n: '', p: '' }]).map(function (w, i) { return '<label class="wrow"><input type="checkbox" name="wk' + i + '" ' + (w.n ? 'checked' : '') + ' style="width:auto"><input name="wn' + i + '" value="' + esc(w.n) + '" placeholder="Product (e.g. Washing machine)"><input name="wp' + i + '" value="' + esc(w.p) + '" placeholder="Price" inputmode="decimal"></label>'; }).join('') + '</div></div>' : '') +
      '<div class="w">' + field('Note', 'note', p.note || '') + '</div>' + (isNew ? '' : attachField(x)) +
      '<div class="w"><label class="wrow" style="font-weight:500"><input type="checkbox" name="rule" checked style="width:auto"> <span>Remember type, IRS sector and direct debit for this company</span></label></div></div>' +
      (isNew ? '' : '<p><button type="button" class="btn s d" id="rm">Delete</button></p>'), function (d) {
      var a = num(val(d, 'amount')); if (!a) { toast('Enter the total'); return; }
      var k = val(d, 'kind'), st = val(d, 'status'), fields = [];
      for (var i = 0; i < 8; i++) { var n = val(d, 'fn' + i), v = val(d, 'fv' + i); if (n && v) fields.push({ n: n, v: v }); }
      var doc = { nif: val(d, 'nif').replace(/\D/g, ''), number: val(d, 'number'), ent: val(d, 'ent').replace(/\D/g, ''), ref: val(d, 'ref'), iban: val(d, 'iban'), fields: fields, qr: p.qr || null, noNif: !!p.noNif };
      var wantBill = !!DK[k].bill, adding = isNew;
      if (o && (o.src === 'bill') !== wantBill) { // type changed between a home bill and an expense: move it
        if (o.src === 'bill') db.bills = db.bills.filter(function (y) { return y.id !== x.id; }); else db.expenses = db.expenses.filter(function (y) { return y.id !== x.id; });
        adding = true;
      }
      var it = x || { id: uid(), added: new Date().toISOString() };
      if (wantBill) { it.type = DK[k].bill; it.provider = val(d, 'emitter'); delete it.vendor; delete it.cat; }
      else { it.vendor = val(d, 'emitter') || DK[k].l; it.cat = DK[k].cat; delete it.type; delete it.provider; }
      it.kind = k; it.amount = a; it.date = val(d, 'date') || today(); it.due = val(d, 'due'); it.usage = num(val(d, 'usage')) || ''; it.note = val(d, 'note'); it.doc = doc; it.irs = val(d, 'irs'); it.vatAmt = num(val(d, 'vatAmt')) || 0;
      it.method = st === 'dd' ? 'dd' : ''; if (st === 'paid') { it.paid = true; it.paidOn = it.paidOn || (p.status === 'paid' ? it.date : today()); } else { it.paid = false; delete it.paidOn; }
      if (file) saveAttach(it, d, file); else if (x) saveAttach(it, d);
      if (adding) (wantBill ? db.bills : db.expenses).push(it);
      if (d.querySelector('[name=rule]').checked) { db.rules = db.rules || {}; var rk = ruleKey({ nif: doc.nif, emitter: val(d, 'emitter') }); db.rules[rk] = { kind: k, irs: it.irs, method: it.method, name: val(d, 'emitter') }; if (doc.nif && val(d, 'emitter')) db.rules['n:' + val(d, 'emitter').toLowerCase().trim()] = db.rules[rk]; }
      var nw = 0;
      if (isNew) for (var j = 0; j < 6; j++) { var wk = d.querySelector('[name=wk' + j + ']'); if (wk && wk.checked && val(d, 'wn' + j)) { db.items.push({ id: uid(), name: val(d, 'wn' + j), store: val(d, 'emitter'), bought: it.date, months: 36, price: num(val(d, 'wp' + j)) || '', docId: it.id }); nw++; } }
      save(); writeDueCache(); toast(nw ? nw + ' warranty saved with the invoice' : st === 'paid' ? 'Saved as paid' : it.due ? 'Saved — waiting for payment until ' + fdate(it.due) : 'Saved — waiting for payment');
      if (file) doneDoc(); else docsPage();
    }, 'Save');
    var okClose = dlg.onclose;
    dlg.onclose = function () { var ok = dlg.returnValue === 'ok'; okClose(); if (file && !ok && docQueue[0] === file) doneDoc(); };
    var rm = dlg.querySelector('#rm'); if (rm) rm.onclick = function () { if (o.src === 'bill') db.bills = db.bills.filter(function (y) { return y.id !== x.id; }); else db.expenses = db.expenses.filter(function (y) { return y.id !== x.id; }); idbDel(x.id); save(); writeDueCache(); dlg.close('x'); docsPage(); };
  }
  function addDocSheet() {
    dlg.innerHTML = '<form method="dialog"><h2>Add an invoice or receipt</h2><p class="mut">Electricity, water, phone, insurance, supermarket, pharmacy, fuel, taxes… The AI reads it and it waits until you pay.</p><div class="qgrid">' +
      '<label class="qa"><b>📷 Take photo</b><span>Paper invoice or receipt</span><input type="file" id="qcam" accept="image/*" capture="environment" hidden></label>' +
      '<label class="qa"><b>📎 Photo or PDF</b><span>From the gallery, email or files — several at once</span><input type="file" id="qfile" accept="image/*,application/pdf" multiple hidden></label>' +
      '<button type="button" class="qa" id="qwar"><b>🛡️ Warranty</b><span>Keep the invoice of something you bought</span></button>' +
      '<button type="button" class="qa" id="qother"><b>✍️ Something else</b><span>Income, subscription, loan, purchase by hand…</span></button></div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" value="x">Close</button></div></form>';
    dlg.onclose = null; dlg.showModal();
    ['#qcam', '#qfile'].forEach(function (s) { dlg.querySelector(s).onchange = function (e) { var fs = Array.prototype.slice.call(e.target.files); dlg.close('x'); readDocs(fs); }; });
    dlg.querySelector('#qother').onclick = function () { quickSheet(); };
    dlg.querySelector('#qwar').onclick = function () { dlg.close('x'); location.hash = '#/warranties'; };
  }

  /* ---------- warranties: the invoice is kept with each product ---------- */
  function warrantiesPage() {
    var W = db.items.map(function (x) { return { x: x, e: warrantyEnd(x) }; }).sort(function (a, b) { return (a.e || '9').localeCompare(b.e || '9'); });
    var valid = W.filter(function (o) { return o.e >= today(); });
    view.innerHTML = '<div class="top"><div><h1>Warranties</h1><div class="mut">The invoice of everything you bought, ready when something breaks</div></div><div class="row"><label class="btn p" style="margin:0">📷 Invoice photo / PDF<input type="file" id="wfile" accept="image/*,application/pdf" multiple hidden></label><button class="btn" id="wnew">+ By hand</button></div></div>' +
      '<div class="dkpi">' + kpi('Under warranty', String(valid.length), 'ok') + kpi('Ending in 60 days', String(valid.filter(function (o) { return o.e <= addDays(today(), 60); }).length)) + kpi('Value covered', money(valid.reduce(function (a, o) { return a + num(o.x.price); }, 0))) + '</div>' +
      (W.length ? '<div class="wgrid">' + W.map(function (o) {
        var x = o.x, tot = Math.max(1, daysTo(o.e) - daysTo(x.bought)), used = Math.min(1, Math.max(0, -daysTo(x.bought) / tot)), dl = daysTo(o.e), has = x.file || x.docId;
        var st = dl < 0 ? '<span class="tag overdue">expired</span>' : dl <= 60 ? '<span class="tag draft"><span>ends in</span> ' + dl + ' <span>days</span></span>' : '<span class="tag paid">valid</span>';
        return '<div class="card wcard"><div class="dtop"><b>' + esc(x.name) + '</b>' + st + '</div><div class="mut">' + esc(x.store || '') + (x.price ? ' · ' + money(x.price) : '') + '</div>' +
          '<div class="wbar"><i style="width:' + Math.round(used * 100) + '%"></i></div><div class="mut" style="font-size:12px">' + fdate(x.bought) + ' → <b>' + fdate(o.e) + '</b></div>' +
          '<div class="row dact">' + (has ? '<a href="#" class="btn s p" data-wf="' + x.id + '">📎 Invoice</a>' : '<label class="btn s" style="margin:0">📎 Add invoice<input type="file" data-wa="' + x.id + '" accept="image/*,application/pdf" hidden></label>') + '<button class="btn s" data-ei="' + x.id + '">Edit</button></div></div>';
      }).join('') + '</div>' : '<div class="card empty">Take a photo of the invoice of a washing machine, phone or TV: the products are saved here with the invoice and you get a warning before the warranty ends.</div>');
    $('#wfile').onchange = function (e) { readDocs(e.target.files); e.target.value = ''; };
    $('#wnew').onclick = function () { itemForm(); };
    view.onclick = function (e) {
      var f = e.target.closest('[data-wf]'); if (f) { e.preventDefault(); var it = db.items.filter(function (y) { return y.id === f.dataset.wf; })[0]; if (it) openAttach(it.file ? it.id : it.docId); return; }
      var b = e.target.closest('[data-ei]'); if (b) itemForm(db.items.filter(function (y) { return y.id === b.dataset.ei; })[0]);
    };
    view.querySelectorAll('[data-wa]').forEach(function (inp) { inp.onchange = function () { var f = inp.files[0], it = db.items.filter(function (y) { return y.id === inp.dataset.wa; })[0]; if (!f || !it) return; it.file = { name: f.name, type: f.type }; idbPut(it.id, f).then(function () { save(); warrantiesPage(); toast('Invoice saved'); }); }; });
  }

  /* ---------- month: calendar, forecast, ask the AI ---------- */
  var calMonth = '';
  function dueEvents(from, to) {     // everything that leaves or enters the account between two dates
    var ev = [];
    allDocs().forEach(function (o) { var x = o.x; if (!isPaid(x) && x.due && x.due >= from && x.due <= to) ev.push({ d: x.due, t: docName(o), a: -leftToPay(x), k: 'bill', dd: x.method === 'dd' }); });
    db.subs.forEach(function (x) { if (x.active === false) return; var r = nextRenewal(x), n = 0; while (r && r <= to && n++ < 60) { if (r >= from) ev.push({ d: r, t: x.name, a: -num(x.amount), k: 'sub' }); r = stepDate(r, x.cycle); } });
    db.income.forEach(function (x) { if (x.active === false || x.cycle !== 'monthly' || !x.day) return; var p = nextPay(x), n = 0; while (p && p <= to && n++ < 6) { if (p >= from) ev.push({ d: p, t: x.source || 'Income', a: num(x.amount), k: 'inc' }); p = addMonths(p, 1); } });
    db.loans.forEach(function (L) { var i = loanInfo(L); if (i.done || !L.start) return; var day = +L.start.slice(8, 10) || 1, d = from.slice(0, 8) + String(Math.min(day, 28)).padStart(2, '0'), n = 0; while (d <= to && n++ < 6) { if (d >= from) ev.push({ d: d, t: L.name || 'Loan', a: -i.pay, k: 'loan' }); d = addMonths(d, 1); } });
    return ev.sort(function (a, b) { return a.d.localeCompare(b.d); });
  }
  function monthPage(arg) {
    autoDebits();
    calMonth = calMonth || today().slice(0, 7);
    var y = +calMonth.slice(0, 4), m = +calMonth.slice(5, 7), first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate(), lead = (first.getDay() + 6) % 7;
    var byDay = {};
    allDocs().forEach(function (o) { var x = o.x, d = isPaid(x) ? (x.due && x.due.slice(0, 7) === calMonth ? x.due : x.paidOn || x.date) : x.due || x.date; if (d && d.slice(0, 7) === calMonth) (byDay[d] = byDay[d] || []).push(o); });
    var cells = ''; for (var i = 0; i < lead; i++) cells += '<div class="cd empty"></div>';
    for (var dd = 1; dd <= days; dd++) {
      var iso = calMonth + '-' + String(dd).padStart(2, '0'), l = byDay[iso] || [], un = l.filter(function (o) { return !isPaid(o.x); }), late = un.some(function (o) { return iso < today() && o.x.method !== 'dd'; });
      cells += '<button class="cd ' + (iso === today() ? 'today ' : '') + (l.length ? 'has ' : '') + (late ? 'late ' : un.length ? 'due ' : l.length ? 'ok ' : '') + '" data-day="' + iso + '"><span>' + dd + '</span>' + (l.length ? '<i>' + money(l.reduce(function (a, o) { return a + num(o.x.amount); }, 0)).replace(/\s?€|€\s?/, '') + '</i>' : '') + '</button>';
    }
    var to = addDays(today(), 30), ev = dueEvents(today(), to), bal0 = db.accounts.filter(function (a) { return a.type === 'checking' || a.type === 'cash'; }).reduce(function (a, x) { return a + num(x.balance); }, 0);
    var run = bal0, pts = [{ d: today(), v: run }]; ev.forEach(function (e) { run += e.a; pts.push({ d: e.d, v: run }); });
    var out = ev.filter(function (e) { return e.a < 0; }).reduce(function (a, e) { return a - e.a; }, 0), inc = ev.filter(function (e) { return e.a > 0; }).reduce(function (a, e) { return a + e.a; }, 0);
    view.innerHTML = '<div class="top"><div><h1>Month</h1><div class="mut">What is due, what comes in, and what is left</div></div><a class="btn" href="#/spending">📊 Spending</a></div>' +
      '<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><button class="btn s" data-cm="-1">‹</button><h2 class="cap1" style="margin:0">' + monthName(calMonth) + '</h2><button class="btn s" data-cm="1">›</button></div>' +
      '<div class="cal">' + [5, 6, 7, 8, 9, 10, 11].map(function (d) { return '<b>' + new Date(2024, 1, d).toLocaleDateString(LOCALE, { weekday: 'narrow' }) + '</b>'; }).join('') + cells + '</div><div class="legend"><span><i style="background:var(--bad)"></i>overdue</span><span><i style="background:var(--warn)"></i>to pay</span><span><i style="background:var(--ok)"></i>paid</span></div><div id="dayl"></div></div>' +
      '<div class="card" style="margin-top:14px"><h2>Next 30 days</h2>' + (db.accounts.some(function (a) { return a.type === 'checking' || a.type === 'cash'; }) ? '<p class="mut" style="margin-top:-6px"><span>Starting from your current accounts:</span> <b>' + money(bal0) + '</b> → <span>expected on</span> ' + fdate(to) + ': <b class="' + (run < 0 ? 'neg' : '') + '">' + money(run) + '</b></p>' + (pts.length > 1 ? lineChart(pts.map(function (p) { return { date: p.d, v: p.v }; }), function (b) { return b.v; }, '#3556c9', money) : '') : '<p class="mut" style="margin-top:-6px"><span>Comes in</span> <b>' + money(inc) + '</b> · <span>goes out</span> <b>' + money(out) + '</b>. <a href="#/wealth">Add your current account</a> <span>to see the balance day by day.</span></p>') +
      (ev.length ? '<table><tbody>' + ev.map(function (e) { return '<tr><td class="mut" style="width:96px">' + fdate(e.d) + '</td><td>' + esc(e.t) + ' <span class="tag">' + { bill: 'bill', sub: 'subscription', inc: 'income', loan: 'loan' }[e.k] + '</span>' + (e.dd ? ' <span class="tag sent">direct debit</span>' : '') + '</td><td class="r"><b style="color:' + (e.a > 0 ? 'var(--ok)' : 'inherit') + '">' + (e.a > 0 ? '+' : '') + money(e.a) + '</b></td></tr>'; }).join('') + '</tbody></table>' : '<div class="empty" style="padding:12px">Nothing scheduled.</div>') + '</div>' +
      '<div class="card" style="margin-top:14px"><h2>🤖 Ask the AI about your money</h2><div class="row"><input id="aq" placeholder="e.g. How much did I spend at the pharmacy this year?" style="flex:1;min-width:200px"><button class="btn p" id="ab">Ask</button></div><div class="chips" style="margin-top:8px">' +
      ['Where can I save this month?', 'How much do I spend on electricity per year?', 'What is still to pay this month?'].map(function (q) { return '<button class="chip" data-aq="' + esc(q) + '">' + q + '</button>'; }).join('') + '</div><div id="aa" class="aians"></div>' +
      '<p class="mut" style="font-size:12px;margin:8px 0 0">Only totals by month, category and company are sent to the Groq AI — no NIFs, references or attachments.</p></div>';
    view.onclick = function (e) {
      var c = e.target.closest('[data-cm]'); if (c) { calMonth = shiftMonth(calMonth, +c.dataset.cm); monthPage(); return; }
      var d = e.target.closest('[data-day]'); if (d) { var l = byDay[d.dataset.day] || []; $('#dayl').innerHTML = '<h3 style="margin:14px 0 8px">' + fdate(d.dataset.day) + '</h3>' + (l.length ? '<div class="doclist">' + l.map(docCard).join('') + '</div>' : '<p class="mut">Nothing on this day.</p>'); return; }
      var q = e.target.closest('[data-aq]'); if (q) { $('#aq').value = q.textContent; askAI(); return; }
      var p = e.target.closest('[data-pay]'); if (p) { if (markPaid(p.dataset.pay)) { toast('Marked as paid ✓'); monthPage(); } return; }
      var f = e.target.closest('[data-f]'); if (f) { e.preventDefault(); openAttach(f.dataset.f); return; }
      var ed = e.target.closest('[data-ed]'); if (ed) { var o3 = findDoc(ed.dataset.ed); if (o3) docReview(null, o3); }
    };
    $('#ab').onclick = askAI; $('#aq').onkeydown = function (e) { if (e.key === 'Enter') askAI(); };
  }
  function aiContext() {
    var by = {}, ven = {}, y0 = shiftMonth(today().slice(0, 7), -11);
    allDocs().forEach(function (o) { var m = docDate(o).slice(0, 7); if (m < y0) return; var k = (DK[docKind(o)] || DK.other).l; by[m] = by[m] || {}; by[m][k] = round2((by[m][k] || 0) + num(o.x.amount)); var v = docName(o); if (daysTo(docDate(o)) > -365) ven[v] = round2((ven[v] || 0) + num(o.x.amount)); });
    var top = Object.keys(ven).sort(function (a, b) { return ven[b] - ven[a]; }).slice(0, 25).map(function (v) { return v + ': ' + ven[v]; });
    var un = allDocs().filter(function (o) { return !isPaid(o.x); }).map(function (o) { return docName(o) + ' ' + leftToPay(o.x) + ' € até ' + (o.x.due || '?'); });
    return 'Hoje: ' + today() + '\nGastos por mês e tipo (€): ' + JSON.stringify(by) + '\nEmpresas/lojas nos últimos 12 meses (€): ' + top.join('; ') +
      '\nPor pagar: ' + (un.join('; ') || 'nada') + '\nSubscrições ativas: ' + db.subs.filter(function (x) { return x.active !== false; }).map(function (x) { return x.name + ' ' + x.amount + ' ' + x.cycle; }).join('; ') +
      '\nRendimentos mensais: ' + db.income.filter(function (x) { return x.active !== false; }).map(function (x) { return (x.source || 'rendimento') + ' ' + x.amount + ' ' + x.cycle; }).join('; ') +
      '\nCréditos: ' + db.loans.map(function (L) { var i = loanInfo(L); return (L.name || 'crédito') + ' prestação ' + round2(i.pay) + ' em dívida ' + round2(i.bal); }).join('; ');
  }
  function askAI() {
    var q = $('#aq').value.trim(), out = $('#aa'); if (!q) return;
    if (!aiOn()) { out.textContent = 'Turn on the AI in Settings first.'; return; }
    out.innerHTML = '<span class="mut">Thinking…</span>';
    groqCall('És um assistente de finanças pessoais em Portugal. Responde em português de Portugal, curto e prático (máximo 6 linhas), só com base nestes dados. Se não houver dados suficientes, diz o que falta registar. Não dês aconselhamento de investimento.\n\nDados:\n' + aiContext() + '\n\nPergunta: ' + q, false, false)
      .then(function (t) { out.textContent = t; }).catch(function (e) { out.textContent = String(e && e.message).indexOf('429') > -1 ? 'Too many requests to the AI. Wait a minute.' : 'The AI did not answer. Try again.'; });
  }

  /* ---------- IRS: what each invoice is worth in the tax return ---------- */
  var irsYear = '';
  function irsPage() {
    irsYear = irsYear || String(+today().slice(0, 4) - (+today().slice(5, 7) <= 3 ? 1 : 0));
    var people = Math.max(1, +db.settings.irsPeople || 1), L = allDocs().filter(function (o) { return docDate(o).slice(0, 4) === irsYear && num(o.x.amount) > 0; });
    var S = {}; Object.keys(IRS).forEach(function (k) { S[k] = { t: 0, v: 0, n: 0, noNif: 0 }; });
    L.forEach(function (o) { var k = docIrs(o), D = o.x.doc || {}; if (!S[k]) k = 'geral'; if (D.noNif) { S[k].noNif++; return; } S[k].t += num(o.x.amount); S[k].v += num(o.x.vatAmt); S[k].n++; });
    var ivaTot = 0; Object.keys(IRS).forEach(function (k) { if (IRS[k].iva) ivaTot += S[k].v * .15; }); var ivaDed = Math.min(250, ivaTot);
    var est = function (k) { var r = IRS[k]; if (r.iva || r.est === 0) return null; var cap = k === 'habitacao' ? rentCap(irsYear) : r.cap * (r.per === 'person' ? people : 1); return Math.min(cap, S[k].t * r.r); };
    var total = ivaDed; Object.keys(IRS).forEach(function (k) { var e = est(k); if (e) total += e; });
    var years = {}; allDocs().forEach(function (o) { var yy = docDate(o).slice(0, 4); if (yy) years[yy] = 1; }); years[irsYear] = 1;
    var noNif = Object.keys(S).reduce(function (a, k) { return a + S[k].noNif; }, 0);
    view.innerHTML = '<div class="top"><div><h1>IRS</h1><div class="mut">Your invoices by e-Fatura sector, with a simple estimate of the deductions</div></div><select id="iy" style="width:auto">' + Object.keys(years).sort().reverse().map(function (yy) { return '<option ' + (yy === irsYear ? 'selected' : '') + '>' + yy + '</option>'; }).join('') + '</select></div>' +
      '<div class="hero card"><div><small>Estimated deductions</small><div class="big">' + money(total) + '</div><div class="mut">Estimate only, not tax advice: the Portal das Finanças has the final values. Invoices without your NIF do not count.</div></div></div>' +
      '<div class="card" style="margin-top:14px"><table><thead><tr><th>Sector</th><th class="r">Invoices</th><th class="r">Spent</th><th class="r">Estimate</th></tr></thead><tbody>' +
      Object.keys(IRS).filter(function (k) { return S[k].n || k === 'geral' || k === 'saude' || k === 'educacao'; }).map(function (k) { var e = est(k), r = IRS[k]; return '<tr><td><b>' + r.l + '</b>' + (r.iva ? '<div class="mut" style="font-size:12px">15% <span>of the VAT</span> (' + money(S[k].v) + ')</div>' : r.r ? '<div class="mut" style="font-size:12px">' + Math.round(r.r * 100) + '% · <span>up to</span> ' + money(k === 'habitacao' ? rentCap(irsYear) : r.cap * (r.per === 'person' ? people : 1)) + '</div>' : '') + '</td><td class="r">' + S[k].n + '</td><td class="r">' + money(S[k].t) + '</td><td class="r"><b>' + (r.iva ? '—' : e == null ? '—' : money(e)) + '</b></td></tr>'; }).join('') +
      '<tr><td><b>VAT for asking for invoices</b><div class="mut" style="font-size:12px"><span>restaurants, hairdressers, car repairs, vets, passes, gyms</span> · <span>up to</span> 250 € <span>per household</span></div></td><td></td><td class="r">' + money(ivaTot) + '</td><td class="r"><b>' + money(ivaDed) + '</b></td></tr></tbody></table></div>' +
      (noNif ? '<div class="card notice warn" style="margin-top:14px">⚠️ ' + noNif + ' <span>invoices without your NIF — they do not count. Next time give your NIF when you pay.</span></div>' : '') +
      '<div class="card" style="margin-top:14px"><h2>Your details</h2><div class="f">' + field('Your NIF (and of whoever shares the IRS), separated by commas', 'nifs', db.settings.nifs || '', 'text', 'inputmode="numeric"') + field('People who file IRS (taxpayers)', 'pp', people, 'number', 'min="1" max="2"') + '</div><p><button class="btn p" id="isv">Save</button></p>' +
      '<p class="mut" style="font-size:12px">Each invoice\'s sector is set when you save it (you can change it in Edit). Validate the same sectors in e-Fatura until the end of February.</p></div>';
    $('#iy').onchange = function () { irsYear = $('#iy').value; irsPage(); };
    $('#isv').onclick = function () { db.settings.nifs = val(view, 'nifs'); db.settings.irsPeople = Math.max(1, Math.min(2, parseInt(val(view, 'pp'), 10) || 1)); save(); toast('Saved'); irsPage(); };
  }

  /* ---------- receive files from "Share" on Android (manifest share_target, handled in sw.js) ---------- */
  function takeShared() {
    if (!('caches' in window)) return;
    caches.open('ledgerly-share').then(function (c) { return c.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return c.match(k).then(function (r) { return r.blob().then(function (b) { c.delete(k); var n = decodeURIComponent(k.url.split('/').pop()); return new File([b], n, { type: b.type || (/\.pdf$/i.test(n) ? 'application/pdf' : 'image/jpeg') }); }); }); })); }); })
      .then(function (fs) { if (fs && fs.length) readDocs(fs); else toast('Nothing was shared'); }).catch(function () { toast('Could not open the shared file'); });
  }

  /* ---------- reminders with the app closed: the service worker checks this list (periodic background sync) ---------- */
  function writeDueCache() {
    if (!('caches' in window)) return;
    var L = allDocs().filter(function (o) { return !isPaid(o.x) && o.x.due && o.x.method !== 'dd'; }).map(function (o) { return { id: o.x.id, t: docName(o), a: leftToPay(o.x), d: o.x.due }; });
    db.items.forEach(function (x) { var e = warrantyEnd(x); if (e && e >= today() && e <= addDays(today(), 30)) L.push({ id: 'w' + x.id, t: 'Warranty ends: ' + x.name, a: 0, d: e, w: 1 }); });
    var pt = lsGet(LANGKEY) === 'pt';
    caches.open('ledgerly-due').then(function (c) { return c.put('./__due.json', new Response(JSON.stringify({ pt: pt, cur: db.settings.currency, list: L }), { headers: { 'content-type': 'application/json' } })); }).catch(function () { });
  }
  function armBackground() {
    if (!('serviceWorker' in navigator) || !('Notification' in window) || Notification.permission !== 'granted') return;
    navigator.serviceWorker.ready.then(function (r) { if (r.periodicSync) return r.periodicSync.register('ledgerly-due', { minInterval: 6 * 3600 * 1000 }); }).catch(function () { });
  }

  function aiSettingsHtml() {
    var site = !!aiProxy(), mine = lsGet('ledgerly.groq');
    return '<div class="card" style="margin-top:14px" id="aiset"><h2>🤖 Reading invoices with AI <span class="tag ' + (aiOn() ? 'paid">on' : 'draft">off') + '</span></h2>' +
      '<p class="mut">The QR code of Portuguese invoices is read on this device. Photos and PDFs are also sent to the Groq AI only to read the rest; nothing is kept there. Without AI, the app reads them on this device with simpler rules.</p>' +
      (site ? '<p>✅ On through your Google account. No key needed.</p>' : (mine ? '' : '<p class="mut">Sign in with Google (Settings) to use the AI without a key.</p>')) +
      '<div class="row"><input id="gkey" type="password" placeholder="' + (mine ? 'Key saved on this device' : 'Groq API key (gsk_…), only if needed') + '" style="flex:1;min-width:220px"><button class="btn" id="gsave">Save key</button>' + (mine ? '<button class="btn d" id="gdel">Remove</button>' : '') + '</div>' +
      '<p class="mut" style="font-size:12px;margin:10px 0 0">Your NIF for the IRS page: <a href="#/irs">IRS</a>. <span>Companies remembered:</span> ' + (function () { var n = {}; Object.keys(db.rules || {}).forEach(function (k) { n[(db.rules[k].name || k).toLowerCase()] = 1; }); return Object.keys(n).length; })() + (db.rules && Object.keys(db.rules).length ? ' · <a href="#" id="rclr">forget all</a>' : '') + '</p></div>';
  }
  function aiSettingsWire() {
    var s = $('#gsave'); if (s) s.onclick = function () { var v = $('#gkey').value.trim(); if (!/^gsk_/.test(v)) { toast('That does not look like a Groq key'); return; } lsSet('ledgerly.groq', v); groqHave = null; toast('Key saved on this device'); settings(); };
    var r = $('#gdel'); if (r) r.onclick = function () { lsSet('ledgerly.groq', null); toast('Key removed'); settings(); };
    var c = $('#rclr'); if (c) c.onclick = function (e) { e.preventDefault(); db.rules = {}; save(); toast('Saved companies forgotten'); settings(); };
  }

  window.__ledgerly = window.__ledgerly || {}; window.__ledgerly.parseBill = parseBill;
  window.__ledgerly.parseReceipt = function (t) { return parseReceipt(t); };

  function demo() {
    var T = today(), y = new Date().getFullYear(), back = function (m, day) { var x = addMonths(T, -m); return x.slice(0, 8) + String(day).padStart(2, '0'); };
    db = JSON.parse(JSON.stringify(DEFAULTS));
    db.settings.name = 'Estúdio Norte'; db.settings.taxId = 'PT 512 345 678'; db.settings.address = 'Rua de Cedofeita, 120\n4050-174 Porto'; db.settings.email = 'ola@estudionorte.pt'; db.settings.iban = 'PT50 0000 0000 0000 0000 0000 0'; db.settings.prefix = 'FT';
    var a = { id: uid(), name: 'Padaria Central, Lda.', email: 'contabilidade@padariacentral.pt', taxId: 'PT 509 111 222', address: 'Av. da Boavista, 900\n4100-112 Porto' }, b = { id: uid(), name: 'Atelier Azul', email: 'geral@atelierazul.pt', taxId: 'PT 516 333 444', address: 'Rua das Flores, 33\n4050-262 Porto' };
    db.clients.push(a, b);
    var n = 0, mk = function (c, issue, st, items) { n++; var i = { id: uid(), number: db.settings.prefix + '-' + issue.slice(0, 4) + '-' + String(n).padStart(3, '0'), clientId: c.id, issue: issue, due: addDays(issue, 30), status: st, currency: 'EUR', items: items, notes: db.settings.footer }; if (st === 'paid') i.paidOn = addDays(issue, 18); db.invoices.push(i); };
    mk(a, back(8, 15), 'paid', [{ d: 'Novo site com marcações', q: 1, p: 1200, v: 23 }]);
    mk(b, back(7, 10), 'paid', [{ d: 'Identidade visual', q: 1, p: 850, v: 23 }]);
    mk(a, back(6, 20), 'paid', [{ d: 'Manutenção mensal', q: 1, p: 120, v: 23 }]);
    mk(b, back(5, 8), 'paid', [{ d: 'Página de campanha', q: 1, p: 600, v: 23 }, { d: 'Textos', q: 4, p: 40, v: 23 }]);
    mk(a, back(4, 2), 'paid', [{ d: 'Manutenção mensal', q: 1, p: 120, v: 23 }]);
    mk(b, back(3, 14), 'paid', [{ d: 'Loja online', q: 1, p: 1800, v: 23 }]);
    mk(a, back(2, 5), 'paid', [{ d: 'Manutenção mensal', q: 1, p: 120, v: 23 }]);
    mk(b, addDays(T, -41), 'sent', [{ d: 'Fotografia de produto (horas)', q: 6, p: 45, v: 23 }]);
    mk(a, addDays(T, -9), 'sent', [{ d: 'Manutenção mensal', q: 1, p: 120, v: 23 }]);
    mk(b, T, 'draft', [{ d: 'Revisão trimestral', q: 1, p: 150, v: 23 }]);
    var bill = function (type, prov, m, day, usage, amount, extra) { var o = { id: uid(), type: type, provider: prov, date: back(m, day), usage: usage, amount: round2(amount), note: '' }; for (var k in extra || {}) o[k] = extra[k]; db.bills.push(o); return o; };
    [[9, 212, 0.158], [8, 198, 0.158], [7, 176, 0.159], [6, 160, 0.171], [5, 150, 0.172], [4, 171, 0.172], [3, 184, 0.186], [2, 196, 0.187], [1, 221, 0.189]].forEach(function (e) { bill('electricity', 'EDP Comercial', e[0], 5, e[1], e[1] * e[2] + 9.4); });
    [[8, 14, 2.1], [6, 15, 2.1], [4, 13, 2.35], [2, 16, 2.35]].forEach(function (e) { bill('water', 'Águas do Porto', e[0], 12, e[1], e[1] * e[2] + 6.8); });
    for (var m = 8; m >= 1; m--) bill('internet', 'MEO', m, 8, '', 44.99);
    // contas deste mês ainda por pagar
    bill('electricity', 'EDP Comercial', 0, Math.max(1, Math.min(28, +T.slice(8, 10) - 1)), 236, 236 * 0.189 + 9.4, { paid: false, due: addDays(T, 6), doc: { ent: '21312', ref: '123 456 789', number: 'FT 2026/88123' } });
    bill('water', 'Águas do Porto', 0, Math.max(1, Math.min(28, +T.slice(8, 10) - 2)), 17, 17 * 2.35 + 6.8, { paid: false, due: addDays(T, 11) });
    bill('internet', 'MEO', 0, Math.max(1, Math.min(28, +T.slice(8, 10) - 3)), '', 44.99, { paid: false, due: addDays(T, 3), method: 'dd' });
    bill('insurance', 'Fidelidade', 0, Math.max(1, Math.min(28, +T.slice(8, 10) - 4)), '', 186.4, { paid: false, due: addDays(T, 15), note: 'Seguro multirriscos (anual)' });
    db.income.push({ id: uid(), source: 'Salário', amount: 1520, cycle: 'monthly', day: 25, active: true, note: '' }, { id: uid(), source: 'Salário (Ana)', amount: 1240, cycle: 'monthly', day: 28, active: true, note: '' }, { id: uid(), source: 'Subsídio de Natal', amount: 1520, cycle: 'yearly', day: 0, active: true, note: '' });
    db.loans.push({ id: uid(), name: 'Crédito habitação', lender: 'CGD', principal: 120000, rate: 3.6, term: 360, payment: 0, start: addMonths(T, -40), note: '' }, { id: uid(), name: 'Crédito automóvel', lender: 'Cetelem', principal: 9000, rate: 7.9, term: 60, payment: 0, start: addMonths(T, -14), note: '' });
    [['Netflix', 'streaming', 13.99, 'monthly', 1, [11.99, 13.99]], ['Spotify Duo', 'music', 14.99, 'monthly', 2, [12.99, 14.99]], ['Disney+', 'streaming', 8.99, 'monthly', 1, [8.99]], ['Google One', 'cloud', 1.99, 'monthly', 1, [1.99]], ['Domínio .pt', 'domain', 14, 'yearly', 1, [14]], ['Ginásio', 'fitness', 34.9, 'monthly', 1, [29.9, 34.9]]].forEach(function (u, i) {
      db.subs.push({ id: uid(), name: u[0], cat: u[1], amount: u[2], cycle: u[3], people: u[4], next: addDays(T, 2 + i * 4), active: true, trial: false, note: '', history: u[5].map(function (a, k) { return { d: addDays(T, -200 + k * 150), a: a }; }) });
    });
    [[7, 3, 'Adobe', 'Software', 24.59], [6, 3, 'Co-working Porto', 'Office', 150], [5, 12, 'Portátil', 'Equipment', 1199], [4, 22, 'Comboio Lisboa', 'Travel', 64.5], [3, 9, 'Anúncios Instagram', 'Marketing', 90], [2, 1, 'Contabilista', 'Services', 120], [1, 1, 'Contabilista', 'Services', 120]]
      .forEach(function (e) { db.expenses.push({ id: uid(), date: back(e[0], e[1]), vendor: e[2], cat: e[3], amount: e[4], note: '' }); });
  }

  /* revisão de interface: tira emojis de botões e títulos, dá nome aos campos e deixa as linhas clicáveis usar o teclado */
  (function () {
    var EMO = /^[\s\u2600-\u27BF\uFE0F\u200D\u{1F000}-\u{1FAFF}\u{E0020}-\u{E007F}\uFF0B]+(?=\S)/u, SEL = 'h1,h2,h3,button,.btn,.chip,.pick b,.tag,summary,label';
    function clean(root) {
      if (!root || !root.querySelectorAll) return;
      root.querySelectorAll(SEL).forEach(function (el) {
        if (el.closest('.eico,.tile,.themes,[data-theme-pick],.deco')) return;
        var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null), n = w.nextNode();
        while (n && !n.nodeValue.trim()) n = w.nextNode();
        if (n && EMO.test(n.nodeValue) && /[A-Za-zÀ-ÿ0-9€]/.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(EMO, '');
      });
      root.querySelectorAll('input[placeholder]:not([aria-label]),textarea[placeholder]:not([aria-label])').forEach(function (i) { if (!i.id || !document.querySelector('label[for="' + i.id + '"]')) i.setAttribute('aria-label', i.getAttribute('placeholder')); });
      root.querySelectorAll('tr.click:not([tabindex]),.kpi[data-go]:not([tabindex])').forEach(function (r) { r.tabIndex = 0; r.setAttribute('role', 'link'); });
    }
    document.addEventListener('keydown', function (e) { var t = e.target; if ((e.key === 'Enter' || e.key === ' ') && t && t.matches && t.matches('tr.click,.kpi[data-go]')) { e.preventDefault(); t.click(); } });
    var pend = false, run = function () { pend = false; clean(document.body); };
    new MutationObserver(function () { if (!pend) { pend = true; setTimeout(run, 30); } }).observe(document.body, { childList: true, subtree: true });
    setTimeout(run, 60);
  })();

  applyTheme(); refreshCats(); applyMode(); runRecurring(); autoDebits(); route(); setTimeout(function () { writeDueCache(); armBackground(); }, 800); lock(); notifyDue(); setTimeout(runSync, 1500);
  if (!location.hash) location.hash = '#/';
})();
