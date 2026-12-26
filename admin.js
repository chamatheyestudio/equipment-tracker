/* EyeStudio Equipment Dashboard: a desktop view for admins. Reads and edits the same sheet as the app. */
(function () {
  'use strict';

  var API = (window.ET_CONFIG || {}).apiUrl;
  var CAT_ORDER = ['Camera', 'Lens', 'Light', 'Stand / Tripod', 'Bag', 'Gimbal', 'Drone', 'Mic', 'Battery', 'Charger', 'Memory Card', 'Lens Filter', 'Cable', 'Miscellaneous'];
  // OK is stored as OK in the sheet and shown as In use
  var TAGS = [
    { k: 'OK', l: 'In use', c: 'g', sw: 'var(--green)', d: 'Working, goes out on shoots' },
    { k: 'Damaged', l: 'Damaged', c: 'red', sw: 'var(--red)', d: 'Has a problem but still here' },
    { k: 'Not in use', l: 'Not in use', c: 'o', sw: 'var(--audit)', d: 'Works, but we do not take it out' },
    { k: 'Retired', l: 'Retired', c: 'dim', sw: '#6B6F7D', d: 'Gone for good. Hidden from the app' }
  ];
  var OLD_TAGS = { 'Out of service': { k: 'Out of service', l: 'Out of service', c: 'dim', d: 'Old tag. Pick one of the tags above' }, 'Duplicate': { k: 'Duplicate', l: 'Duplicate', c: 'dim', d: 'Removed as a duplicate. Hidden from the app' } };
  var AV = ['#FFD43B', '#9D8CFF', '#F28C5B', '#3DDC84', '#7FB2FF', '#FF8FB1', '#5CE1E6'];
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('et.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('et.' + k, JSON.stringify(v)); } catch (e) { } }
  };
  var S = { token: store.get('token', ''), me: store.get('me', null), d: store.get('adminState', null), syncing: false, page: 'overview', sel: {}, q: '', f: { tag: 'active', cat: '', status: '' }, sort: 'id', shootF: 'open', dup: {}, loadedAt: 0 };

  /* ------------------------------------------------------------ helpers */
  function esc(x) { return String(x === undefined || x === null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(s, r) { return (r || document).querySelector(s); }
  function norm(x) { var v = String(x || '').trim().toUpperCase(); var m = v.replace(/[\s-]/g, '').match(/^(?:ES)?(\d+)$/); return m ? 'ES' + String(parseInt(m[1], 10)).padStart(3, '0') : v; }
  function person(e) { return ((S.d && S.d.people) || []).filter(function (p) { return p.email === String(e || '').toLowerCase(); })[0]; }
  function nameOf(e) { var p = person(e); return p ? p.name : String(e || '').split('@')[0]; }
  function first(n) { return String(n || '').split(' ')[0]; }
  function names(list) { var a = (list || []).map(function (e) { return first(nameOf(e)); }); return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function todayIso() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dObj(iso) { return new Date(iso.length === 10 ? iso + 'T00:00:00' : iso); }
  function fmtDate(iso) { if (!iso) return ''; var d = dObj(iso); return d.getDate() + ' ' + MO[d.getMonth()]; }
  function dayName(iso) { var d = dObj(iso); return WD[d.getDay()] + ' ' + d.getDate() + ' ' + MO[d.getMonth()]; }
  function hm(iso) { var d = new Date(iso); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  function ago(iso) {
    if (!iso) return '';
    var s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 3600) return Math.max(1, Math.floor(s / 60)) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    var n = Math.floor(s / 86400); return n === 1 ? 'yesterday' : n + ' days ago';
  }
  function catRank(c) { var i = CAT_ORDER.indexOf(c); return i === -1 ? 99 : i; }
  function tagOf(k) { return TAGS.filter(function (t) { return t.k === k; })[0] || OLD_TAGS[k] || { k: k, l: k, c: 'dim', d: '' }; }
  function gone(i) { return i.cond === 'Retired' || i.cond === 'Duplicate'; }
  function item(id) { return S.d.items.filter(function (i) { return i.id === id; })[0]; }
  function session(id) { return S.d.sessions.filter(function (s) { return s.id === id; })[0]; }
  function chip(t, k) { return '<span class="chip ' + (k || '') + '">' + esc(t) + '</span>'; }
  function av(e, i) { var n = nameOf(e); return '<span class="av" title="' + esc(n) + '" style="background:' + AV[(i || 0) % AV.length] + '">' + esc(n.slice(0, 1).toUpperCase()) + '</span>'; }
  function avs(list) { var all = S.d.people.map(function (p) { return p.email; }); return '<span class="avs">' + (list || []).slice(0, 5).map(function (e) { return av(e, Math.max(0, all.indexOf(e))); }).join('') + '</span>'; }
  function dt(iso) { var d = dObj(iso), t = iso === todayIso(); return '<div class="dt' + (t ? ' today' : '') + '"><small>' + (t ? 'TODAY' : MO[d.getMonth()].toUpperCase()) + '</small><b>' + d.getDate() + '</b></div>'; }

  var IC = {
    home: '<rect x="3.5" y="3.5" width="7" height="9" rx="2"/><rect x="13.5" y="3.5" width="7" height="5" rx="2"/><rect x="13.5" y="11.5" width="7" height="9" rx="2"/><rect x="3.5" y="15.5" width="7" height="5" rx="2"/>',
    shoots: '<rect x="3" y="4.5" width="18" height="16" rx="4"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
    plan: '<path d="M4 6h16M4 12h10M4 18h7"/><circle cx="18" cy="16" r="3"/>',
    items: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
    check2: '<rect x="5" y="4" width="14" height="17" rx="3"/><path d="M9 4.5V3.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1"/><path d="m9 13 2 2 4-4"/>',
    kit: '<path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5z"/><path d="M4 8.5 12 13l8-4.5M12 13v7"/>',
    toggle: '<rect x="2.5" y="6.5" width="19" height="11" rx="5.5"/><circle cx="16" cy="12" r="3"/>',
    dup: '<rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7"/>', qr: '<rect x="3.5" y="3.5" width="6" height="6" rx="1"/><rect x="14.5" y="3.5" width="6" height="6" rx="1"/><rect x="3.5" y="14.5" width="6" height="6" rx="1"/><path d="M14.5 14.5h2v2h-2zM18.5 18.5h2v2h-2zM14.5 18.5h2M18.5 14.5h2"/>',
    tag: '<path d="M3.5 12.5V5a1.5 1.5 0 0 1 1.5-1.5h7.5l8 8-9 9z"/><circle cx="8.5" cy="8.5" r="1.5"/>', refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', doc: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>', chev: '<path d="M9 6l6 6-6 6"/>', minus: '<path d="M6 12h12"/>'
  };
  function ic(n, s, w) { return '<svg width="' + (s || 18) + '" height="' + (s || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 2) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + IC[n] + '</svg>'; }

  function toast(title, sub, kind, act) {
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.innerHTML = '<i class="dot"></i><div><b>' + esc(title) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '') + '</div>' + (act ? '<button>' + esc(act.label) + '</button>' : '');
    if (act) el.querySelector('button').onclick = function () { el.remove(); act.fn(); };
    $('#toast').appendChild(el);
    setTimeout(function () { el.remove(); }, act ? 7000 : 3500);
  }

  /* ---------------------------------------------------------------- api */
  function call(action, body) {
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ action: action, token: S.token }, body || {})), redirect: 'follow' })
      .then(function (r) { if (!r.ok) throw new Error('No connection. Try again.'); return r.json(); })
      .then(function (j) {
        if (!j.ok && j.error === 'signin') { S.token = ''; store.set('token', ''); render(); throw new Error('Please sign in again.'); }
        if (!j.ok) throw new Error(j.error || 'Something went wrong.');
        return j;
      });
  }
  function load(quiet) {
    S.syncing = true; setSync();
    var seq = S.editSeq || 0;
    return call('adminState').then(function (j) {
      if (S.pending || (S.editSeq || 0) !== seq) { S.syncing = !!S.pending; setSync(); return; } // a newer change is saving; its own refresh follows
      S.d = j.state; S.me = j.state.me; S.loadedAt = Date.now(); S.syncing = false;
      store.set('adminState', j.state); store.set('adminAt', S.loadedAt);
      keepFocus(render);
    }).catch(function (e) { S.syncing = false; setSync(); if (!quiet) toast(e.message, '', 'red'); if (!S.d) render(); });
  }
  /** Re-render without losing what the user is typing in the search box. */
  function keepFocus(fn) {
    var el = document.activeElement, id = el && el.id, pos = el && el.selectionStart;
    fn();
    if (id) { var n = document.getElementById(id); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { } } }
  }
  function syncText() { return S.syncing ? '<span class="syncing">Updating</span>' : S.loadedAt ? 'Updated ' + hm(new Date(S.loadedAt).toISOString()) : ''; }
  function setSync() { var u = $('#upd'); if (u) u.innerHTML = syncText(); }
  /** Saves to the sheet. Changes we can work out here show straight away; the sheet catches up in the background. */
  function act(action, body, ok) {
    var local = applyLocal(action, body);
    if (local) { keepFocus(render); if (ok) ok({}); }
    S.pending = (S.pending || 0) + 1; S.editSeq = (S.editSeq || 0) + 1;
    var done = function () { S.pending--; };
    return call(action, body).then(function (j) { done(); if (!local && ok) ok(j); return load(true); })
      .catch(function (e) { done(); toast(local ? 'Not saved: ' + e.message : e.message, local ? 'Put back as it was' : '', 'red'); if (local) load(true); throw e; });
  }
  function applyLocal(action, b) {
    var d = S.d; if (!d) return false;
    var find = function (id) { return d.items.filter(function (i) { return i.id === id; })[0]; };
    if (action === 'updateItems') {
      var s = b.set || {};
      if (s.cond === 'Retired' && b.ids.some(function (id) { var i = find(id); return i && i.status === 'Out'; })) return false;
      b.ids.forEach(function (id) {
        var i = find(id); if (!i) return;
        ['name', 'cat', 'brand', 'notes', 'contents'].forEach(function (k) { if (s[k] !== undefined) i[k] = String(s[k]).trim(); });
        if (s.reprint !== undefined) i.reprint = !!s.reprint;
        if (s.cond !== undefined) { i.cond = s.cond; if (gone(i) && i.status === 'Missing') { i.status = 'In'; i.session = ''; } }
      });
      return true;
    }
    if (action === 'markDuplicates' || action === 'combineItems') {
      if (b.drop.concat([b.keep]).some(function (id) { var i = find(id); return i && i.status === 'Out'; })) return false;
      b.drop.forEach(function (id) { var i = find(id); if (i) { i.cond = 'Duplicate'; i.notes = (action === 'combineItems' ? 'Combined into ' : 'Same item as ') + b.keep; } });
      (d.kits || []).forEach(function (kt) { kt.items = kt.items.map(function (x) { return b.drop.indexOf(x) > -1 ? b.keep : x; }).filter(function (x, i, arr) { return arr.indexOf(x) === i; }); });
      if (action === 'combineItems') { var k = find(b.keep); if (k) { k.name = b.name; k.reprint = true; if (b.contents !== undefined) k.contents = b.contents; } }
      return true;
    }
    if (action === 'dupDismiss') {
      d.dupOk = (d.dupOk || []).filter(function (x) { return x !== b.key; }); if (!b.undo) d.dupOk.push(b.key); return true;
    }
    if (action === 'saveKit') {
      d.kits = d.kits || []; var kk = d.kits.filter(function (x) { return x.id === b.id; })[0];
      if (!kk) { kk = { id: b.id, updatedBy: S.me.email }; d.kits.push(kk); }
      kk.name = b.name; kk.items = b.items.slice(); if (b.auto !== undefined) kk.auto = !!b.auto; return true;
    }
    if (action === 'deleteKit') { d.kits = (d.kits || []).filter(function (x) { return x.id !== b.id; }); return true; }
    return false;
  }

  /* ------------------------------------------------------------ derived */
  function openShoots() { return S.d.sessions.filter(function (s) { return s.phase !== 'Closed'; }); }
  function counts(s) {
    var p = Object.keys(s.packed || {}), b = p.filter(function (k) { return s.back[k]; });
    return { packed: p.length, back: b.length, missing: s.phase === 'Closed' ? p.length - b.length : 0 };
  }
  function phaseChip(s) {
    if (s.overdue) return chip('Overdue', 'red');
    return s.phase === 'Packing' ? chip('Packing', 'y') : s.phase === 'Out' ? chip('Out', 'y') : s.phase === 'Checking' ? chip('Checking back', 'v') : chip('Closed', 'dim');
  }
  function boardPacked(g) { return S.d.sessions.some(function (s) { return g.keys.some(function (k) { return String(s.board || '').indexOf(k) > -1; }); }) || (S.d.boardSkip || []).some(function (k) { return g.keys.indexOf(k) > -1; }); }
  function dupGroups() {
    var g = {};
    S.d.items.forEach(function (i) { if (gone(i)) return; var k = String(i.name || '').trim().toLowerCase().replace(/\s+/g, ' '); if (!k) return; (g[k] = g[k] || []).push(i); });
    return Object.keys(g).filter(function (k) { return g[k].length > 1 && (S.d.dupOk || []).indexOf(k) === -1; }).map(function (k) { return { key: k, items: g[k].sort(function (a, b) { return a.id.localeCompare(b.id); }) }; })
      .sort(function (a, b) { return catRank(a.items[0].cat) - catRank(b.items[0].cat) || a.key.localeCompare(b.key); });
  }

  /* ------------------------------------------------------------ shell */
  function render() {
    // keep the scroll position when the page redraws (ticking items, filters, background updates)
    var m0 = $('.main'), top = m0 ? m0.scrollTop : 0;
    draw();
    var m1 = $('.main'); if (m1 && top) m1.scrollTop = top;
  }
  function draw() {
    if (!S.token) return renderSignIn();
    if (!S.d) { $('#app').innerHTML = '<div class="loading">Loading the dashboard…</div>'; return; }
    if (!S.me || !S.me.isAdmin) { $('#app').innerHTML = '<div class="signin"><div class="card"><h1>Admins only</h1><p>This dashboard is for admins. Use the Equipment Tracker app on your phone.</p><a class="btn" href="./">Open the app</a></div></div>'; return; }
    var nOpen = openShoots().length, nDup = dupGroups().length;
    var nav = [['overview', 'Overview', 'home', ''], ['shoots', 'Shoots', 'shoots', nOpen ? nOpen + ' open' : ''], ['planned', 'Planned', 'plan', ''], ['checks', 'Checks', 'check2', ''],
      ['equipment', 'Equipment', 'items', S.d.items.filter(function (i) { return !gone(i); }).length], ['kits', 'Kits', 'kit', (S.d.kits || []).length || ''], ['duplicates', 'Duplicates', 'dup', nDup || '']];
    var main = { overview: pageOverview, shoots: pageShoots, planned: pagePlanned, equipment: pageEquipment, checks: pageChecks, kits: pageKits, duplicates: pageDuplicates }[S.page]();
    $('#app').innerHTML = '<div class="shell"><aside class="side">' +
      '<div class="brand"><i>ES</i><div><b>Loadout</b><span>by EyeStudio</span></div></div>' +
      nav.map(function (n) { return '<button class="nav' + (S.page === n[0] ? ' on' : '') + '" data-go="' + n[0] + '">' + ic(n[2]) + n[1] + (n[3] !== '' ? '<span class="count">' + n[3] + '</span>' : '') + '</button>'; }).join('') +
      '<button class="nav" data-act="cart">' + ic('qr') + 'Print List<span class="count" id="cartcount">' + (S.cart.length || '') + '</span></button>' +
      '<div class="side-foot">Signed in as <b>' + esc(first(S.me.name)) + '</b><br><span id="upd">' + syncText() + '</span> · <a href="./" style="color:var(--muted)">Open the app</a></div>' +
      '</aside><main class="main"><div class="page">' + main + '</div></main></div>' + bulkBar();
  }
  function go(p) { S.page = p; S.sel = {}; location.hash = p; render(); $('.main').scrollTop = 0; }

  /* ---------------------------------------------------------- overview */
  function pageOverview() {
    var open = openShoots(), items = S.d.items.filter(function (i) { return !gone(i); });
    var out = items.filter(function (i) { return i.status === 'Out'; }).length, missing = items.filter(function (i) { return i.status === 'Missing'; });
    var overdue = open.filter(function (s) { return s.overdue; }).length;
    var h = new Date().getHours(), hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    var today = todayIso(), soon = (S.d.upcoming || []).filter(function (g) { return g.day >= today; }).slice(0, 8);
    var ck = (S.d.checks || [])[0];

    var shoots = open.length ? open.map(shootRow).join('') : '<div class="empty">No gear out right now.</div>';
    var up = soon.length ? groupByDay(soon).map(function (d) {
      return '<div class="day-h' + (d.day === today ? ' today' : '') + '">' + (d.day === today ? 'Today' : dayName(d.day)) + '</div>' + d.items.map(function (g) {
        var packed = boardPacked(g);
        return '<div class="li"><div class="grow"><p>' + esc(g.client) + '</p><div class="sub">' + esc(g.jobs.join(' · ') || 'Shoot') + '</div></div>' + avs(g.people) + (packed ? chip('Packed', 'g') : '') + '</div>';
      }).join('');
    }).join('') : '<div class="empty">Nothing planned on the board.</div>';
    var miss = missing.length ? missing.slice(0, 7).map(function (i) {
      var s = i.session && session(i.session);
      return '<div class="li"><span class="code">' + esc(i.id) + '</span><div class="grow"><p>' + esc(i.name) + '</p><div class="sub">' + (s ? 'Last on ' + esc(s.name) : i.session ? 'Not found in a check' : esc(i.cat)) + '</div></div></div>';
    }).join('') : '<div class="empty">Nothing missing.</div>';
    var check = ck ? '<div class="list"><div class="li"><div class="grow"><p>' + (ck.status === 'Done' ? 'Last check ' + dayName(ck.date) : ck.status === 'Open' ? 'Check in progress' : 'Next check ' + dayName(ck.date)) + '</p><div class="sub">' + esc(names(ck.people)) +
      (ck.status === 'Done' && ck.counts ? ' · ' + ck.counts.seen + ' of ' + ck.counts.total + ' seen' + (ck.counts.notFound ? ' · ' + ck.counts.notFound + ' not found' : '') : '') + '</div></div>' +
      (ck.status === 'Done' ? chip('Done', 'dim') : chip(ck.status === 'Open' ? 'In progress' : 'Planned', 'o')) + (ck.reportUrl ? '<a class="btn ghost" target="_blank" rel="noopener" href="' + esc(ck.reportUrl) + '">' + ic('doc', 16) + 'Report</a>' : '') + '</div></div>' : '<div class="empty">No equipment check yet.</div>';

    return '<div class="head"><div><h1>' + hello + ', ' + esc(first(S.me.name)) + '</h1><p>' + dayName(today) + ' · here is where all the gear is</p></div>' +
      '<div class="acts"><button class="btn ghost" data-act="reload">' + ic('refresh', 16) + 'Refresh</button><button class="btn y" data-act="add">' + ic('plus', 16, 2.4) + 'Add Item</button></div></div>' +
      '<div class="grid g4" style="margin-bottom:16px">' +
      '<button class="card stat y" data-go="shoots"><b>' + open.length + '</b><span>Shoots open</span></button>' +
      '<button class="card stat" data-filter="Out"><b>' + out + '</b><span>Items out on shoots</span></button>' +
      '<button class="card stat' + (missing.length ? ' r' : '') + '" data-filter="Missing"><b>' + missing.length + '</b><span>Missing items</span></button>' +
      '<button class="card stat' + (overdue ? ' r' : '') + '" data-go="shoots" data-shootf2="open"><b>' + overdue + '</b><span>Not checked back on time</span></button></div>' +
      '<div class="grid g2"><div class="grid">' +
      '<section class="card"><div class="card-h"><h2>On shoots now</h2><button class="link" data-go="shoots">All shoots</button></div><div class="shoots">' + shoots + '</div></section>' +
      '<section class="card"><div class="card-h"><h2>Equipment check</h2><button class="link" data-go="checks">All checks</button></div>' + check + '</section></div>' +
      '<div class="grid"><section class="card"><div class="card-h"><h2>Coming up on the board</h2><button class="link" data-go="planned">Next 30 days</button></div><div class="list">' + up + '</div></section>' +
      '<section class="card"><div class="card-h"><h2>Missing</h2>' + (missing.length > 7 ? '<button class="link" data-filter="Missing">See all ' + missing.length + '</button>' : '') + '</div><div class="list">' + miss + '</div></section></div></div>';
  }
  function groupByDay(list) { var o = []; list.forEach(function (g) { var last = o[o.length - 1]; if (!last || last.day !== g.day) o.push(last = { day: g.day, items: [] }); last.items.push(g); }); return o; }
  function shootRow(s) {
    var c = counts(s), team = s.team && s.team.length ? s.team : [s.packedBy];
    var right = s.phase === 'Checking' ? '<b>' + c.back + ' of ' + c.packed + '</b><span>back</span>' : '<b>' + c.packed + '</b><span>' + (c.packed === 1 ? 'item' : 'items') + '</span>';
    var when = s.phase === 'Packing' ? 'Packing since ' + hm(s.created) : 'Out since ' + (s.packedAt ? fmtDate(s.packedAt) + ', ' + hm(s.packedAt) : fmtDate(s.created));
    return '<button class="shoot" data-shoot="' + esc(s.id) + '">' + dt(s.shootDate || s.created.slice(0, 10)) + '<div style="min-width:0"><h3>' + esc(s.name) + '</h3><div class="meta">' + phaseChip(s) + avs(team) + '<span>' + esc(names(team)) + '</span><span class="faint">·</span><span>' + when + '</span></div></div><div class="right">' + right + '</div></button>';
  }

  /* ------------------------------------------------------------ shoots */
  function pageShoots() {
    var all = S.d.sessions, f = S.shootF;
    var n = { open: openShoots().length, Packing: 0, Out: 0, Checking: 0, Closed: 0 };
    all.forEach(function (s) { n[s.phase] = (n[s.phase] || 0) + 1; });
    var list = all.filter(function (s) { return f === 'all' ? true : f === 'open' ? s.phase !== 'Closed' : s.phase === f; });
    var q = S.q.toLowerCase();
    var codeQ = norm(S.q);
    if (q) list = list.filter(function (s) {
      if ((s.name + ' ' + names(s.team)).toLowerCase().indexOf(q) > -1) return true;
      // an item code or name finds every shoot that item went on
      return Object.keys(s.packed || {}).concat(Object.keys(s.extra || {})).some(function (k) { var i = item(k); return k === codeQ || (q.length > 2 && i && String(i.name).toLowerCase().indexOf(q) > -1); });
    });
    var segs = [['open', 'Open', n.open], ['Packing', 'Packing', n.Packing], ['Out', 'Out', n.Out], ['Checking', 'Checking back', n.Checking], ['Closed', 'Closed', n.Closed], ['all', 'All', all.length]];
    var rows = list.map(function (s) {
      var c = counts(s), team = s.team && s.team.length ? s.team : [s.packedBy];
      return '<tr data-shoot="' + esc(s.id) + '"><td class="num" style="width:110px">' + esc(s.shootDate ? fmtDate(s.shootDate) : fmtDate(s.created)) + '</td><td class="name">' + esc(s.name) + '</td><td>' + phaseChip(s) + '</td>' +
        '<td><div style="display:flex;align-items:center;gap:8px">' + avs(team) + '<span class="muted small">' + esc(names(team)) + '</span></div></td>' +
        '<td class="num">' + (s.phase === 'Checking' || s.phase === 'Closed' ? c.back + ' of ' + c.packed + ' back' : plural(c.packed, 'item')) + (c.missing ? ' <span style="color:var(--red)">· ' + c.missing + ' missing</span>' : '') + '</td>' +
        '<td>' + (s.reportUrl ? '<a class="btn ghost" style="height:30px" target="_blank" rel="noopener" href="' + esc(s.reportUrl) + '" data-stop>' + ic('doc', 15) + 'Report</a>' : '') + '</td></tr>';
    }).join('');
    return '<div class="head"><div><h1>Shoots</h1><p>Every shoot packed in the app</p></div></div>' +
      '<div class="toolbar"><div class="search">' + ic('search', 16) + '<input id="q" placeholder="Search shoots, people or an item code" value="' + esc(S.q) + '"></div>' +
      '<div class="seg">' + segs.map(function (x) { return '<button class="' + (f === x[0] ? 'on' : '') + '" data-shootf="' + x[0] + '">' + x[1] + '<i>' + x[2] + '</i></button>'; }).join('') + '</div></div>' +
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Shoot date</th><th>Shoot</th><th>Status</th><th>Team</th><th>Gear</th><th></th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="6" class="empty">No shoots here.</td></tr>') + '</tbody></table></div>';
  }

  function shootDrawer(id) {
    var s = session(id); if (!s) return;
    var c = counts(s), team = s.team && s.team.length ? s.team : [s.packedBy];
    var keys = Object.keys(s.packed || {}).concat(Object.keys(s.extra || {}).filter(function (k) { return !s.packed[k]; }));
    var groups = {};
    keys.forEach(function (k) { var i = item(k) || { id: k, name: 'Unknown item', cat: 'Other' }; (groups[i.cat] = groups[i.cat] || []).push(i); });
    var body = Object.keys(groups).sort(function (a, b) { return catRank(a) - catRank(b); }).map(function (cat) {
      return '<div class="sec">' + esc(cat) + ' · ' + groups[cat].length + '</div><div class="group">' + groups[cat].sort(function (a, b) { return a.id.localeCompare(b.id); }).map(function (i) {
        var st = s.extra[i.id] && !s.packed[i.id] ? chip('Extra', 'v') : s.damaged[i.id] ? chip('Damaged', 'red') : s.back[i.id] ? chip('Back', 'g') : s.phase === 'Closed' ? chip('Missing', 'red') : s.phase === 'Checking' ? chip('Not back yet', 'dim') : '';
        var who = s.packed[i.id] ? nameOf(s.packed[i.id].by) : '';
        return '<div class="li"><span class="code">' + esc(i.id) + '</span><div class="grow"><p>' + esc(i.name) + '</p>' + (i.contents ? '<div class="sub">Inside: ' + esc(i.contents) + '</div>' : '') + (who ? '<div class="sub">Packed by ' + esc(first(who)) + (s.typed[i.id] ? ' · typed in: ' + esc(s.typed[i.id].reason) : '') + '</div>' : '') + '</div>' + st + '</div>';
      }).join('') + '</div>';
    }).join('');
    openDrawer('<div class="drawer-h"><div style="flex:1;min-width:0">' + phaseChip(s) + '<h2>' + esc(s.name) + '</h2></div><button class="icon-btn" data-act="close">' + ic('x') + '</button></div>' +
      '<div class="drawer-b"><dl class="kv"><dt>Shoot date</dt><dd>' + (s.shootDate ? dayName(s.shootDate) : '') + '</dd>' +
      '<dt>Team</dt><dd>' + esc(names(team)) + '</dd><dt>Packed by</dt><dd>' + esc(nameOf(s.packedBy)) + '</dd>' +
      (s.packedAt ? '<dt>Went out</dt><dd>' + fmtDate(s.packedAt) + ', ' + hm(s.packedAt) + '</dd>' : '') +
      (s.closedAt ? '<dt>Closed</dt><dd>' + fmtDate(s.closedAt) + ', ' + hm(s.closedAt) + (s.closedBy ? ' by ' + esc(first(nameOf(s.closedBy))) : '') + '</dd>' : '') +
      '<dt>Gear</dt><dd>' + plural(c.packed, 'item') + (s.phase === 'Checking' || s.phase === 'Closed' ? ', ' + c.back + ' back' : '') + '</dd></dl>' +
      (s.reportUrl ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(s.reportUrl) + '">' + ic('doc', 16) + 'Open the report</a>' : '') +
      (body || '<div class="empty">Nothing scanned yet.</div>') + '</div>');
  }

  /* ----------------------------------------------------------- planned */
  function pagePlanned() {
    var today = todayIso(), list = (S.d.upcoming || []).filter(function (g) { return g.day >= today; });
    var days = groupByDay(list);
    var h = days.map(function (d) {
      return '<div class="plan-day' + (d.day === today ? ' today' : '') + '"><div class="d"><b>' + (d.day === today ? 'Today' : WD[dObj(d.day).getDay()]) + '</b><span>' + fmtDate(d.day) + '</span></div><div class="plans">' + d.items.map(function (g) {
        var packed = boardPacked(g);
        return '<div class="plan"><h3>' + esc(g.client) + '</h3><div class="jobs">' + esc(g.jobs.join(' · ') || 'Shoot') + '</div><div class="ppl"><span style="display:flex;align-items:center;gap:8px">' + avs(g.people) + esc(names(g.people) || 'No one on the team yet') + '</span>' +
          (packed ? chip('Packed', 'g') : d.day === today ? chip('Not packed yet', 'y') : '') + '</div></div>';
      }).join('') + '</div></div>';
    }).join('');
    return '<div class="head"><div><h1>Planned shoots</h1><p>From the Photo Video Board, next 30 days</p></div><div class="acts"><button class="btn ghost" data-act="reload">' + ic('refresh', 16) + 'Refresh</button></div></div>' +
      (h || '<div class="card empty">Nothing planned on the board for the next 30 days.</div>');
  }

  /* ------------------------------------------------------------ checks */
  function pageChecks() {
    var list = (S.d.checks || []).slice();
    var rows = list.map(function (c) {
      var n = c.counts || {}, bad = (n.notFound || 0) + (n.stillMissing || 0);
      var st = c.status === 'Done' ? (bad ? chip(bad + ' not found', 'red') : chip('All accounted for', 'g')) : c.status === 'Open' ? chip('In progress', 'o') : chip('Planned', 'o');
      var nums = c.status === 'Done' ? (n.seen || 0) + ' of ' + (n.total || 0) + ' checked' + (n.problems ? ' · <span style="color:var(--red)">' + plural(n.problems, 'problem') + '</span>' : '') + (n.found ? ' · ' + n.found + ' found again' : '') : '';
      return '<tr><td class="num" style="width:150px">' + esc(dayName(c.date)) + '</td><td>' + st + '</td>' +
        '<td><div style="display:flex;align-items:center;gap:8px">' + avs(c.people) + '<span class="muted small">' + esc(names(c.people)) + '</span></div></td>' +
        '<td class="muted small">' + nums + '</td>' +
        '<td style="text-align:right">' + (c.reportUrl ? '<a class="btn ghost" style="height:30px" target="_blank" rel="noopener" href="' + esc(c.reportUrl) + '">' + ic('doc', 15) + 'Report</a>' : '') + '</td></tr>';
    }).join('');
    return '<div class="head"><div><h1>Equipment checks</h1><p>' + plural(list.length, 'check') + ' so far</p></div></div>' +
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Day</th><th>Result</th><th>Done by</th><th>Count</th><th></th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="5" class="empty">No checks yet.</td></tr>') + '</tbody></table></div>';
  }

  /* --------------------------------------------------------- equipment */
  function eqList() {
    var f = S.f, q = S.q.toLowerCase();
    var list = S.d.items.filter(function (i) {
      if (f.tag === 'active' && i.cond === 'Duplicate') return false; // All shows retired gear too, struck through
      if (f.tag !== 'active' && f.tag !== 'all' && i.cond !== f.tag) return false;
      if (f.cat && i.cat !== f.cat) return false;
      if (f.status && (i.status !== f.status || gone(i))) return false;
      if (f.sticker && (!i.reprint || gone(i))) return false;
      if (q && (i.id + ' ' + i.name + ' ' + i.brand + ' ' + i.notes + ' ' + i.oldId + ' ' + (i.contents || '')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var k = S.sort;
    return list.sort(function (a, b) {
      if (k === 'name') return String(a.name).localeCompare(String(b.name));
      if (k === 'cat') return catRank(a.cat) - catRank(b.cat) || a.id.localeCompare(b.id);
      return a.id.localeCompare(b.id);
    });
  }
  function pageEquipment() {
    var list = eqList(), all = S.d.items;
    var n = { active: 0, all: all.length };
    all.forEach(function (i) { if (i.cond !== 'Duplicate') n.active++; n[i.cond] = (n[i.cond] || 0) + 1; });
    var segs = [['active', 'All', n.active]].concat(TAGS.map(function (t) { return [t.k, t.l, n[t.k] || 0]; }));
    if (n['Out of service']) segs.push(['Out of service', 'Out of service (old tag)', n['Out of service']]);
    if (n.Duplicate) segs.push(['Duplicate', 'Removed codes', n.Duplicate]);
    var nSticker = all.filter(function (i) { return i.reprint && !gone(i); }).length;
    var cats = S.d.cats.slice().sort(function (a, b) { return catRank(a) - catRank(b); });
    var ids = list.map(function (i) { return i.id; }), nSel = ids.filter(function (i) { return S.sel[i]; }).length;
    var head = nSel === 0 ? '' : nSel === ids.length ? ' on' : ' part';
    var rows = list.map(function (i) {
      var t = tagOf(i.cond), s = i.session && session(i.session);
      var st = gone(i) ? '' : i.status === 'Out' ? chip('Out', 'y') + (s ? ' <span class="muted small">' + esc(s.name) + '</span>' : '') : i.status === 'Missing' ? chip('Missing', 'red') : '<span class="muted small">In</span>';
      return '<tr data-item="' + esc(i.id) + '" class="' + (S.sel[i.id] ? 'sel ' : '') + (gone(i) ? 'gone' : '') + '"><td class="chk"><span class="cb' + (S.sel[i.id] ? ' on' : '') + '" data-pick="' + esc(i.id) + '">' + (S.sel[i.id] ? ic('check', 13, 3) : '') + '</span></td>' +
        '<td><span class="code">' + esc(i.id) + '</span></td><td class="name">' + esc(i.name) + (i.reprint && !gone(i) ? ' <span class="chip y" style="margin-left:6px">Needs sticker</span>' : '') + (i.cond === 'Duplicate' ? ' <span class="faint small">' + esc(i.notes) + '</span>' : '') + (i.contents ? '<div class="inside">' + esc(i.contents) + '</div>' : '') + '</td>' +
        '<td class="muted">' + esc(i.cat) + '</td><td>' + chip(t.l, t.c) + '</td><td>' + st + '</td></tr>';
    }).join('');
    return '<div class="head"><div><h1>Equipment</h1><p>' + (n.active - (n.Retired || 0)) + ' items in use' + (n.Retired ? ' · ' + n.Retired + ' retired' : '') + ' · next code ' + esc(S.d.nextCode) + '</p></div>' +
      '<div class="acts"><button class="btn" data-act="cart">' + ic('qr', 16) + 'Print List' + (S.cart.length ? ' <span class="pill-n">' + S.cart.length + '</span>' : '') + '</button><button class="btn y" data-act="add">' + ic('plus', 16, 2.4) + 'Add Item</button></div></div>' +
      '<div class="toolbar"><div class="search">' + ic('search', 16) + '<input id="q" placeholder="Search code, name or brand" value="' + esc(S.q) + '"></div>' +
      '<select class="sel" data-f="cat"><option value="">All categories</option>' + cats.map(function (c) { return '<option' + (S.f.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<select class="sel" data-f="status"><option value="">Anywhere</option>' + ['In', 'Out', 'Missing'].map(function (c) { return '<option value="' + c + '"' + (S.f.status === c ? ' selected' : '') + '>' + (c === 'In' ? 'In the office' : c === 'Out' ? 'Out on a shoot' : 'Missing') + '</option>'; }).join('') + '</select></div>' +
      '<div class="toolbar"><div class="seg">' + segs.map(function (x) { return '<button class="' + (S.f.tag === x[0] ? 'on' : '') + '" data-tagf="' + esc(x[0]) + '">' + esc(x[1]) + '<i>' + x[2] + '</i></button>'; }).join('') + '</div>' +
      '<button class="tog' + (S.f.sticker ? ' on' : '') + '" data-act="sticker-f">' + ic('qr', 15) + 'Needs sticker<i>' + nSticker + '</i></button>' +
      (S.f.tag !== 'active' || S.f.cat || S.f.status || S.f.sticker || S.q ? '<button class="btn ghost" data-act="clear-filters">' + ic('x', 15, 2.4) + 'Show All Items</button>' : '') + '</div>' +
      (S.f.sticker ? '<p class="muted small" style="margin:-4px 2px 14px">New items and items typed in because the sticker was lost or broken. Select them, print, then tap Stickers Done.</p>' : '') +
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="chk"><span class="cb' + head + '" data-pick="all">' + (head === ' on' ? ic('check', 13, 3) : head ? ic('minus', 13, 3) : '') + '</span></th>' +
      '<th class="sortable" data-sort="id" style="width:90px">Code</th><th class="sortable" data-sort="name">Name</th><th class="sortable" data-sort="cat" style="width:150px">Category</th><th style="width:140px">Tag</th><th style="width:240px">Where</th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="6" class="empty">No items match.</td></tr>') + '</tbody></table><div class="tbl-foot">' + plural(list.length, 'item') + ' shown</div></div>';
  }
  function bulkBar() {
    var ids = Object.keys(S.sel).filter(function (k) { return S.sel[k]; });
    if (S.page !== 'equipment') return '';
    return '<div class="bulk' + (ids.length ? ' show' : '') + '"><b>' + ids.length + ' selected</b>' +
      '<div class="menu-wrap"><button class="btn" data-act="tag-menu">' + ic('tag', 16) + 'Set Tag</button><div class="menu" id="tagmenu">' +
      TAGS.map(function (t) { return '<button data-settag="' + esc(t.k) + '"><i class="sw" style="background:' + t.sw + '"></i><div>' + esc(t.l) + '<small>' + esc(t.d) + '</small></div></button>'; }).join('') + '</div></div>' +
      '<button class="btn" data-act="print-sel">' + ic('qr', 16) + 'Add to Print List</button>' + (ids.length > 1 ? '<button class="btn" data-act="combine-sel">' + ic('kit', 16) + 'Combine Into One</button>' : '') + (S.f.sticker ? '<button class="btn" data-act="stickers-done">' + ic('check', 16, 2.4) + 'Stickers Done</button>' : '') + '<button class="btn ghost" data-act="clear-sel">Clear</button></div>';
  }

  /** Every shoot an item went on (last 4 months), newest first. */
  function itemShoots(i) {
    var list = S.d.sessions.filter(function (s) { return (s.packed && s.packed[i.id]) || (s.extra && s.extra[i.id]); });
    if (!list.length) return '<div class="sec">Shoots</div><p class="muted small" style="margin:0">Not on any shoot yet.</p>';
    return '<div class="sec">Shoots · ' + list.length + '</div><div class="group">' + list.slice(0, 12).map(function (s) {
      var st = s.damaged[i.id] ? chip('Damaged', 'red') : s.extra[i.id] && !s.packed[i.id] ? chip('Extra', 'v') : s.back[i.id] ? chip('Back', 'g') : s.phase === 'Closed' ? chip('Missing', 'red') : s.phase === 'Packing' ? chip('Packing', 'y') : chip('Out', 'y');
      var who = s.packed[i.id] ? first(nameOf(s.packed[i.id].by)) : '';
      return '<button class="li shoot-li" data-shoot="' + esc(s.id) + '"><div class="grow"><p>' + esc(s.name) + '</p><div class="sub">' + esc(s.shootDate ? dayName(s.shootDate) : fmtDate(s.created)) + (who ? ' · packed by ' + esc(who) : '') + '</div></div>' + st + '</button>';
    }).join('') + '</div>' + (list.length > 12 ? '<p class="muted small" style="margin:8px 2px 0">Showing the latest 12. Search ' + esc(i.id) + ' on the Shoots page for all.</p>' : '');
  }

  function itemDrawer(id) {
    var i = item(id); if (!i) return;
    var cats = S.d.cats.slice().sort(function (a, b) { return catRank(a) - catRank(b); });
    var s = i.session && session(i.session);
    var where = gone(i) ? 'Not in the app' : i.status === 'Out' ? 'Out on ' + (s ? s.name : 'a shoot') : i.status === 'Missing' ? 'Missing' + (s ? ', last on ' + s.name : '') : 'In the office';
    openDrawer('<div class="drawer-h"><div style="flex:1;min-width:0"><span class="code">' + esc(i.id) + '</span><h2>' + esc(i.name) + '</h2></div><button class="icon-btn" data-act="close">' + ic('x') + '</button></div>' +
      '<div class="drawer-b"><div class="qr-box"><img alt="QR code for ' + esc(i.id) + '" src="' + qrData(i.id, 6) + '"><div style="flex:1"><b>' + esc(i.id) + '</b><div class="muted small" style="margin:3px 0 10px">' + esc(where) + (i.lastSeen ? ' · last scanned ' + ago(i.lastSeen) : '') + '</div>' +
      '<div style="display:flex;gap:8px"><button class="btn" data-act="png" data-id="' + esc(i.id) + '">' + ic('down', 16) + 'Download QR</button><button class="btn ghost" data-act="print-one" data-id="' + esc(i.id) + '">' + (S.cart.indexOf(i.id) > -1 ? 'On the Print List' : 'Add to Print List') + '</button></div></div></div>' +
      itemShoots(i) +
      '<div class="sec">Details</div>' +
      '<div class="field"><label for="f-name">Name</label><input class="inp" id="f-name" value="' + esc(i.name) + '"></div>' +
      '<div class="field"><label for="f-cat">Category</label><select class="inp sel" id="f-cat">' + cats.map(function (c) { return '<option' + (i.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="f-inside">What\u2019s inside</label><textarea class="inp" id="f-inside" placeholder="e.g. 3 LED panels, 3 power cables">' + esc(i.contents || '') + '</textarea></div>' +
      '<div class="field"><label for="f-brand">Brand</label><input class="inp" id="f-brand" value="' + esc(i.brand) + '"></div>' +
      '<div class="field"><label for="f-notes">Notes</label><textarea class="inp" id="f-notes">' + esc(i.notes) + '</textarea></div>' +
      '<div class="sec">Tag</div><div class="tags" id="f-tags">' + TAGS.map(function (t) { return '<button class="tag-opt' + (i.cond === t.k ? ' on' : '') + '" data-pickt="' + esc(t.k) + '"><i class="sw" style="width:9px;height:9px;border-radius:5px;background:' + t.sw + '"></i>' + esc(t.l) + '</button>'; }).join('') +
      (OLD_TAGS[i.cond] ? '<button class="tag-opt on" data-pickt="' + esc(i.cond) + '">' + esc(i.cond) + '</button>' : '') + '</div>' +
      '<p class="muted small" id="f-tagd" style="margin:10px 0 0">' + esc(tagOf(i.cond).d) + '</p>' +
      '<div class="sec">Sticker</div><button class="switch-row" data-act="sticker-tog"><span><b>Needs a new sticker</b><small>Shows in the Needs sticker filter until it is printed</small></span><i class="switch' + (i.reprint ? ' on' : '') + '" id="f-sticker"></i></button>' +
      '<div style="display:flex;gap:10px;margin-top:22px"><button class="btn y" data-act="save-item" data-id="' + esc(i.id) + '">Save Changes</button><button class="btn ghost" data-act="close">Go Back</button></div></div>', true);
    S.pickT = i.cond;
  }

  /* -------------------------------------------------------------- kits */
  function kitById(id) { return (S.d.kits || []).filter(function (k) { return k.id === id; })[0]; }
  function pageKits() {
    var kits = (S.d.kits || []).slice().sort(function (a, b) { return (b.auto - a.auto) || a.name.localeCompare(b.name); });
    var h = kits.map(function (k) {
      var its = k.items.map(function (id) { return item(id) || { id: id, name: 'Not in the list any more', cat: '' }; });
      return '<section class="card kit"><div class="kit-h"><div style="min-width:0"><h3>' + esc(k.name) + '</h3><p class="muted small">' + plural(its.length, 'item') + (k.updatedBy ? ' · changed by ' + esc(first(nameOf(k.updatedBy))) : '') + '</p></div>' +
        '<button class="icon-btn" data-act="kit-edit" data-kid="' + esc(k.id) + '" title="Edit kit">' + ic('edit', 17) + '</button></div>' +
        '<div class="kit-items">' + its.map(function (i) { return '<div class="li"><span class="code">' + esc(i.id) + '</span><div class="grow"><p>' + esc(i.name) + '</p></div>' + (i.status === 'Out' ? chip('Out', 'y') : i.status === 'Missing' ? chip('Missing', 'red') : '') + '</div>'; }).join('') + '</div>' +
        '<button class="switch-row" data-act="kit-auto" data-kid="' + esc(k.id) + '"><span><b>Add together when scanned</b><small>' + (k.auto ? 'Scan any one while packing and the rest get added too' : 'Off. Each item is scanned on its own') + '</small></span><i class="switch' + (k.auto ? ' on' : '') + '"></i></button></section>';
    }).join('');
    return '<div class="head"><div><h1>Kits</h1><p>Gear that always goes out together, like an FX3 and its cage. Turn on Add together and one scan adds the whole kit.</p></div>' +
      '<div class="acts"><button class="btn y" data-act="kit-new">' + ic('plus', 16, 2.4) + 'New Kit</button></div></div>' +
      (h ? '<div class="kits">' + h + '</div>' : '<div class="card empty">No kits yet. Make one for gear that always goes together.</div>');
  }
  function kitModal(id) {
    var k = id ? kitById(id) : null;
    S.kitForm = { id: k ? k.id : 'K' + Math.random().toString(36).slice(2, 8).toUpperCase(), isNew: !k, name: k ? k.name : '', items: k ? k.items.slice() : [], auto: k ? !!k.auto : true, q: '' };
    drawKitModal();
    setTimeout(function () { (k ? $('#k-q') : $('#k-name')).focus(); }, 30);
  }
  function drawKitModal(keepFocus) {
    var f = S.kitForm, nm = $('#k-name'); if (nm) f.name = nm.value;
    $('#modal').innerHTML = '<div class="modal-bg" data-act="nudge"><div class="modal wide" role="dialog" aria-label="Kit"><h2>' + (f.isNew ? 'New Kit' : 'Edit Kit') + '</h2><p class="lead">Pick the items that always go out together.</p>' +
      '<div class="field"><label for="k-name">Name</label><input class="inp" id="k-name" placeholder="e.g. FX3 with cage" value="' + esc(f.name) + '"></div>' +
      '<div class="field"><label>Items · ' + f.items.length + '</label><div class="picked">' + (f.items.length ? f.items.map(function (id) { var i = item(id) || { name: '' }; return '<button class="pill" data-act="kit-pick" data-code="' + esc(id) + '"><b>' + esc(id) + '</b>' + esc(i.name) + ic('x', 13, 2.4) + '</button>'; }).join('') : '<span class="faint small">No items yet. Search below.</span>') + '</div></div>' +
      '<div class="search" style="max-width:none;margin-bottom:8px">' + ic('search', 16) + '<input id="k-q" placeholder="Search code or name to add" value="' + esc(f.q) + '"></div><div class="kit-results" id="k-res"></div>' +
      '<button class="switch-row" data-act="kit-auto-f" style="margin-top:14px"><span><b>Add together when scanned</b><small>Scan any one while packing and the rest get added too</small></span><i class="switch' + (f.auto ? ' on' : '') + '"></i></button>' +
      '<p class="err" id="k-err" hidden></p><div class="foot">' + (f.isNew ? '' : '<button class="btn ghost red" data-act="kit-delete" style="margin-right:auto">Delete Kit</button>') + '<button class="btn ghost" data-act="modal-close">Go Back</button><button class="btn y" data-act="kit-save">Save Kit</button></div></div></div>';
    drawKitResults();
    if (keepFocus) { var q = $('#k-q'); q.focus(); }
  }
  function drawKitResults() {
    var f = S.kitForm, q = f.q.trim().toLowerCase(), box = $('#k-res'); if (!box) return;
    if (!q) { box.innerHTML = ''; return; }
    var list = S.d.items.filter(function (i) { return !gone(i) && (i.id + ' ' + i.name).toLowerCase().indexOf(q) > -1; }).slice(0, 7);
    box.innerHTML = list.map(function (i) { var on = f.items.indexOf(i.id) > -1; return '<button class="res' + (on ? ' on' : '') + '" data-act="kit-pick" data-code="' + esc(i.id) + '"><span class="code">' + esc(i.id) + '</span><span class="grow">' + esc(i.name) + '</span>' + (on ? ic('check', 16, 2.6) : ic('plus', 16, 2.4)) + '</button>'; }).join('') || '<div class="faint small" style="padding:8px 2px">No items match.</div>';
  }
  function kitErr(m) { var e = $('#k-err'); e.hidden = false; e.textContent = m; }

  /* ----------------------------------------------------- combine items */
  function combineModal(ids) {
    var list = ids.map(item).filter(Boolean).sort(function (a, b) { return a.id.localeCompare(b.id); });
    if (list.length < 2) return;
    var base = String(list[0].name || '').trim();
    var same = list.every(function (i) { return String(i.name).trim().toLowerCase() === base.toLowerCase(); });
    var inside = same ? list.length + ' \u00d7 ' + base : list.map(function (i) { return i.name; }).join(', ');
    S.combine = { ids: list.map(function (i) { return i.id; }), keep: list[0].id, name: same ? base + ' (set of ' + list.length + ')' : base, contents: inside };
    drawCombine();
    setTimeout(function () { var n = $('#c-name'); n.focus(); n.select(); }, 30);
  }
  function drawCombine() {
    var f = S.combine, nm = $('#c-name'); if (nm) f.name = nm.value; var ins = $('#c-inside'); if (ins) f.contents = ins.value;
    $('#modal').innerHTML = '<div class="modal-bg" data-act="nudge"><div class="modal wide" role="dialog" aria-label="Combine items"><h2>Combine Into One</h2><p class="lead">For gear that lives together in one box. It becomes one item with one QR code for the box.</p>' +
      '<div class="field"><label>Code to keep</label><div class="keep-list">' + f.ids.map(function (id) {
        var i = item(id), on = f.keep === id;
        return '<button class="keep-opt' + (on ? ' on' : '') + '" data-act="combine-keep" data-id="' + esc(id) + '"><span class="code">' + esc(id) + '</span><span class="grow">' + esc(i.name) + '</span><span class="small ' + (on ? '' : 'faint') + '">' + (on ? 'Keeps this code' : 'Removed') + '</span></button>';
      }).join('') + '</div></div>' +
      '<div class="field"><label for="c-name">Name for the box</label><input class="inp" id="c-name" value="' + esc(f.name) + '"></div>' +
      '<div class="field"><label for="c-inside">What\u2019s inside</label><textarea class="inp" id="c-inside">' + esc(f.contents || '') + '</textarea></div>' +
      '<p class="muted small" style="margin:-4px 0 14px">' + esc(f.keep) + ' goes on the Needs sticker list so you can print one code for the box. Kits that used the other codes switch to ' + esc(f.keep) + '.</p>' +
      '<p class="err" id="c-err" hidden></p><div class="foot"><button class="btn ghost" data-act="modal-close">Go Back</button><button class="btn y" data-act="combine-save">Combine ' + f.ids.length + ' Into One</button></div></div></div>';
  }

  /* -------------------------------------------------------- duplicates */
  function pageDuplicates() {
    var groups = dupGroups();
    var h = groups.map(function (g) {
      var codes = g.items.map(function (i) {
        var st = i.status === 'Out' ? 'out' : i.status === 'Missing' ? 'miss' : 'in';
        var tip = i.id + ' · ' + (st === 'out' ? 'Out on a shoot' : st === 'miss' ? 'Missing' : 'In the office') + (i.cond !== 'OK' ? ' · ' + tagOf(i.cond).l : '') + (i.lastSeen ? ' · scanned ' + ago(i.lastSeen) : '');
        return '<span class="dcode ' + st + '" title="' + esc(tip) + '"><i></i>' + esc(i.id) + '</span>';
      }).join('');
      return '<section class="card dup"><div class="dup-h"><h3>' + esc(g.items[0].name) + '</h3><span class="muted small">' + esc(g.items[0].cat) + '</span></div>' +
        '<div class="dcodes">' + codes + '</div>' +
        '<div class="dup-opts"><button class="btn" data-act="dup-ok" data-key="' + esc(g.key) + '">Separate Items</button><button class="btn" data-act="combine-dup" data-key="' + esc(g.key) + '">One Box</button><button class="btn" data-act="remove-dup" data-key="' + esc(g.key) + '">Listed by Mistake</button></div></section>';
    }).join('');
    return '<div class="head"><div><h1>Duplicates</h1><p>' + plural(groups.length, 'group') + ' of items that share a name</p></div>' +
      '<div class="legend"><span class="dcode in"><i></i>In</span><span class="dcode out"><i></i>Out</span><span class="dcode miss"><i></i>Missing</span></div></div>' +
      (h ? '<div class="dups">' + h + '</div>' : '<div class="card empty">No possible duplicates left.</div>');
  }

  /* Listed by mistake: pick the code on the sticker, the others are removed. */
  function removeModal(key) {
    var g = dupGroups().filter(function (z) { return z.key === key; })[0]; if (!g) return;
    S.rm = { key: key, ids: g.items.map(function (i) { return i.id; }), keep: (g.items.filter(function (i) { return i.lastSeen; }).sort(function (a, b) { return String(b.lastSeen).localeCompare(String(a.lastSeen)); })[0] || g.items[0]).id };
    drawRemove();
  }
  function drawRemove() {
    var f = S.rm, n = f.ids.length - 1;
    $('#modal').innerHTML = '<div class="modal-bg" data-act="nudge"><div class="modal wide" role="dialog" aria-label="Remove extra codes"><h2>Keep One Code</h2><p class="lead">Pick the code that is on the sticker. The other ' + (n === 1 ? 'code is' : n + ' codes are') + ' removed from the list.</p>' +
      '<div class="keep-list">' + f.ids.map(function (id) {
        var i = item(id), on = f.keep === id;
        return '<button class="keep-opt' + (on ? ' on' : '') + '" data-act="rm-keep" data-id="' + esc(id) + '"><span class="code">' + esc(id) + '</span><span class="grow">' + esc(i.name) + (i.lastSeen ? ' <span class="faint small">· scanned ' + ago(i.lastSeen) + '</span>' : '') + '</span><span class="small">' + (on ? 'Keep' : 'Remove') + '</span></button>';
      }).join('') + '</div>' +
      '<p class="err" id="r-err" hidden></p><div class="foot" style="margin-top:18px"><button class="btn ghost" data-act="modal-close">Go Back</button><button class="btn y" data-act="rm-save">Keep ' + esc(f.keep) + ', Remove ' + n + '</button></div></div></div>';
  }

  /* --------------------------------------------------------- add item */
  function addModal(prefill) {
    var cats = S.d.cats.slice().sort(function (a, b) { return catRank(a) - catRank(b); });
    $('#modal').innerHTML = '<div class="modal-bg" data-act="nudge"><div class="modal" role="dialog" aria-label="Add item"><h2>Add Item</h2><p class="lead">It gets the next code and goes on the reprint list for a sticker.</p>' +
      '<div class="code-preview">' + ic('qr', 18) + '<span>Code</span><b id="m-code">' + esc(S.d.nextCode) + '</b></div>' +
      '<div class="field"><label for="m-name">Name</label><input class="inp" id="m-name" placeholder="e.g. Sony FX3" value="' + esc(prefill || '') + '"></div>' +
      '<div class="row2"><div class="field"><label for="m-cat">Category</label><select class="inp sel" id="m-cat"><option value="">Pick one</option>' + cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="m-qty">How many</label><input class="inp" id="m-qty" type="number" min="1" max="20" value="1"></div></div>' +
      '<div class="field"><label for="m-brand">Brand</label><input class="inp" id="m-brand" placeholder="Optional"></div>' +
      '<div class="field"><label for="m-inside">What\u2019s inside</label><input class="inp" id="m-inside" placeholder="Optional, e.g. 3 LED panels, 3 power cables"></div>' +
      '<p class="err" id="m-err" hidden></p><div class="foot"><button class="btn ghost" data-act="modal-close">Go Back</button><button class="btn y" data-act="add-save">Add Item</button></div></div></div>';
    setTimeout(function () { $('#m-name').focus(); }, 30);
  }
  function codeRange(n) {
    var m = Number(String(S.d.nextCode).replace(/\D/g, '')), a = S.d.nextCode;
    if (n < 2) return a;
    return a + ' to ES' + String(m + n - 1).padStart(3, '0');
  }

  /* ---------------------------------------------------------------- QR */
  // Same stickers as the first print run: version 1 QR at the highest error correction, no quiet zone,
  // 12 mm code with the item code under it, 9 mm for memory cards and lens filters.
  var TINY = { 'Memory Card': 1, 'Lens Filter': 1 };
  function qrMatrix(text) {
    var levels = ['H', 'Q', 'M'];
    for (var i = 0; i < levels.length; i++) { try { var q = qrcode(1, levels[i]); q.addData(String(text).toUpperCase()); q.make(); return q; } catch (e) { } }
    var f = qrcode(0, 'M'); f.addData(String(text).toUpperCase()); f.make(); return f;
  }
  function qrData(text, cell) { return qrMatrix(text).createDataURL(cell || 6, 2); }
  function qrPath(text) {
    var q = qrMatrix(text), n = q.getModuleCount(), d = '';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
      if (!q.isDark(r, c)) continue;
      var k = c; while (k + 1 < n && q.isDark(r, k + 1)) k++;
      d += 'M' + c + ' ' + r + 'h' + (k - c + 1) + 'v1h-' + (k - c + 1) + 'z'; c = k;
    }
    return '<svg viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges"><path d="' + d + '"/></svg>';
  }
  /** One sticker as a PNG, the same layout as the printed ones, at 600 dpi. */
  function labelPng(it) {
    var tiny = TINY[it.cat], mm = 600 / 25.4, cw = (tiny ? 13.5 : 18) * mm, ch = (tiny ? 14 : 18.5) * mm, qs = (tiny ? 9 : 12) * mm, font = tiny ? 5 : 6.5;
    var q = qrMatrix(it.id), n = q.getModuleCount(), cell = qs / n, pad = (cw - qs) / 2;
    var c = document.createElement('canvas'); c.width = Math.round(cw); c.height = Math.round(ch);
    var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
    for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect(Math.floor(pad + k * cell), Math.floor(pad + r * cell), Math.ceil(cell) + 1, Math.ceil(cell) + 1);
    var px = font * 600 / 72;
    g.font = '700 ' + px + 'px Helvetica, Arial, sans-serif'; g.textAlign = 'center';
    g.fillText(it.id, cw / 2, pad + qs + 0.6 * mm + px * 0.8);
    return c.toDataURL('image/png');
  }
  function downloadPng(id) { var it = item(id); var a = document.createElement('a'); a.href = labelPng(it); a.download = it.id + ' QR.png'; a.click(); }
  /* ------------------------------------------------------- print list */
  // Codes waiting to be printed. Kept on this computer so you can add over time, then download one PDF.
  S.cart = store.get('qrCart', []);
  function saveCart() { store.set('qrCart', S.cart); var c = $('#cartcount'); if (c) c.textContent = S.cart.length || ''; }
  function addToCart(ids) {
    var added = 0;
    ids.forEach(function (id) { var i = item(id); if (i && !gone(i) && S.cart.indexOf(id) === -1) { S.cart.push(id); added++; } });
    saveCart(); render();
    toast(added ? plural(added, 'code') + ' added to the print list' : 'Already on the print list', plural(S.cart.length, 'code') + ' waiting to print', '', { label: 'Open', fn: cartDrawer });
  }
  function cartDrawer() {
    var list = S.cart.map(item).filter(function (i) { return i && !gone(i); });
    if (list.length !== S.cart.length) { S.cart = list.map(function (i) { return i.id; }); saveCart(); }
    var groups = {};
    list.forEach(function (i) { (groups[i.cat || 'Other'] = groups[i.cat || 'Other'] || []).push(i); });
    var body = Object.keys(groups).sort(function (a, b) { return catRank(a) - catRank(b); }).map(function (cat) {
      return '<div class="sec">' + esc(cat) + ' · ' + groups[cat].length + (TINY[cat] ? ' · small 9 mm' : '') + '</div><div class="group">' + groups[cat].sort(function (a, b) { return a.id.localeCompare(b.id); }).map(function (i) {
        return '<div class="li"><span class="code">' + esc(i.id) + '</span><div class="grow"><p>' + esc(i.name) + '</p></div><button class="icon-btn" data-act="cart-del" data-id="' + esc(i.id) + '" title="Take off the list">' + ic('x', 16) + '</button></div>';
      }).join('') + '</div>';
    }).join('');
    openDrawer('<div class="drawer-h"><div style="flex:1"><h2 style="margin:0">Print List</h2><p class="muted small" style="margin:4px 0 0">' + plural(list.length, 'QR code') + ' · same size as your stickers</p></div><button class="icon-btn" data-act="close">' + ic('x') + '</button></div>' +
      '<div class="drawer-b">' + (list.length ? '<div style="display:flex;gap:10px;margin-bottom:4px"><button class="btn y" data-act="cart-pdf">' + ic('down', 16) + 'Download PDF</button><button class="btn ghost" data-act="cart-clear">Clear List</button></div>' + body
        : '<div class="empty">Nothing to print yet.<br>Tick items in Equipment and tap Add to Print List.</div>') + '</div>');
  }
  /** One A4 PDF of stickers, grouped by type, same sizes as the first print run. */
  function cartDrawerRefresh() { var d = $('.drawer'); if (!d) return; var keep = d.classList.contains('show'); cartDrawer(); if (keep) { $('.scrim').classList.add('show'); $('.drawer').classList.add('show'); } }
  function cartPdf() {
    var list = S.cart.map(item).filter(function (i) { return i && !gone(i); }).sort(function (a, b) { return catRank(a.cat) - catRank(b.cat) || a.id.localeCompare(b.id); });
    if (!list.length) return;
    var doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' }), W = 210, H = 297, M = 10, page = 1, y;
    var header = function () {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(0); doc.text('EyeStudio Loadout  ·  QR labels', M, M + 3);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.text('Page ' + page, W - M, M + 3, { align: 'right' });
      doc.setFontSize(7); doc.setTextColor(90); doc.text('Cut on the dotted lines. Stick the code flat, on a smooth spot. Leave the white border around it.', M, M + 7.5);
      doc.setTextColor(0); y = M + 12;
    };
    var newPage = function () { doc.addPage(); page++; header(); };
    header();
    var groups = [];
    list.forEach(function (i) { var c = i.cat || 'Other', g = groups[groups.length - 1]; if (!g || g.cat !== c) groups.push(g = { cat: c, items: [] }); g.items.push(i); });
    groups.forEach(function (g) {
      var tiny = TINY[g.cat], cw = tiny ? 13.5 : 18, ch = tiny ? 14 : 18.5, qs = tiny ? 9 : 12, fs = tiny ? 5 : 6.5;
      var cols = Math.floor((W - 2 * M) / cw), x0 = M;
      if (y + 5 + ch > H - M) newPage();
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.text(g.cat + '  ·  ' + g.items.length, M, y + 3.5); y += 5;
      g.items.forEach(function (it, n) {
        var col = n % cols;
        if (n && col === 0) y += ch;
        if (col === 0 && y + ch > H - M) { newPage(); doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.text(g.cat + ' (continued)', M, y + 3.5); y += 5; }
        var x = x0 + col * cw;
        doc.setLineDashPattern([0.8, 1.2], 0); doc.setDrawColor(190); doc.setLineWidth(0.15); doc.rect(x, y, cw, ch);
        doc.setLineDashPattern([], 0);
        var q = qrMatrix(it.id), mods = q.getModuleCount(), m = qs / mods, pad = (cw - qs) / 2;
        doc.setFillColor(0);
        for (var r = 0; r < mods; r++) for (var c = 0; c < mods; c++) {
          if (!q.isDark(r, c)) continue;
          var k = c; while (k + 1 < mods && q.isDark(r, k + 1)) k++;
          doc.rect(x + pad + c * m, y + pad + r * m, (k - c + 1) * m + 0.01, m + 0.01, 'F'); c = k;
        }
        doc.setFont('helvetica', 'bold'); doc.setFontSize(fs); doc.text(it.id, x + cw / 2, y + pad + qs + fs * 0.42 + 0.6, { align: 'center' });
      });
      y += ch + 3;
    });
    var d = new Date(), name = 'QR labels ' + d.getDate() + ' ' + MO[d.getMonth()] + ' ' + d.getFullYear() + '.pdf';
    doc.save(name);
    toast('PDF downloaded', plural(list.length, 'code') + ' · ' + name, '', { label: 'Clear List', fn: function () { S.cart = []; saveCart(); closeDrawer(); render(); } });
  }



  /* ------------------------------------------------------------ drawer */
  function openDrawer(html, form) {
    $('#drawer').innerHTML = '<div class="scrim" data-act="' + (form ? 'nudge' : 'close') + '"></div><aside class="drawer">' + html + '</aside>';
    requestAnimationFrame(function () { requestAnimationFrame(function () { $('.scrim').classList.add('show'); $('.drawer').classList.add('show'); }); });
  }
  function closeDrawer() {
    var d = $('.drawer'), s = $('.scrim'); if (!d) return;
    d.classList.remove('show'); s.classList.remove('show'); setTimeout(function () { $('#drawer').innerHTML = ''; }, 280);
  }

  /* ----------------------------------------------------------- sign in */
  function renderSignIn(step, email, err) {
    $('#app').innerHTML = '<div class="signin"><div class="card"><div class="brand" style="padding:0"><i>ES</i><div><b>Loadout</b><span>by EyeStudio</span></div></div>' +
      (step === 'code' ? '<h1>Check your email</h1><p>We sent a 6 digit code to ' + esc(email) + '.</p><div class="field"><input class="inp" id="s-code" inputmode="numeric" maxlength="6" placeholder="6 digit code" autocomplete="one-time-code"></div>' +
        (err ? '<p class="err">' + esc(err) + '</p>' : '') + '<button class="btn y" style="width:100%;justify-content:center;height:42px" data-act="verify" data-email="' + esc(email) + '">Sign In</button>'
        : '<h1>Sign in</h1><p>Use your EyeStudio email. Admins only.</p><div class="field"><input class="inp" id="s-email" type="email" placeholder="you@eyestudio.ae" value="' + esc(email || '') + '"></div>' +
        (err ? '<p class="err">' + esc(err) + '</p>' : '') + '<button class="btn y" style="width:100%;justify-content:center;height:42px" data-act="send-code">Send Me a Code</button>') + '</div></div>';
    var f = $('#s-code') || $('#s-email'); if (f) f.focus();
  }
  function pub(action, body) {
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ action: action }, body)), redirect: 'follow' }).then(function (r) { return r.json(); });
  }

  /* ------------------------------------------------------------ events */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t.closest('[data-stop]')) return;
    var g = t.closest('[data-go]'); if (g) { if (g.dataset.shootf2) S.shootF = g.dataset.shootf2; if (g.classList.contains('nav') && g.dataset.go === 'equipment') { S.f = { tag: 'active', cat: '', status: '', sticker: false }; S.q = ''; } return go(g.dataset.go); }
    var fl = t.closest('[data-filter]'); if (fl) { S.f = { tag: 'active', cat: '', status: fl.dataset.filter }; S.q = ''; return go('equipment'); }
    var sf = t.closest('[data-shootf]'); if (sf) { S.shootF = sf.dataset.shootf; return render(); }
    var tf = t.closest('[data-tagf]'); if (tf) { S.f.tag = tf.dataset.tagf; S.sel = {}; return render(); }
    var so = t.closest('[data-sort]'); if (so) { S.sort = so.dataset.sort; return render(); }
    var pk = t.closest('[data-pick]');
    if (pk) {
      e.stopPropagation();
      var ids = eqList().map(function (i) { return i.id; });
      if (pk.dataset.pick === 'all') { var allOn = ids.every(function (i) { return S.sel[i]; }); S.sel = {}; if (!allOn) ids.forEach(function (i) { S.sel[i] = true; }); }
      else S.sel[pk.dataset.pick] = !S.sel[pk.dataset.pick];
      return render();
    }
    var pt = t.closest('[data-pickt]');
    if (pt) { S.pickT = pt.dataset.pickt; document.querySelectorAll('[data-pickt]').forEach(function (b) { b.classList.toggle('on', b === pt); }); $('#f-tagd').textContent = tagOf(S.pickT).d || ''; return; }
    var st = t.closest('[data-settag]');
    if (st) {
      var sel = Object.keys(S.sel).filter(function (k) { return S.sel[k]; }), tag = st.dataset.settag;
      $('#tagmenu').classList.remove('open');
      return act('updateItems', { ids: sel, set: { cond: tag } }, function () { S.sel = {}; toast(plural(sel.length, 'item') + ' tagged ' + tagOf(tag).l, tag === 'Retired' ? 'Hidden from the app' : ''); });
    }
    var sh = t.closest('[data-shoot]'); if (sh) return shootDrawer(sh.dataset.shoot);
    var a = t.closest('[data-act]');
    var row = t.closest('tr[data-item]');
    if (!a && row) return itemDrawer(row.dataset.item);
    if (!a) { var m = $('#tagmenu'); if (m && !t.closest('.menu-wrap')) m.classList.remove('open'); return; }
    var x = a.dataset.act;
    if (x === 'nudge') {
      if (t !== a) return;
      var box = $('.modal') || $('.drawer'); if (!box) return;
      box.classList.remove('nudge'); void box.offsetWidth; box.classList.add('nudge'); return;
    }
    if (x === 'modal-close') { $('#modal').innerHTML = ''; return; }
    if (x === 'close') return closeDrawer();
    if (x === 'reload') { toast('Refreshing'); return load(); }
    if (x === 'add') return addModal();
    if (x === 'tag-menu') return $('#tagmenu').classList.toggle('open');
    if (x === 'clear-sel') { S.sel = {}; return render(); }
    if (x === 'clear-filters') { S.f = { tag: 'active', cat: '', status: '', sticker: false }; S.q = ''; S.sel = {}; return render(); }
    if (x === 'sticker-f') { S.f.sticker = !S.f.sticker; S.sel = {}; return render(); }
    if (x === 'sticker-tog') return $('#f-sticker').classList.toggle('on');
    if (x === 'stickers-done') {
      var sd = Object.keys(S.sel).filter(function (k) { return S.sel[k]; });
      return act('updateItems', { ids: sd, set: { reprint: false } }, function () { S.sel = {}; toast(plural(sd.length, 'sticker') + ' done', 'Taken off the Needs sticker list'); });
    }
    if (x === 'kit-new') return kitModal('');
    if (x === 'kit-edit') return kitModal(a.dataset.kid);
    if (x === 'kit-auto') {
      var kk = kitById(a.dataset.kid);
      var na = !kk.auto;
      return act('saveKit', { id: kk.id, name: kk.name, items: kk.items.slice(), auto: na }, function () { toast(kk.name, na ? 'Items now get added together when one is scanned' : 'Items no longer get added together'); });
    }
    if (x === 'kit-pick') { var kf = S.kitForm; var code = a.dataset.code; var ix = kf.items.indexOf(code); if (ix > -1) kf.items.splice(ix, 1); else kf.items.push(code); kf.q = ''; return drawKitModal(true); }
    if (x === 'kit-auto-f') { S.kitForm.auto = !S.kitForm.auto; return drawKitModal(); }
    if (x === 'kit-save') {
      var f2 = S.kitForm; f2.name = $('#k-name').value.trim();
      if (!f2.name) return kitErr('Give the kit a name.');
      if (f2.items.length < 2) return kitErr('Add at least two items.');
      a.disabled = true; a.textContent = 'Saving…';
      return act('saveKit', { id: f2.id, name: f2.name, items: f2.items, auto: f2.auto }, function () { $('#modal').innerHTML = ''; toast(f2.name + ' saved', f2.auto ? 'Scan one item and the rest get added' : ''); }).catch(function () { a.disabled = false; a.textContent = 'Save Kit'; });
    }
    if (x === 'kit-delete') {
      var f3 = S.kitForm;
      if (a.dataset.sure !== '1') { a.dataset.sure = '1'; a.textContent = 'Tap again to delete'; return; }
      return act('deleteKit', { id: f3.id }, function () { $('#modal').innerHTML = ''; toast(f3.name + ' deleted'); });
    }
    if (x === 'print-sel') { var ps = Object.keys(S.sel).filter(function (k) { return S.sel[k]; }); S.sel = {}; return addToCart(ps); }
    if (x === 'cart') return cartDrawer();
    if (x === 'cart-del') { S.cart = S.cart.filter(function (c) { return c !== a.dataset.id; }); saveCart(); render(); return cartDrawerRefresh(); }
    if (x === 'cart-clear') { S.cart = []; saveCart(); render(); return cartDrawerRefresh(); }
    if (x === 'cart-pdf') return cartPdf();
    if (x === 'print-one') { addToCart([a.dataset.id]); a.textContent = 'On the Print List'; return; }
    if (x === 'png') return downloadPng(a.dataset.id);
    if (x === 'save-item') {
      var set = { name: $('#f-name').value, cat: $('#f-cat').value, brand: $('#f-brand').value, notes: $('#f-notes').value, cond: S.pickT, reprint: $('#f-sticker').classList.contains('on'), contents: $('#f-inside').value };
      if (!set.name.trim()) { $('#f-name').focus(); return toast('Give it a name', '', 'red'); }
      a.disabled = true; a.textContent = 'Saving…';
      return act('updateItems', { ids: [a.dataset.id], set: set }, function () { closeDrawer(); toast(a.dataset.id + ' saved', set.cond === 'Retired' ? 'Retired, hidden from the app' : ''); }).catch(function () { a.disabled = false; a.textContent = 'Save Changes'; });
    }
    if (x === 'add-save') {
      var b = { name: $('#m-name').value.trim(), cat: $('#m-cat').value, qty: Number($('#m-qty').value) || 1, brand: $('#m-brand').value.trim(), contents: $('#m-inside').value.trim() };
      var er = $('#m-err');
      if (!b.name || !b.cat) { er.hidden = false; er.textContent = !b.name ? 'Give the item a name.' : 'Pick a category.'; return; }
      a.disabled = true; a.textContent = 'Adding…';
      return call('addItem', b).then(function (j) {
        $('#modal').innerHTML = '';
        toast(j.ids.length === 1 ? j.ids[0] + ' added' : j.ids[0] + ' to ' + j.ids[j.ids.length - 1] + ' added', b.name, '', { label: 'Add to Print List', fn: function () { addToCart(j.ids); } });
        return load(true);
      }).catch(function (err) { a.disabled = false; a.textContent = 'Add Item'; er.hidden = false; er.textContent = err.message; });
    }
    if (x === 'remove-dup') return removeModal(a.dataset.key);
    if (x === 'rm-keep') { S.rm.keep = a.dataset.id; return drawRemove(); }
    if (x === 'rm-save') {
      var rf = S.rm, rdrop = rf.ids.filter(function (i) { return i !== rf.keep; });
      a.disabled = true; a.textContent = 'Removing…';
      return act('markDuplicates', { keep: rf.keep, drop: rdrop }, function () { $('#modal').innerHTML = ''; toast('Kept ' + rf.keep, plural(rdrop.length, 'code') + ' removed'); })
        .catch(function (err) { a.disabled = false; a.textContent = 'Keep ' + rf.keep + ', Remove ' + rdrop.length; var re = $('#r-err'); if (re) { re.hidden = false; re.textContent = err.message; } });
    }
    if (x === 'combine-dup') { var gg = dupGroups().filter(function (z) { return z.key === a.dataset.key; })[0]; return combineModal(gg.items.map(function (i) { return i.id; })); }
    if (x === 'combine-sel') return combineModal(Object.keys(S.sel).filter(function (k) { return S.sel[k]; }));
    if (x === 'combine-keep') { S.combine.keep = a.dataset.id; return drawCombine(); }
    if (x === 'combine-save') {
      var cf = S.combine; cf.name = $('#c-name').value.trim(); cf.contents = $('#c-inside').value.trim();
      if (!cf.name) { var ce = $('#c-err'); ce.hidden = false; ce.textContent = 'Give the box a name.'; return; }
      a.disabled = true; a.textContent = 'Combining…';
      var drops = cf.ids.filter(function (i) { return i !== cf.keep; });
      return act('combineItems', { keep: cf.keep, drop: drops, name: cf.name, contents: cf.contents }, function () { $('#modal').innerHTML = ''; S.sel = {}; toast('Combined into ' + cf.keep, cf.name + ' · on the Needs sticker list', '', { label: 'Add to Print List', fn: function () { addToCart([cf.keep]); } }); })
        .catch(function (err) { a.disabled = false; a.textContent = 'Combine ' + cf.ids.length + ' Into One'; var ce = $('#c-err'); if (ce) { ce.hidden = false; ce.textContent = err.message; } });
    }
    if (x === 'dup-ok') { var dk = a.dataset.key; return act('dupDismiss', { key: dk }, function () { toast('Kept as separate items', 'Gone from this list', '', { label: 'Undo', fn: function () { act('dupDismiss', { key: dk, undo: true }); } }); }); }
    if (x === 'send-code') {
      var em = $('#s-email').value.trim().toLowerCase();
      a.disabled = true; a.textContent = 'Sending…';
      return pub('requestCode', { email: em }).then(function (j) { j.ok ? renderSignIn('code', em) : renderSignIn('', em, j.error); }).catch(function () { renderSignIn('', em, 'No connection. Try again.'); });
    }
    if (x === 'verify') {
      var code = $('#s-code').value.trim(), em2 = a.dataset.email;
      a.disabled = true; a.textContent = 'Signing in…';
      return pub('verifyCode', { email: em2, code: code }).then(function (j) {
        if (!j.ok) return renderSignIn('code', em2, j.error);
        S.token = j.token; S.me = j.me; store.set('token', j.token); store.set('me', j.me); render(); load();
      }).catch(function () { renderSignIn('code', em2, 'No connection. Try again.'); });
    }
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'q') {
      S.q = e.target.value; var pos = e.target.selectionStart; render();
      var q = $('#q'); q.focus(); q.setSelectionRange(pos, pos);
    }
    if (e.target.id === 'k-q') { S.kitForm.q = e.target.value; S.kitForm.name = $('#k-name').value; drawKitResults(); }
    if (e.target.id === 'm-qty') { var n = Math.max(1, Math.min(20, Number(e.target.value) || 1)); $('#m-code').textContent = codeRange(n); }
  });
  document.addEventListener('change', function (e) { var f = e.target.dataset && e.target.dataset.f; if (f) { S.f[f] = e.target.value; S.sel = {}; render(); } });
  document.addEventListener('keydown', function (e) {
    // Esc only closes popups with nothing to lose; forms close with Go Back
    if (e.key === 'Escape') { var m = $('#tagmenu'); if (m && m.classList.contains('open')) return m.classList.remove('open'); if (!$('#modal').innerHTML && $('.scrim[data-act="close"]')) closeDrawer(); }
    if (e.key === 'Enter') {
      if (e.target.id === 's-email') $('[data-act="send-code"]').click();
      if (e.target.id === 's-code') $('[data-act="verify"]').click();
      if (e.target.closest && e.target.closest('.modal') && e.target.tagName === 'INPUT') { var sv = $('[data-act="add-save"]') || $('[data-act="combine-save"]'); if (sv) sv.click(); }
    }
  });
  window.addEventListener('hashchange', function () { var p = location.hash.slice(1); if (p && p !== S.page && ['overview', 'shoots', 'planned', 'checks', 'equipment', 'kits', 'duplicates'].indexOf(p) > -1) { S.page = p; render(); } });
  // keep the numbers fresh while the dashboard is open
  setInterval(function () { if (S.token && S.d && !document.hidden && !$('.drawer') && !$('#modal').innerHTML) load(true); }, 60000);

  S.loadedAt = S.d ? store.get('adminAt', 0) : 0;
  if (S.d && S.d.me) S.me = S.d.me;
  if (S.d && S.token) S.syncing = true;

  /* New versions: GitHub can keep serving the old page for a few minutes. Check for a newer one and switch to it. */
  var MY_V = ((document.querySelector('script[src*="admin.js"]') || {}).getAttribute ? document.querySelector('script[src*="admin.js"]').getAttribute('src') : '').replace(/.*v=/, '');
  function checkVersion() {
    fetch('admin.html?x=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (t) {
      var m = t.match(/admin\.js\?v=([\w.]+)/);
      if (m && MY_V && m[1] !== MY_V) {
        if ($('#modal').innerHTML || $('.drawer')) { toast('New version ready', 'It loads when you close this', '', { label: 'Load now', fn: function () { location.replace('admin.html?r=' + m[1] + location.hash); } }); return; }
        location.replace('admin.html?r=' + m[1] + location.hash);
      }
    }).catch(function () { });
  }
  checkVersion();
  setInterval(function () { if (!document.hidden) checkVersion(); }, 30000);
  // and straight away when you come back to the tab
  document.addEventListener('visibilitychange', function () { if (!document.hidden) checkVersion(); });
  window.addEventListener('focus', checkVersion);

  var h0 = location.hash.slice(1); if (['overview', 'shoots', 'planned', 'checks', 'equipment', 'kits', 'duplicates'].indexOf(h0) > -1) S.page = h0;
  render();
  if (S.token) load();
})();
