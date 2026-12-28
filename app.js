/* EyeStudio Loadout (equipment tracker), phone app. Data lives in the Google Sheet behind the Apps Script API. */
(function () {
  'use strict';

  var CFG = window.ET_CONFIG || {};
  var API = CFG.apiUrl || '';
  var CAT_ORDER = ['Camera', 'Lens', 'Light', 'Stand / Tripod', 'Bag', 'Gimbal', 'Drone', 'Mic', 'Battery', 'Charger',
    'Memory Card', 'Lens Filter', 'Cable', 'Miscellaneous', 'New Equipment (2026)'];
  var CAT_PLURAL = { 'Camera': 'Cameras', 'Lens': 'Lenses', 'Light': 'Lights', 'Stand / Tripod': 'Stands and tripods', 'Bag': 'Bags',
    'Gimbal': 'Gimbals', 'Drone': 'Drones', 'Mic': 'Mics', 'Battery': 'Batteries', 'Charger': 'Chargers', 'Memory Card': 'Memory cards',
    'Lens Filter': 'Lens filters', 'Cable': 'Cables', 'Miscellaneous': 'Other', 'New Equipment (2026)': 'New equipment' };

  /* ------------------------------------------------------------ storage */
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('et.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('et.' + k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
    del: function (k) { try { localStorage.removeItem('et.' + k); } catch (e) { } }
  };

  /* ------------------------------------------------------------ state */
  var S = {
    token: store.get('token', ''),
    me: store.get('me', null),
    server: store.get('server', null),   // last state from the API
    model: null,                          // server + pending changes
    queue: store.get('queue', []),
    online: true,
    syncing: false,
    view: 'home', tab: 'home', sid: null,
    stack: [],
    sheet: null,
    signin: (function () { var p = store.get('signinStep', null); var fresh = p && Date.now() - p.at < 10 * 60e3; return { email: fresh ? p.email : store.get('lastEmail', ''), step: fresh ? 'code' : 'email', busy: false, err: '' }; })(),
    form: null,
    filters: { items: 'all', q: '', history: 'all' },
    zoom: 1, torch: false,
    packTab: 'scanned', checkTab: 'missing',
    lastScanAt: Date.now()
  };

  /* ------------------------------------------------------------ helpers */
  function esc(x) { return String(x === undefined || x === null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  /* item codes are numbers like 001; typing 7, 007 or es7 all mean ES007 */
  function norm(x) { var v = String(x || '').trim().toUpperCase(); var m = v.replace(/[\s-]/g, '').match(/^(?:ES)?(\d+)$/); return m ? 'ES' + String(parseInt(m[1], 10)).padStart(3, '0') : v; }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function first(name) { return String(name || '').split(' ')[0]; }
  function nameOf(email) {
    var p = (S.model && S.model.people || []).filter(function (x) { return x.email === String(email || '').toLowerCase(); })[0];
    return p ? p.name : String(email || '').split('@')[0];
  }
  function isMe(email) { return S.me && String(email).toLowerCase() === S.me.email; }
  function whoShort(email) { return first(nameOf(email)); }
  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  function fmtTime(iso) { if (!iso) return ''; return new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit' }); }
  function ago(iso) {
    if (!iso) return '';
    var s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return fmtDate(iso);
  }
  function daysSince(iso) { return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 864e5)); }
  function todayIso() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dayName(iso) { if (!iso) return ''; var d = new Date(iso + 'T00:00:00'); return WD[d.getDay()] + ' ' + d.getDate() + ' ' + MO[d.getMonth()]; }
  function andList(arr) { return arr.length < 2 ? arr.join('') : arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1]; }
  function namesList(emails) { return andList((emails || []).map(whoShort)); }

  var IC = {
    down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    clip: '<rect x="5" y="4" width="14" height="17" rx="3"/><path d="M9 4.5V3.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1"/><path d="m9 13 2 2 4-4"/>',
    scan: '<path d="M3 8V6a3 3 0 0 1 3-3h2"/><path d="M16 3h2a3 3 0 0 1 3 3v2"/><path d="M21 16v2a3 3 0 0 1-3 3h-2"/><path d="M8 21H6a3 3 0 0 1-3-3v-2"/><path d="M7 12h10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', back: '<path d="M15 5l-7 7 7 7"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
    more: '<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>',
    flash: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>', check: '<path d="M5 12.5l4.5 4.5L19 7"/>', chev: '<path d="M9 6l6 6-6 6"/>',
    sessions: '<rect x="3" y="4.5" width="18" height="16" rx="4"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
    out: '<path d="M4 12h14"/><path d="M13 6l6 6-6 6"/>', ret: '<path d="M20 12H6"/><path d="M11 6l-6 6 6 6"/>',
    items: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    edit: '<path d="M4 7h10M4 12h10M4 17h6M18 14v6M15 17h6"/>', warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.01"/>',
    cloud: '<path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z"/><path d="M12 11v5M9.5 13.5L12 16l2.5-2.5"/>',
    camoff: '<path d="M3 3l18 18"/><path d="M9 5h6l2 2h3v11M4 7v12h13"/><circle cx="12" cy="13" r="3"/>',
    photo: '<rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M9 6l1.5-2h3L15 6"/>',
    trash: '<path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13"/>', doc: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>'
  };
  function ic(name, size, sw) {
    return '<svg width="' + (size || 22) + '" height="' + (size || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (sw || 2) +
      '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + IC[name] + '</svg>';
  }
  function chip(t, k) { return '<span class="chip ' + k + '">' + esc(t) + '</span>'; }

  /* ------------------------------------------------------------ feedback */
  var audio = null;
  function unlockAudio() {
    if (audio) return;
    try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audio = null; }
  }
  // pick a client name the moment a finger lands, before the keyboard closes and moves the list
  document.addEventListener('pointerdown', function (e) {
    var pk = e.target.closest && e.target.closest('[data-act="client-pick"]'); if (!pk) return;
    e.preventDefault();
    var nmEl = $('#nm'); if (!nmEl) return;
    nmEl.value = pk.dataset.name; if (S.form) S.form.name = pk.dataset.name;
    var sg = $('#sugg'); if (sg) sg.innerHTML = '';
    haptic();
  }, true);
  document.addEventListener('pointerdown', function () { unlockAudio(); if (audio && audio.state === 'suspended') { try { audio.resume(); } catch (e) { } } });
  function tone(freq, dur, when) {
    if (!audio) return;
    try {
      var o = audio.createOscillator(), g = audio.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      var t = audio.currentTime + (when || 0);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { }
  }
  // iPhone Safari has no vibrate(); tapping a hidden switch control gives a system haptic (iOS 18+). Needs a real tap.
  var hapticEl = null;
  function haptic() {
    if (navigator.vibrate) { vib(30); return; }
    try {
      if (!hapticEl) {
        hapticEl = document.createElement('label');
        hapticEl.setAttribute('aria-hidden', 'true');
        hapticEl.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
        var inp = document.createElement('input'); inp.type = 'checkbox'; inp.setAttribute('switch', ''); inp.tabIndex = -1;
        hapticEl.appendChild(inp); document.body.appendChild(hapticEl);
      }
      hapticEl.click();
    } catch (e) { }
  }
  function feedback(kind) {
    if (audio && audio.state === 'suspended') { try { audio.resume(); } catch (e) { } }
    if (kind === 'detect') { tone(1046, 0.07); tone(1568, 0.09, 0.08); vib(45); }
    else if (kind === 'good') { tone(1320, 0.06); }
    else if (kind === 'warn') { tone(660, 0.1); tone(660, 0.1, 0.16); vib([40, 60, 40]); }
    else if (kind === 'bad') { tone(260, 0.25); vib([90, 50, 90]); }
  }
  function vib(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { } }

  var toastTimer = null;
  function toast(t) {
    // t: {title, sub, kind: ok|grey|warn|red|sync, action:{label, fn, color}, ms}
    var wrap = $('#toast');
    var col = { ok: 'var(--green)', grey: 'rgba(235,235,245,.3)', warn: 'var(--pack)', red: 'var(--red)', sync: 'rgba(235,235,245,.3)' }[t.kind || 'ok'];
    var icon = { ok: 'check', grey: 'check', warn: 'warn', red: 'x', sync: 'cloud' }[t.kind || 'ok'];
    var fg = (t.kind === 'grey' || t.kind === 'sync') ? 'var(--text)' : 'var(--bg)';
    wrap.innerHTML = '<div class="toast glass" role="status"><span class="ic" style="background:' + col + ';color:' + fg + '">' + ic(icon, 16, 2.8) + '</span>' +
      '<div class="tx"><b>' + esc(t.title) + '</b>' + (t.sub ? '<span>' + esc(t.sub) + '</span>' : '') + '</div>' +
      (t.action ? '<button class="act press" data-toast-act style="color:' + (t.action.color || 'var(--text)') + '">' + esc(t.action.label) + '</button>' : '') + '</div>';
    wrap.hidden = false;
    if (t.action) $('[data-toast-act]', wrap).onclick = function () { wrap.hidden = true; t.action.fn(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { wrap.hidden = true; }, t.ms || 3500);
  }
  function positionToast() {
    var wrap = $('#toast');
    var cam = $('.cam');
    if (cam && (S.view === 'pack' || S.view === 'check' || S.view === 'audit')) {
      var r = cam.getBoundingClientRect();
      wrap.style.top = Math.max(0, r.bottom - 92) + 'px'; wrap.style.bottom = 'auto';
    } else {
      wrap.style.top = 'auto'; wrap.style.bottom = 'calc(var(--sab) + 96px)';
    }
  }

  /* ------------------------------------------------------------ api + sync */
  function call(action, body) {
    if (!API) return Promise.reject(new Error('The app is not connected to the sheet yet.'));
    var payload = Object.assign({ action: action, token: S.token }, body || {});
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload), redirect: 'follow' })
      .then(function (r) { if (!r.ok) throw new Error('net'); return r.json(); })
      .then(function (j) {
        if (!j.ok && j.error === 'signin') { signOut(true); throw new Error('signin'); }
        return j;
      });
  }

  function saveQueue() { store.set('queue', S.queue); }

  function rebuildModel() {
    if (!S.server) { S.model = null; return; }
    S.model = clone(S.server);
    S.queue.forEach(function (op) { applyOp(S.model, op); });
  }

  function refresh() {
    if (!S.token || S.syncing) return Promise.resolve();
    return call('state').then(function (j) {
      S.online = true;
      S.server = j.state; store.set('server', S.server);
      S.me = j.state.me; store.set('me', S.me);
      rebuildModel(); softRender();
    }).catch(function (e) { if (e.message !== 'signin') { S.online = false; renderSyncBits(); } });
  }

  function enqueue(op) {
    op.cid = op.cid || uid();
    op.at = new Date().toISOString();
    op.by = S.me && S.me.email;
    S.queue.push(op); saveQueue();
    applyOp(S.model, op);
    flush();
  }

  var flushTimer = null;
  function flush() {
    if (S.syncing || !S.queue.length) return;
    S.syncing = true; renderSyncBits();
    var op = S.queue[0];
    call(op.type, op.body).then(function (j) {
      S.online = true;
      S.queue.shift(); saveQueue();
      S.syncing = false;
      handleResult(op, j);
      if (S.queue.length) flush(); else refresh();
      renderSyncBits();
    }).catch(function (e) {
      S.syncing = false;
      if (e.message === 'signin') return;
      S.online = false; renderSyncBits();
      clearTimeout(flushTimer); flushTimer = setTimeout(flush, 6000);
    });
  }

  function handleResult(op, j) {
    if (!j.ok) {
      if (op.type === 'finishCheck' && S.sheet && S.sheet.type === 'auditdone') { S.sheet = null; renderSheet(); }
      toast({ title: 'Could not save that', sub: j.error || 'Try again.', kind: 'red', ms: 6000 });
      feedback('bad');
      return;
    }
    if (op.type === 'scan') {
      var r = j.result;
      // the server knows better than this phone: tell the person when it disagrees
      if (r === 'elsewhere' && j.other) {
        S.sheet = { type: 'elsewhere', code: j.item, label: j.label, other: j.other, sid: op.body.sessionId };
        feedback('warn');
        renderSheet();
      } else if (r === 'oos') { toast({ title: j.label + ' is out of service', sub: 'Not added. Ask Chamath if you need it', kind: 'warn' }); feedback('warn'); }
      else if (r === 'unknown') { toast({ title: 'Not an EyeStudio item', sub: 'This QR is not on the equipment list', kind: 'red' }); feedback('bad'); }
      else if (r === 'gone') { toast({ title: (j.code || 'This item') + ' is not on the list', sub: j.note || 'Retired, not used any more', kind: 'red' }); feedback('bad'); }
      else if (r === 'found') { toast({ title: j.label + ' found', sub: 'It was missing. Chamath gets a note' }); }
      else if (r === 'closed') { toast({ title: 'This shoot is already closed', sub: (j.label || '') + ' was not added', kind: 'warn' }); feedback('warn'); }
      else if (r === 'checking') { toast({ title: 'This shoot is being checked back', sub: (j.label || '') + ' was not packed', kind: 'warn' }); feedback('warn'); }
      else if (r === 'late') { toast({ title: j.label + ' is back', sub: 'Checked back after the shoot was closed', kind: 'ok' }); }
    }
    if (op.type === 'createSession' && j.joined && j.sessionId !== op.body.id) {
      // someone else started this board shoot a moment earlier: move this phone's scans onto theirs
      var oldId = op.body.id, newId = j.sessionId;
      S.queue.forEach(function (q) { if (q.body && q.body.sessionId === oldId) q.body.sessionId = newId; }); saveQueue();
      if (S.sid === oldId) S.sid = newId;
      S.stack.forEach(function (x) { if (x.sid === oldId) x.sid = newId; });
      refresh();
      if (j.phase && j.phase !== 'Packing') toast({ title: (j.by || 'Someone') + ' already packed this shoot', sub: j.phase === 'Closed' ? 'It is closed. Nothing new was made' : 'Opened it. Nothing new was made', kind: 'warn', ms: 5000 });
      else toast({ title: (j.by || 'Someone') + ' already started this shoot', sub: 'You are packing it together now', kind: 'ok', ms: 4500 });
    }
    if (op.type === 'confirmPacking' && j.waiting && j.waiting.length && !op.body.knew) toast({ title: andList(j.waiting) + (j.waiting.length === 1 ? ' is' : ' are') + ' still packing', sub: 'The shoot goes out when they tap Done Packing', kind: 'warn', ms: 5000 });
    if (op.type === 'checkScan') {
      if (j.result === 'closed') toast({ title: 'This check is already finished', kind: 'grey' });
      else if (j.result === 'late') toast({ title: j.item + ' cleared', sub: 'Scanned after the check finished, so it is no longer missing', kind: 'ok' });
      else if (j.result === 'unknown') { toast({ title: 'Not an EyeStudio item', sub: 'This QR is not on the equipment list', kind: 'red' }); feedback('bad'); }
      else if (j.result === 'gone') { toast({ title: (j.code || 'This item') + ' is not on the list', sub: j.note || 'Retired, not used any more', kind: 'red' }); feedback('bad'); }
    }
    if (op.type === 'finishCheck') {
      var fs = S.sheet && S.sheet.type === 'auditdone' && S.sheet.cid === op.body.checkId ? S.sheet : null;
      if (fs) { fs.ready = true; renderSheet(); }
      else toast({ title: 'Check finished', sub: 'Download the report from the Check tab', kind: 'ok' });
    }
    if (op.type === 'close' && j.already) { toast({ title: 'Already closed', sub: 'Someone closed this shoot first. No second email', kind: 'grey' }); return; }
    if (op.type === 'close' && j.reportUrl) {
      toast({ title: 'Report sent to Chamath', sub: 'Saved in History', kind: 'ok' });
    }
  }

  window.addEventListener('online', function () { S.online = true; flush(); refresh(); });

  /* ------------------------------------------------------------ local model logic (mirrors the server) */
  function sess(m, id) { return (m.sessions || []).filter(function (s) { return s.id === id; })[0]; }
  /* Retired and removed codes are not in the list, but old shoots and kits still need their names. They come back marked gone. */
  function item(m, code) { return (m.items || []).filter(function (i) { return i.id === code; })[0] || (m.retired || []).filter(function (i) { return i.id === code; })[0]; }
  function goneText(it) { return /^Combined into|^Same item as/.test(it.note || '') ? it.note + '. Scan that code' : 'Retired, not used any more'; }

  function applyOp(m, op) {
    if (!m) return;
    var b = op.body || {}, s = b.sessionId ? sess(m, b.sessionId) : null, it = b.itemId ? item(m, norm(b.itemId)) : null;
    switch (op.type) {
      case 'createSession':
        if (sess(m, b.id)) break;
        m.sessions.unshift({ id: b.id, name: b.name, shootDate: b.shootDate, basedOn: b.basedOn || '', packedBy: op.by, team: b.team || [op.by],
          phase: 'Packing', created: op.at, packedAt: '', closedAt: '', packed: {}, back: {}, extra: {}, damaged: {}, overdue: false, due: '', board: b.board || '', packDone: [] });
        break;
      case 'scan':
        if (!s || !it) break;
        if (b.mode === 'pack') {
          if (b.move && it.session && it.session !== s.id) { var o = sess(m, it.session); if (o) o.back[it.id] = { by: op.by, at: op.at }; }
          s.packed[it.id] = { by: op.by, at: op.at }; it.status = 'Out'; it.session = s.id;
        } else {
          if (s.phase === 'Packing' || s.phase === 'Out') s.phase = 'Checking';
          if (it.status === 'Out' && it.session === s.id) s.back[it.id] = { by: op.by, at: op.at };
          else s.extra[it.id] = { by: op.by, at: op.at };
          it.status = 'In'; it.session = '';
        }
        s.typed = s.typed || {};
        if (b.typed) { s.typed[it.id] = { by: op.by, at: op.at, reason: b.reason, step: b.mode === 'pack' ? 'packing' : 'checking back' }; if (/sticker/i.test(b.reason || '')) it.reprint = true; }
        else it.reprint = false;
        if (s.team.indexOf(op.by) === -1) s.team.push(op.by);
        break;
      case 'clearReprint': (m.items || []).forEach(function (x) { if (!b.ids || !b.ids.length || b.ids.indexOf(x.id) > -1) x.reprint = false; }); break;
      case 'remove':
        if (!s || !it) break;
        delete s.packed[it.id]; if (it.session === s.id) { it.status = 'In'; it.session = ''; }
        break;
      case 'skipBoard': m.boardSkip = (m.boardSkip || []).concat(String(b.keys || '').split(',')); break;
      case 'confirmPacking': if (s && b.allBack) {
        s.phase = 'Closed'; s.packedAt = s.packedAt || op.at; s.closedAt = op.at; s.closedBy = op.by;
        Object.keys(s.packed).forEach(function (k) { if (!s.back[k]) s.back[k] = { by: op.by, at: op.at }; });
        (m.items || []).forEach(function (x) { if (x.session === s.id && x.status === 'Out') { x.status = 'In'; x.session = ''; } });
      } else if (s) {
        s.packDone = s.packDone || []; if (s.packDone.indexOf(op.by) === -1) s.packDone.push(op.by);
        if (s.phase === 'Packing' && (b.force || !stillPacking(s, op.by).length)) { s.phase = 'Out'; s.packedAt = s.packedAt || op.at; }
      } break;
      case 'startCheck': if (s && (s.phase === 'Out' || s.phase === 'Packing')) s.phase = 'Checking'; break;
      case 'damaged': if (s) s.damaged[norm(b.itemId)] = b.note || 'Damaged'; break;
      case 'close':
        if (!s) break;
        s.phase = 'Closed'; s.closedAt = op.at; s.closedBy = op.by;
        (m.items || []).forEach(function (x) { if (x.status === 'Out' && x.session === s.id) x.status = 'Missing'; });
        break;
      case 'deleteSession':
        if (!s) break;
        (m.items || []).forEach(function (x) { if (x.session === s.id) { x.status = 'In'; x.session = ''; } });
        m.sessions = m.sessions.filter(function (x) { return x.id !== s.id; });
        break;
      case 'snooze': if (s) s.overdue = false; break;
      case 'saveKit': {
        m.kits = m.kits || [];
        var kk = m.kits.filter(function (x) { return x.id === b.id; })[0];
        if (!kk) { kk = { id: b.id }; m.kits.push(kk); }
        kk.name = b.name; kk.items = (b.items || []).slice(); if (b.auto !== undefined) kk.auto = !!b.auto; kk.updatedBy = op.by; kk.updatedAt = op.at;
        m.kits.sort(function (a, c) { return a.name.localeCompare(c.name); });
        break;
      }
      case 'deleteKit': m.kits = (m.kits || []).filter(function (x) { return x.id !== b.id; }); break;
      case 'planCheck': {
        m.checks = m.checks || [];
        var pc = chk(m, b.id) || m.checks.filter(function (x) { return x.status !== 'Done'; })[0];
        if (!pc) { pc = { id: b.id, status: 'Planned', seen: {}, createdBy: op.by, counts: {} }; m.checks.unshift(pc); }
        pc.date = b.date; pc.people = (b.people || []).slice();
        break;
      }
      case 'cancelCheck': m.checks = (m.checks || []).filter(function (x) { return x.id !== b.checkId; }); break;
      case 'checkScan': {
        var sc = chk(m, b.checkId); if (!sc || !it || sc.status === 'Done' || (sc.seen[it.id] && !sc.seen[it.id].auto)) break;
        sc.status = 'Open'; sc.seen[it.id] = { by: op.by, at: op.at, typed: b.typed ? b.reason : '', problem: '' };
        if (it.status === 'Missing') { it.status = 'In'; it.session = ''; }
        else if (it.status === 'Out') { var os = sess(m, it.session); if (!os || os.phase !== 'Packing') { it.status = 'In'; it.session = ''; } }
        if (b.typed) { if (/sticker/i.test(b.reason || '')) it.reprint = true; } else it.reprint = false;
        break;
      }
      case 'checkProblem': {
        var pk = chk(m, b.checkId), pcode = norm(b.itemId);
        if (pk && pk.seen[pcode]) pk.seen[pcode].problem = [b.kind !== 'Something else' ? b.kind : '', b.note || ''].filter(String).join(': ') || 'Problem';
        if (it && b.kind === 'Broken') it.cond = 'Damaged';
        break;
      }
      case 'finishCheck': {
        var fc = chk(m, b.checkId); if (!fc || fc.status === 'Done') break;
        var fa = auditCounts(m, fc);
        fc.status = 'Done'; fc.doneAt = op.at; fc.doneBy = op.by;
        fc.counts = { total: fa.total, seen: fa.seen, onShoot: fa.onShoot.length, notFound: fa.todo.filter(function (k) { return (item(m, k) || {}).status !== 'Missing'; }).length,
          stillMissing: fa.todo.filter(function (k) { return (item(m, k) || {}).status === 'Missing'; }).length, problems: fa.problems };
        fa.todo.forEach(function (k) { var x = item(m, k); if (x && x.status === 'In' && x.cond !== 'Out of service') { x.status = 'Missing'; x.session = fc.id; } });
        break;
      }
      case 'saveCheckTo': m.checkTo = (b.emails || []).slice(); break;
    }
  }

  /* ------------------------------------------------------------ packing together */
  /** Others who scanned into this shoot in the last 20 minutes and have not tapped Done packing. */
  function stillPacking(s, me) {
    var last = {}, cut = Date.now() - 20 * 6e4, done = s.packDone || [];
    Object.keys(s.packed || {}).forEach(function (k) {
      var p = s.packed[k], t = new Date(p.at).getTime();
      if (p.by && t > cut && (!last[p.by] || t > last[p.by])) last[p.by] = t;
    });
    return Object.keys(last).filter(function (e) { return e !== me && done.indexOf(e) === -1; }).map(function (e) { return { email: e, at: last[e] }; });
  }

  /* ------------------------------------------------------------ Photo Video Board */
  /** Board shoots nobody has started in the app yet. past: the last few days, to log a shoot nobody packed for. */
  function boardTaken(g) {
    var ss = (S.model && S.model.sessions) || [], skip = (S.model && S.model.boardSkip) || [];
    if (g.keys.some(function (k) { return skip.indexOf(k) > -1; })) return true;
    return ss.some(function (s) {
        var keys = String(s.board || '').split(',');
        if (g.keys.some(function (k) { return keys.indexOf(k) > -1; })) return true;
        if (s.phase !== 'Closed' && g.bankIds.some(function (id) { return String(s.board || '').indexOf(':' + id) > -1; })) return true;
        return fold(s.name) === fold(g.client) && s.shootDate === g.day;
    });
  }
  function boardOpen() { return ((S.model && S.model.board) || []).filter(function (g) { return !g.past && !boardTaken(g); }); }
  function boardMissed() { return ((S.model && S.model.board) || []).filter(function (g) { return g.past && !boardTaken(g); }); }
  function boardWhen(d) {
    var t = todayIso(), y = new Date(Date.now() - 864e5);
    if (d === t) return 'Today';
    var tm = new Date(Date.now() + 864e5);
    if (d === tm.getFullYear() + '-' + ('0' + (tm.getMonth() + 1)).slice(-2) + '-' + ('0' + tm.getDate()).slice(-2)) return 'Tomorrow';
    if (d === y.getFullYear() + '-' + ('0' + (y.getMonth() + 1)).slice(-2) + '-' + ('0' + y.getDate()).slice(-2)) return 'Yesterday';
    return fmtDate(d);
  }
  function missedCard(g, i) {
    return '<div class="card"><div style="display:flex;gap:12px;align-items:flex-start">' + dateTile(g.day) + '<div style="flex:1;min-width:0">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' + chip('Not packed', 'y') + '<span class="muted small clamp1">' + esc(namesList(g.people)) + '</span></div>' +
      '<p style="margin:8px 0 0;font-size:17px;font-weight:600">' + esc(g.client) + '</p>' +
      '<p class="muted small" style="margin:3px 0 0">On the board for ' + esc(boardWhen(g.day).toLowerCase() === 'yesterday' ? 'yesterday' : boardWhen(g.day)) + '. Did gear go out?</p></div></div>' +
      '<div style="display:flex;gap:10px;margin-top:14px">' + (S.me && S.me.isAdmin ? '<button class="btn2 press" style="flex:1;margin:0" data-act="board-skip-ask" data-i="' + i + '">Remove</button>' : '') +
      '<button class="cta press" style="flex:1;margin:0" data-act="board-log" data-i="' + i + '">' + ic('scan', 20, 2.3) + 'Log It Now</button></div></div>';
  }
  function boardCard(g, i) {
    return '<button class="card press" data-act="board-pick" data-i="' + i + '"><div style="display:flex;gap:12px;align-items:flex-start">' + dateTile(g.day) + '<div style="flex:1;min-width:0">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' + chip('On the board', 'grey') + '<span class="muted small clamp1">' + esc(namesList(g.people)) + '</span></div>' +
      '<p style="margin:8px 0 0;font-size:17px;font-weight:600">' + esc(g.client) + '</p>' +
      (g.jobs.length ? '<p class="muted small clamp1" style="margin:3px 0 0">' + esc(g.jobs.join(' \u00b7 ')) + '</p>' : '') + '</div></div>' +
      '<span class="card-act pack">' + ic('scan', 20, 2.3) + '<span>Start Packing</span>' + ic('chev', 18, 2.4) + '</span></button>';
  }
  /** admins swipe a card left or right to show Delete */
  function withDel(card, act, attrs) {
    if (!(S.me && S.me.isAdmin)) return card;
    var del = function (side) { return '<button class="cdel ' + side + '" data-act="' + act + '" ' + attrs + '>' + ic('trash', 22) + 'Delete</button>'; };
    return '<div class="cswipe" data-cswipe>' + del('l') + del('r') + '<div class="cover">' + card + '</div></div>';
  }
  var cardDragged = 0, cardOpen = { key: '', pos: 0 };
  document.addEventListener('click', function (e) { if (Date.now() - cardDragged < 350 && e.target.closest('.cover')) { e.stopPropagation(); e.preventDefault(); } }, true);
  function bindCardSwipes() {
    document.querySelectorAll('[data-cswipe]').forEach(function (box) {
      var over = $('.cover', box), sx = 0, sy = 0, dx = 0, pos = 0, dragging = false, W = 104;
      var db = $('.cdel', box), key = db.dataset.act + ':' + (db.dataset.sid || db.dataset.i);
      function set(x, anim) { over.style.transition = anim ? '' : 'none'; over.style.transform = x ? 'translateX(' + x + 'px)' : ''; box.classList.toggle('L', x > 0); box.classList.toggle('R', x < 0); }
      // stays open when the app refreshes in the background
      if (cardOpen.key === key && cardOpen.pos) { pos = cardOpen.pos; set(pos, false); }
      over.addEventListener('pointerdown', function (e) { sx = e.clientX; sy = e.clientY; dx = pos; dragging = false; });
      over.addEventListener('pointermove', function (e) {
        if (!sx) return;
        var mx = e.clientX - sx, my = e.clientY - sy;
        if (!dragging && Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my)) { dragging = true; try { over.setPointerCapture(e.pointerId); } catch (er) { } }
        if (dragging) { dx = Math.max(-W - 20, Math.min(W + 20, pos + mx)); set(dx, false); }
      });
      function end() {
        if (dragging) { cardDragged = Date.now(); pos = dx < -48 ? -W : dx > 48 ? W : 0; set(pos, true); }
        else if (pos) { cardDragged = Date.now(); pos = 0; set(0, true); }
        if (pos) cardOpen = { key: key, pos: pos }; else if (cardOpen.key === key) cardOpen = { key: '', pos: 0 };
        sx = 0; dragging = false;
      }
      over.addEventListener('pointerup', end); over.addEventListener('pointercancel', end);
    });
  }
  function openFromBoard(g) {
    S.form = { name: g.client, shootDate: g.day, team: g.people.slice(), basedOn: '', err: '', board: g.keys.join(',') };
    if (S.form.team.indexOf(S.me.email) === -1) S.form.team.push(S.me.email);
  }

  /* ------------------------------------------------------------ weekly equipment check */
  function chk(m, id) { return ((m && m.checks) || []).filter(function (c) { return c.id === id; })[0]; }
  function checksAll() { return (S.model && S.model.checks) || []; }
  function activeCheck() { return checksAll().filter(function (c) { return c.status !== 'Done'; })[0] || null; }
  /** todo: not checked and not out on a shoot. Gear on a shoot counts as accounted for. */
  function auditCounts(m, c) {
    var seen = (c && c.seen) || {}, todo = [], onShoot = [], n = 0, probs = 0, auto = 0;
    (m.items || []).forEach(function (i) {
      if (seen[i.id]) { n++; if (seen[i.id].problem) probs++; if (seen[i.id].auto) auto++; }
      else if (i.status === 'Out') onShoot.push(i.id);
      else todo.push(i.id);
    });
    return { total: (m.items || []).length, seen: n, onShoot: onShoot, todo: todo, problems: probs, auto: auto };
  }
  function problemText(p) { return String(p || '').replace(/\s*\(by [^)]*\)/, '').replace(/\s*Photo: \S+/, ''); }
  function lastOnLabel(i) {
    var s = i.session ? sess(S.model, i.session) : null; if (s) return 'Last on ' + s.name;
    var c = i.session ? chk(S.model, i.session) : null; if (c) return 'Not found in the ' + fmtDate(c.date) + ' check';
    return '';
  }
  function checkTo() { return (S.model && S.model.checkTo && S.model.checkTo.length) ? S.model.checkTo : ['chamath@eyestudio.ae']; }
  function reportGoesTo() { return S.model.testMode ? 'you, test mode' : andList(checkTo().map(function (e) { var p = (S.model.people || []).filter(function (x) { return x.email === e; })[0]; return p ? first(p.name) : e; })); }
  var PROBLEM_KINDS = ['Broken', 'Locked', 'Something else'];

  function localScan(mode, s, code) {
    var it = item(S.model, code);
    if (!it) return { result: 'unknown' };
    if (it.gone) return { result: 'gone', item: it };
    var label = it.id + ' ' + it.name;
    if (mode === 'pack') {
      if (it.cond === 'Out of service') return { result: 'oos', label: label, item: it };
      if (it.status === 'Out' && it.session === s.id) return { result: 'already', label: label, item: it };
      if (it.status === 'Out' && it.session && it.session !== s.id) {
        var o = sess(S.model, it.session);
        return { result: 'elsewhere', label: label, item: it, other: o ? { id: o.id, name: o.name, by: nameOf(o.packedBy), since: o.packedAt || o.created } : { name: 'another shoot' } };
      }
      return { result: it.status === 'Missing' ? 'found' : 'added', label: label, item: it };
    }
    if (s.back[it.id] || s.extra[it.id]) return { result: 'already', label: label, item: it };
    if (it.status === 'Out' && it.session === s.id) return { result: 'back', label: label, item: it };
    var other = it.session && it.session !== s.id ? sess(S.model, it.session) : null;
    return { result: other ? 'extra_other' : 'extra', label: label, item: it, otherName: other ? other.name : '' };
  }

  function codeFromQr(raw) {
    var t = String(raw || '').trim();
    var m = t.match(/[?&](?:id|item)=([^&#]+)/i);
    if (m) t = decodeURIComponent(m[1]);
    return norm(t);
  }

  function onAuditScan(raw) {
    var c = activeCheck(); if (!c || !S.model) return;
    var code = codeFromQr(raw), it = item(S.model, code);
    S.lastScanAt = Date.now(); hideHint();
    if (!it) { feedback('bad'); toast({ title: 'Not an EyeStudio item', sub: 'This QR is not on the equipment list', kind: 'red' }); return; }
    if (it.gone) { feedback('bad'); toast({ title: code + ' is not on the list', sub: goneText(it), kind: 'red', ms: 4000 }); return; }
    if (c.seen[code] && !c.seen[code].auto) {
      if (Cam.recent[code] && Date.now() - Cam.recent[code] < 15000) return;
      feedback('warn');
      toast({ title: 'Already checked', sub: code + ' ' + it.name + ' \u00b7 by ' + whoShort(c.seen[code].by), kind: 'grey', ms: 3000, action: c.seen[code].problem ? null : { label: 'Problem?', color: 'var(--red)', fn: function () { openProblem(c.id, code); } } });
      return;
    }
    feedback('detect'); flashFrame(); flashCam();
    var o = it.status === 'Out' ? sess(S.model, it.session) : null;
    S.sheet = { type: 'confirm', mode: 'audit', code: code, cid: c.id, result: it.status === 'Missing' ? 'found' : it.status !== 'Out' ? 'seen' : (o && o.phase === 'Packing' ? 'onshoot' : 'backin'), otherName: o ? o.name : '' };
    renderSheet();
  }

  function onScan(raw) {
    if (S.view === 'audit') return onAuditScan(raw);
    var s = currentSession();
    if (!s || !S.model) return;
    var code = codeFromQr(raw);
    var mode = S.view === 'pack' ? 'pack' : 'check';
    var r = localScan(mode, s, code);
    S.lastScanAt = Date.now(); hideHint();
    switch (r.result) {
      case 'unknown': feedback('bad'); toast({ title: 'Not an EyeStudio item', sub: 'This QR is not on the equipment list', kind: 'red' }); return;
      case 'gone': feedback('bad'); toast({ title: r.item.id + ' is not on the list', sub: goneText(r.item), kind: 'red', ms: 4000 }); return;
      case 'oos': feedback('warn'); toast({ title: r.item.id + ' is out of service', sub: 'Not added. Ask Chamath if you need it', kind: 'warn' }); return;
      case 'already':
        if (Cam.recent[code] && Date.now() - Cam.recent[code] < 15000) return;
        feedback('warn'); toast({ title: 'Already scanned', sub: r.label + ' is on this list', kind: 'grey', ms: 2000 }); return;
      case 'elsewhere':
        feedback('warn');
        S.sheet = { type: 'elsewhere', code: code, label: r.label, other: r.other, sid: s.id };
        renderSheet(); return;
    }
    // found a valid item: ask before adding, so nothing goes in by accident
    feedback('detect');
    flashFrame(); flashCam();
    S.sheet = { type: 'confirm', mode: mode, code: code, result: r.result, sid: s.id, otherName: r.otherName || '' };
    renderSheet();
  }

  function saveTyped(action) {
    var t = S.sheet; if (!t) return;
    t.code = norm(($('#tid') || {}).value || t.code);
    var fail = function (msg) { t.err = msg; renderSheet(); feedback('bad'); };
    if (!t.code) return fail('Type the ID from the item or the list.');
    if (!t.reason) return fail('Pick a reason first.');
    if (S.view === 'audit') {
      var ck = activeCheck(), ti = item(S.model, t.code); if (!ck) return;
      if (!ti) return fail('No item with the ID ' + t.code + '. Check the Items tab.');
      if (ti.gone) return fail(t.code + ' is not on the list. ' + goneText(ti) + '.');
      if (ck.seen[t.code] && !ck.seen[t.code].auto) return fail(t.code + ' is already checked.');
      haptic(); feedback('good');
      enqueue({ type: 'checkScan', body: { checkId: ck.id, itemId: t.code, clientId: uid(), typed: true, reason: t.reason } });
      S.sheet = null; renderSheet();
      var kitT = addKitToCheck(ck.id, t.code);
      if (action === 'damaged') { openProblem(ck.id, t.code); renderScanPanel(); return; }
      toast({ title: t.code + ' typed in', sub: kitT.length ? kitNote(kitT).replace('Also added', 'Also checked') : ti.name + (/sticker/i.test(t.reason) ? ' \u00b7 on the Needs sticker list' : ''), kind: 'warn', ms: 3000 });
      renderScanPanel(); return;
    }
    var s = currentSession(); if (!s) return;
    var mode = S.view === 'pack' ? 'pack' : 'check';
    var r = localScan(mode, s, t.code);
    if (r.result === 'unknown') return fail('No item with the ID ' + t.code + '. Check the Items tab.');
    if (r.result === 'gone') return fail(t.code + ' is not on the list. ' + goneText(r.item) + '.');
    if (r.result === 'oos') return fail(t.code + ' is out of service.');
    if (r.result === 'already') return fail(t.code + ' is already on this list.');
    if (r.result === 'elsewhere') return fail(t.code + ' is out on ' + (r.other && r.other.name || 'another shoot') + '. Check it back there first.');
    haptic(); feedback('good');
    enqueue({ type: 'scan', body: { sessionId: s.id, itemId: t.code, mode: mode, clientId: uid(), typed: true, reason: t.reason } });
    S.sheet = null; renderSheet();
    var kitTyped = mode === 'pack' ? addKitPartners(s, t.code) : [];
    if (action === 'damaged' && mode === 'check') { openDamaged(s.id, t.code); renderScanPanel(); return; }
    toast({ title: t.code + ' typed in', sub: kitTyped.length ? kitNote(kitTyped) : (r.item.name || '') + (/sticker/i.test(t.reason) ? ' \u00b7 on the Needs sticker list' : ''), kind: 'warn', ms: 3000 });
    renderScanPanel();
  }

  /* Kits set to add together: scanning one item while packing adds the rest of the kit too. */
  function addKitPartners(s, code) {
    var added = [];
    ((S.model && S.model.kits) || []).forEach(function (k) {
      if (!k.auto || k.items.indexOf(code) === -1) return;
      k.items.forEach(function (x) {
        if (x === code || added.some(function (a) { return a.code === x; })) return;
        var r = localScan('pack', s, x);
        if (r.result !== 'added') return;
        enqueue({ type: 'scan', body: { sessionId: s.id, itemId: x, mode: 'pack', clientId: uid(), kit: k.name } });
        Cam.seen[x] = Date.now();
        added.push({ code: x, kit: k.name });
      });
    });
    return added;
  }
  /* In an equipment check, a kit set to add together counts its other items as checked too (not ones out on a shoot). */
  function addKitToCheck(cid, code) {
    var ck = ((S.model && S.model.checks) || []).filter(function (x) { return x.id === cid; })[0]; if (!ck) return [];
    var done = [];
    ((S.model && S.model.kits) || []).forEach(function (k) {
      if (!k.auto || k.items.indexOf(code) === -1) return;
      k.items.forEach(function (x) {
        if (x === code || (ck.seen && ck.seen[x]) || done.some(function (d) { return d.code === x; })) return;
        var it = item(S.model, x); if (!it || it.gone || it.status !== 'In') return;
        enqueue({ type: 'checkScan', body: { checkId: cid, itemId: x, clientId: uid(), kit: k.name } });
        Cam.seen[x] = Date.now();
        done.push({ code: x, kit: k.name });
      });
    });
    return done;
  }

  function kitNote(added) {
    if (!added.length) return '';
    return 'Also added ' + added.map(function (a) { return a.code; }).join(', ') + ' from the ' + added[0].kit + (/kit$/i.test(added[0].kit) ? '' : ' kit');
  }

  function confirmScan(action) {
    var c = S.sheet; if (!c || c.type !== 'confirm') return;
    if (c.mode === 'audit') {
      var ai = item(S.model, c.code) || {};
      haptic(); feedback('good');
      S.sheet = null; renderSheet();
      Cam.seen[c.code] = Date.now(); Cam.recent[c.code] = Date.now();
      enqueue({ type: 'checkScan', body: { checkId: c.cid, itemId: c.code, clientId: uid() } });
      var kitSeen = addKitToCheck(c.cid, c.code);
      if (action === 'damaged') openProblem(c.cid, c.code);
      else if (kitSeen.length) toast({ title: c.code + ' checked', sub: kitNote(kitSeen).replace('Also added', 'Also checked'), ms: 3500 });
      else toast({ title: c.code + ' checked', sub: c.result === 'found' ? 'It was missing. Now back in' : c.result === 'backin' ? 'Checked back in from ' + (c.otherName || 'the shoot') : ai.name, ms: 1800 });
      S.lastScanAt = Date.now(); renderScanPanel(); return;
    }
    var s = sess(S.model, c.sid); if (!s) return;
    var it = item(S.model, c.code) || {};
    haptic(); feedback('good');
    S.sheet = null; renderSheet();
    Cam.seen[c.code] = Date.now(); Cam.recent[c.code] = Date.now();
    enqueue({ type: 'scan', body: { sessionId: s.id, itemId: c.code, mode: c.mode, clientId: uid() } });
    if (c.mode === 'pack') {
      var kitAdded = addKitPartners(s, c.code);
      toast({ title: c.code + ' added', sub: kitAdded.length ? kitNote(kitAdded) : it.name, ms: kitAdded.length ? 3500 : 1800 });
    } else if (action === 'damaged') {
      openDamaged(s.id, c.code);
    } else if (c.result === 'back') {
      toast({ title: c.code + ' back in', sub: it.name, ms: 1800 });
    } else {
      toast({ title: c.code + ' marked as extra', sub: c.otherName ? 'From ' + c.otherName + '. Marked back there too' : 'Not packed for this shoot', kind: 'grey', ms: 3500 });
    }
    S.lastScanAt = Date.now();
    renderScanPanel();
  }

  /* ------------------------------------------------------------ session maths */
  function counts(s) {
    var packed = Object.keys(s.packed || {}), back = packed.filter(function (k) { return s.back[k]; });
    return { packed: packed.length, back: back.length, missing: packed.length - back.length, extra: Object.keys(s.extra || {}).length, damaged: Object.keys(s.damaged || {}).length };
  }
  function currentSession() { return S.model && S.sid ? sess(S.model, S.sid) : null; }
  function activeSessions() {
    return (S.model ? S.model.sessions : []).filter(function (s) { return s.phase !== 'Closed'; }).sort(function (a, b) {
      return (b.overdue - a.overdue) || ((b.created || '') > (a.created || '') ? 1 : -1);
    });
  }
  function catOf(code) { var it = item(S.model, code); return it ? it.cat : ''; }
  function catRank(c) { var i = CAT_ORDER.indexOf(c); return i === -1 ? 99 : i; }
  function sortCodes(codes) {
    return codes.slice().sort(function (a, b) {
      var d = catRank(catOf(a)) - catRank(catOf(b)); if (d) return d;
      return a.localeCompare(b, undefined, { numeric: true });
    });
  }
  function groupByCat(codes) {
    var g = {};
    sortCodes(codes).forEach(function (c) { var k = catOf(c) || 'Miscellaneous'; (g[k] = g[k] || []).push(c); });
    return Object.keys(g).sort(function (a, b) { return catRank(a) - catRank(b); }).map(function (k) { return { cat: k, codes: g[k] }; });
  }
  function catSummary(codes) {
    var g = groupByCat(codes), main = [], other = 0;
    g.forEach(function (x) {
      var one = { 'Camera': 'camera', 'Lens': 'lens', 'Light': 'light', 'Stand / Tripod': 'stand', 'Bag': 'bag' }[x.cat];
      var many = { 'Camera': 'cameras', 'Lens': 'lenses', 'Light': 'lights', 'Stand / Tripod': 'stands', 'Bag': 'bags' }[x.cat];
      if (one) main.push(x.codes.length + ' ' + (x.codes.length === 1 ? one : many));
      else other += x.codes.length;
    });
    if (other) main.push(other + ' other');
    return main.join(' · ');
  }
  function kitOf(id) { return ((S.model && S.model.kits) || []).filter(function (k) { return k.id === id; })[0]; }
  function basedList(v) { return String(v || '').split(',').map(function (x) { return x.trim(); }).filter(String); }
  function kitCodes(s) {
    if (!s || !s.basedOn) return [];
    var out = [];
    basedList(s.basedOn).forEach(function (b) {
      var codes = [];
      if (b.indexOf('kit:') === 0) { var kt = kitOf(b.slice(4)); codes = kt ? kt.items : []; }
      else { var k = sess(S.model, b); codes = k ? Object.keys(k.packed || {}) : []; }
      codes.forEach(function (c) { if (out.indexOf(c) === -1) out.push(c); });
    });
    return out;
  }

  /* "Usually goes with": learned from past shoots. Works by item name, so any of several
     identical units counts. Batteries are left out. Needs the pair on 2+ past shoots and
     on at least half of the shoots that used the item. */
  var GW_SKIP = { 'Battery': 1 };
  function goesWith(s) {
    if (!s || !S.model) return [];
    var byId = {}; S.model.items.forEach(function (i) { byId[i.id] = i; });
    var nm = function (id) { var i = byId[id]; return i ? String(i.name || id).trim().toLowerCase() : null; };
    var seen = {}, pair = {};
    S.model.sessions.forEach(function (o) {
      if (o.id === s.id) return;
      var names = {}; Object.keys(o.packed || {}).forEach(function (id) { var n = nm(id); if (n) names[n] = 1; });
      var list = Object.keys(names); if (list.length < 2) return;
      list.forEach(function (a) {
        seen[a] = (seen[a] || 0) + 1;
        var row = pair[a] || (pair[a] = {});
        list.forEach(function (b) { if (b !== a) row[b] = (row[b] || 0) + 1; });
      });
    });
    var have = {}; Object.keys(s.packed || {}).forEach(function (id) { var n = nm(id); if (n) have[n] = id; });
    var best = {};
    Object.keys(have).forEach(function (a) {
      var row = pair[a]; if (!row) return;
      Object.keys(row).forEach(function (b) {
        if (have[b] || row[b] < 2 || row[b] / seen[a] < 0.5) return;
        var score = row[b] / seen[a];
        if (!best[b] || score > best[b].score) best[b] = { score: score, times: row[b], of: seen[a], withId: have[a] };
      });
    });
    var planned = kitCodes(s), fromKits = [];
    (S.model.kits || []).forEach(function (k) {
      var hit = k.items.filter(function (id) { return s.packed[id]; })[0];
      if (!hit) return;
      k.items.forEach(function (id) {
        var it = byId[id];
        if (!it || s.packed[id] || planned.indexOf(id) > -1 || GW_SKIP[it.cat]) return;
        if (fromKits.some(function (g) { return g.ids[0] === id; })) return;
        var n0 = nm(id); if (have[n0]) return;
        delete best[n0];
        if (it.status !== 'In' || it.cond === 'Out of service') return;
        fromKits.push({ name: it.name, ids: [id], withId: hit, kit: k.name, score: 2 });
      });
    });
    return fromKits.concat(Object.keys(best).map(function (b) {
      var units = S.model.items.filter(function (i) { return String(i.name || '').trim().toLowerCase() === b; });
      if (!units.length || GW_SKIP[units[0].cat]) return null;
      var free = units.filter(function (i) { return i.status === 'In' && i.cond !== 'Out of service' && i.cond !== 'Not in use'; });
      if (!free.length) return null;
      return { name: units[0].name, ids: free.map(function (i) { return i.id; }), withId: best[b].withId, times: best[b].times, of: best[b].of, score: best[b].score };
    }).filter(function (g) { return g && planned.indexOf(g.ids[0]) === -1; }).sort(function (a, b) { return b.score - a.score || b.times - a.times; })).slice(0, 6);
  }
  function goesWithHtml(list, compact) {
    if (!list.length) return '';
    return '<p class="sec" style="margin-top:' + (compact ? 14 : 16) + 'px">Usually goes with</p><div class="group gw">' + list.map(function (g) {
      var w = item(S.model, g.withId) || {};
      return '<div class="row" style="min-height:58px"><span class="id">' + esc(g.ids[0]) + '</span><div class="grow"><p>' + esc(g.name) + '</p><p class="sub">' + (g.kit ? 'In the ' + esc(g.kit) + (/kit$/i.test(g.kit) ? '' : ' kit') : 'With ' + esc(w.name || g.withId) + ' on ' + g.times + ' of ' + g.of + ' shoots' + (g.ids.length > 1 ? ' · or ' + esc(g.ids.slice(1, 3).join(', ')) : '')) + '</p></div></div>';
    }).join('') + '</div><p class="muted small" style="margin:8px 4px 0">Scan them if you need them. Nothing is added on its own.</p>';
  }

  /* ------------------------------------------------------------ navigation */
  function go(view, opts, replace) {
    opts = opts || {};
    if (!replace) S.stack.push({ view: S.view, tab: S.tab, sid: S.sid });
    S.view = view;
    if (opts.tab) S.tab = opts.tab;
    if ('sid' in opts) S.sid = opts.sid;
    S.sheet = null;
    try { history.pushState({ n: S.stack.length }, ''); } catch (e) { }
    render();
    var v = $('.view'); if (v) v.scrollTop = 0;
  }
  function goBack() {
    if (S.sheet) { S.sheet = null; renderSheet(); return; }
    var prev = S.stack.pop();
    if (!prev) { S.view = 'home'; S.tab = 'home'; }
    else { S.view = prev.view; S.tab = prev.tab; S.sid = prev.sid; }
    render();
  }
  window.addEventListener('popstate', function () { goBack(); });
  function goTab(tab) { S.stack = []; S.view = 'home'; S.tab = tab; S.sheet = null; render(); var v = $('.view'); if (v) v.scrollTop = 0; }

  /* ------------------------------------------------------------ render */
  var app;
  // background refreshes must not wipe what someone is typing or an open sheet
  function softRender() {
    var a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;
    if (S.view === 'new' && S.form && $('#nm')) { S.form.name = $('#nm').value; S.form.shootDate = $('#dt').value; }
    if (S.view === 'checkplan' && S.checkForm && $('#cd')) S.checkForm.date = $('#cd').value;
    render(true);
  }
  function render(keepSheet) {
    app = app || $('#app');
    document.body.dataset.mode = S.view === 'audit' ? 'audit' : (S.view === 'check' || S.view === 'allback') ? 'check' : 'pack';
    if (!S.token || !S.me) { stopCamera(); app.innerHTML = renderSignin(); bindSignin(); renderSheet(); return; }
    if (!S.model) { app.innerHTML = '<div class="view" style="display:flex;align-items:center;justify-content:center"><div class="spinner"></div></div>'; return; }
    if (S.view === 'pack' || S.view === 'check' || S.view === 'audit') { renderScanner(); if (keepSheet !== true) renderSheet(); positionToast(); return; }
    stopCamera();
    var html = '';
    if (S.view === 'home') html = renderTabs();
    else if (S.view === 'new') html = renderNew();
    else if (S.view === 'session') html = renderSession();
    else if (S.view === 'allback') html = renderAllBack();
    else if (S.view === 'kit') html = renderKitEdit();
    else if (S.view === 'checkplan') html = renderCheckPlan();
    app.innerHTML = html;
    bindCardSwipes();
    if (keepSheet !== true || !S.sheet) renderSheet();
    positionToast();
  }

  function testBanner() {
    return S.model && S.model.testMode && S.me && S.me.isAdmin ? '<div class="banner">Test mode. Reports and reminders only go to you.</div>' : '';
  }

  function syncChip() {
    var n = S.queue.length;
    if (!n && S.online) return '';
    return '<span class="pill" style="height:32px;padding:0 10px;font-size:13px;background:rgba(255,255,255,.08);color:var(--muted)">' + ic('cloud', 16) +
      (n ? n + ' to sync' : 'Offline') + '</span>';
  }
  function renderSyncBits() { var el = $('[data-sync]'); if (el) el.innerHTML = syncChip(); }

  /* ---------- sign in */
  function renderSignin() {
    var si = S.signin;
    if (si.step === 'code') {
      return '<div class="view glow" style="display:flex;flex-direction:column">' +
        '<div class="topbar"><button class="circ glass press" data-act="si-back" aria-label="Back">' + ic('back', 20) + '</button><span></span></div>' +
        '<div style="text-align:center;margin-top:40px"><h1 class="title" style="font-size:26px">Check your email</h1>' +
        '<p class="muted" style="font-size:15px;margin:10px 0 0">We sent a 6 digit code to<br><b style="color:var(--text)">' + esc(si.email) + '</b></p>' +
        '<form data-form="code" style="margin-top:30px" class="otp"><label for="otp" class="sr">Sign in code</label>' +
        '<input id="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" autocapitalize="none" autocorrect="off" enterkeyhint="go"></form>' +
        (si.err ? '<p class="err">' + esc(si.err) + '</p>' : '') +
        '<p class="muted small" style="margin:22px auto 0;max-width:290px">On iPhone the code shows above the keyboard, tap it. The code works for 10 minutes.</p>' +
        '<button class="pill press" data-act="si-resend" style="margin-top:12px">Send a New Code</button></div>' +
        '<div style="margin-top:auto;padding-top:24px"><p class="muted small" style="text-align:center;margin:0 0 12px">You stay signed in for a year on this phone.</p>' +
        '<button class="cta press" data-act="si-verify" ' + (si.busy ? 'disabled' : '') + '>' + (si.busy ? '<span class="spinner" style="border-top-color:var(--bg)"></span>' : 'Sign In') + '</button></div></div>';
    }
    var local = (si.email || '').split('@')[0];
    return '<div class="view glow" style="display:flex;flex-direction:column">' +
      '<div style="text-align:center;margin-top:12vh">' +
      '<div style="width:96px;height:96px;border-radius:24px;background:var(--pack);color:var(--bg);display:flex;align-items:center;justify-content:center;margin:0 auto;box-shadow:inset 0 1px 0 rgba(255,255,255,.7),0 20px 50px rgba(var(--pack-rgb),.25)">' + ic('scan', 48, 2) + '</div>' +
      '<p class="muted" style="margin:26px 0 0;font-weight:600">EyeStudio</p><h1 class="title" style="margin-top:4px">Loadout</h1></div>' +
      '<form data-form="email" style="margin-top:auto;padding-top:30px;display:flex;flex-direction:column;gap:12px">' +
      '<label for="em" class="muted" style="font-weight:600;padding-left:4px">Work email</label>' +
      '<div class="field"><input id="em" type="text" inputmode="email" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="send" placeholder="yourname" value="' + esc(local) + '"><span class="muted">@eyestudio.ae</span></div>' +
      (si.err ? '<p class="err" style="margin:0">' + esc(si.err) + '</p>' : '') +
      '<button class="cta press" type="submit" ' + (si.busy ? 'disabled' : '') + '>' + (si.busy ? '<span class="spinner" style="border-top-color:var(--bg)"></span>' : 'Send Me a Code') + '</button>' +
      '<p class="muted small" style="text-align:center;margin:2px 0 0">Only people on the team list can sign in.</p></form></div>';
  }
  function bindSignin() {
    var f = $('[data-form="email"]');
    if (f) f.onsubmit = function (e) { e.preventDefault(); sendCode($('#em').value); };
    var c = $('[data-form="code"]');
    if (c) {
      var inp = $('#otp');
      setTimeout(function () { try { inp.focus(); } catch (e) { } }, 50);
      inp.oninput = function () { inp.value = inp.value.replace(/\D/g, '').slice(0, 6); if (inp.value.length === 6) verify(inp.value); };
      c.onsubmit = function (e) { e.preventDefault(); verify(inp.value); };
    }
  }
  function sendCode(v) {
    var si = S.signin;
    v = String(v || '').trim().toLowerCase();
    if (!v) { si.err = 'Type your work email first.'; render(); return; }
    if (v.indexOf('@') === -1) v += '@eyestudio.ae';
    si.busy = true; si.err = ''; render();
    call('requestCode', { email: v }).then(function (j) {
      si.busy = false;
      if (!j.ok) { si.err = j.error; render(); return; }
      si.email = j.email; store.set('lastEmail', j.email); si.step = 'code'; store.set('signinStep', { email: j.email, at: Date.now() }); render();
    }).catch(function () { si.busy = false; si.err = 'No connection. Check your signal and try again.'; render(); });
  }
  function verify(code) {
    var si = S.signin;
    if (!/^\d{6}$/.test(code || '')) { si.err = 'Enter all 6 digits.'; render(); return; }
    si.busy = true; si.err = ''; render();
    call('verifyCode', { email: si.email, code: code }).then(function (j) {
      si.busy = false;
      if (!j.ok) { si.err = j.error; render(); return; }
      S.token = j.token; store.set('token', j.token); store.del('signinStep');
      S.me = j.me; store.set('me', j.me);
      si.step = 'email';
      S.view = 'home'; S.tab = 'home';
      render(); refresh();
    }).catch(function () { si.busy = false; si.err = 'No connection. Check your signal and try again.'; render(); });
  }
  function signOut(expired) {
    S.token = ''; S.me = null; S.server = null; S.model = null;
    store.del('token'); store.del('me'); store.del('server');
    S.signin.step = 'email'; S.signin.err = expired ? 'Please sign in again.' : '';
    S.sheet = null; render();
  }

  /* ---------- tabs */
  function tabbar() {
    var tabs = [['home', 'sessions', 'Shoots'], ['check', 'clip', 'Check'], ['items', 'items', 'Items'], ['history', 'history', 'History']];
    var ck = activeCheck(), due = ck && (ck.status === 'Open' || ck.date <= todayIso());
    return '<div class="fade-bottom"></div><nav class="tabbar glass" aria-label="Main">' + tabs.map(function (t) {
      var dot = t[0] === 'check' && due && S.tab !== 'check' ? '<i class="tabdot" aria-hidden="true"></i>' : '', on = S.tab === t[0] || (t[0] === 'home' && S.tab === 'out');
      return '<button class="press' + (on ? ' on" aria-current="page' : '') + '" data-act="tab" data-tab="' + t[0] + '" aria-label="' + t[2] + (dot ? ', due' : '') + '">' + ic(t[1], 23) + (on ? '<span>' + t[2] + '</span>' : '') + dot + '</button>';
    }).join('') + '</nav><button class="fab press" data-act="new" aria-label="Start a new shoot">' + ic('plus', 30, 2.4) + '</button>';
  }
  function largeNav(title, sub, right) {
    return '<div class="topbar" style="justify-content:flex-end;gap:10px">' + (right || '') + '</div>' +
      '<h1 class="title" style="margin-top:6px">' + esc(title) + '</h1>' + (sub ? '<p class="muted" style="margin:4px 0 0">' + esc(sub) + '</p>' : '');
  }
  function renderTabs() {
    var body = S.tab === 'out' ? renderOut() : S.tab === 'check' ? renderCheckTab() : S.tab === 'items' ? renderItems() : S.tab === 'history' ? renderHistory() : renderHome();
    return '<div class="view">' + body + '</div>' + tabbar();
  }

  function renderHome() {
    var m = S.model, act = activeSessions();
    var itemsOut = m.items.filter(function (i) { return i.status === 'Out'; }).length;
    var overdue = act.filter(function (s) { return s.overdue; }).length;
    var hour = new Date().getHours();
    var hi = (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening') + ', ' + first(S.me.name);
    var right = '<span data-sync>' + syncChip() + '</span><button class="circ glass press" data-act="account" aria-label="Account" style="font-weight:700;color:var(--pack)">' + esc(S.me.name.charAt(0)) + '</button>';
    var h = largeNav('Shoots', hi, right) + '<div style="margin-top:16px">' + testBanner() +
      '<div class="stats"><div class="stat"><b>' + act.length + '</b><span>Shoots open</span></div><button class="stat press" data-act="tab" data-tab="out" style="text-align:left;border:0;color:inherit;font:inherit"><b>' + itemsOut + '</b><span>Items out ' + ic('chev', 11, 2.6) + '</span></button>' +
      '<div class="stat' + (overdue ? ' red' : '') + '"><b>' + overdue + '</b><span>Overdue</span></div></div>';
    var bo = boardOpen(), bm = boardMissed();
    if (bm.length) h += '<p class="sec">Not packed in the app</p><div class="stack">' + bm.map(missedCard).join('') + '</div>';
    if (bo.length) h += '<p class="sec">Planned on the board</p><div class="stack">' + bo.map(function (g, i) { return withDel(boardCard(g, i), 'board-skip-ask', 'data-i="' + i + '" data-from="open"'); }).join('') + '</div>';
    h += '<p class="sec">Active</p>';
    if (!act.length) {
      h += '<div class="empty"><b>Nothing out right now</b>Tap the + button to start packing for a shoot.</div>';
    } else {
      h += '<div class="stack">' + act.map(function (x) { return withDel(sessionCard(x), 'ask-delete-sid', 'data-sid="' + esc(x.id) + '"'); }).join('') + '</div>';
    }
    var missing = m.items.filter(function (i) { return i.status === 'Missing'; });
    if (missing.length) {
      h += '<p class="sec" style="color:var(--red)">Missing · ' + missing.length + '</p><div class="group">' + missing.slice(0, 6).map(function (i) {
        var s = sess(m, i.session);
        return '<div class="row"><span class="id">' + esc(i.id) + '</span><div class="grow"><p>' + esc(i.name) + '</p><p class="sub">' + esc(lastOnLabel(i) || 'Scan it anywhere to clear it') + '</p></div></div>';
      }).join('') + '</div>';
    }
    return h + '</div>';
  }
  function dateTile(iso) {
    var d = iso ? new Date(iso.length === 10 ? iso + 'T00:00:00' : iso) : new Date();
    var today = todayIso() === (d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
    return '<span class="dtile' + (today ? ' today' : '') + '"><small>' + (today ? 'TODAY' : d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase()) + '</small><b>' + d.getDate() + '</b></span>';
  }
  function sessionCard(s) {
    var c = counts(s), chipx, meta, action = '', bar = '';
    var team = s.team.map(whoShort).join(', ');
    var started = fmtTime(s.created), out = fmtTime(s.packedAt || s.created);
    var actKind = s.phase === 'Packing' ? 'pack' : 'ret', actIcon = s.phase === 'Packing' ? 'scan' : 'ret';
    if (s.overdue) { chipx = chip('Overdue · ' + plural(daysSince(s.packedAt || s.created), 'day'), 'red'); meta = 'Out since ' + fmtDate(s.packedAt || s.created) + ', ' + out + ' · ' + plural(c.packed - c.back, 'item'); action = 'Check Gear Back'; }
    else if (s.phase === 'Packing') {
      var pd = (s.packDone || []);
      chipx = chip('Packing', 'y'); meta = pd.length ? namesList(pd) + ' done · ' + c.packed + ' scanned' : 'Started ' + started + ' · ' + c.packed + ' scanned'; action = 'Continue Packing';
      var kit = kitCodes(s).length; if (kit) bar = '<div class="bar" style="margin-top:12px"><i style="width:' + Math.min(100, Math.round(c.packed / kit * 100)) + '%"></i></div>';
    }
    else if (s.phase === 'Checking') { chipx = chip('Checking back', 'v'); meta = 'Out at ' + out + ' · ' + c.back + ' of ' + c.packed + ' back' + (c.missing ? ' · ' + c.missing + ' missing' : ''); action = 'Continue Checking'; }
    else { chipx = chip('Out', 'y'); meta = 'Out at ' + out + ' · ' + plural(c.packed, 'item'); action = 'Check Gear Back'; }
    return '<button class="card press' + (s.overdue ? ' alert' : '') + '" data-act="open" data-sid="' + esc(s.id) + '">' +
      '<div style="display:flex;gap:12px;align-items:flex-start">' + dateTile(s.shootDate || s.created) + '<div style="flex:1;min-width:0">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' + chipx + '<span class="muted small" style="display:flex;align-items:center;gap:4px;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">' + esc(team) + ic('chev', 14) + '</span></div>' +
      '<p style="margin:8px 0 0;font-size:17px;font-weight:600">' + esc(s.name) + '</p><p class="muted small" style="margin:3px 0 0">' + esc(meta) + '</p>' + bar +
      '</div></div>' + (action ? '<span class="card-act ' + actKind + '">' + ic(actIcon, 20, 2.3) + '<span>' + action + '</span>' + ic('chev', 18, 2.4) + '</span>' : '') + '</button>';
  }

  function checkCard(ck) {
    var a = auditCounts(S.model, ck), today = todayIso(), due = ck.date <= today, open = ck.status === 'Open', mine = ck.people.indexOf(S.me.email) > -1;
    var chipx = open ? chip('In progress', 'o') : ck.date === today ? chip('Today', 'o') : due ? chip('Not done yet', 'red') : chip(dayName(ck.date), 'grey');
    var meta = namesList(ck.people) + (open ? ' \u00b7 ' + a.seen + ' checked, ' + a.todo.length + ' to go' : due ? '' : ' \u00b7 planned');
    var pct = a.total ? Math.round((a.seen + a.onShoot.length) / a.total * 100) : 0;
    var act = open || due || mine ? '<span class="card-act aud">' + ic('scan', 20, 2.3) + '<span>' + (open ? 'Continue Check' : 'Start Check') + '</span>' + ic('chev', 18, 2.4) + '</span>' : '';
    return '<button class="card press ck" data-act="audit-open"><div style="display:flex;gap:12px;align-items:flex-start">' + dateTile(ck.date) + '<div style="flex:1;min-width:0">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' + chipx + '<span class="muted small">' + plural(a.total, 'item') + '</span></div>' +
      '<p style="margin:8px 0 0;font-size:17px;font-weight:600">Weekly equipment check</p><p class="muted small clamp1" style="margin:3px 0 0">' + esc(meta) + '</p>' +
      (open ? '<div class="bar" style="margin-top:12px"><i style="width:' + pct + '%;background:var(--audit)"></i></div>' : '') + '</div></div>' + act + '</button>';
  }

  function renderOut() {
    var m = S.model, act = activeSessions().filter(function (s) { return counts(s).packed - counts(s).back > 0; });
    var total = act.reduce(function (a, s) { var c = counts(s); return a + c.packed - c.back; }, 0);
    var h = '<div class="topbar"><button class="circ glass press" data-act="tab" data-tab="home" aria-label="Back to Shoots">' + ic('back', 20) + '</button><span data-sync>' + syncChip() + '</span></div>' +
      '<h1 class="title" style="margin-top:6px">Out now</h1><p class="muted" style="margin:4px 0 0">' + esc(plural(total, 'item') + ' across ' + plural(act.length, 'shoot')) + '</p><div class="stack" style="margin-top:16px">';
    if (!act.length) h += '<div class="empty"><b>Everything is in</b>Nothing is out on a shoot right now.</div>';
    act.forEach(function (s) {
      var c = counts(s), out = sortCodes(Object.keys(s.packed).filter(function (k) { return !s.back[k]; }));
      var chipx = s.overdue ? chip('Overdue · ' + plural(daysSince(s.packedAt || s.created), 'day'), 'red') : s.phase === 'Packing' ? chip('Packing', 'y') : s.phase === 'Checking' ? chip('Checking back', 'v') : chip('Out since ' + fmtDate(s.packedAt || s.created), 'y');
      h += '<div class="card' + (s.overdue ? ' alert' : '') + '" style="padding-bottom:4px"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px"><div style="min-width:0">' + chipx +
        '<p style="margin:10px 0 0;font-size:17px;font-weight:600">' + esc(s.name) + '</p><p class="muted small" style="margin:3px 0 0">' + esc(s.team.map(whoShort).join(', ')) + '</p></div>' +
        '<span class="big" style="font-size:24px">' + (c.packed - c.back) + '</span></div><div style="margin:8px -18px 0">' +
        out.slice(0, 3).map(function (k) { var it = item(m, k) || {}; return '<div class="row"><span class="id">' + esc(k) + '</span><span style="flex:1;min-width:0">' + esc(it.name) + '</span><span class="muted small">' + fmtTime(s.packed[k].at) + '</span></div>'; }).join('') +
        '<button class="row press" data-act="open-detail" data-sid="' + esc(s.id) + '" style="color:var(--pack);font-weight:600"><span style="flex:1">See all ' + (c.packed - c.back) + ' items</span>' + ic('chev', 16) + '</button></div></div>';
    });
    var missing = m.items.filter(function (i) { return i.status === 'Missing'; });
    if (missing.length) h += '<p class="sec" style="color:var(--red)">Missing · ' + missing.length + '</p><div class="group">' + missing.map(function (i) {
      return '<div class="row"><span class="id">' + esc(i.id) + '</span><div class="grow"><p>' + esc(i.name) + '</p><p class="sub">' + esc(lastOnLabel(i)) + '</p></div></div>';
    }).join('') + '</div>';
    return h + '</div>';
  }

  function itemsSeg() {
    var v = S.filters.itemsView || 'items';
    return '<div class="seg" style="margin:14px 0 0"><button class="' + (v === 'items' ? 'on' : '') + '" data-act="iview" data-v="items">Items</button><button class="' + (v === 'kits' ? 'on' : '') + '" data-act="iview" data-v="kits">Kits ' + ((S.model.kits || []).length || '') + '</button>' +
      '</div>';
  }
  function renderCheckTab() {
    var ck = activeCheck(), admin = S.me.isAdmin;
    var h = largeNav('Equipment check', 'Every item, scanned once a week', '<span data-sync>' + syncChip() + '</span>');
    if (ck) {
      h += '<div style="margin-top:14px">' + checkCard(ck) + '</div>';
      if (admin) h += '<div class="group" style="margin-top:10px"><button class="row press" data-act="check-edit"><span style="flex:1">Change the day or people</span>' + ic('chev', 16) + '</button>' +
        '<button class="row press" data-act="check-cancel" style="color:var(--red)"><span style="flex:1">Cancel this check</span></button></div>';
    } else {
      h += '<div class="empty" style="padding:36px 24px 20px"><b>No check planned</b>' + (admin ? 'Pick the day and who does it. They get an email.' : 'Chamath plans it and emails the people doing it.') + '</div>';
      if (admin) h += '<button class="cta press" data-act="check-plan">' + ic('plus', 20, 2.4) + 'Plan a Check</button>';
    }
    if (admin) {
      var to = checkTo();
      h += '<p class="sec">Admin team</p><div class="group">' + to.map(function (e) {
        var p = (S.model.people || []).filter(function (x) { return x.email === e; })[0];
        return '<div class="row"><div class="grow"><p class="clamp1">' + esc(p ? p.name : e) + '</p>' + (p ? '<p class="sub clamp1">' + esc(e) + '</p>' : '') + '</div>' +
          (to.length > 1 ? '<button class="icon-btn press" data-act="to-drop" data-email="' + esc(e) + '" aria-label="Remove ' + esc(e) + '">' + ic('x', 18, 2.2) + '</button>' : '') + '</div>';
      }).join('') + '<form class="row" data-form="to-add" style="gap:8px"><label class="sr" for="toadd">Add an email</label><input id="toadd" type="text" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Add an email" style="flex:1;min-width:0;border:0;outline:0;background:transparent;font-size:16px;color:var(--text)">' +
        '<button class="pill press" type="submit" style="height:36px">Add</button></form></div>' +
        '<p class="muted small" data-toerr style="margin:8px 4px 0">' + (S.model.testMode ? 'Test mode: the check email only goes to you for now.' : 'Copied on the check email, so they get the report when the people reply all.') + '</p>';
    }
    var past = checksAll().filter(function (c) { return c.status === 'Done'; });
    if (past.length) {
      h += '<p class="sec">Past checks</p><div class="stack">' + past.map(function (c) {
        var n = c.counts || {}, bad = (n.notFound || 0) + (n.stillMissing || 0);
        var chips = (bad ? chip(bad + ' not found', 'red') : chip('All accounted for', 'ok')) + (n.problems ? chip(plural(n.problems, 'problem'), 'red') : '') + chip((n.seen || 0) + ' checked', 'grey');
        return '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><p style="margin:0;font-size:16px;font-weight:600">' + esc(dayName(c.date)) + '</p><span class="muted small clamp1">' + esc(namesList(c.people)) + '</span></div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' + chips + '</div>' +
          (c.reportUrl ? '<button class="pill press" style="margin-top:14px;width:100%;justify-content:center;height:44px" data-act="check-pdf" data-id="' + esc(c.id) + '">' + ic('down', 16, 2.4) + 'Download Report</button>' : '<button class="pill" style="margin-top:14px;width:100%;justify-content:center" disabled>Making the report</button>') + '</div>';
      }).join('') + '</div>';
    }
    return h;
  }
  function renderKits() {
    var kits = S.model.kits || [];
    var h = largeNav('Kits', null, '<span data-sync>' + syncChip() + '</span>') + itemsSeg();
    h += '<p class="muted small" style="margin:12px 4px 0">Gear that always goes out together. Pick a kit when you start a shoot and its items show up in To pack. Kits marked Together get added with one scan.</p>';
    if (!kits.length) h += '<div class="empty"><b>No kits yet</b>Make one for each setup, like FX3 kit or Interview lights.</div>';
    else h += '<div class="group" style="margin-top:14px">' + kits.map(function (k) {
      var names = k.items.slice(0, 3).map(function (id) { var it = item(S.model, id); return it ? it.name : id; }).join(', ') + (k.items.length > 3 ? ' +' + (k.items.length - 3) : '');
      return '<button class="row press" data-act="kit-open" data-kid="' + esc(k.id) + '" style="min-height:66px"><div class="grow"><p class="clamp1" style="font-weight:600">' + esc(k.name) + '</p><p class="sub clamp1">' + plural(k.items.length, 'item') + (names ? ' · ' + esc(names) : '') + '</p></div>' + ic('chev', 16) + '</button>';
    }).join('') + '</div>';
    return h + '<button class="btn2 press" style="margin-top:16px" data-act="kit-new">' + ic('plus', 18, 2.4) + ' New Kit</button>';
  }
  function renderItems() {
    if (S.filters.itemsView === 'kits') return renderKits();
    var m = S.model, f = S.filters, q = f.q.trim().toLowerCase();
    var all = m.items;
    var n = { all: all.length, In: 0, Out: 0, Missing: 0, oos: 0, niu: 0 };
    all.forEach(function (i) { if (i.cond === 'Out of service') n.oos++; else n[i.status] = (n[i.status] || 0) + 1; if (i.cond === 'Not in use') n.niu++; });
    var nReprint = all.filter(function (i) { return i.reprint; }).length;
    var list = all.filter(function (i) {
      if (f.items === 'reprint') return !!i.reprint && (!q || (i.id + ' ' + i.name).toLowerCase().indexOf(q) > -1);
      if (f.items === 'oos' && i.cond !== 'Out of service') return false;
      if (f.items === 'niu' && i.cond !== 'Not in use') return false;
      if (f.items !== 'all' && f.items !== 'oos' && f.items !== 'niu' && (i.status !== f.items || i.cond === 'Out of service')) return false;
      if (q && (i.id + ' ' + i.name + ' ' + i.cat + ' ' + (i.contents || '')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var filt = [['all', 'All ' + n.all], ['In', 'In ' + (n.In || 0)], ['Out', 'Out ' + (n.Out || 0)]];
    if (n.Missing) filt.push(['Missing', 'Missing ' + n.Missing]);
    if (n.niu) filt.push(['niu', 'Not in use ' + n.niu]);
    if (n.oos) filt.push(['oos', 'Out of service ' + n.oos]);
    if (nReprint) filt.push(['reprint', 'Needs sticker ' + nReprint]);
    var h = largeNav('Items', null, '<span data-sync>' + syncChip() + '</span>') + itemsSeg() +
      '<label style="margin-top:14px;height:44px;border-radius:22px;display:flex;align-items:center;gap:8px;padding:0 14px;background:var(--fill)"><span class="muted">' + ic('search', 18) + '</span>' +
      '<span class="sr">Search items</span><input id="q" type="search" placeholder="Search name or ID" value="' + esc(f.q) + '" autocomplete="off" autocorrect="off" style="flex:1;min-width:0;border:0;outline:0;background:transparent;font-size:16px"></label>' +
      '<div class="scrollx" style="margin-top:12px">' + filt.map(function (x) { return '<button class="pill press' + (f.items === x[0] ? ' solid' : '') + '" data-act="ifilter" data-f="' + x[0] + '">' + esc(x[1]) + '</button>'; }).join('') + '</div>';
    if (f.items === 'reprint' && list.length) h += '<p class="muted small" style="margin:14px 4px 0">New items and items typed in because the sticker was lost or broken. Print new labels for them.</p>' + (S.me.isAdmin ? '<button class="btn2 press" style="margin-top:10px" data-act="clear-reprint">Stickers Done</button>' : '');
    if (!list.length) return h + '<div class="empty"><b>No items found</b>Try a different name or ID.</div>';
    var byCat = {};
    list.forEach(function (i) { (byCat[i.cat || 'Miscellaneous'] = byCat[i.cat || 'Miscellaneous'] || []).push(i); });
    Object.keys(byCat).sort(function (a, b) { return catRank(a) - catRank(b); }).forEach(function (c) {
      var arr = byCat[c].sort(function (a, b) { return a.id.localeCompare(b.id, undefined, { numeric: true }); });
      h += '<p class="sec">' + esc(CAT_PLURAL[c] || c) + ' · ' + arr.length + '</p><div class="group">' + arr.map(function (i) {
        var st = i.reprint && f.items === 'reprint' ? chip('Needs sticker', 'y') : i.cond === 'Out of service' ? chip('Out of service', 'grey') : i.cond === 'Not in use' ? chip('Not in use', 'o') : i.status === 'Out' ? chip('Out', 'y') : i.status === 'Missing' ? chip('Missing', 'red') : i.cond === 'Damaged' ? chip('Damaged', 'red') : chip('In', 'grey');
        var s = i.session ? sess(m, i.session) : null;
        return '<div class="row"><span class="id">' + esc(i.id) + '</span><div class="grow"><p' + (i.cond === 'Out of service' ? ' style="color:#8A8D99"' : '') + '>' + esc(i.name) + '</p>' +
          (i.contents ? '<p class="sub">Inside: ' + esc(i.contents) + '</p>' : '') +
          (i.status !== 'In' && (s || lastOnLabel(i)) ? '<p class="sub">' + esc(s ? s.name : lastOnLabel(i)) + '</p>' : '') + '</div>' + st + '</div>';
      }).join('') + '</div>';
    });
    return h;
  }

  function renderHistory() {
    var f = S.filters.history;
    var closed = S.model.sessions.filter(function (s) { return s.phase === 'Closed'; }).sort(function (a, b) { return (b.closedAt || '') > (a.closedAt || '') ? 1 : -1; });
    var list = closed.filter(function (s) { var c = counts(s); return f === 'all' || (f === 'missing' && c.missing) || (f === 'damaged' && c.damaged); });
    var h = largeNav('History', null, '<span data-sync>' + syncChip() + '</span>') +
      '<div class="seg" style="margin-top:14px">' + [['all', 'All'], ['missing', 'Missing'], ['damaged', 'Damaged']].map(function (x) {
        return '<button class="' + (f === x[0] ? 'on' : '') + '" data-act="hfilter" data-f="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div>';
    if (!list.length) return h + '<div class="empty"><b>' + (closed.length ? 'Nothing here' : 'No finished shoots yet') + '</b>' + (closed.length ? 'No shoots match this filter.' : 'Closed sessions and their reports show up here.') + '</div>';
    var lastMonth = '';
    h += '<div class="stack" style="margin-top:6px">';
    list.forEach(function (s) {
      var mo = new Date(s.closedAt || s.created).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
      if (mo !== lastMonth) { h += '<p class="sec" style="margin-bottom:0">' + mo + '</p>'; lastMonth = mo; }
      var c = counts(s);
      var chips = c.missing || c.damaged ? chip(c.back + ' back', 'grey') + (c.missing ? chip(c.missing + ' missing', 'red') : '') + (c.damaged ? chip(c.damaged + ' damaged', 'red') : '') : chip('All ' + c.back + ' back', 'ok');
      h += '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><p style="margin:0;font-size:16px;font-weight:600;min-width:0">' + esc(s.name) + '</p><span class="muted small">' + fmtDate(s.shootDate) + '</span></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' + chips + '</div><div style="display:flex;gap:8px;margin-top:14px">' +
        (s.reportUrl ? '<a class="pill press" style="flex:1;justify-content:center;height:44px" href="' + esc(s.reportUrl) + '" target="_blank" rel="noopener">View report</a>' : '<button class="pill" style="flex:1;justify-content:center" disabled>Report Pending</button>') +
        (c.missing || c.damaged ? '<button class="pill press" style="flex:1;justify-content:center" data-act="resend" data-sid="' + esc(s.id) + '">Resend Report</button>'
          : '<button class="pill press on" style="flex:1;justify-content:center" data-act="pack-again" data-sid="' + esc(s.id) + '">Pack Again</button>') + '</div></div>';
    });
    return h + '</div>';
  }

  /* ---------- kit editor */
  function openKit(id) {
    var k = id ? kitOf(id) : null;
    S.kitForm = { id: k ? k.id : 'K' + uid().slice(-6).toUpperCase(), isNew: !k, name: k ? k.name : '', items: k ? k.items.slice() : [], auto: k ? !!k.auto : false, q: '', err: '' };
    go('kit');
  }
  function kitResults(q) {
    var f = S.kitForm; q = fold(q); if (!q) return [];
    return S.model.items.filter(function (i) { return f.items.indexOf(i.id) === -1 && fold(i.id + ' ' + i.name + ' ' + i.cat).indexOf(q) > -1; }).slice(0, 8);
  }
  function kitResultsHtml(q) {
    var r = kitResults(q);
    if (!fold(q)) return '';
    if (!r.length) return '<p class="muted small" style="margin:10px 4px 0">No items match.</p>';
    return '<div class="group" style="margin-top:10px">' + r.map(function (i) {
      return '<button class="row press" data-act="kit-add" data-code="' + esc(i.id) + '"><span class="id">' + esc(i.id) + '</span><span style="flex:1;min-width:0">' + esc(i.name) + '</span><span class="icon-btn" style="color:var(--pack)">' + ic('plus', 20, 2.4) + '</span></button>';
    }).join('') + '</div>';
  }
  function renderKitEdit() {
    var f = S.kitForm; if (!f) { S.view = 'home'; return renderTabs(); }
    var h = '<div class="view glow"><div class="topbar"><button class="circ glass press" data-act="back" aria-label="Back">' + ic('x', 20) + '</button><span class="ttl">' + (f.isNew ? 'New kit' : 'Edit kit') + '</span><span style="width:44px"></span></div>' +
      '<div class="group" style="margin-top:14px"><label class="form-row" for="kn"><span class="muted" style="width:90px">Name</span><input id="kn" value="' + esc(f.name) + '" placeholder="e.g. FX3 kit" autocomplete="off" enterkeyhint="done"></label></div>' +
      '<p class="sec">Items · ' + f.items.length + '</p>';
    h += f.items.length ? '<div class="group">' + f.items.map(function (id) {
      var it = item(S.model, id) || {};
      return '<div class="row"><span class="id">' + esc(id) + '</span><span style="flex:1;min-width:0">' + esc(it.name || 'Unknown item') + '</span><button class="icon-btn press" data-act="kit-drop" data-code="' + esc(id) + '" aria-label="Remove ' + esc(id) + '">' + ic('x', 18, 2.2) + '</button></div>';
    }).join('') + '</div>' : '<p class="muted small" style="margin:0 4px">Search below to add items.</p>';
    h += '<button class="group press kit-auto" data-act="kit-auto" style="margin-top:14px;width:100%;text-align:left;border:0;padding:0;display:block"><div class="row" style="min-height:64px"><div class="grow"><p style="font-weight:600">Add together when scanned</p><p class="sub">Scan one while packing or in a check and the rest get added too</p></div><i class="switch' + (f.auto ? ' on' : '') + '"></i></div></button>';
    h += '<p class="sec">Add items</p><label style="height:44px;border-radius:22px;display:flex;align-items:center;gap:8px;padding:0 14px;background:var(--fill)"><span class="muted">' + ic('search', 18) + '</span><span class="sr">Search items to add</span>' +
      '<input id="kq" type="search" placeholder="Search name or ID" value="' + esc(f.q) + '" autocomplete="off" autocorrect="off" style="flex:1;min-width:0;border:0;outline:0;background:transparent;font-size:16px"></label>' +
      '<div id="kres">' + kitResultsHtml(f.q) + '</div>';
    if (!f.isNew) h += '<button class="link press" style="margin-top:18px;color:var(--red)" data-act="kit-delete">Delete Kit</button>';
    h += '<p class="err" data-err>' + esc(f.err || '') + '</p></div><div class="fade-bottom"></div><div class="bottom-action"><button class="cta press" data-act="kit-save">Save Kit</button></div>';
    return h;
  }
  function keepKitName() { var n = $('#kn'); if (n && S.kitForm) S.kitForm.name = n.value; }

  /* ---------- plan the weekly check */
  function openCheckPlan() {
    var ck = activeCheck();
    S.checkForm = { id: ck ? ck.id : 'W' + todayIso().slice(2).replace(/-/g, '') + '-' + uid().slice(-4).toUpperCase(), isNew: !ck,
      date: ck ? ck.date : todayIso(), people: ck ? ck.people.slice() : [], err: '' };
    go('checkplan');
  }
  function renderCheckPlan() {
    var f = S.checkForm; if (!f) { S.view = 'home'; return renderTabs(); }
    var h = '<div class="view glow"><div class="topbar"><button class="circ glass press" data-act="back" aria-label="Cancel">' + ic('x', 20) + '</button><span class="ttl">' + (f.isNew ? 'Plan a check' : 'Change the check') + '</span><span style="width:44px"></span></div>' +
      '<div class="group" style="margin-top:14px"><label class="form-row" for="cd"><span class="muted" style="flex:1">Day</span><input id="cd" type="date" value="' + esc(f.date) + '" style="flex:none;width:auto"></label></div>' +
      '<p class="muted small" style="margin:8px 4px 0">Not sure yet? Pick a day anyway. You can move it later and everyone gets told.</p>' +
      '<p class="sec">Who is doing it</p><div style="display:flex;flex-wrap:wrap;gap:8px">' + S.model.people.map(function (p) {
        var on = f.people.indexOf(p.email) > -1;
        return '<button class="pill press' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="cp-person" data-email="' + esc(p.email) + '">' + (on ? ic('check', 16, 2.4) : '') + esc(first(p.name)) + '</button>';
      }).join('') + '</div>' +
      '<p class="err" data-err>' + esc(f.err || '') + '</p></div><div class="fade-bottom"></div><div class="bottom-action" style="flex-direction:column">' +
      '<p class="muted small" style="text-align:center;margin:0">' + (S.model.testMode ? 'Test mode: the email only goes to you.' : 'They get an email now, one in the morning of the day, and a reminder at 6 pm if it is not finished.') + '</p>' +
      '<button class="cta press" data-act="cp-save">' + (f.isNew ? 'Plan Check' : 'Save Changes') + '</button></div>';
    return h;
  }

  /* ---------- new session */
  function renderNew() {
    var f = S.form;
    var people = S.model.people;
    var kits = S.model.sessions.filter(function (s) { return Object.keys(s.packed || {}).length; }).slice(0, 6);
    var bo = boardOpen();
    var h = '<div class="view glow"><div class="topbar"><button class="circ glass press" data-act="back" aria-label="Cancel">' + ic('x', 20) + '</button><span class="ttl">New shoot</span><span style="width:44px"></span></div>' +
      (bo.length ? '<p class="sec" style="margin-top:12px">Planned on the board</p><div class="group">' + bo.map(function (g, i) {
        var on = f.board && f.board === g.keys.join(',');
        return '<button class="row press" data-act="board-fill" data-i="' + i + '" style="min-height:62px"><div class="grow"><p class="clamp1" style="font-weight:' + (on ? 600 : 400) + '">' + esc(g.client) + ' <span class="muted" style="font-weight:400">\u00b7 ' + boardWhen(g.day) + '</span></p><p class="sub clamp1">' + esc(namesList(g.people)) + '</p></div>' +
          (on ? '<span style="color:var(--pack)">' + ic('check', 22, 2.6) + '</span>' : '') + '</button>';
      }).join('') + '</div>' : '') +
      '<div class="group" style="margin-top:14px"><label class="form-row" for="nm"><span class="muted" style="width:90px">Client</span><input id="nm" value="' + esc(f.name) + '" placeholder="Type a client" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done"></label>' +
      '<label class="form-row" for="dt"><span class="muted" style="flex:1">Shoot date</span><input id="dt" type="date" value="' + esc(f.shootDate) + '" style="flex:none;width:auto"></label></div>' +
      '<div id="sugg" class="sugg" role="listbox" aria-label="Client suggestions">' + suggHtml(f.name) + '</div>' +
      '<p class="muted small" style="margin:8px 4px 0">No return date needed. It is recorded when the gear is checked back.</p>' +
      '<p class="sec">Who is going</p><div style="display:flex;flex-wrap:wrap;gap:8px">' + people.map(function (p) {
        var on = f.team.indexOf(p.email) > -1;
        return '<button class="pill press' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="team" data-email="' + esc(p.email) + '">' + (on ? ic('check', 16, 2.4) : '') + esc(first(p.name)) + '</button>';
      }).join('') + '</div>';
    var picked = basedList(f.basedOn), kitsAll = (S.model.kits || []).filter(function (k) { return k.items.length; });
    var tick = '<span style="color:var(--pack)">' + ic('check', 22, 2.6) + '</span>';
    h += '<p class="sec">Start with</p><div class="group">' +
      '<button class="row press" data-act="kit" data-sid=""><span style="flex:1;font-weight:' + (!picked.length ? 600 : 400) + '">Start empty</span>' + (!picked.length ? tick : '') + '</button></div>';
    if (kitsAll.length) {
      h += '<p class="sec">Kits <span class="muted" style="font-weight:400">· pick one or more</span></p><div class="group">' + kitsAll.map(function (k) {
        var on = picked.indexOf('kit:' + k.id) > -1;
        return '<button class="row press" data-act="kit" data-sid="kit:' + esc(k.id) + '" style="min-height:62px"><div class="grow"><p class="clamp1" style="font-weight:' + (on ? 600 : 400) + '">' + esc(k.name) + '</p><p class="sub">' + plural(k.items.length, 'item') + '</p></div>' + (on ? tick : '') + '</button>';
      }).join('') + '</div>';
    }
    if (kits.length) {
      h += '<p class="sec">Past shoots</p><div class="group">' + kits.map(function (s) {
        var on = picked.indexOf(s.id) > -1;
        return '<button class="row press" data-act="kit" data-sid="' + esc(s.id) + '" style="min-height:62px"><div class="grow"><p style="font-weight:' + (on ? 600 : 400) + '">' + esc(s.name) + '</p><p class="sub">' + fmtDate(s.shootDate) + ' · ' + plural(Object.keys(s.packed).length, 'item') + '</p></div>' + (on ? tick : '') + '</button>';
      }).join('') + '</div>';
    }
    h += '<p class="err" data-err>' + esc(f.err || '') + '</p></div><div class="fade-bottom"></div><div class="bottom-action"><button class="cta press" data-act="create">' + ic('scan', 22, 2.2) + 'Start Packing</button></div>';
    return h;
  }
  /* client suggestions: names come from the Photo Video Board client list */
  function fold(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }
  function clients() { return (S.model && S.model.clients) || []; }
  function clientMatches(q) {
    q = fold(q); if (!q) return [];
    var starts = [], words = [], within = [];
    clients().forEach(function (c) {
      var f = fold(c);
      if (f === q) return;
      if (f.indexOf(q) === 0) starts.push(c);
      else if ((' ' + f).indexOf(' ' + q) > -1) words.push(c);
      else if (q.length > 1 && f.indexOf(q) > -1) within.push(c);
    });
    return starts.concat(words, within).slice(0, 6);
  }
  function suggHtml(q) {
    return clientMatches(q).map(function (c) {
      return '<button class="pill press" role="option" data-act="client-pick" data-name="' + esc(c) + '">' + esc(c) + '</button>';
    }).join('');
  }
  function listedSpelling(name) {
    var f = fold(name), hit = clients().filter(function (c) { return fold(c) === f; })[0];
    if (hit) return hit;
    // a half typed name that fits only one client ("Thre" for Three Bros) becomes that client
    var starts = f.length >= 3 ? clients().filter(function (c) { return fold(c).indexOf(f) === 0; }) : [];
    return starts.length === 1 ? starts[0] : name;
  }
  function openNew(basedOn) {
    var kit = basedOn ? sess(S.model, basedOn) : null;
    S.form = { name: '', shootDate: todayIso(), team: [S.me.email], basedOn: basedOn || '', err: '' };
    if (kit) S.form.team = kit.team.slice();
    if (S.form.team.indexOf(S.me.email) === -1) S.form.team.unshift(S.me.email);
    go('new');
  }
  function createSession() {
    var f = S.form;
    f.name = listedSpelling(($('#nm').value || '').trim()); f.shootDate = $('#dt').value || todayIso();
    if (!f.name) { f.err = 'Type the client name.'; $('[data-err]').textContent = f.err; $('#nm').focus(); return; }
    var id = 'S' + todayIso().slice(2).replace(/-/g, '') + '-' + uid().slice(-4).toUpperCase();
    var bg = ((S.model && S.model.board) || []).filter(function (g) { return g.keys.join(',') === f.board; })[0];
    var bk = f.board && bg && fold(f.name) === fold(bg.client) ? f.board : '';
    enqueue({ type: 'createSession', body: { id: id, name: f.name, shootDate: f.shootDate, team: f.team, basedOn: f.basedOn, board: bk } });
    S.packTab = f.basedOn ? 'topack' : 'scanned';
    S.stack = [];
    go('pack', { sid: id }, true);
  }

  /* ---------- session detail */
  function renderSession() {
    var s = currentSession();
    if (!s) return '<div class="view"><div class="topbar"><button class="circ glass press" data-act="back" aria-label="Back">' + ic('back', 20) + '</button></div><div class="empty"><b>Shoot not found</b>It may have been deleted.</div></div>';
    var c = counts(s), out = Object.keys(s.packed).filter(function (k) { return !s.back[k]; });
    var chipx = s.overdue ? chip('Overdue · ' + plural(daysSince(s.packedAt || s.created), 'day'), 'red') : s.phase === 'Closed' ? chip('Closed', 'grey') : s.phase === 'Checking' ? chip('Checking back', 'v') : s.phase === 'Packing' ? chip('Packing', 'y') : chip('Out · ' + plural(c.packed, 'item'), 'y');
    var h = '<div class="view"><div class="topbar"><button class="circ glass press" data-act="back" aria-label="Back">' + ic('back', 20) + '</button><span data-sync>' + syncChip() + '</span>' +
      '<button class="circ glass press" data-act="menu" aria-label="More options">' + ic('more', 20) + '</button></div>' +
      '<div style="padding:8px 4px 0">' + chipx + '<h1 class="title" style="font-size:24px;margin-top:10px">' + esc(s.name) + '</h1>' +
      '<p class="muted" style="margin:4px 0 0">' + plural(out.length, 'item') + ' out with ' + esc(s.team.map(function (e) { return first(nameOf(e)); }).join(' and ').replace(/ and (?=.* and )/g, ', ')) + '</p></div>' +
      '<div class="group" style="margin-top:18px"><div class="row"><span class="muted" style="flex:1">Shoot</span><span>' + fmtDate(s.shootDate) + '</span></div>' +
      (s.packedAt ? '<div class="row"><span class="muted" style="flex:1">Out for</span><span' + (s.overdue ? ' style="color:var(--red)"' : '') + '>' + (daysSince(s.packedAt) ? plural(daysSince(s.packedAt), 'day') : 'Since ' + fmtTime(s.packedAt) + ' today') + (s.overdue ? ' · reminder sent' : '') + '</span></div>' : '') +
      '<div class="row"><span class="muted" style="flex:1">Packed by</span><span>' + esc(nameOf(s.packedBy)) + '</span></div></div>';
    groupByCat(Object.keys(s.packed)).forEach(function (g) {
      h += '<p class="sec">' + esc(CAT_PLURAL[g.cat] || g.cat) + ' · ' + g.codes.length + '</p><div class="group">' + g.codes.map(function (k) {
        var it = item(S.model, k) || {};
        return '<div class="row"><span class="id">' + esc(k) + '</span><span style="flex:1;min-width:0">' + esc(it.name) + '</span>' + (s.typed && s.typed[k] ? chip('Typed', 'y') : '') + (s.back[k] ? chip('Back', 'grey') : '') + '</div>';
      }).join('') + '</div>';
    });
    if (!c.packed) h += '<div class="empty"><b>No items yet</b>Scan gear to add it to this shoot.</div>';
    h += '</div><div class="fade-bottom"></div>';
    if (s.phase !== 'Closed') {
      h += '<div class="bottom-action">' + (s.phase !== 'Checking' ? '<button class="circ glass press" data-act="edit-items" aria-label="Add or remove items" style="width:56px;height:56px;border-radius:28px">' + ic('edit', 22) + '</button>' : '') +
        (s.phase === 'Packing' ? '<button class="cta press" data-act="edit-items" style="flex:1">Continue Packing</button>' :
          '<button class="cta press" data-act="check" style="flex:1;background:var(--ret);box-shadow:inset 0 1px 0 rgba(255,255,255,.5),0 10px 28px rgba(var(--ret-rgb),.2)">' + ic('ret', 22, 2.2) + (s.phase === 'Checking' ? 'Continue Checking' : 'Check Gear Back') + '</button>') + '</div>';
    }
    return h;
  }

  /* ---------- all back */
  function renderAllBack() {
    var s = currentSession(); if (!s) return '';
    var c = counts(s);
    return '<div class="view glow" style="display:flex;flex-direction:column;align-items:center;text-align:center">' +
      '<div style="margin-top:18vh"><span style="width:96px;height:96px;border-radius:48px;background:var(--green);color:var(--bg);display:flex;align-items:center;justify-content:center;margin:0 auto">' + ic('check', 52, 3) + '</span>' +
      '<h1 class="title" style="margin-top:26px">All ' + c.packed + ' back</h1><p class="muted" style="font-size:15px;margin-top:8px">Nothing missing.' + (c.damaged ? ' ' + plural(c.damaged, 'item') + ' marked damaged.' : ' Nothing damaged.') + '<br>Good shoot, go rest.</p>' + (Object.keys(s.typed || {}).length ? '<p class="small" style="margin-top:14px;color:var(--pack)">' + plural(Object.keys(s.typed).length, 'item') + ' typed in by hand. The report lists them.</p>' : '') + '</div></div>' +
      '<div class="bottom-action" style="flex-direction:column"><p class="muted small" style="text-align:center;margin:0">Report goes to Chamath' + (S.model.testMode ? '' : ', with the team on CC') + '</p>' +
      '<button class="cta press" data-act="close-session" data-confirm="The shoot closes and the report is sent.">Close Shoot</button></div>';
  }

  /* ---------- scanner (packing and checking back) */
  var mountedScanner = '';
  function renderScanner() {
    var audit = S.view === 'audit';
    var s = audit ? activeCheck() : currentSession();
    if (!s) { S.view = 'home'; S.tab = audit ? 'check' : 'home'; S.sheet = null; render(); if (audit) toast({ title: 'This check is finished', sub: 'The report went to the admin team', kind: 'grey' }); return; }
    var key = S.view + ':' + s.id;
    var pack = S.view === 'pack';
    if (mountedScanner !== key || !$('.scanner')) {
      var camH = pack ? 'min(52vh, 460px)' : 'min(38vh, 320px)';
      app.innerHTML = '<div class="scanner glow">' +
        '<div class="cam" style="height:calc(' + camH + ' + var(--sat));' + (pack ? '' : 'margin:0;') + '"><video playsinline muted autoplay></video><div class="shade"></div>' +
        '<div class="frame" style="width:' + (pack ? 180 : 120) + 'px;height:' + (pack ? 180 : 120) + 'px;margin-top:calc(var(--sat) / 2 + ' + (pack ? 20 : 12) + 'px)"><i></i><i></i><i></i><i></i></div>' +
        '<div class="cam-msg" data-cammsg hidden></div>' +
        '<div class="cam-overlay" style="top:calc(var(--sat) + 8px)"><button class="circ glass press" data-act="leave" aria-label="Leave. Progress is saved">' + ic('x', 20) + '</button>' +
        '<div class="mode glass"><span class="k">' + (pack ? 'PACKING' : audit ? 'EQUIPMENT CHECK' : 'CHECKING BACK') + '</span><span class="n">' + esc(audit ? (s.date === todayIso() ? 'Today' : dayName(s.date)) : s.name) + '</span></div>' +
        '<button class="circ glass press" data-act="torch" aria-label="Flashlight" data-torch hidden>' + ic('flash', 20) + '</button><span class="circ" data-torch-gap></span></div>' +
        '<div class="cam-overlay" style="top:calc(var(--sat) + 64px);justify-content:center"><span class="live glass" data-live><i></i>Starting camera</span></div>' +
        '<div class="cam-overlay" style="top:calc(50% + var(--sat) / 2 - ' + (pack ? 2 : 0) + 'px)"><button class="zoom-btn glass press" data-act="zoom" aria-label="Zoom in for small stickers">2x</button>' +
        '</div></div>' +
        '<div class="panel"><div class="grab"></div><div class="scroll" data-panel></div></div>' +
        '<div class="scan-foot"><button class="type-link press" data-act="type-open">Can\u2019t Scan? Type It</button><button class="foot-btn press" data-act="' + (pack ? 'done-packing' : audit ? 'audit-finish' : 'finish') + '">' + (pack ? 'Done Packing' : 'Finish') + ic('chev', 16, 2.4) + '</button></div>' +
        '<div class="cam-flash" data-camflash></div></div>';
      mountedScanner = key;
      startCamera();
    }
    renderScanPanel();
  }

  function renderScanPanel() {
    var el = $('[data-panel]'); if (!el) return;
    var zb = $('[data-act="zoom"]'); if (zb) zb.classList.toggle('on', S.zoom > 1);
    if (S.view === 'audit') { el.innerHTML = auditPanel(); return; }
    var s = currentSession(); if (!s) return;
    var h;
    if (S.view === 'pack') {
      var codes = Object.keys(s.packed), kit = kitCodes(s), todo = sortCodes(kit.filter(function (k) { return !s.packed[k]; }));
      var tab = S.packTab === 'topack' && kit.length ? 'topack' : 'scanned';
      h = '<div style="display:flex;align-items:center;gap:8px;padding:0 4px"><p style="margin:0;flex:1"><span class="big" style="font-size:22px">' + codes.length + '</span> <span class="muted" style="font-weight:500">scanned</span></p><span data-sync>' + syncChip() + '</span></div>';
      var doneOthers = (s.packDone || []).filter(function (e) { return e !== S.me.email; });
      if (doneOthers.length && s.phase === 'Packing') h += '<p class="small" style="margin:8px 4px 0;color:var(--pack)">' + esc(namesList(doneOthers)) + (doneOthers.length === 1 ? ' is' : ' are') + ' done. Tap Done Packing when you finish.</p>';
      else if (s.phase === 'Out') h += '<p class="small" style="margin:8px 4px 0;color:var(--pack)">This shoot is already out. Anything you add now goes in a follow up email when you tap Done packing.</p>';
      if (kit.length) h += '<div class="seg" style="margin:12px 0 4px"><button class="' + (tab === 'topack' ? 'on' : '') + '" data-act="ptab" data-t="topack">To pack ' + todo.length + '</button><button class="' + (tab === 'scanned' ? 'on' : '') + '" data-act="ptab" data-t="scanned">Scanned ' + codes.length + '</button></div>';
      if (tab === 'topack') {
        h += todo.length ? '<div>' + todo.map(function (k) { var it = item(S.model, k) || {}; return '<div class="row" style="padding:0 4px"><span class="id">' + esc(k) + '</span><span style="flex:1;min-width:0">' + esc(it.name) + '</span><span class="muted small">' + esc(it.cat || '') + '</span></div>'; }).join('') + '</div>'
          : '<div class="empty" style="padding:28px 12px"><b>Kit complete</b>Everything from the past shoot is scanned.</div>';
      } else {
        var recent = codes.slice().sort(function (a, b) { return (s.packed[b].at || '').localeCompare(s.packed[a].at || ''); });
        h += recent.length ? '<div style="margin:4px -16px 0">' + recent.map(function (k) {
          var it = item(S.model, k) || {};
          return '<div class="swipe" data-swipe="' + esc(k) + '"><button class="under" data-act="remove" data-code="' + esc(k) + '">' + ic('trash', 20) + 'Remove</button>' +
            '<div class="over"><div class="row" style="padding:0 20px;min-height:60px"><span class="id">' + esc(k) + '</span><div class="grow"><p>' + esc(it.name) + '</p><p class="sub">' + (s.typed && s.typed[k] ? '<span style="color:var(--pack)">Typed</span> by ' : 'by ') + esc(whoShort(s.packed[k].by)) + ' · ' + ago(s.packed[k].at) + '</p></div></div></div></div>';
        }).join('') + '</div><p class="muted small" style="text-align:center;margin:12px 0 0">Swipe left or hold an item to remove it</p>'
          : '<div class="empty" style="padding:28px 12px"><b>Point the camera at a sticker</b>Check the name that pops up, then tap Add. The camera stays on.</div>';
      }
    } else {
      var c = counts(s), missing = sortCodes(Object.keys(s.packed).filter(function (k) { return !s.back[k]; }));
      var pct = c.packed ? Math.round(c.back / c.packed * 100) : 0;
      h = '<div style="display:flex;align-items:baseline;justify-content:space-between;padding:0 4px;gap:8px"><p style="margin:0"><span class="big">' + c.back + '</span> <span class="muted" style="font-size:15px;font-weight:500">of ' + c.packed + ' back</span></p>' +
        '<span data-sync>' + syncChip() + '</span>' + (c.missing ? '<span style="font-weight:600;color:var(--red)">' + c.missing + ' missing</span>' : '<span style="font-weight:600;color:var(--green)">All back</span>') + '</div>' +
        '<div class="bar" style="height:8px;margin:10px 4px 0"><i style="width:' + pct + '%"></i></div>';
      if (missing.length) {
        h += '<p class="sec" style="color:var(--red);margin-top:18px">Still missing · ' + missing.length + '</p><div class="group" style="background:var(--card2)">' + missing.map(function (k) {
          var it = item(S.model, k) || {};
          return '<div class="row" style="min-height:66px"><span class="dot"></span><div class="grow"><p style="font-size:16px;font-weight:500">' + esc(it.name) + '</p><p class="sub">' + esc(k) + ' · packed by ' + esc(whoShort(s.packed[k].by)) + '</p></div></div>';
        }).join('') + '</div>';
      }
      var backList = sortCodes(Object.keys(s.back)), extra = Object.keys(s.extra);
      h += '<div class="group" style="margin-top:12px;background:var(--card2)"><button class="row press" data-act="show-back"><span style="flex:1">Back</span><span class="muted">' + backList.length + '</span>' + ic('chev', 16) + '</button>' +
        (extra.length ? '<button class="row press" data-act="show-extra"><div class="grow"><p>Extra items</p><p class="sub">Came back but were not packed for this shoot</p></div><span class="muted">' + extra.length + '</span>' + ic('chev', 16) + '</button>' : '') + '</div>';
    }
    el.innerHTML = h;
    var fc = $('[data-foot-count]');
    if (fc && false) { var cc = counts(s); fc.textContent = S.view === 'pack' ? plural(cc.packed, 'item') + ' packed' : cc.back + ' of ' + cc.packed + ' back'; }
    bindSwipes();
  }

  function auditPanel() {
    var c = activeCheck(); if (!c) return '';
    var a = auditCounts(S.model, c), pct = a.total ? Math.round((a.seen + a.onShoot.length) / a.total * 100) : 0;
    var h = '<div style="display:flex;align-items:baseline;justify-content:space-between;padding:0 4px;gap:8px"><p style="margin:0"><span class="big">' + a.seen + '</span> <span class="muted" style="font-size:15px;font-weight:500">checked</span></p>' +
      '<span data-sync>' + syncChip() + '</span>' + (a.todo.length ? '<span style="font-weight:600;color:var(--text)">' + a.todo.length + ' to go</span>' : '<span style="font-weight:600;color:var(--green)">All done</span>') + '</div>' +
      '<div class="bar" style="height:8px;margin:10px 4px 0"><i style="width:' + pct + '%"></i></div>' +
      (a.auto ? '<p class="muted small" style="margin:8px 4px 0">' + plural(a.auto, 'item') + ' not moved since the last check, counted already</p>' : c.full ? '<p class="muted small" style="margin:8px 4px 0">First check of the month: scan everything</p>' : '') +
      (a.onShoot.length ? '<p class="muted small" style="margin:' + (a.auto || c.full ? 2 : 8) + 'px 4px 0">' + plural(a.onShoot.length, 'item') + ' out on shoots, counted already</p>' : '');
    if (a.todo.length) {
      h += groupByCat(a.todo).map(function (g) {
        return '<p class="sec" style="margin-top:18px">' + esc(CAT_PLURAL[g.cat] || g.cat) + ' \u00b7 ' + g.codes.length + '</p><div class="group" style="background:var(--card2)">' + g.codes.map(function (k) {
          var it = item(S.model, k) || {};
          return '<div class="row"><span class="id">' + esc(k) + '</span><span style="flex:1;min-width:0">' + esc(it.name) + '</span>' +
            (it.status === 'Missing' ? chip('Missing', 'red') : it.cond === 'Out of service' ? chip('Out of service', 'grey') : '') + '</div>';
        }).join('') + '</div>';
      }).join('');
    } else {
      h += '<div class="empty" style="padding:24px 12px 8px"><b>Everything is accounted for</b>Tap Finish to send the report.</div>';
    }
    h += '<div class="group" style="margin-top:14px;background:var(--card2)"><button class="row press" data-act="audit-list" data-l="seen"><span style="flex:1">Checked</span><span class="muted">' + a.seen + '</span>' + ic('chev', 16) + '</button>' +
      (a.problems ? '<button class="row press" data-act="audit-list" data-l="problems"><span style="flex:1;color:var(--red)">Problems</span><span class="muted">' + a.problems + '</span>' + ic('chev', 16) + '</button>' : '') +
      (a.onShoot.length ? '<button class="row press" data-act="audit-list" data-l="shoot"><span style="flex:1">On shoots</span><span class="muted">' + a.onShoot.length + '</span>' + ic('chev', 16) + '</button>' : '') + '</div>';
    return h;
  }

  function bindSwipes() {
    document.querySelectorAll('[data-swipe]').forEach(function (row) {
      var over = $('.over', row), sx = 0, sy = 0, dx = 0, open = false, holdT = null, dragging = false;
      over.addEventListener('pointerdown', function (e) {
        sx = e.clientX; sy = e.clientY; dx = 0; dragging = false;
        holdT = setTimeout(function () { if (!dragging) askRemove(row.dataset.swipe); }, 600);
      });
      over.addEventListener('pointermove', function (e) {
        if (!sx) return;
        var mx = e.clientX - sx, my = e.clientY - sy;
        if (!dragging && Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my)) { dragging = true; clearTimeout(holdT); try { over.setPointerCapture(e.pointerId); } catch (er) { } }
        if (Math.abs(my) > 10 && !dragging) clearTimeout(holdT);
        if (dragging) { dx = Math.min(0, Math.max(-120, mx + (open ? -96 : 0))); over.style.transition = 'none'; over.style.transform = 'translateX(' + dx + 'px)'; }
      });
      function end() {
        clearTimeout(holdT);
        if (dragging) { open = dx < -48; over.style.transition = ''; over.style.transform = open ? 'translateX(-96px)' : ''; }
        sx = 0; dragging = false;
      }
      over.addEventListener('pointerup', end); over.addEventListener('pointercancel', end);
    });
  }
  document.addEventListener('contextmenu', function (e) { if (e.target.closest('.swipe, .panel, .row, .card')) e.preventDefault(); });
  function askRemove(code) {
    var it = item(S.model, code) || {};
    vib(20);
    S.sheet = { type: 'remove', code: code, label: code + ' ' + (it.name || '') }; renderSheet();
  }

  /* ------------------------------------------------------------ camera */
  var Cam = { recent: {}, stream: null, track: null, worker: null, detector: null, timer: null, busy: false, n: 0, seen: {}, caps: {}, hwZoom: false, wake: null, canvas: null, ctx: null, jobs: {} };

  function camMsg(html) {
    var el = $('[data-cammsg]'); if (!el) return;
    if (!html) { el.hidden = true; return; }
    el.innerHTML = html; el.hidden = false;
  }
  function setLive(text, on) {
    var el = $('[data-live]'); if (!el) return;
    el.classList.toggle('off', !on); el.innerHTML = '<i></i>' + esc(text);
  }
  var hintShown = false;
  function hideHint() { if (hintShown) { hintShown = false; setLive('Camera on · keep scanning', true); } }

  function startCamera() {
    var video = $('.cam video'); if (!video) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camMsg('<span class="circ" style="background:var(--fill)">' + ic('camoff', 22) + '</span><b>This browser cannot use the camera</b><span class="muted small">Open the app in Safari on iPhone or Chrome on Android.</span>');
      setLive('Camera off', false); return;
    }
    stopStream();
    var base = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    var preferId = store.get('camId', '');
    var constraints = { audio: false, video: Object.assign(preferId ? { deviceId: { exact: preferId } } : { facingMode: { ideal: 'environment' } }, base) };
    navigator.mediaDevices.getUserMedia(constraints).catch(function (err) {
      if (preferId) { store.del('camId'); return navigator.mediaDevices.getUserMedia({ audio: false, video: Object.assign({ facingMode: { ideal: 'environment' } }, base) }); }
      throw err;
    }).then(function (stream) {
      return pickBestBackCamera(stream, base);
    }).then(function (stream) {
      if (!$('.cam video')) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      video = $('.cam video');
      Cam.stream = stream; Cam.track = stream.getVideoTracks()[0];
      video.srcObject = stream; video.muted = true; video.setAttribute('playsinline', '');
      var p = video.play(); if (p && p.catch) p.catch(function () { });
      Cam.caps = (Cam.track.getCapabilities && Cam.track.getCapabilities()) || {};
      if (Cam.caps.focusMode && Cam.caps.focusMode.indexOf('continuous') > -1) Cam.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () { });
      Cam.hwZoom = !!(Cam.caps.zoom && Cam.caps.zoom.max >= 1.5);
      var tb = $('[data-torch]'); if (tb) tb.hidden = !Cam.caps.torch; var tg = $('[data-torch-gap]'); if (tg) tg.hidden = !!Cam.caps.torch;
      applyZoom();
      camMsg(''); setLive('Camera on · keep scanning', true);
      S.lastScanAt = Date.now();
      setupDecoders().then(loop);
      keepAwake();
    }).catch(function (err) {
      var denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      camMsg('<span class="circ" style="background:var(--fill)">' + ic('camoff', 22) + '</span><b>' + (denied ? 'Camera is off for this app' : 'Camera did not start') + '</b>' +
        '<span class="muted small" style="max-width:300px">' + (denied ? 'iPhone: Settings, Safari, Camera, Allow. Android: tap the lock next to the address, then allow Camera.' : 'Close other apps using the camera, then try again.') + '</span>' +
        '<button class="pill solid press" data-act="retry-cam">Try Camera Again</button>');
      setLive('Camera off', false);
    });
  }

  // iPhones with several back lenses expose a combined camera that switches to macro for close ups. Prefer it.
  function pickBestBackCamera(stream, base) {
    if (store.get('camId', '') || !navigator.mediaDevices.enumerateDevices) return Promise.resolve(stream);
    return navigator.mediaDevices.enumerateDevices().then(function (devs) {
      var cams = devs.filter(function (d) { return d.kind === 'videoinput'; });
      var best = cams.filter(function (d) { return /triple camera|dual wide camera|dual camera/i.test(d.label); })[0];
      var cur = stream.getVideoTracks()[0].getSettings().deviceId;
      if (!best || best.deviceId === cur) return stream;
      stream.getTracks().forEach(function (t) { t.stop(); });
      store.set('camId', best.deviceId);
      return navigator.mediaDevices.getUserMedia({ audio: false, video: Object.assign({ deviceId: { exact: best.deviceId } }, base) });
    }).catch(function () { return stream; });
  }

  function setupDecoders() {
    if (Cam.detector || Cam.worker) return Promise.resolve();
    var p = Promise.resolve();
    if ('BarcodeDetector' in window) {
      p = window.BarcodeDetector.getSupportedFormats().then(function (f) {
        if (f.indexOf('qr_code') > -1) Cam.detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      }).catch(function () { });
    }
    return p.then(function () {
      if (!Cam.detector) {
        Cam.worker = new Worker('scan-worker.js');
        Cam.worker.onmessage = function (e) {
          var j = Cam.jobs[e.data.id]; delete Cam.jobs[e.data.id];
          Cam.busy = false;
          if (e.data.code) gotCode(e.data.code);
        };
      }
      Cam.canvas = document.createElement('canvas');
      Cam.ctx = Cam.canvas.getContext('2d', { willReadFrequently: true });
    });
  }

  function crop(video, frac, maxSide) {
    var vw = video.videoWidth, vh = video.videoHeight; if (!vw || !vh) return null;
    var side = Math.min(vw, vh) * frac, sx = (vw - side) / 2, sy = (vh - side) / 2;
    var out = Math.round(Math.min(side, maxSide));
    if (Cam.canvas.width !== out) { Cam.canvas.width = out; Cam.canvas.height = out; }
    Cam.ctx.drawImage(video, sx, sy, side, side, 0, 0, out, out);
    return out;
  }

  function loop() {
    clearTimeout(Cam.timer);
    var video = $('.cam video');
    if (!video || !Cam.stream) return;
    Cam.timer = setTimeout(loop, Cam.detector ? 110 : 90);
    if (Cam.busy || video.readyState < 2 || document.hidden || S.sheet) return;
    Cam.n++;
    var digital = S.zoom > 1 && !Cam.hwZoom;
    // alternate between a wide look and a tight centre crop so tiny stickers on memory cards still read
    var plan = digital ? [[0.5, 720], [0.3, 720]] : [[0.85, 720], [0.45, 720], [0.28, 600]];
    var step = plan[Cam.n % plan.length];
    try {
      if (Cam.detector) {
        Cam.busy = true;
        var src = (Cam.n % 2 === 0 && !digital) ? video : (crop(video, step[0], 900), Cam.canvas);
        Cam.detector.detect(src).then(function (codes) {
          Cam.busy = false;
          if (codes && codes.length) gotCode(codes[0].rawValue);
        }).catch(function () { Cam.busy = false; });
      } else if (Cam.worker) {
        var out = crop(video, step[0], step[1]); if (!out) return;
        var img = Cam.ctx.getImageData(0, 0, out, out);
        var id = Cam.n; Cam.jobs[id] = 1; Cam.busy = true;
        Cam.worker.postMessage({ id: id, w: out, h: out, data: img.data.buffer }, [img.data.buffer]);
        setTimeout(function () { if (Cam.jobs[id]) { delete Cam.jobs[id]; Cam.busy = false; } }, 1500);
      }
    } catch (e) { Cam.busy = false; }
    if (!hintShown && Date.now() - S.lastScanAt > 9000) {
      hintShown = true; setLive('Can’t read it? Hold 15 cm away or tap 2x', false);
      setTimeout(function () { if (hintShown) { S.lastScanAt = Date.now(); hideHint(); } }, 6000);
    }
  }

  function gotCode(raw) {
    var code = codeFromQr(raw), now = Date.now();
    if (!code) return;
    if (Cam.seen[code] && now - Cam.seen[code] < 2500) { Cam.seen[code] = now; return; }
    Cam.seen[code] = now;
    onScan(code);
  }
  function flashCam() {
    var f = $('[data-camflash]'); if (!f) return;
    f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  }
  function flashFrame() {
    var f = $('.cam .frame'); if (!f) return;
    f.classList.add('hit'); setTimeout(function () { f.classList.remove('hit'); }, 350);
  }

  function applyZoom() {
    var video = $('.cam video'); if (!video) return;
    if (Cam.hwZoom && Cam.track) {
      var z = S.zoom > 1 ? Math.min(Cam.caps.zoom.max, 2) : Math.max(Cam.caps.zoom.min || 1, 1);
      Cam.track.applyConstraints({ advanced: [{ zoom: z }] }).catch(function () { });
      video.classList.remove('digital');
    } else {
      video.classList.toggle('digital', S.zoom > 1);
    }
    var cam = $('.cam'); if (cam) cam.classList.toggle('zoom', S.zoom > 1);
  }
  function toggleTorch() {
    if (!Cam.track || !Cam.caps.torch) return;
    S.torch = !S.torch;
    Cam.track.applyConstraints({ advanced: [{ torch: S.torch }] }).catch(function () { });
    var b = $('[data-torch]'); if (b) b.style.color = S.torch ? 'var(--accent)' : '';
  }
  function keepAwake() {
    try {
      if ('wakeLock' in navigator && !Cam.wake) navigator.wakeLock.request('screen').then(function (w) { Cam.wake = w; w.addEventListener('release', function () { Cam.wake = null; }); }).catch(function () { });
    } catch (e) { }
  }
  function stopStream() {
    clearTimeout(Cam.timer);
    if (Cam.stream) Cam.stream.getTracks().forEach(function (t) { t.stop(); });
    Cam.stream = null; Cam.track = null; Cam.busy = false; S.torch = false;
  }
  function stopCamera() {
    if (!mountedScanner) return;
    mountedScanner = '';
    stopStream();
    if (Cam.wake) { try { Cam.wake.release(); } catch (e) { } Cam.wake = null; }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (mountedScanner) stopStream(); }
    else {
      if (mountedScanner && $('.cam video')) startCamera();
      if (S.token) { flush(); refresh(); }
    }
  });

  /* ------------------------------------------------------------ sheets */
  function sheetHead(title, closeAct) {
    return '<div class="sheet-head"><button class="circ press" style="background:rgba(255,255,255,.08)" data-act="' + (closeAct || 'close-sheet') + '" aria-label="Close">' + ic('x', 20) + '</button><span class="ttl">' + esc(title || '') + '</span><span style="width:44px"></span></div>';
  }
  function renderSheet() {
    var root = $('#sheet');
    var sh = S.sheet;
    if (!sh) { root.innerHTML = ''; return; }
    var s = currentSession(), h = '';
    if (sh.type === 'confirm') {
      var ci = item(S.model, sh.code) || {};
      var pk = sh.mode === 'pack', au = sh.mode === 'audit';
      var lead = au ? (sh.result === 'found' ? 'Found, it was missing' : sh.result === 'onshoot' ? 'Packed for ' + (sh.otherName || 'a shoot') : sh.result === 'backin' ? 'Marked out on ' + (sh.otherName || 'a shoot') + '. Checks it back in' : 'Not checked yet') :
        pk ? (sh.result === 'found' ? 'Found, it was missing' : 'Found') : (sh.result === 'back' ? 'Packed for this shoot' : (sh.otherName ? 'Extra, from ' + sh.otherName : 'Extra, not packed for this shoot'));
      root.innerHTML = '<div class="confirm glass" role="dialog" aria-label="Confirm scanned item">' +
        '<div style="display:flex;align-items:center;gap:12px"><span class="cf-id">' + esc(sh.code) + '</span><div style="flex:1;min-width:0"><p class="cf-name">' + esc(ci.name || '') + '</p>' +
        '<p class="muted small" style="margin:2px 0 0">' + esc((CAT_PLURAL[ci.cat] ? ci.cat : (ci.cat || '')) + ' · ' + lead) + '</p>' +
        (ci.contents ? '<p class="small" style="margin:6px 0 0;color:var(--text)"><span class="muted">Inside: </span>' + esc(ci.contents) + '</p>' : '') + '</div>' +
        '<button class="circ press" style="background:rgba(255,255,255,.08)" data-act="confirm-skip" aria-label="Skip this item">' + ic('x', 18) + '</button></div>' +
        '<div style="display:flex;gap:10px;margin-top:14px">' +
        (au ? '<button class="btn2 press" style="flex:0 0 38%;color:var(--red)" data-act="confirm-damaged">Problem</button><button class="cta press" style="flex:1" data-act="confirm-add">' + ic('check', 20, 2.6) + 'Checked</button>' :
          pk ? '<button class="cta press" data-act="confirm-add">' + ic('plus', 20, 2.4) + 'Add to This Shoot</button>'
          : '<button class="btn2 press" style="flex:0 0 38%;color:var(--red)" data-act="confirm-damaged">Damaged</button><button class="cta press" style="flex:1" data-act="confirm-add">' + ic('check', 20, 2.6) + (sh.result === 'back' ? 'Back In' : 'Mark as Extra') + '</button>') +
        '</div></div>';
      return;
    }
    if (sh.type === 'typein') {
      var pk2 = S.view === 'pack', au2 = S.view === 'audit';
      var tit = sh.code ? item(S.model, sh.code) : null;
      h = sheetHead('Type the item ID') +
        '<p class="muted small" style="margin:8px 4px 0">Only when the sticker is lost or won\u2019t scan. It shows as typed in the report' + (pk2 ? '' : ', so the team can see it was not scanned') + '.</p>' +
        '<label class="sr" for="tid">Item ID</label><div class="field" style="margin-top:14px;background:rgba(255,255,255,.08)"><input id="tid" placeholder="e.g. 42 or ES042" inputmode="numeric" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" maxlength="8" value="' + esc(sh.code || '') + '" style="text-transform:uppercase;font-weight:700;letter-spacing:.04em"></div>' +
        '<p class="small" data-tmatch style="margin:8px 4px 0;min-height:18px;' + (sh.err ? 'color:var(--red)' : 'color:var(--muted)') + '">' + esc(sh.err || (tit ? tit.name + ' \u00b7 ' + tit.cat : '')) + '</p>' +
        '<p class="sec" style="margin-top:14px">Why are you typing it?</p><div style="display:flex;flex-wrap:wrap;gap:8px">' +
        ['Sticker missing', 'Sticker damaged', 'Sticker won\u2019t scan'].map(function (r) { return '<button class="pill press' + (sh.reason === r ? ' on' : '') + '" data-act="type-reason" data-r="' + esc(r) + '">' + (sh.reason === r ? ic('check', 16, 2.4) : '') + esc(r) + '</button>'; }).join('') + '</div>' +
        '<p class="muted small" style="margin:10px 4px 0">It goes on the Needs sticker list.</p>' +
        (pk2 ? '<button class="cta press" style="margin-top:16px" data-act="type-save">Add to This Shoot</button>' :
          '<div style="display:flex;gap:10px;margin-top:16px"><button class="btn2 press" style="flex:0 0 38%;color:var(--red)" data-act="type-save" data-dmg="1">' + (au2 ? 'Problem' : 'Damaged') + '</button>' +
          '<button class="cta press" style="flex:1" data-act="type-save">' + ic('check', 20, 2.6) + (au2 ? 'Checked' : 'Back In') + '</button></div>');
      root.innerHTML = '<div class="scrim" data-act="close-sheet"></div><div class="sheet glass" role="dialog" aria-modal="true">' + h + '</div>';
      var tin = $('#tid');
      tin.oninput = function () {
        tin.value = tin.value.toUpperCase().replace(/[^0-9A-Z-]/g, '');
        S.sheet.code = tin.value; S.sheet.err = '';
        var x = item(S.model, norm(tin.value)); var mt = $('[data-tmatch]');
        mt.style.color = 'var(--muted)'; mt.textContent = x ? x.name + ' \u00b7 ' + x.cat : (tin.value.length > 2 ? 'No item with this ID yet' : '');
      };
      if (!sh.code) setTimeout(function () { try { tin.focus(); } catch (e) { } }, 250);
      return;
    }
    if (sh.type === 'elsewhere') {
      var o = sh.other || {};
      h = '<div style="text-align:center;padding-top:10px"><span class="badge" style="background:rgba(var(--pack-rgb),.16);color:var(--pack)">' + ic('warn', 28) + '</span>' +
        '<h2 class="h2" style="margin-top:14px">' + esc(sh.label) + ' is out on another shoot</h2>' +
        '<p class="muted" style="margin:8px 0 0">It was packed for <b style="color:var(--text)">' + esc(o.name) + '</b>' + (o.by ? ' by ' + esc(first(o.by)) : '') + (o.since ? ' on ' + fmtDate(o.since) : '') + ' and never checked back.</p></div>' +
        '<button class="cta press" style="margin-top:22px;background:var(--pack)" data-act="move">Move It to This Shoot</button>' +
        '<button class="btn2 press" style="margin-top:10px" data-act="close-sheet">Skip This Item</button>' +
        '<p class="muted small" style="text-align:center;margin:14px 0 0">Moving it marks it back on ' + esc(o.name) + '.</p>';
    } else if (sh.type === 'done') {
      var codes = Object.keys(s.packed), kit = kitCodes(s), skipped = sortCodes(kit.filter(function (k) { return !s.packed[k]; }));
      h = sheetHead('Ready to head out?') +
        '<p style="margin:16px 0 0;text-align:center"><span class="big" style="font-size:30px">' + codes.length + '</span> <span class="muted" style="font-size:15px">' + (codes.length === 1 ? 'item' : 'items') + ' packed</span></p>' +
        '<p class="muted small" style="text-align:center;margin:4px 0 0">' + esc(catSummary(codes)) + '</p>';
      if (skipped.length) {
        h += '<p class="sec">From the past shoot, not packed · ' + skipped.length + '</p><div class="group">' + skipped.slice(0, 8).map(function (k) {
          var it = item(S.model, k) || {}; return '<div class="row"><span class="id">' + esc(k) + '</span><span style="flex:1;min-width:0">' + esc(it.name) + '</span>' + chip('Not packed', 'grey') + '</div>';
        }).join('') + '</div><p class="muted small" style="margin:10px 4px 0">Not needed today? You can leave them.</p>';
      }
      var gw = goesWith(s);
      if (gw.length) h += goesWithHtml(gw.slice(0, 4), false).replace('Scan them if you need them. Nothing is added on its own.', 'Not needed today? You can go without them.');
      var others = s.phase === 'Packing' ? stillPacking(s, S.me.email) : [];
      if (!codes.length) h += '<p class="err">Scan at least one item first.</p>';
      else if (others.length) {
        var on = andList(others.map(function (o) { return whoShort(o.email); }));
        h += '<div class="group" style="margin-top:18px"><div class="row" style="gap:12px"><span class="badge" style="width:36px;height:36px;flex:none;background:rgba(var(--pack-rgb),.16);color:var(--pack)">' + ic('scan', 18, 2.3) + '</span>' +
          '<div class="grow"><p>' + esc(on) + (others.length === 1 ? ' is' : ' are') + ' still packing</p><p class="sub">Last scan ' + esc(ago(new Date(Math.max.apply(null, others.map(function (o) { return o.at; }))).toISOString())) + '</p></div></div></div>' +
          '<button class="cta press" style="margin-top:14px" data-act="confirm-packing" data-confirm="Your part of the packing is marked done.">I\u2019m Done</button>' +
          '<button class="btn2 press" style="margin-top:10px" data-act="confirm-packing" data-force="1" data-confirm="The gear goes out and the team gets the email.">Everyone\u2019s Done</button>' +
          '<p class="muted small" style="text-align:center;margin:12px 0 0">The gear out email goes when the last person taps Done Packing.</p>';
      } else h += '<button class="cta press" style="margin-top:18px" data-act="confirm-packing" data-confirm="The gear goes out and the team gets the email.">Confirm Packing</button>';
      h += '<button class="btn2 press" style="margin-top:10px" data-act="close-sheet">Go Back</button>';
    } else if (sh.type === 'finish') {
      var c = counts(s), missing = sortCodes(Object.keys(s.packed).filter(function (k) { return !s.back[k]; })), dmg = Object.keys(s.damaged);
      h = sheetHead('Finish checking') + '<div style="text-align:center;margin-top:10px"><span class="badge" style="background:rgba(var(--red-rgb),.16);color:var(--red)">' + ic('warn', 28) + '</span>' +
        '<h2 class="h2" style="margin-top:14px">' + plural(c.missing, 'item') + ' still missing</h2><p class="muted" style="margin:6px 0 0">Have one last look around before you leave.</p></div>' +
        '<div class="group" style="margin-top:16px">' + missing.slice(0, 6).map(function (k) { var it = item(S.model, k) || {}; return '<div class="row"><span class="id">' + esc(k) + '</span><span style="flex:1;min-width:0">' + esc(it.name) + '</span>' + chip('Missing', 'red') + '</div>'; }).join('') +
        dmg.slice(0, 3).map(function (k) { var it = item(S.model, k) || {}; return '<div class="row"><span class="id">' + esc(k) + '</span><span style="flex:1;min-width:0">' + esc(it.name) + '</span>' + chip('Damaged', 'red') + '</div>'; }).join('') + '</div>' +
        (Object.keys(s.typed || {}).length ? '<p class="small" style="margin:12px 4px 0;color:var(--pack)">' + plural(Object.keys(s.typed).length, 'item') + ' typed in by hand. The report lists them.</p>' : '') +
        '<button class="cta press" style="margin-top:18px" data-act="save-later">Save for Later</button>' +
        '<button class="btn2 press" style="margin-top:10px" data-act="close-session">Close Shoot</button>' +
        '<button class="btn2 press" style="margin-top:10px" data-act="close-sheet">Go Back</button>' +
        '<p class="muted small" style="text-align:center;margin:12px 0 0">Saving keeps this shoot open. Anyone can carry on checking later, on any phone. Close only when everything is done.</p>';
    } else if (sh.type === 'damaged') {
      var it2 = item(S.model, sh.code) || {};
      h = sheetHead('Mark as damaged') + '<p style="margin:16px 4px 0;font-size:17px;font-weight:600">' + esc(sh.code + ' · ' + (it2.name || '')) + '</p>' +
        '<label for="dn" class="sec" style="display:block;margin-top:14px">What happened? (optional)</label>' +
        '<textarea id="dn" class="note" rows="3" placeholder="Front element scratched">' + esc(sh.note || '') + '</textarea>' +
        '<label class="pill press" style="margin-top:10px">' + ic('photo', 16) + (sh.photo ? 'Photo added' : 'Add a photo') + '<input type="file" accept="image/*" capture="environment" data-photo hidden></label>' +
        (sh.photo ? '<img src="' + sh.photo + '" alt="Damage photo" style="display:block;margin-top:10px;max-height:140px;border-radius:14px">' : '') +
        '<button class="cta red press" style="margin-top:20px" data-act="save-damaged">Mark Damaged</button>';
    } else if (sh.type === 'problem') {
      var pi = item(S.model, sh.code) || {};
      h = sheetHead('What is wrong?') + '<p style="margin:16px 4px 0;font-size:17px;font-weight:600">' + esc(sh.code + ' \u00b7 ' + (pi.name || '')) + '</p>' +
        '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:14px">' + PROBLEM_KINDS.map(function (k) {
          return '<button class="pill press' + (sh.kind === k ? ' on' : '') + '" aria-pressed="' + (sh.kind === k) + '" data-act="problem-kind" data-k="' + esc(k) + '">' + (sh.kind === k ? ic('check', 16, 2.4) : '') + esc(k) + '</button>';
        }).join('') + '</div>' +
        (sh.kind === 'Broken' ? '<p class="muted small" style="margin:8px 4px 0">It shows as damaged in Items.</p>' : '') +
        '<label for="dn" class="sec" style="display:block;margin-top:14px">Details (optional)</label>' +
        '<textarea id="dn" class="note" rows="3" placeholder="' + (sh.kind === 'Locked' ? 'Which account or what code it needs' : 'Screen cracked, door will not close') + '">' + esc(sh.note || '') + '</textarea>' +
        '<label class="pill press" style="margin-top:10px">' + ic('photo', 16) + (sh.photo ? 'Photo added' : 'Add a photo') + '<input type="file" accept="image/*" capture="environment" data-photo hidden></label>' +
        (sh.photo ? '<img src="' + sh.photo + '" alt="Problem photo" style="display:block;margin-top:10px;max-height:140px;border-radius:14px">' : '') +
        (sh.err ? '<p class="err">' + esc(sh.err) + '</p>' : '') +
        '<button class="cta red press" style="margin-top:20px" data-act="save-problem">Save Problem</button>';
    } else if (sh.type === 'auditfinish') {
      var fck = activeCheck(), fa = auditCounts(S.model, fck), todo = sortCodes(fa.todo);
      var canFinish = S.me.isAdmin || fck.people.indexOf(S.me.email) > -1;
      var willMiss = todo.filter(function (k) { var x = item(S.model, k) || {}; return x.status !== 'Missing' && x.cond !== 'Out of service'; }).length;
      var finishBtn = function (primary) {
        if (!canFinish) return '<p class="muted small" style="text-align:center;margin:14px 0 0">Only ' + esc(namesList(fck.people.concat(fck.people.indexOf('chamath@eyestudio.ae') > -1 ? [] : ['chamath@eyestudio.ae']))) + ' can finish this check. Your scans are saved.</p>';
        return '<button class="' + (primary ? 'cta' : 'btn2') + ' press" style="margin-top:' + (primary ? 20 : 10) + 'px" data-act="audit-close"' + (willMiss ? ' data-confirm="' + willMiss + ' items will be marked missing and the report is made."' : ' data-confirm="The check finishes and the report is made."') + '>' + (willMiss ? 'Finish Anyway' : 'Finish Check') + '</button>';
      };
      if (!todo.length) {
        h = sheetHead('Finish the check') + '<div style="text-align:center;margin-top:10px"><span class="badge" style="background:rgba(var(--green-rgb),.16);color:var(--green)">' + ic('check', 30, 2.6) + '</span>' +
          '<h2 class="h2" style="margin-top:14px">Everything accounted for</h2><p class="muted" style="margin:6px 0 0">' + fa.seen + ' checked \u00b7 ' + fa.onShoot.length + ' on shoots' + (fa.problems ? ' \u00b7 ' + plural(fa.problems, 'problem') : '') + '</p></div>' +
          finishBtn(true) + '<button class="btn2 press" style="margin-top:10px" data-act="close-sheet">Go Back</button>';
      } else {
        h = sheetHead('Finish the check') + '<div style="text-align:center;margin-top:10px"><span class="badge" style="background:rgba(var(--red-rgb),.16);color:var(--red)">' + ic('warn', 28) + '</span>' +
          '<h2 class="h2" style="margin-top:14px">' + plural(todo.length, 'item') + ' not checked yet</h2><p class="muted" style="margin:6px 0 0">Have one more look around.</p></div>' +
          '<div class="group" style="margin-top:16px">' + todo.slice(0, 5).map(function (k) { var it = item(S.model, k) || {}; return '<div class="row"><span class="id">' + esc(k) + '</span><span style="flex:1;min-width:0" class="clamp1">' + esc(it.name) + '</span></div>'; }).join('') +
          (todo.length > 5 ? '<div class="row muted"><span style="flex:1">and ' + (todo.length - 5) + ' more</span></div>' : '') + '</div>' +
          '<button class="cta press" style="margin-top:18px" data-act="audit-later">Save for Later</button>' + finishBtn(false) + '<button class="btn2 press" style="margin-top:10px" data-act="close-sheet">Go Back</button>' +
          (canFinish ? '<p class="muted small" style="text-align:center;margin:12px 0 0">Finishing marks anything not checked as missing, apart from out of service gear. Scan it any time to clear it.</p>' : '');
      }
      if (canFinish) h += '<p class="muted small" style="text-align:center;margin:12px 0 0">Next you download the report and reply all to the check email with it.</p>';
    } else if (sh.type === 'auditdone') {
      h = sheetHead('Check finished') + '<div style="text-align:center;margin-top:10px"><span class="badge" style="background:rgba(var(--green-rgb),.16);color:var(--green)">' + ic('check', 30, 2.6) + '</span>' +
        '<h2 class="h2" style="margin-top:14px">' + esc(dayName(sh.date)) + '</h2><p class="muted" style="margin:6px 0 0">' + esc(sh.summary) + '</p></div>' +
        '<div class="group" style="margin-top:18px"><div class="row"><span class="stepno">1</span><span style="flex:1">Download the report</span></div>' +
        '<div class="row"><span class="stepno">2</span><span style="flex:1">Open the check email and reply all with the PDF attached</span></div></div>' +
        (sh.ready ? '<button class="cta press" style="margin-top:18px" data-act="check-pdf" data-id="' + esc(sh.cid) + '">' + ic('down', 20, 2.4) + 'Download Report</button>' :
          '<button class="cta" style="margin-top:18px;opacity:.6" disabled>' + (S.online ? 'Making the Report\u2026' : 'Waiting for Signal') + '</button>') +
        '<p class="muted small" style="text-align:center;margin:12px 0 0">You can also download it later from the Check tab.</p>';
    } else if (sh.type === 'checkcancel') {
      var cc0 = activeCheck();
      h = sheetHead('Cancel this check?') + '<p class="muted" style="text-align:center;margin:12px 0 0">' + esc(cc0 ? dayName(cc0.date) + ' \u00b7 ' + namesList(cc0.people) : '') + '. Anything scanned for it is cleared and they get an email that it is off.</p>' +
        '<button class="cta press" style="margin-top:18px;background:var(--red)" data-act="check-cancel-yes">Cancel Check</button><button class="link press" style="margin-top:4px" data-act="close-sheet">Keep It</button>';
    } else if (sh.type === 'boardskip') {
      h = sheetHead('Remove this shoot?') + '<p class="muted" style="text-align:center;margin:12px 0 0">' + esc(sh.g.client + ' \u00b7 ' + fmtDate(sh.g.day)) + (sh.g.past ? '. Use this when no gear went out, so it stops showing as not packed.' : '. It stops showing in the app.') + '</p>' +
        '<button class="cta red press" style="margin-top:18px" data-act="board-skip">Remove</button>' +
        '<button class="btn2 press" style="margin-top:10px" data-act="close-sheet">Go Back</button>';
    } else if (sh.type === 'remove') {
      h = sheetHead('Remove item') + '<p style="margin:16px 4px 0;font-size:16px">Remove <b>' + esc(sh.label) + '</b> from this shoot?</p>' +
        '<button class="cta red press" style="margin-top:18px" data-act="remove" data-code="' + esc(sh.code) + '">Remove</button><button class="link press" data-act="close-sheet">Keep It</button>';
    } else if (sh.type === 'list') {
      h = sheetHead(sh.title) + '<div class="group" style="margin-top:12px">' + (sh.codes.length ? sh.codes.map(function (k) {
        var it = item(S.model, k) || {}; var tags = sh.tags && sh.tags[k] ? sh.tags[k] : (s && S.view !== 'audit' ? (s.typed && s.typed[k] ? chip('Typed', 'y') : '') + (s.damaged[k] ? chip('Damaged', 'red') : '') : '');
        return '<div class="row"' + (sh.tap ? ' data-act="' + sh.tap + '" data-code="' + esc(k) + '" role="button"' : '') + '><span class="id">' + esc(k) + '</span><div class="grow"><p>' + esc(it.name) + '</p>' + (sh.subs && sh.subs[k] ? '<p class="sub"' + (sh.subColor ? ' style="color:' + sh.subColor + '"' : '') + '>' + esc(sh.subs[k]) + '</p>' : '') + '</div>' + tags + '</div>';
      }).join('') : '<div class="empty">Nothing yet</div>') + '</div>';
    } else if (sh.type === 'menu') {
      var ss = s;
      h = sheetHead(ss.name) + '<div class="group" style="margin-top:12px">' +
        (ss.phase !== 'Closed' && ss.phase !== 'Checking' ? '<button class="row press" data-act="edit-items"><span style="flex:1">Add or remove items</span>' + ic('chev', 16) + '</button>' : '') +
        (ss.phase !== 'Closed' ? '<button class="row press" data-act="snooze"><span style="flex:1">Still shooting, remind me tomorrow</span></button>' : '') +
        (S.me.isAdmin ? '<button class="row press" data-act="ask-delete" style="color:var(--red)"><span style="flex:1">Delete this shoot</span>' + ic('trash', 18) + '</button>' : '') + '</div>';
    } else if (sh.type === 'kitdel') {
      h = sheetHead('Delete this kit?') + '<p class="muted" style="text-align:center;margin:12px 0 0">' + esc((S.kitForm && S.kitForm.name) || '') + '. Shoots already started from it keep their items.</p>' +
        '<button class="cta press" style="margin-top:18px;background:var(--red)" data-act="kit-delete-yes">Delete Kit</button><button class="link press" style="margin-top:4px" data-act="close-sheet">Keep It</button>';
    } else if (sh.type === 'delete') {
      var ds = sh.sid ? sess(S.model, sh.sid) : s;
      h = sheetHead('Delete shoot') + '<p style="margin:16px 4px 0;font-size:15px">Delete <b>' + esc(ds ? ds.name : '') + '</b>? All its scans are removed and every item goes back to In. This cannot be undone.</p>' +
        '<button class="cta red press" style="margin-top:18px" data-act="delete-session">Delete Shoot</button><button class="link press" data-act="close-sheet">Keep It</button>';
    } else if (sh.type === 'account') {
      h = sheetHead('Account') + '<div class="group" style="margin-top:12px"><div class="row"><span class="muted" style="flex:1">Name</span><span>' + esc(S.me.name) + '</span></div>' +
        '<div class="row"><span class="muted" style="flex:1">Email</span><span>' + esc(S.me.email) + '</span></div>' +
        (S.me.isAdmin ? '<div class="row"><span class="muted" style="flex:1">Emails</span><span>' + (S.model.testMode ? 'Test mode, only you' : 'Team gets CC') + '</span></div>' : '') + '</div>' +
        '<button class="btn2 press" style="margin-top:14px" data-act="refresh">Refresh Data</button>' +
        '<button class="link press" style="color:var(--red);margin-top:6px" data-act="signout">Sign Out</button>';
    }
    root.innerHTML = '<div class="scrim" data-act="close-sheet"></div><div class="sheet glass" role="dialog" aria-modal="true">' + h + '</div>';
    var photo = $('[data-photo]', root);
    if (photo) photo.onchange = function () { readPhoto(photo.files[0]); };
  }
  function openProblem(cid, code) { S.sheet = { type: 'problem', cid: cid, code: code, kind: '', note: '', photo: '', err: '' }; renderSheet(); }
  function openDamaged(sid, code) { S.sheet = { type: 'damaged', sid: sid, code: code, note: '', photo: '' }; renderSheet(); }
  function readPhoto(file) {
    if (!file) return;
    var img = new Image(), url = URL.createObjectURL(file);
    img.onload = function () {
      var max = 1280, w = img.width, h = img.height, k = Math.min(1, max / Math.max(w, h));
      var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      S.sheet.note = ($('#dn') || {}).value || '';
      S.sheet.photo = c.toDataURL('image/jpeg', 0.75);
      URL.revokeObjectURL(url); renderSheet();
    };
    img.src = url;
  }

  /* ------------------------------------------------------------ actions */
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, s = currentSession();
    switch (a) {
      case 'tab': goTab(el.dataset.tab); break;
      case 'new': openNew(''); break;
      case 'back': try { history.back(); } catch (er) { goBack(); } break;
      case 'account': S.sheet = { type: 'account' }; renderSheet(); break;
      case 'signout': signOut(false); break;
      case 'refresh': S.sheet = null; renderSheet(); refresh().then(function () { toast({ title: 'Up to date', kind: 'grey', ms: 1500 }); }); break;
      case 'close-sheet': S.sheet = null; renderSheet(); break;
      case 'confirm-add': confirmScan('add'); break;
      case 'type-open': S.sheet = { type: 'typein', code: '', reason: '', err: '' }; renderSheet(); break;
      case 'type-reason': S.sheet.code = ($('#tid') || {}).value || S.sheet.code; S.sheet.reason = el.dataset.r; S.sheet.err = ''; renderSheet(); break;
      case 'type-save': saveTyped(el.dataset.dmg ? 'damaged' : ''); break;
      case 'clear-reprint': {
        var ids = S.model.items.filter(function (x) { return x.reprint; }).map(function (x) { return x.id; });
        enqueue({ type: 'clearReprint', body: { ids: ids } }); render();
        toast({ title: 'Sticker list cleared', kind: 'grey' }); break;
      }
      case 'confirm-damaged': confirmScan('damaged'); break;
      case 'confirm-skip':
        if (S.sheet && S.sheet.code) Cam.seen[S.sheet.code] = Date.now();
        S.sheet = null; renderSheet(); break;
      case 'si-back': S.signin.step = 'email'; S.signin.err = ''; store.del('signinStep'); render(); break;
      case 'si-resend': sendCode(S.signin.email); break;
      case 'si-verify': verify(($('#otp') || {}).value); break;
      case 'open': {
        var t = sess(S.model, el.dataset.sid); S.sid = t.id;
        if (t.phase === 'Packing') go('pack', { sid: t.id });
        else if (t.phase === 'Checking') go('check', { sid: t.id });
        else if (t.phase === 'Out') { enqueue({ type: 'startCheck', body: { sessionId: t.id } }); go('check', { sid: t.id }); }
        else go('session', { sid: t.id });
        break;
      }
      case 'open-detail': go('session', { sid: el.dataset.sid }); break;
      case 'ifilter': S.filters.items = el.dataset.f; render(); break;
      case 'hfilter': S.filters.history = el.dataset.f; render(); break;
      case 'resend':
        call('resend', { sessionId: el.dataset.sid }).then(function (j) { toast(j.ok ? { title: 'Report sent again', kind: 'ok' } : { title: 'Could not send', sub: j.error, kind: 'red' }); })
          .catch(function () { toast({ title: 'No connection', sub: 'Try again when you have signal', kind: 'red' }); });
        break;
      case 'pack-again': openNew(el.dataset.sid); break;
      case 'team': {
        var em = el.dataset.email, i = S.form.team.indexOf(em);
        S.form.name = $('#nm').value; S.form.shootDate = $('#dt').value;
        if (i > -1) { if (!isMe(em)) S.form.team.splice(i, 1); } else S.form.team.push(em);
        var sc = $('.view').scrollTop; render(); $('.view').scrollTop = sc; break;
      }
      case 'client-pick': {
        var nmEl = $('#nm'); if (!nmEl) break;
        nmEl.value = el.dataset.name; if (S.form) S.form.name = el.dataset.name;
        $('#sugg').innerHTML = '';
        haptic();
        break;
      }
      case 'kit': {
        S.form.name = $('#nm').value; S.form.shootDate = $('#dt').value;
        var pick = el.dataset.sid, cur = basedList(S.form.basedOn);
        if (!pick) cur = [];
        else if (pick.indexOf('kit:') === 0) cur = cur.indexOf(pick) > -1 ? cur.filter(function (x) { return x !== pick; }) : cur.concat(pick);
        else { var had = cur.indexOf(pick) > -1; cur = cur.filter(function (x) { return x.indexOf('kit:') === 0; }); if (!had) cur.push(pick); }
        S.form.basedOn = cur.join(',');
        var k = sess(S.model, pick);
        if (k && !S.form.name && cur.indexOf(pick) > -1) S.form.name = k.name;
        var sc2 = $('.view').scrollTop; render(); $('.view').scrollTop = sc2; break;
      }
      case 'create': createSession(); break;
      case 'board-pick': { var bp = boardOpen()[+el.dataset.i]; if (!bp) break; openFromBoard(bp); go('new'); break; }
      case 'board-log': { var bl = boardMissed()[+el.dataset.i]; if (!bl) break; openFromBoard(bl); go('new'); break; }
      case 'board-skip-ask': { var bq = (el.dataset.from === 'open' ? boardOpen() : boardMissed())[+el.dataset.i]; if (!bq) break; S.sheet = { type: 'boardskip', g: bq }; renderSheet(); break; }
      case 'board-skip': {
        var bs = S.sheet && S.sheet.g; if (!bs) break;
        enqueue({ type: 'skipBoard', body: { keys: bs.keys.join(',') } });
        S.sheet = null; renderSheet(); render();
        toast({ title: bs.client + ' removed', sub: 'It no longer asks to be packed', kind: 'grey' });
        break;
      }
      case 'board-fill': {
        var bf = boardOpen()[+el.dataset.i]; if (!bf) break;
        var keepBase = S.form.basedOn;
        if (S.form.board === bf.keys.join(',')) { S.form.board = ''; }
        else { openFromBoard(bf); S.form.basedOn = keepBase; }
        var sc5 = $('.view').scrollTop; render(); $('.view').scrollTop = sc5; break;
      }
      case 'iview': S.filters.itemsView = el.dataset.v; render(); break;
      case 'kit-new': openKit(''); break;
      case 'kit-auto': keepKitName(); S.kitForm.auto = !S.kitForm.auto; render(); haptic(); break;
      case 'kit-open': openKit(el.dataset.kid); break;
      case 'kit-add': {
        keepKitName(); S.kitForm.items.push(el.dataset.code); S.kitForm.q = '';
        render(); haptic();
        var kq = $('#kq'); if (kq) kq.focus();
        break;
      }
      case 'kit-drop': keepKitName(); S.kitForm.items = S.kitForm.items.filter(function (x) { return x !== el.dataset.code; }); { var sc3 = $('.view').scrollTop; render(); $('.view').scrollTop = sc3; } break;
      case 'kit-save': {
        keepKitName(); var kf = S.kitForm; kf.name = kf.name.trim();
        if (!kf.name) { kf.err = 'Give the kit a name.'; $('[data-err]').textContent = kf.err; $('#kn').focus(); break; }
        if (!kf.items.length) { kf.err = 'Add at least one item.'; $('[data-err]').textContent = kf.err; break; }
        enqueue({ type: 'saveKit', body: { id: kf.id, name: kf.name, items: kf.items, auto: !!kf.auto } });
        S.filters.itemsView = 'kits'; goBack();
        toast({ title: 'Kit saved', sub: kf.name + ' · ' + plural(kf.items.length, 'item'), kind: 'ok' });
        break;
      }
      case 'kit-delete': S.sheet = { type: 'kitdel' }; renderSheet(); break;
      case 'kit-delete-yes': {
        enqueue({ type: 'deleteKit', body: { id: S.kitForm.id } });
        S.sheet = null; S.filters.itemsView = 'kits'; goBack();
        toast({ title: 'Kit deleted', kind: 'grey' });
        break;
      }
      case 'leave': S.stack = []; S.view = 'home'; S.tab = 'home'; S.sheet = null; render(); break;
      case 'done-packing': S.sheet = { type: 'done' }; renderSheet(); break;
      case 'confirm-packing': {
        if (el.dataset.back) {
          enqueue({ type: 'confirmPacking', body: { sessionId: s.id, force: true, allBack: true } });
          S.sheet = null; S.stack = [{ view: 'home', tab: 'home' }]; go('session', { sid: s.id }, true);
          toast({ title: 'Shoot logged and closed', sub: 'The report is on its way', kind: 'ok', ms: 4000 });
          break;
        }
        var force = !!el.dataset.force, wait = s.phase === 'Packing' && !force ? stillPacking(s, S.me.email) : [];
        enqueue({ type: 'confirmPacking', body: { sessionId: s.id, force: force, knew: wait.length > 0 } });
        S.sheet = null; S.stack = [{ view: 'home', tab: 'home' }]; go('session', { sid: s.id }, true);
        if (wait.length) toast({ title: 'Your part is done', sub: 'The shoot goes out when ' + andList(wait.map(function (o) { return whoShort(o.email); })) + ' taps Done Packing', kind: 'ok', ms: 4000 });
        else toast({ title: 'Packing confirmed', sub: 'Have a good shoot', kind: 'ok' });
        break;
      }
      case 'edit-items': S.sheet = null; S.packTab = 'scanned'; go('pack', { sid: s.id }); break;
      case 'check':
        enqueue({ type: 'startCheck', body: { sessionId: s.id } });
        go('check', { sid: s.id }); break;
      case 'ptab': S.packTab = el.dataset.t; renderScanPanel(); break;
      case 'zoom': S.zoom = S.zoom > 1 ? 1 : 2; applyZoom(); renderScanPanel(); break;
      case 'torch': toggleTorch(); break;
      case 'retry-cam': startCamera(); break;
      case 'remove':
        enqueue({ type: 'remove', body: { sessionId: s.id, itemId: el.dataset.code } });
        S.sheet = null; renderSheet(); renderScanPanel();
        toast({ title: el.dataset.code + ' removed', kind: 'grey', ms: 2000 });
        break;
      case 'move': {
        var sh = S.sheet; S.sheet = null; renderSheet();
        feedback('good'); flashFrame();
        enqueue({ type: 'scan', body: { sessionId: sh.sid, itemId: sh.code, mode: 'pack', move: true, clientId: uid() } });
        toast({ title: sh.code + ' moved to this shoot', sub: 'Marked back on ' + (sh.other && sh.other.name || 'the other shoot'), kind: 'ok' });
        renderScanPanel(); break;
      }
      case 'finish': {
        var c = counts(s);
        if (!c.missing) { go('allback', { sid: s.id }); }
        else { S.sheet = { type: 'finish' }; renderSheet(); }
        break;
      }
      case 'save-later':
        S.sheet = null; S.stack = []; S.view = 'home'; S.tab = 'home'; render();
        toast({ title: 'Saved', sub: 'Carry on checking from Shoots any time, on any phone', kind: 'grey' });
        break;
      case 'close-session':
        enqueue({ type: 'close', body: { sessionId: s.id } });
        S.sheet = null; S.stack = []; S.view = 'home'; S.tab = 'home'; render();
        if (!S.online) toast({ title: 'Shoot closed', sub: 'The report sends when you have signal', kind: 'sync' });
        break;
      case 'save-damaged': {
        var sh2 = S.sheet, note = ($('#dn').value || '').trim();
        enqueue({ type: 'damaged', body: { sessionId: sh2.sid, itemId: sh2.code, note: note || 'Damaged', photo: sh2.photo || '' } });
        S.sheet = null; renderSheet(); renderScanPanel();
        toast({ title: sh2.code + ' marked damaged', sub: 'It goes in the report', kind: 'warn' });
        break;
      }
      case 'show-back': S.sheet = { type: 'list', title: 'Back', codes: sortCodes(Object.keys(s.back)) }; renderSheet(); break;
      case 'show-extra': {
        var subs = {}; Object.keys(s.extra).forEach(function (k) { subs[k] = s.extra[k].note || 'Not packed for this shoot'; });
        S.sheet = { type: 'list', title: 'Extra items', codes: sortCodes(Object.keys(s.extra)), subs: subs }; renderSheet(); break;
      }
      case 'menu': S.sheet = { type: 'menu' }; renderSheet(); break;
      case 'snooze': enqueue({ type: 'snooze', body: { sessionId: s.id } }); S.sheet = null; renderSheet(); toast({ title: 'Okay, we will remind you tomorrow', kind: 'grey' }); break;
      case 'ask-delete': S.sheet = { type: 'delete' }; renderSheet(); break;
      case 'ask-delete-sid': S.sheet = { type: 'delete', sid: el.dataset.sid }; renderSheet(); break;
      /* weekly check */
      case 'audit-open': {
        var ao = activeCheck(); if (!ao) break;
        go('audit', {}); break;
      }
      case 'audit-finish': S.sheet = { type: 'auditfinish' }; renderSheet(); break;
      case 'audit-later':
        S.sheet = null; S.stack = []; S.view = 'home'; S.tab = 'check'; render();
        toast({ title: 'Saved', sub: 'Carry on from Check any time, on any phone', kind: 'grey' });
        break;
      case 'audit-close': {
        var ac = activeCheck(); if (!ac) break;
        var aa = auditCounts(S.model, ac), miss = aa.todo.filter(function (k) { var x = item(S.model, k) || {}; return x.cond !== 'Out of service'; }).length;
        var summary = aa.seen + ' checked' + (miss ? ', ' + miss + ' not found' : ', nothing missing') + (aa.problems ? ', ' + plural(aa.problems, 'problem') : '');
        enqueue({ type: 'finishCheck', body: { checkId: ac.id } });
        S.stack = []; S.view = 'home'; S.tab = 'check'; render();
        S.sheet = { type: 'auditdone', cid: ac.id, date: ac.date, summary: summary, ready: false }; renderSheet();
        break;
      }
      case 'audit-list': {
        var al = activeCheck(); if (!al) break;
        var la = auditCounts(S.model, al), l = el.dataset.l, subs = {}, tags = {}, codes;
        if (l === 'shoot') {
          codes = sortCodes(la.onShoot);
          codes.forEach(function (k) { var x = item(S.model, k) || {}, o = sess(S.model, x.session); subs[k] = o ? o.name : 'On a shoot'; });
          S.sheet = { type: 'list', title: 'On shoots', codes: codes, subs: subs };
        } else {
          codes = sortCodes(Object.keys(al.seen).filter(function (k) { return l !== 'problems' || al.seen[k].problem; }));
          codes.forEach(function (k) {
            var x = al.seen[k];
            subs[k] = l === 'problems' ? problemText(x.problem) : x.auto ? 'Not moved since the last check' : 'by ' + whoShort(x.by) + ' \u00b7 ' + ago(x.at);
            tags[k] = l === 'problems' ? '' : (x.problem ? chip('Problem', 'red') : x.typed ? chip('Typed', 'y') : '');
          });
          S.sheet = { type: 'list', title: l === 'problems' ? 'Problems' : 'Checked', codes: codes, subs: subs, tags: tags, subColor: l === 'problems' ? 'var(--red)' : '', tap: 'audit-problem' };
        }
        renderSheet(); break;
      }
      case 'audit-problem': { var ap = activeCheck(); if (ap) openProblem(ap.id, el.dataset.code); break; }
      case 'problem-kind': S.sheet.note = ($('#dn') || {}).value || ''; S.sheet.kind = el.dataset.k; S.sheet.err = ''; renderSheet(); break;
      case 'save-problem': {
        var ps = S.sheet; ps.note = (($('#dn') || {}).value || '').trim();
        if (!ps.kind) { ps.err = 'Pick what is wrong.'; renderSheet(); feedback('bad'); break; }
        enqueue({ type: 'checkProblem', body: { checkId: ps.cid, itemId: ps.code, kind: ps.kind, note: ps.note, photo: ps.photo || '' } });
        S.sheet = null; renderSheet(); renderScanPanel();
        toast({ title: ps.code + ' problem saved', sub: ps.kind + ' \u00b7 it goes in the report', kind: 'warn' });
        break;
      }
      case 'check-plan': case 'check-edit': openCheckPlan(); break;
      case 'check-pdf': {
        var pb = el; if (pb.dataset.busy) break;
        pb.dataset.busy = '1'; var was = pb.innerHTML; pb.textContent = 'Getting the report\u2026';
        call('checkReport', { checkId: el.dataset.id }).then(function (j) {
          pb.innerHTML = was; delete pb.dataset.busy;
          if (!j.ok) { toast({ title: 'Could not get the report', sub: j.error || 'Try again.', kind: 'red' }); return; }
          var bin = atob(j.data), arr = new Uint8Array(bin.length);
          for (var bi = 0; bi < bin.length; bi++) arr[bi] = bin.charCodeAt(bi);
          var url = URL.createObjectURL(new Blob([arr], { type: 'application/pdf' }));
          var a = document.createElement('a'); a.href = url; a.download = j.name; document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
          toast({ title: 'Report downloaded', sub: 'Reply all to the check email with it attached', kind: 'ok', ms: 4000 });
        }).catch(function () { pb.innerHTML = was; delete pb.dataset.busy; toast({ title: 'No signal', sub: 'Try again when you are online', kind: 'red' }); });
        break;
      }
      case 'cp-person': {
        var cf = S.checkForm, ce = el.dataset.email, ci = cf.people.indexOf(ce);
        cf.date = ($('#cd') || {}).value || cf.date;
        if (ci > -1) cf.people.splice(ci, 1); else cf.people.push(ce);
        cf.err = ''; var sc4 = $('.view').scrollTop; render(); $('.view').scrollTop = sc4; break;
      }
      case 'cp-save': {
        var cs = S.checkForm; cs.date = ($('#cd') || {}).value || todayIso();
        if (!cs.people.length) { cs.err = 'Pick who is doing the check.'; $('[data-err]').textContent = cs.err; feedback('bad'); break; }
        enqueue({ type: 'planCheck', body: { id: cs.id, date: cs.date, people: cs.people.slice() } });
        S.tab = 'check'; goBack();
        toast({ title: cs.isNew ? 'Check planned' : 'Check updated', sub: (cs.date === todayIso() ? 'Today' : dayName(cs.date)) + ' \u00b7 email to ' + (S.model.testMode ? 'you (test mode)' : namesList(cs.people)), kind: 'ok' });
        break;
      }
      case 'check-cancel': S.sheet = { type: 'checkcancel' }; renderSheet(); break;
      case 'check-cancel-yes': {
        var cx = activeCheck(); if (!cx) break;
        enqueue({ type: 'cancelCheck', body: { checkId: cx.id } });
        S.sheet = null; render(); toast({ title: 'Check cancelled', kind: 'grey' }); break;
      }
      case 'to-drop': {
        var left = checkTo().filter(function (x) { return x !== el.dataset.email; });
        enqueue({ type: 'saveCheckTo', body: { emails: left } }); render(); break;
      }
      case 'delete-session':
        enqueue({ type: 'deleteSession', body: { sessionId: (S.sheet && S.sheet.sid) || s.id } });
        S.sheet = null; S.stack = []; S.view = 'home'; S.tab = 'home'; render();
        toast({ title: 'Shoot deleted', kind: 'grey' });
        break;
    }
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'kq') {
      if (S.kitForm) S.kitForm.q = e.target.value;
      var kr = $('#kres'); if (kr) kr.innerHTML = kitResultsHtml(e.target.value);
      return;
    }
    if (e.target.id === 'nm') {
      if (S.form) S.form.name = e.target.value;
      var sg = $('#sugg'); if (sg) sg.innerHTML = suggHtml(e.target.value);
      return;
    }
    if (e.target.id === 'q') {
      S.filters.q = e.target.value;
      var pos = e.target.selectionStart; render();
      var q = $('#q'); if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (er) { } }
    }
  });

  document.addEventListener('submit', function (e) {
    if (!e.target.dataset || e.target.dataset.form !== 'to-add') return;
    e.preventDefault();
    var inp = $('#toadd'), v = String(inp.value || '').trim().toLowerCase(), msg = $('[data-toerr]');
    if (!v) return;
    if (v.indexOf('@') === -1) v += '@eyestudio.ae';
    if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(v)) { msg.textContent = 'That does not look like an email.'; msg.style.color = 'var(--red)'; return; }
    var list = checkTo();
    if (list.indexOf(v) === -1) { list = list.concat(v); enqueue({ type: 'saveCheckTo', body: { emails: list } }); }
    render(); toast({ title: 'Added', sub: v + ' gets the check report', kind: 'ok', ms: 2200 });
  });

  /* ------------------------------------------------------------ boot */
  function boot() {
    app = $('#app');
    if (!API) {
      app.innerHTML = '<div class="view"><div class="empty" style="margin-top:20vh"><b>Almost ready</b>The app is not connected to the Google Sheet yet.</div></div>';
      return;
    }
    rebuildModel();
    render();
    if (S.token) { flush(); refresh(); }
    // faster refresh while scanning so scans from other phones on the same shoot show up quickly
    var lastRefresh = 0;
    setInterval(function () {
      var scanning = S.view === 'pack' || S.view === 'check' || S.view === 'audit';
      if (S.token && !document.hidden && !S.queue.length && Date.now() - lastRefresh > (scanning ? 6000 : 20000)) { lastRefresh = Date.now(); refresh(); }
    }, 2000);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () { });
  }
  boot();
})();
