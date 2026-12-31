/**
 * EyeStudio Loadout API (Apps Script backend)
 * Front end: GitHub Pages. Data: a copy of eqtrackerbuildv3-3.
 * Run setup() once from the editor, then deploy as a web app:
 *   Execute as: Me    Who has access: Anyone
 */

var ORIGINAL_SHEET = '1DanwYhNexdTwyrodSTkhnVmiVQyrAP11azCw1UIWQC0';
var MAIN_FOLDER = '1Y8n0HlHOxmAzCgtJyEXbIfEYfwCJtqw4';
var DOMAIN = 'eyestudio.ae';
var ADMIN_EMAIL = 'chamath@eyestudio.ae';
var TOKEN_DAYS = 365;
var REMIND_AFTER_HOURS = 24;

var COLS = {
  Items: ['ItemID', 'Name', 'Category', 'Brand', 'Condition', 'Notes', 'Status', 'Session', 'LastSeen', 'Reprint', 'Contents', 'RetiredAt'],
  People: ['Email', 'Name', 'IsAdmin'],
  Sessions: ['SessionID', 'ShootName', 'ShootDate', 'ReturnDate', 'BasedOn', 'PackedBy', 'Team', 'Phase', 'Created',
    'PackedAt', 'ClosedAt', 'ClosedBy', 'SendReport', 'ReportSent', 'ReminderSent', 'CheckStartedAt', 'SnoozeUntil', 'ReportUrl', 'Board', 'PackDone', 'UpdateSentAt'],
  Scans: ['ScanID', 'Timestamp', 'Item', 'Session', 'Direction', 'ScannedBy', 'Damaged', 'Note', 'ClientID', 'Method'],
  Kits: ['KitID', 'Name', 'Items', 'UpdatedBy', 'UpdatedAt', 'Auto'],
  Checks: ['CheckID', 'Date', 'People', 'Status', 'CreatedBy', 'CreatedAt', 'StartedAt', 'DoneAt', 'DoneBy', 'ReportUrl', 'NotifiedAt', 'ReminderSent', 'Counts', 'EscalatedAt']
};

function P() { return PropertiesService.getScriptProperties(); }
function prop(k) { return P().getProperty(k); }
function testMode() { return prop('TEST_MODE') !== 'false'; }

/* ------------------------------------------------------------------ setup */

function setup() {
  var props = P();
  if (!props.getProperty('SHEET_ID')) {
    var folder = DriveApp.getFolderById(MAIN_FOLDER);
    var copy = DriveApp.getFileById(ORIGINAL_SHEET).makeCopy('Equipment Tracker App (data)', folder);
    props.setProperty('SHEET_ID', copy.getId());
    var ssNew = SpreadsheetApp.openById(copy.getId());
    ['Sessions', 'Scans'].forEach(function (n) {
      var sh = ssNew.getSheetByName(n);
      if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getMaxColumns()).clearContent();
    });
  }
  if (!props.getProperty('SECRET')) props.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
  if (!props.getProperty('TEST_MODE')) props.setProperty('TEST_MODE', 'true');
  if (!props.getProperty('REPORTS_FOLDER')) {
    var f = DriveApp.getFolderById(MAIN_FOLDER).createFolder('App Reports');
    props.setProperty('REPORTS_FOLDER', f.getId());
  }
  var ss = book();
  Object.keys(COLS).forEach(function (n) { ensureCols(ss, n, COLS[n]); });
  // every item starts In unless already set
  var t = table('Items');
  t.rows.forEach(function (r) { if (!r.Status) setCell(t, r, 'Status', 'In'); });
  ScriptApp.getProjectTriggers().forEach(function (tr) { ScriptApp.deleteTrigger(tr); });
  ScriptApp.newTrigger('hourly').timeBased().everyHours(1).create();
  // touch MailApp so its permission is granted during setup
  MailApp.getRemainingDailyQuota();
  return 'Setup done. Data sheet: https://docs.google.com/spreadsheets/d/' + props.getProperty('SHEET_ID');
}

/** Run this when testing is finished: reports and reminders then CC the team. */
function goLive() { P().setProperty('TEST_MODE', 'false'); return 'Live: team now gets CC on reports and reminders.'; }
function backToTestMode() { P().setProperty('TEST_MODE', 'true'); return 'Test mode: emails only go to ' + ADMIN_EMAIL; }

function ensureCols(ss, name, cols) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  cols.forEach(function (c) {
    if (head.indexOf(c) === -1) {
      head = head.filter(function (h) { return h !== ''; });
      head.push(c);
      sh.getRange(1, head.length).setValue(c).setFontWeight('bold');
    }
  });
  sh.setFrozenRows(1);
}

/* ------------------------------------------------------------- sheet io */

var _book = null;
function book() { return _book || (_book = SpreadsheetApp.openById(prop('SHEET_ID'))); }

/** Retired and duplicate items stay in the sheet for history but are gone from the app, packing and checks. */
var GONE = { 'Retired': 1, 'Duplicate': 1 };
function table(name, raw) {
  var t = tableRaw(name);
  if (name === 'Items' && !raw) {
    t.gone = t.rows.filter(function (r) { return GONE[String(r.Condition || '')]; });
    t.rows = t.rows.filter(function (r) { return !GONE[String(r.Condition || '')]; });
  }
  return t;
}
function tableRaw(name) {
  var sh = book().getSheetByName(name);
  var values = sh.getDataRange().getValues();
  var head = values[0].map(String);
  var idx = {};
  head.forEach(function (h, i) { if (h) idx[h] = i; });
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var v = values[i];
    if (v.join('') === '') continue;
    var o = { _r: i + 1 };
    head.forEach(function (h, j) { if (h) o[h] = v[j]; });
    rows.push(o);
  }
  return { sh: sh, head: head, idx: idx, rows: rows };
}

function append(t, obj) {
  var row = t.head.map(function (h) { return obj[h] === undefined ? '' : obj[h]; });
  t.sh.appendRow(row);
  obj._r = t.sh.getLastRow();
  t.rows.push(obj);
  return obj;
}

function setCell(t, row, col, val) {
  var c = t.idx[col];
  if (c === undefined) throw new Error('Missing column ' + col);
  t.sh.getRange(row._r, c + 1).setValue(val);
  row[col] = val;
}

function iso(v) { return v instanceof Date ? v.toISOString() : (v || ''); }
function dateOnly(v) {
  if (!v) return '';
  var d = v instanceof Date ? v : new Date(v);
  return Utilities.formatDate(d, 'Asia/Dubai', 'yyyy-MM-dd');
}
function truthy(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
/** Item codes look like ES007. Typing 7, 007 or es7 all mean ES007. */
function norm(id) { var v = String(id || '').trim().toUpperCase(); var m = v.replace(/[\s-]/g, '').match(/^(?:ES)?(\d+)$/); return m ? 'ES' + String(parseInt(m[1], 10)).padStart(3, '0') : v; }

/* ---------------------------------------------------------------- auth */

function sign(payload) {
  var sig = Utilities.computeHmacSha256Signature(payload, prop('SECRET'));
  return Utilities.base64EncodeWebSafe(sig).replace(/=+$/, '');
}

function makeToken(email) {
  var payload = Utilities.base64EncodeWebSafe(JSON.stringify({ e: email, x: Date.now() + TOKEN_DAYS * 864e5 })).replace(/=+$/, '');
  return payload + '.' + sign(payload);
}

function readToken(token) {
  if (!token) return null;
  var parts = String(token).split('.');
  if (parts.length !== 2 || sign(parts[0]) !== parts[1]) return null;
  var pad = parts[0] + '==='.slice((parts[0].length + 3) % 4);
  var data = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(pad)).getDataAsString());
  if (!data.x || data.x < Date.now()) return null;
  return person(data.e);
}

function people() {
  return table('People').rows.filter(function (r) { return r.Email; }).map(function (r) {
    return { email: String(r.Email).trim().toLowerCase(), name: String(r.Name || r.Email).trim(), isAdmin: truthy(r.IsAdmin) };
  });
}
function person(email) {
  email = String(email || '').trim().toLowerCase();
  return people().filter(function (p) { return p.email === email; })[0] || null;
}

function requestCode(email) {
  email = String(email || '').trim().toLowerCase();
  if (email.indexOf('@') === -1) email = email + '@' + DOMAIN;
  if (email.split('@')[1] !== DOMAIN) return { ok: false, error: 'Use your ' + DOMAIN + ' email.' };
  var p = person(email);
  if (!p) return { ok: false, error: 'This email is not on the team list. Ask Chamath to add you.' };
  var cache = CacheService.getScriptCache();
  var countKey = 'cnt:' + email;
  var count = Number(cache.get(countKey) || 0);
  if (count >= 5) return { ok: false, error: 'Too many codes asked for. Try again in an hour.' };
  cache.put(countKey, String(count + 1), 3600);
  var code = String(Math.floor(100000 + Math.random() * 900000));
  cache.put('code:' + email, sign(code + email), 600);
  cache.remove('tries:' + email);
  sendMail({
    to: email,
    subject: 'Your Loadout code: ' + code,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:15px;color:#111">Hi ' + p.name +
      ',<br><br>Your sign in code is<br><div style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:12px 0">' + code +
      '</div>It works for 10 minutes. If you did not ask for it, you can ignore this email.<br><br>EyeStudio Loadout</div>',
    name: 'EyeStudio Loadout'
  });
  return { ok: true, email: email };
}

function verifyCode(email, code) {
  email = String(email || '').trim().toLowerCase();
  var cache = CacheService.getScriptCache();
  var tries = Number(cache.get('tries:' + email) || 0);
  if (tries >= 5) return { ok: false, error: 'Too many wrong codes. Ask for a new one.' };
  var stored = cache.get('code:' + email);
  if (!stored || stored !== sign(String(code).trim() + email)) {
    cache.put('tries:' + email, String(tries + 1), 600);
    return { ok: false, error: stored ? 'That code is not right. Check the email and try again.' : 'That code has expired. Ask for a new one.' };
  }
  cache.remove('code:' + email);
  var p = person(email);
  if (!p) return { ok: false, error: 'This email is not on the team list.' };
  return { ok: true, token: makeToken(p.email), me: p };
}

/* ------------------------------------------------------------- web app */

function doGet(e) {
  var a = e && e.parameter && e.parameter.a;
  if (a === 'snooze') return snoozeFromEmail(e.parameter.s, e.parameter.sig);
  return json({ ok: true, app: 'EyeStudio Loadout API' });
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, error: 'Bad request' }); }
  try {
    if (body.action === 'requestCode') return json(requestCode(body.email));
    if (body.action === 'verifyCode') return json(verifyCode(body.email, body.code));
    var me = readToken(body.token);
    if (!me) return json({ ok: false, error: 'signin', message: 'Please sign in again.' });
    var fn = ACTIONS[body.action];
    if (!fn) return json({ ok: false, error: 'Unknown action' });
    var lock = LockService.getScriptLock();
    if (body.action !== 'state') lock.waitLock(20000);
    try {
      var out = fn(me, body) || {};
      out.ok = out.ok !== false;
      return json(out);
    } finally { if (body.action !== 'state') lock.releaseLock(); }
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

/** Every email starts with [ES Loadout] so it can be filtered in Gmail. */
var MAIL_TAG = '[ES Loadout] ';
function sendMail(o) {
  if (o.subject && String(o.subject).indexOf(MAIL_TAG) !== 0) o.subject = MAIL_TAG + o.subject;
  return MailApp.sendEmail(o);
}

function json(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

var ACTIONS = {
  state: function (me) { return { state: buildState(me) }; },
  createSession: createSession,
  scan: scanItem,
  remove: removeItem,
  confirmPacking: confirmPacking,
  skipBoard: skipBoard,
  startCheck: startCheck,
  damaged: markDamaged,
  close: closeSession,
  resend: resendReport,
  clearReprint: clearReprint,
  saveKit: saveKit,
  deleteKit: deleteKit,
  deleteSession: deleteSession,
  planCheck: planCheck,
  cancelCheck: cancelCheck,
  checkScan: checkScan,
  checkProblem: checkProblem,
  finishCheck: finishCheck,
  saveCheckTo: saveCheckTo,
  checkReport: checkReport,
  adminState: adminState,
  addItem: addItem,
  updateItems: updateItems,
  markDuplicates: markDuplicates,
  combineItems: combineItems,
  dupDismiss: dupDismiss,
  snooze: function (me, b) { var t = table('Sessions'); var s = findSession(t, b.sessionId); setCell(t, s, 'SnoozeUntil', new Date(Date.now() + 864e5)); return {}; }
};

/* ---------------------------------------------------------- domain logic */

function findSession(t, id) {
  var s = t.rows.filter(function (r) { return String(r.SessionID) === String(id); })[0];
  if (!s) throw new Error('This shoot was deleted.');
  return s;
}

function itemMap(t) {
  var m = {};
  t.rows.forEach(function (r) { if (r.ItemID) m[norm(r.ItemID)] = r; });
  // retired and removed codes keep their names in reports; scans check GONE and refuse them
  if (t.gone) t.gone.forEach(function (r) { var k = norm(r.ItemID); if (k && !m[k]) m[k] = r; });
  return m;
}

function nameOf(email) {
  var p = person(email);
  return p ? p.name : String(email || '').split('@')[0];
}

function addToTeam(st, s, email) {
  var team = String(s.Team || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(String);
  if (team.indexOf(email) === -1) { team.push(email); setCell(st, s, 'Team', team.join(', ')); }
}

function scanRow(scans, o) {
  return append(scans, {
    ScanID: Utilities.getUuid().slice(0, 8), Timestamp: new Date(), Item: o.item, Session: o.session,
    Direction: o.dir, ScannedBy: o.by, Damaged: false, Note: o.note || '', ClientID: o.clientId || '', Method: o.method || ''
  });
}

function sessionSummary(s, scans) {
  var id = String(s.SessionID);
  var packed = {}, back = {}, extra = {}, damaged = {}, damagedBy = {}, typed = {}, log = [];
  scans.rows.forEach(function (r) {
    if (String(r.Session) !== id) return;
    var it = norm(r.Item);
    var d = String(r.Direction);
    if (d === 'OUT') packed[it] = { by: r.ScannedBy, at: iso(r.Timestamp) };
    if (d === 'REMOVED') delete packed[it];
    if (d === 'IN') back[it] = { by: r.ScannedBy, at: iso(r.Timestamp), note: r.Note };
    if (d === 'EXTRA') extra[it] = { by: r.ScannedBy, at: iso(r.Timestamp), note: r.Note };
    if (truthy(r.Damaged)) damaged[it] = r.Note || 'Damaged';
    var how = String(r.Method || '').indexOf('Typed') === 0 ? String(r.Method).replace(/^Typed:\s*/, '') : '';
    if (how && d === 'OUT') packed[it].typed = how;
    if (how && d === 'IN') back[it].typed = how;
    if (how && d === 'EXTRA') extra[it].typed = how;
    if (truthy(r.Damaged)) damagedBy[it] = r.ScannedBy;
    if (how && (d === 'OUT' || d === 'IN' || d === 'EXTRA')) typed[it] = { by: r.ScannedBy, at: iso(r.Timestamp), reason: String(r.Method).replace(/^Typed:\s*/, ''), step: d === 'OUT' ? 'packing' : 'checking back' };
    log.push({ item: it, dir: d, by: r.ScannedBy, at: iso(r.Timestamp) });
  });
  return { packed: packed, back: back, extra: extra, damaged: damaged, damagedBy: damagedBy, typed: typed, log: log };
}

function dueTime(s) {
  var base = s.PackedAt instanceof Date ? s.PackedAt.getTime() : (s.Created instanceof Date ? s.Created.getTime() : Date.now());
  if (s.ShootDate instanceof Date) {
    var shoot = new Date(s.ShootDate.getTime()); shoot.setHours(9, 0, 0, 0);
    base = Math.max(base, shoot.getTime());
  }
  var due = base + REMIND_AFTER_HOURS * 36e5;
  if (s.SnoozeUntil instanceof Date) due = Math.max(due, s.SnoozeUntil.getTime());
  return due;
}

function buildState(me, all) {
  var items = table('Items'), st = table('Sessions'), scans = table('Scans');
  var cutoff = all ? 0 : Date.now() - 120 * 864e5; // the dashboard gets every shoot, the phone the last 4 months
  var sessions = st.rows.filter(function (s) {
    if (!s.SessionID) return false;
    if (s.Phase !== 'Closed') return true;
    return s.ClosedAt instanceof Date ? s.ClosedAt.getTime() > cutoff : true;
  }).map(function (s) {
    var sum = sessionSummary(s, scans);
    var due = dueTime(s);
    return {
      id: String(s.SessionID), name: s.ShootName, shootDate: dateOnly(s.ShootDate), basedOn: s.BasedOn || '',
      packedBy: s.PackedBy, team: String(s.Team || '').split(',').map(function (x) { return x.trim(); }).filter(String),
      phase: s.Phase, created: iso(s.Created), packedAt: iso(s.PackedAt), closedAt: iso(s.ClosedAt), closedBy: s.ClosedBy || '',
      reportUrl: s.ReportUrl || '', due: new Date(due).toISOString(), overdue: s.Phase !== 'Closed' && s.Phase !== 'Packing' && Date.now() > due,
      packed: sum.packed, back: sum.back, extra: sum.extra, damaged: sum.damaged, typed: sum.typed,
      board: String(s.Board || ''), packDone: emailsOf(s.PackDone)
    };
  }).sort(function (a, b) { return (b.created || '').localeCompare(a.created || ''); });
  return {
    me: me, now: new Date().toISOString(), testMode: testMode(),
    people: people(),
    items: items.rows.filter(function (r) { return r.ItemID; }).map(function (r) {
      return { id: norm(r.ItemID), name: r.Name, cat: r.Category, cond: r.Condition || 'OK', status: r.Status || 'In', session: String(r.Session || ''), reprint: truthy(r.Reprint), lastSeen: iso(r.LastSeen), contents: String(r.Contents || '') };
    }),
    retired: (items.gone || []).map(function (r) { return { id: norm(r.ItemID), name: r.Name, cat: r.Category, gone: true, note: String(r.Notes || ''), status: 'Retired', cond: String(r.Condition) }; }),
    sessions: sessions,
    kits: kitList(),
    clients: clientList(),
    board: boardShoots(),
    boardSkip: boardSkips(),
    checks: checkList(scans, all),
    checkTo: checkTo()
  };
}

/* -------------------------------------------------------- admin portal */
/** Desktop dashboard for admins: everything in one read, plus item edits. */
var TAGS = ['OK', 'Damaged', 'Out of service', 'Not in use', 'Retired', 'Duplicate']; // OK shows as In use in the dashboard
function adminOnly(me) { if (!me.isAdmin) throw new Error('Only an admin can use the dashboard.'); }

/** Items with every column, for edits from the dashboard (adds the Contents column the first time). */
function itemsForEdit() {
  var t = table('Items', true);
  if (t.idx.Contents === undefined || t.idx.RetiredAt === undefined) { ensureCols(book(), 'Items', COLS.Items); t = table('Items', true); }
  return t;
}

function nextCode(rows) {
  var max = 0;
  rows.forEach(function (r) { var m = String(r.ItemID || '').match(/^ES(\d+)$/i); if (m) max = Math.max(max, Number(m[1])); });
  var n = String(max + 1); while (n.length < 3) n = '0' + n;
  return 'ES' + n;
}

function adminState(me) {
  adminOnly(me);
  var base = buildState(me, true), items = table('Items', true);
  base.items = items.rows.filter(function (r) { return r.ItemID; }).map(function (r) {
    return { id: norm(r.ItemID), name: r.Name, cat: r.Category, brand: r.Brand || '', cond: r.Condition || 'OK', notes: r.Notes || '',
      status: r.Status || 'In', session: String(r.Session || ''), reprint: truthy(r.Reprint), lastSeen: iso(r.LastSeen), oldId: r.OldID || '', contents: String(r.Contents || '') };
  });
  base.upcoming = boardRange(0, 30, 'board30');
  base.nextCode = nextCode(items.rows);
  base.dupOk = dupOkList();
  base.cats = Object.keys(base.items.reduce(function (o, i) { if (i.cat) o[i.cat] = 1; return o; }, {})).sort();
  return { state: base };
}

function addItem(me, b) {
  adminOnly(me);
  var items = itemsForEdit(), name = String(b.name || '').trim(), cat = String(b.cat || '').trim();
  if (!name) return { ok: false, error: 'Give the item a name.' };
  if (!cat) return { ok: false, error: 'Pick a category.' };
  var n = Math.max(1, Math.min(20, Number(b.qty) || 1)), made = [];
  for (var i = 0; i < n; i++) {
    var id = nextCode(items.rows);
    append(items, { ItemID: id, Name: name, Category: cat, Brand: String(b.brand || '').trim(), Condition: 'OK', Notes: String(b.notes || '').trim(), Status: 'In', Session: '', Reprint: true, Contents: String(b.contents || '').trim() });
    made.push(id);
  }
  return { ids: made };
}

function updateItems(me, b) {
  adminOnly(me);
  var items = itemsForEdit(), ids = (b.ids || []).map(norm), set = b.set || {}, done = 0;
  if (set.cond && TAGS.indexOf(set.cond) === -1) return { ok: false, error: 'Unknown tag.' };
  if (set.name !== undefined && !String(set.name).trim()) return { ok: false, error: 'The name cannot be empty.' };
  if (set.cond && GONE[set.cond]) {
    var outNow = items.rows.filter(function (r) { return ids.indexOf(norm(r.ItemID)) > -1 && r.Status === 'Out'; }).map(function (r) { return norm(r.ItemID); });
    if (outNow.length) return { ok: false, error: outNow.join(', ') + (outNow.length === 1 ? ' is' : ' are') + ' out on a shoot. Retire ' + (outNow.length === 1 ? 'it' : 'them') + ' after the gear is checked back.' };
  }
  items.rows.forEach(function (r) {
    if (ids.indexOf(norm(r.ItemID)) === -1) return;
    if (set.name !== undefined) setCell(items, r, 'Name', String(set.name).trim());
    if (set.cat !== undefined) setCell(items, r, 'Category', String(set.cat).trim());
    if (set.brand !== undefined) setCell(items, r, 'Brand', String(set.brand).trim());
    if (set.notes !== undefined) setCell(items, r, 'Notes', String(set.notes).trim());
    if (set.reprint !== undefined) setCell(items, r, 'Reprint', !!set.reprint);
    if (set.contents !== undefined) setCell(items, r, 'Contents', String(set.contents).trim().slice(0, 500));
    if (set.cond !== undefined) {
      // remember the day it was retired, for the check report
      if (set.cond === 'Retired' && r.Condition !== 'Retired') setCell(items, r, 'RetiredAt', new Date());
      else if (set.cond !== 'Retired' && r.Condition === 'Retired') setCell(items, r, 'RetiredAt', '');
      setCell(items, r, 'Condition', set.cond);
      // a retired item that was listed as missing is not missing any more
      if (GONE[set.cond] && r.Status === 'Missing') { setCell(items, r, 'Status', 'In'); setCell(items, r, 'Session', ''); }
    }
    done++;
  });
  return { updated: done };
}

/** Extra codes for one physical item: tagged Duplicate with a note pointing at the code that stays. */
function markDuplicates(me, b) {
  adminOnly(me);
  var items = table('Items', true), keep = norm(b.keep), drop = (b.drop || []).map(norm).filter(function (k) { return k !== keep; });
  if (!keep || !drop.length) return { ok: false, error: 'Pick the code to keep and at least one to remove.' };
  var out = items.rows.filter(function (r) { return drop.indexOf(norm(r.ItemID)) > -1 && r.Status === 'Out'; })[0];
  if (out) return { ok: false, error: norm(out.ItemID) + ' is out on a shoot. Check it back first.' };
  items.rows.forEach(function (r) {
    if (drop.indexOf(norm(r.ItemID)) === -1) return;
    setCell(items, r, 'Condition', 'Duplicate');
    setCell(items, r, 'Notes', 'Same item as ' + keep);
    if (r.Status === 'Missing') { setCell(items, r, 'Status', 'In'); setCell(items, r, 'Session', ''); }
  });
  swapKitCodes(drop, keep);
  return { removed: drop };
}

/** Several codes that live together in one box become one item: the kept code gets the new name and a new sticker, the rest are hidden. */
function combineItems(me, b) {
  adminOnly(me);
  var items = itemsForEdit(), keep = norm(b.keep), drop = (b.drop || []).map(norm).filter(function (k) { return k && k !== keep; });
  var name = String(b.name || '').trim();
  if (!keep || !drop.length) return { ok: false, error: 'Pick at least two items to combine.' };
  if (!name) return { ok: false, error: 'Give the combined item a name.' };
  var all = [keep].concat(drop), rows = items.rows.filter(function (r) { return all.indexOf(norm(r.ItemID)) > -1; });
  var out = rows.filter(function (r) { return r.Status === 'Out'; })[0];
  if (out) return { ok: false, error: norm(out.ItemID) + ' is out on a shoot. Combine after the gear is checked back.' };
  rows.forEach(function (r) {
    var k = norm(r.ItemID);
    if (k === keep) {
      setCell(items, r, 'Name', name);
      setCell(items, r, 'Notes', ('Combines ' + drop.join(', ') + (r.Notes ? '. ' + r.Notes : '')).slice(0, 400));
      setCell(items, r, 'Reprint', true);
      if (b.contents !== undefined) setCell(items, r, 'Contents', String(b.contents).trim().slice(0, 500));
      if (r.Status === 'Missing') { setCell(items, r, 'Status', 'In'); setCell(items, r, 'Session', ''); }
    } else {
      setCell(items, r, 'Condition', 'Duplicate');
      setCell(items, r, 'Notes', 'Combined into ' + keep);
      if (r.Status === 'Missing') { setCell(items, r, 'Status', 'In'); setCell(items, r, 'Session', ''); }
    }
  });
  swapKitCodes(drop, keep);
  return { keep: keep, removed: drop };
}

/** Kits that listed codes that were removed now list the code that stays. */
function swapKitCodes(drop, keep) {
  try {
    var kt = kitTable();
    kt.rows.forEach(function (r) {
      var ids = String(r.Items || '').split(',').map(norm).filter(String), changed = false;
      ids = ids.map(function (x) { if (drop.indexOf(x) > -1) { changed = true; return keep; } return x; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
      if (changed) setCell(kt, r, 'Items', ids.join(','));
    });
  } catch (e) { console.error(e); }
}

function dupOkList() { try { return JSON.parse(P().getProperty('DUP_OK') || '[]'); } catch (e) { return []; } }
/** "These are separate items": the group stops showing as a possible duplicate. */
function dupDismiss(me, b) {
  adminOnly(me);
  var l = dupOkList(), k = String(b.key || '').toLowerCase();
  if (b.undo) l = l.filter(function (x) { return x !== k; });
  else if (k && l.indexOf(k) === -1) l.push(k);
  P().setProperty('DUP_OK', JSON.stringify(l));
  return { dupOk: l };
}

/* ---------------------------------------------------------------- kits */
/** Named setups (FX3 kit, Interview lights): a list of item IDs the team picks when starting a shoot. */
function kitTable() {
  if (!book().getSheetByName('Kits')) ensureCols(book(), 'Kits', COLS.Kits);
  var t = table('Kits');
  if (t.idx.Auto === undefined) { ensureCols(book(), 'Kits', COLS.Kits); t = table('Kits'); }
  return t;
}
function kitList() {
  try {
    if (!book().getSheetByName('Kits')) return [];
    return table('Kits').rows.filter(function (r) { return r.KitID && r.Name; }).map(function (r) {
      return { id: String(r.KitID), name: String(r.Name), items: String(r.Items || '').split(',').map(norm).filter(String), auto: truthy(r.Auto), updatedBy: r.UpdatedBy || '', updatedAt: iso(r.UpdatedAt) };
    }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  } catch (e) { return []; }
}
function saveKit(me, b) {
  var name = String(b.name || '').trim();
  if (!b.id || !name) return { ok: false, error: 'Give the kit a name.' };
  var ids = (b.items || []).map(norm).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
  var t = kitTable();
  var row = t.rows.filter(function (r) { return String(r.KitID) === String(b.id); })[0];
  var vals = { KitID: b.id, Name: name, Items: ids.join(','), UpdatedBy: me.email, UpdatedAt: new Date() };
  // only the dashboard sends auto; saving from the app keeps what was set
  if (b.auto !== undefined) vals.Auto = !!b.auto;
  if (row) Object.keys(vals).forEach(function (k) { setCell(t, row, k, vals[k]); });
  else t.sh.appendRow(t.head.map(function (h) { return vals[h] !== undefined ? vals[h] : ''; }));
  return {};
}
function deleteKit(me, b) {
  var t = kitTable();
  var row = t.rows.filter(function (r) { return String(r.KitID) === String(b.id); })[0];
  if (row) t.sh.deleteRow(row._r);
  return {};
}

/** Client names for New shoot suggestions, read live from the Photo Video Board sheet (Clients tab, Active = Yes). */
var CLIENTS_SHEET = '1PHuPDvyWW8Q8Zkz90W7feWnQfd2M9grWdjX-11gve_w';
function clientList() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('clients');
  if (hit) { try { return JSON.parse(hit); } catch (e) { } }
  try {
    var sh = SpreadsheetApp.openById(CLIENTS_SHEET).getSheetByName('Clients');
    var v = sh.getDataRange().getValues(), seen = {}, out = [];
    for (var i = 1; i < v.length; i++) {
      var name = String(v[i][0] || '').trim();
      if (!name || String(v[i][2] || '').trim().toLowerCase() !== 'yes') continue;
      if (name.toLowerCase().replace(/\s+/g, '') === 'eyestudio') continue;
      if (seen[name.toLowerCase()]) continue;
      seen[name.toLowerCase()] = 1; out.push(name);
    }
    out.sort(function (a, b) { return a.localeCompare(b); });
    cache.put('clients', JSON.stringify(out), 300);
    return out;
  } catch (e) { return []; }
}

/** Adds any new Sessions columns (Board, PackDone, UpdateSentAt) the first time they are needed. */
function sessionsWith(col) {
  var st = table('Sessions');
  if (st.idx[col] === undefined) { ensureCols(book(), 'Sessions', COLS.Sessions); st = table('Sessions'); }
  return st;
}

/** Shoots planned on the Photo Video Board for today and tomorrow. Read only. Grouped by client and day. */
function boardShoots() { return boardRange(-3, 366, 'boardAll'); }

/** Board shoots from today+fromDays to today+toDays, grouped by day and client. */
function boardRange(fromDays, toDays, cacheKey) {
  var cache = CacheService.getScriptCache(), hit = cache.get(cacheKey);
  if (hit) { try { return JSON.parse(hit); } catch (e) { } }
  try {
    var ss = SpreadsheetApp.openById(CLIENTS_SHEET);
    var rows = function (name) {
      var v = ss.getSheetByName(name).getDataRange().getValues(), h = v[0].map(String);
      return v.slice(1).map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o; });
    };
    var day = function (x) { return x instanceof Date ? dateOnly(x) : String(x || '').trim().slice(0, 10); };
    var today = dateOnly(new Date()), tomorrow = dateOnly(new Date(Date.now() + toDays * 864e5)), from = dateOnly(new Date(Date.now() + fromDays * 864e5));
    var banks = {}, mails = {}, team = {};
    rows('Banks').forEach(function (r) { if (r.ID) banks[String(r.ID)] = r; });
    rows('People').forEach(function (r) { if (r.Name && r.Email) mails[String(r.Name).trim().toLowerCase()] = String(r.Email).trim().toLowerCase(); });
    people().forEach(function (p) { team[p.email] = 1; });
    var groups = {};
    rows('Plan').forEach(function (r) {
      var d = day(r.Day);
      // everything planned from today on, and the last 3 days so a shoot nobody packed in the app can still be logged
      if (String(r.Kind) !== 'shoot' || d < from || d > tomorrow || /^y/i.test(String(r.Dropped || ''))) return;
      var bank = banks[String(r['Bank ID'] || '')], client = String(bank ? bank.Client : r.Text || '').trim();
      if (!client) return;
      var key = d + '|' + client.toLowerCase(), g = groups[key];
      if (!g) g = groups[key] = { day: d, past: d < today, client: client, jobs: [], people: [], keys: [], bankIds: [], kinds: {} };
      var em = mails[String(r.Person || '').trim().toLowerCase()];
      if (em && team[em] && g.people.indexOf(em) === -1) g.people.push(em);
      if (bank) {
        var proj = String(bank.Project || '').trim(), kind = /photo/i.test(bank.Kind) ? 'photo' : /video/i.test(bank.Kind) ? 'video' : '';
        if (proj) { g.kinds[proj] = g.kinds[proj] || []; if (kind && g.kinds[proj].indexOf(kind) === -1) g.kinds[proj].push(kind); }
        if (g.bankIds.indexOf(String(r['Bank ID'])) === -1) { g.bankIds.push(String(r['Bank ID'])); g.keys.push(d + ':' + r['Bank ID']); }
      }
    });
    var out = Object.keys(groups).map(function (k) {
      var g = groups[k];
      g.jobs = Object.keys(g.kinds).map(function (pj) { var kd = g.kinds[pj].sort(); return pj + (kd.length ? ', ' + kd.join(' and ') : ''); });
      delete g.kinds;
      return g;
    }).sort(function (a, z) { return (a.day + a.client).localeCompare(z.day + z.client); });
    cache.put(cacheKey, JSON.stringify(out), 60);
    return out;
  } catch (e) { console.error(e); return []; }
}

function createSession(me, b) {
  var st = b.board ? sessionsWith('Board') : table('Sessions');
  var name = String(b.name || '').trim();
  if (!name) throw new Error('Give the shoot a name.');
  var id = String(b.id || '');
  if (!/^S[0-9A-Z-]{4,24}$/.test(id)) id = 'S' + Utilities.formatDate(new Date(), 'Asia/Dubai', 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 4).toUpperCase();
  if (st.rows.some(function (r) { return String(r.SessionID) === id; })) return { sessionId: id };
  // two phones tapped the same board shoot at once: join the shoot that already exists instead of making a second one
  if (b.board) {
    var keys = String(b.board).split(',');
    var same = st.rows.filter(function (r) { return r.Phase === 'Packing' && String(r.Board || '').split(',').some(function (k) { return keys.indexOf(k) > -1; }); })[0];
    if (same) { addToTeam(st, same, me.email); return { sessionId: String(same.SessionID), joined: true, by: first_(nameOf(same.PackedBy)) }; }
    // a phone showing an old list taps a board shoot that already went out or closed: open that one, never make a second shoot
    var done = st.rows.filter(function (r) { return String(r.Board || '').split(',').some(function (k) { return keys.indexOf(k) > -1; }); })[0];
    if (done) return { sessionId: String(done.SessionID), joined: true, phase: String(done.Phase), by: first_(nameOf(done.PackedBy)) };
  }
  var team = (b.team || []).map(function (x) { return String(x).toLowerCase(); });
  if (team.indexOf(me.email) === -1) team.unshift(me.email);
  var shoot = b.shootDate ? new Date(b.shootDate + 'T00:00:00') : new Date();
  append(st, {
    SessionID: id, ShootName: name, ShootDate: shoot, ReturnDate: '', BasedOn: b.basedOn || '', PackedBy: me.email,
    Team: team.join(', '), Phase: 'Packing', Created: new Date(), PackedAt: '', ClosedAt: '', ClosedBy: '',
    SendReport: '', ReportSent: '', ReminderSent: '', CheckStartedAt: '', SnoozeUntil: '', ReportUrl: '',
    Board: String(b.board || '').slice(0, 400)
  });
  return { sessionId: id };
}

function scanItem(me, b) {
  var items = table('Items'), st = table('Sessions'), scans = table('Scans');
  var s = findSession(st, b.sessionId);
  var code = norm(b.itemId);
  var m = itemMap(items);
  var it = m[code];
  if (!it) return { result: 'unknown', code: code };
  if (GONE[String(it.Condition || '')]) return { result: 'gone', code: code, note: String(it.Notes || '') || 'Retired, not used any more' };
  if (b.clientId && scans.rows.some(function (r) { return String(r.ClientID) === String(b.clientId); })) return { result: 'dup', item: code };
  var sid = String(s.SessionID);
  var label = code + ' ' + it.Name;
  if (s.Phase === 'Closed') {
    // a phone that was offline sends its check back scans after someone closed the shoot: clear what closing marked missing
    if (b.mode !== 'pack' && it.Status === 'Missing' && String(it.Session) === sid) {
      scanRow(scans, { item: code, session: sid, dir: 'IN', by: me.email, clientId: b.clientId, note: 'Checked back after the shoot was closed' });
      setCell(items, it, 'Status', 'In'); setCell(items, it, 'Session', ''); setCell(items, it, 'LastSeen', new Date());
      return { result: 'late', item: code, label: label };
    }
    return { result: 'closed', item: code, label: label };
  }
  // a packing screen left open while the gear is already being checked back: do not send it out again
  if (b.mode === 'pack' && s.Phase === 'Checking') return { result: 'checking', item: code, label: label };
  var method = b.typed ? 'Typed: ' + String(b.reason || 'No reason given').slice(0, 60) : b.kit ? 'Kit: ' + String(b.kit).slice(0, 60) : 'Scanned';

  if (b.mode === 'pack') {
    if (String(it.Condition) === 'Out of service') return { result: 'oos', item: code, label: label };
    if (it.Status === 'Out' && String(it.Session) === sid) return { result: 'already', item: code, label: label };
    if (it.Status === 'Out' && String(it.Session) !== sid) {
      var other = st.rows.filter(function (r) { return String(r.SessionID) === String(it.Session); })[0];
      if (!b.move) return { result: 'elsewhere', item: code, label: label, other: other ? { id: String(other.SessionID), name: other.ShootName, by: nameOf(other.PackedBy), since: iso(other.PackedAt || other.Created) } : null };
      scanRow(scans, { item: code, session: it.Session, dir: 'IN', by: me.email, note: 'Moved to ' + s.ShootName });
    }
    var found = it.Status === 'Missing';
    if (found) scanRow(scans, { item: code, session: it.Session, dir: 'IN', by: me.email, note: 'Found while packing ' + s.ShootName });
    scanRow(scans, { item: code, session: sid, dir: 'OUT', by: me.email, clientId: b.clientId, method: method });
    markSticker(items, it, b);
    setCell(items, it, 'Status', 'Out'); setCell(items, it, 'Session', sid); setCell(items, it, 'LastSeen', new Date());
    addToTeam(st, s, me.email);
    if (found) notifyFound(it, me);
    return { result: b.move ? 'moved' : (found ? 'found' : 'added'), item: code, label: label };
  }

  // checking gear back
  if (s.Phase === 'Packing' || s.Phase === 'Out') { setCell(st, s, 'Phase', 'Checking'); if (!s.CheckStartedAt) setCell(st, s, 'CheckStartedAt', new Date()); }
  var sum = sessionSummary(s, scans);
  if (sum.back[code] || sum.extra[code]) return { result: 'already', item: code, label: label };
  addToTeam(st, s, me.email);
  if (it.Status === 'Out' && String(it.Session) === sid) {
    scanRow(scans, { item: code, session: sid, dir: 'IN', by: me.email, clientId: b.clientId, method: method });
    markSticker(items, it, b);
    setCell(items, it, 'Status', 'In'); setCell(items, it, 'Session', ''); setCell(items, it, 'LastSeen', new Date());
    return { result: 'back', item: code, label: label };
  }
  var otherName = '';
  if ((it.Status === 'Out' || it.Status === 'Missing') && it.Session) {
    var o = st.rows.filter(function (r) { return String(r.SessionID) === String(it.Session); })[0];
    otherName = o ? o.ShootName : '';
    scanRow(scans, { item: code, session: it.Session, dir: 'IN', by: me.email, note: 'Came back with ' + s.ShootName });
    if (it.Status === 'Missing') notifyFound(it, me);
  }
  scanRow(scans, { item: code, session: sid, dir: 'EXTRA', by: me.email, clientId: b.clientId, note: otherName ? 'From ' + otherName : '', method: method });
  markSticker(items, it, b);
  setCell(items, it, 'Status', 'In'); setCell(items, it, 'Session', ''); setCell(items, it, 'LastSeen', new Date());
  return { result: otherName ? 'extra_other' : 'extra', item: code, label: label, otherName: otherName };
}

function removeItem(me, b) {
  var items = table('Items'), st = table('Sessions'), scans = table('Scans');
  var s = findSession(st, b.sessionId);
  var it = itemMap(items)[norm(b.itemId)];
  if (!it || String(it.Session) !== String(s.SessionID)) return { result: 'notinsession' };
  // only gear that is out on this shoot can be taken off it (not gear already back or marked missing)
  if (it.Status !== 'Out' || s.Phase === 'Closed' || s.Phase === 'Checking') return { result: 'notinsession' };
  scanRow(scans, { item: norm(b.itemId), session: String(s.SessionID), dir: 'REMOVED', by: me.email });
  setCell(items, it, 'Status', 'In'); setCell(items, it, 'Session', '');
  return { result: 'removed' };
}

var STILL_PACKING_MIN = 20;
/** People who scanned items into this shoot in the last 20 minutes and have not tapped Done packing. */
function stillPacking(s, scans, done, me) {
  var last = {}, sid = String(s.SessionID), cut = Date.now() - STILL_PACKING_MIN * 6e4;
  scans.rows.forEach(function (r) {
    if (String(r.Session) !== sid || String(r.Direction) !== 'OUT' || !(r.Timestamp instanceof Date)) return;
    var e = String(r.ScannedBy).toLowerCase();
    if (r.Timestamp.getTime() > cut && (!last[e] || r.Timestamp > last[e])) last[e] = r.Timestamp;
  });
  return Object.keys(last).filter(function (e) { return e !== me && done.indexOf(e) === -1; });
}

/** Board shoots someone marked as "no gear went out", so they stop asking to be logged. */
function boardSkips() { try { return JSON.parse(P().getProperty('BOARD_SKIP') || '[]'); } catch (e) { return []; } }
function skipBoard(me, b) {
  if (!me.isAdmin) return { ok: false, error: 'Only an admin can remove a shoot from the board list.' };
  var list = boardSkips();
  String(b.keys || '').split(',').forEach(function (k) { k = k.trim(); if (k && list.indexOf(k) === -1) list.push(k); });
  P().setProperty('BOARD_SKIP', JSON.stringify(list.slice(-300)));
  return {};
}

function confirmPacking(me, b) {
  var st = sessionsWith('PackDone'), scans = table('Scans');
  var s = findSession(st, b.sessionId);
  var sum = sessionSummary(s, scans);
  if (!Object.keys(sum.packed).length) return { ok: false, error: 'Scan at least one item first.' };
  var done = emailsOf(s.PackDone);
  if (done.indexOf(me.email) === -1) { done.push(me.email); setCell(st, s, 'PackDone', done.join(', ')); }
  if (b.allBack && (s.Phase === 'Packing' || s.Phase === 'Out')) {
    // packed after the shoot: the gear is already back, so it goes out and comes back in one go and the shoot closes
    var items = table('Items'), sid = String(s.SessionID);
    if (!s.PackedAt) setCell(st, s, 'PackedAt', new Date());
    Object.keys(sum.packed).forEach(function (k) {
      var it = items.rows.filter(function (r) { return norm(r.ItemID) === k; })[0];
      if (!it || sum.back[k] || it.Status !== 'Out' || String(it.Session) !== sid) return;
      scanRow(scans, { item: k, session: sid, dir: 'IN', by: me.email, note: 'Logged after the shoot' });
      setCell(items, it, 'Status', 'In'); setCell(items, it, 'Session', ''); setCell(items, it, 'LastSeen', new Date());
    });
    closeSession(me, { sessionId: sid });
    return {};
  }
  if (s.Phase === 'Packing') {
    // someone else is still scanning: wait for them unless this person says everyone is done
    var waiting = stillPacking(s, scans, done, me.email);
    if (waiting.length && !b.force) return { waiting: waiting.map(function (e) { return first_(nameOf(e)); }) };
    goOut(st, s, scans, me);
    return {};
  }
  // already out: items scanned after the gear out email go in a short follow up
  if (s.Phase === 'Out') sendLateItems(st, s, scans, me);
  return {};
}
function goOut(st, s, scans, me) {
  setCell(st, s, 'Phase', 'Out');
  if (!s.PackedAt) setCell(st, s, 'PackedAt', new Date());
  setCell(st, s, 'UpdateSentAt', new Date());
  try { sendPackedEmail(s, table('Items'), scans, me); } catch (e) { console.error(e); }
}
function sendLateItems(st, s, scans, me) {
  var since = Math.max(s.PackedAt instanceof Date ? s.PackedAt.getTime() : 0, s.UpdateSentAt instanceof Date ? s.UpdateSentAt.getTime() : 0);
  var sum = sessionSummary(s, scans), late = {};
  Object.keys(sum.packed).forEach(function (k) { if (new Date(sum.packed[k].at).getTime() > since) late[k] = sum.packed[k]; });
  if (!Object.keys(late).length) return;
  setCell(st, s, 'UpdateSentAt', new Date());
  try {
    var e = packedEmailHtml(s, itemMap(table('Items')), { packed: late, typed: sum.typed }, me, null, 'ADDED AFTER PACKING');
    sendMail({ to: ADMIN_EMAIL, cc: teamCc(s), subject: 'Added after packing · ' + s.ShootName + ' · ' + e.count + (e.count === 1 ? ' item' : ' items'), htmlBody: e.html, name: 'EyeStudio Loadout' });
  } catch (x) { console.error(x); }
}

function startCheck(me, b) {
  var st = table('Sessions');
  var s = findSession(st, b.sessionId);
  if (s.Phase === 'Packing' || s.Phase === 'Out') { setCell(st, s, 'Phase', 'Checking'); setCell(st, s, 'CheckStartedAt', new Date()); }
  return {};
}

function markDamaged(me, b) {
  var scans = table('Scans'), items = table('Items');
  var code = norm(b.itemId);
  var rows = scans.rows.filter(function (r) { return String(r.Session) === String(b.sessionId) && norm(r.Item) === code && (r.Direction === 'IN' || r.Direction === 'EXTRA'); });
  if (!rows.length) return { ok: false, error: 'Scan the item back first.' };
  var r = rows[rows.length - 1];
  var note = String(b.note || 'Damaged').slice(0, 500) + ' (by ' + nameOf(me.email) + ')';
  if (b.photo && /^data:image\/(jpeg|png);base64,/.test(b.photo) && b.photo.length < 4e6) {
    var bytes = Utilities.base64Decode(b.photo.split(',')[1]);
    var blob = Utilities.newBlob(bytes, 'image/jpeg', code + ' damage ' + Utilities.formatDate(new Date(), 'Asia/Dubai', 'yyyy-MM-dd HHmm') + '.jpg');
    var f = photosFolder().createFile(blob);
    note += ' Photo: ' + f.getUrl();
  }
  setCell(scans, r, 'Damaged', true);
  setCell(scans, r, 'Note', note);
  var it = itemMap(items)[code];
  if (it) setCell(items, it, 'Condition', 'Damaged');
  return {};
}

function closeSession(me, b) {
  var items = table('Items'), st = table('Sessions'), scans = table('Scans');
  var s = findSession(st, b.sessionId);
  // already closed by someone else (their phone had an old screen): no second close, no second email
  if (s.Phase === 'Closed') return { reportUrl: s.ReportUrl, already: true };
  var sid = String(s.SessionID);
  items.rows.forEach(function (it) {
    if (it.Status === 'Out' && String(it.Session) === sid) setCell(items, it, 'Status', 'Missing');
  });
  setCell(st, s, 'Phase', 'Closed'); setCell(st, s, 'ClosedAt', new Date()); setCell(st, s, 'ClosedBy', me.email);
  setCell(st, s, 'ReturnDate', new Date());
  var url = sendReport(s, items, scans);
  setCell(st, s, 'ReportSent', new Date()); setCell(st, s, 'ReportUrl', url);
  return { reportUrl: url };
}

function resendReport(me, b) {
  var items = table('Items'), st = table('Sessions'), scans = table('Scans');
  var s = findSession(st, b.sessionId);
  var url = sendReport(s, items, scans);
  setCell(st, s, 'ReportUrl', url);
  return { reportUrl: url };
}

/* ------------------------------------------------------------- emails */

function teamCc(s) {
  if (testMode()) return '';
  return String(s.Team || '').split(',').map(function (x) { return x.trim().toLowerCase(); })
    .filter(function (x) { return x && x !== ADMIN_EMAIL; }).join(',');
}

function esc(x) { return String(x === undefined || x === null ? '' : x).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

function sendReport(s, items, scans) {
  var m = itemMap(items);
  var sum = sessionSummary(s, scans);
  var packed = Object.keys(sum.packed);
  var missing = packed.filter(function (k) { return !sum.back[k]; });
  var html = reportHtml(s, m, sum, MAIL_LIGHT);
  var pdf = Utilities.newBlob(reportHtml(s, m, sum, MAIL_LIGHT, true), 'text/html', 'report.html').getAs('application/pdf')
    .setName(dateOnly(s.ShootDate) + ' ' + s.ShootName + ' report.pdf');
  var file = DriveApp.getFolderById(prop('REPORTS_FOLDER')).createFile(pdf);
  var subject = (missing.length ? missing.length + ' missing · ' : 'All back · ') + s.ShootName;
  sendMail({
    to: ADMIN_EMAIL, cc: teamCc(s), subject: subject, htmlBody: html, attachments: [pdf], name: 'EyeStudio Loadout'
  });
  return file.getUrl();
}

function notifyFound(it, me) {
  sendMail({
    to: ADMIN_EMAIL, subject: 'Found: ' + norm(it.ItemID) + ' ' + it.Name,
    htmlBody: '<div style="font-family:Arial,sans-serif">' + esc(nameOf(me.email)) + ' just scanned <b>' + esc(norm(it.ItemID) + ' ' + it.Name) + '</b>, which was marked missing. It is now back in.</div>',
    name: 'EyeStudio Loadout'
  });
}

/* --------------------------------------------------- hourly reminder */

function hourly() {
  try { checkReminders(); } catch (e) { console.error(e); }
  var nowD = new Date();
  if (nowD.getDate() === 1 && nowD.getHours() === 3) archiveOldScans();
  var st = table('Sessions'), scans = table('Scans');
  var now = Date.now();
  // someone tapped Done packing but the other packer never did: once nobody has scanned for 30 minutes, the shoot goes out
  st.rows.forEach(function (s) {
    if (!s.SessionID || s.Phase !== 'Packing' || !emailsOf(s.PackDone).length) return;
    var sid = String(s.SessionID), lastScan = 0;
    scans.rows.forEach(function (r) { if (String(r.Session) === sid && r.Timestamp instanceof Date) lastScan = Math.max(lastScan, r.Timestamp.getTime()); });
    if (now - lastScan > 30 * 6e4) { try { goOut(st, s, scans, { email: emailsOf(s.PackDone)[0] }); } catch (e) { console.error(e); } }
  });
  st.rows.forEach(function (s) {
    if (!s.SessionID || s.Phase === 'Closed') return;
    var due = dueTime(s);
    if (now < due) return;
    if (s.ReminderSent instanceof Date && now - s.ReminderSent.getTime() < 24 * 36e5) return;
    var sum = sessionSummary(s, scans);
    var count = Object.keys(sum.packed).length - Object.keys(sum.back).length;
    if (count <= 0 && s.Phase === 'Packing') return;
    var link = (prop('API_URL') || ScriptApp.getService().getUrl()) + '?a=snooze&s=' + encodeURIComponent(s.SessionID) + '&sig=' + sign('snooze' + s.SessionID);
    sendMail({
      to: ADMIN_EMAIL, cc: teamCc(s), name: 'EyeStudio Loadout',
      subject: 'Not checked back yet · ' + s.ShootName,
      htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px">' + count + ' items from <b>' + esc(s.ShootName) + '</b> are still out.<br><br>' +
        'Open Loadout and check the gear back.<br><br>Still shooting? <a href="' + link + '">Remind me tomorrow instead</a>.</div>'
    });
    setCell(st, s, 'ReminderSent', new Date());
  });
}

function snoozeFromEmail(id, sig) {
  if (!id || sign('snooze' + id) !== sig) return HtmlService.createHtmlOutput('<p style="font-family:Arial">This link is not valid.</p>');
  var st = table('Sessions');
  var s = findSession(st, id);
  setCell(st, s, 'SnoozeUntil', new Date(Date.now() + 864e5));
  return HtmlService.createHtmlOutput('<div style="font-family:Arial;font-size:18px;padding:40px">Okay. We will remind you about <b>' + esc(s.ShootName) + '</b> tomorrow.</div>');
}

function photosFolder() {
  var id = prop('PHOTOS_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { } }
  var f = DriveApp.getFolderById(MAIN_FOLDER).createFolder('Damage Photos');
  P().setProperty('PHOTOS_FOLDER', f.getId());
  return f;
}

function deleteSession(me, b) {
  if (!me.isAdmin) return { ok: false, error: 'Only Chamath can delete sessions.' };
  var items = table('Items'), st = table('Sessions'), scans = table('Scans');
  var s = findSession(st, b.sessionId);
  var sid = String(s.SessionID);
  items.rows.forEach(function (it) {
    if (String(it.Session) === sid) { setCell(items, it, 'Status', 'In'); setCell(items, it, 'Session', ''); }
  });
  var dead = scans.rows.filter(function (r) { return String(r.Session) === sid; }).map(function (r) { return r._r; });
  dead.sort(function (a, c) { return c - a; }).forEach(function (rowNum) { scans.sh.deleteRow(rowNum); });
  st.sh.deleteRow(s._r);
  return {};
}

/** Once a month: moves scans of sessions closed more than a year ago, and check ticks older than 90 days, to "Scans Archive", so the app stays fast. */
function archiveOldScans() {
  var st = table('Sessions'), scans = table('Scans');
  var cutoff = Date.now() - 365 * 864e5;
  var old = {};
  st.rows.forEach(function (s) { if (s.Phase === 'Closed' && s.ClosedAt instanceof Date && s.ClosedAt.getTime() < cutoff) old[String(s.SessionID)] = 1; });
  // equipment check ticks are only needed for a while: the report PDF keeps the full list
  if (book().getSheetByName('Checks')) table('Checks').rows.forEach(function (c) { if (c.Status === 'Done' && c.DoneAt instanceof Date && c.DoneAt.getTime() < Date.now() - 90 * 864e5) old[String(c.CheckID)] = 1; });
  var move = scans.rows.filter(function (r) { return old[String(r.Session)]; });
  if (!move.length) return 'Nothing to archive';
  var ss = book();
  var arch = ss.getSheetByName('Scans Archive');
  if (!arch) { arch = ss.insertSheet('Scans Archive'); arch.getRange(1, 1, 1, scans.head.length).setValues([scans.head]).setFontWeight('bold'); arch.setFrozenRows(1); }
  var values = move.map(function (r) { return scans.head.map(function (h) { return r[h] === undefined ? '' : r[h]; }); });
  arch.getRange(arch.getLastRow() + 1, 1, values.length, scans.head.length).setValues(values);
  move.map(function (r) { return r._r; }).sort(function (a, c) { return c - a; }).forEach(function (n) { scans.sh.deleteRow(n); });
  return 'Archived ' + move.length + ' scans';
}

/** Typed in because the sticker is gone or broken: put it on the reprint list. A real scan later clears it. */
function markSticker(items, it, b) {
  if (items.idx.Reprint === undefined) return;
  if (b.typed) { if (/sticker/i.test(String(b.reason || ''))) setCell(items, it, 'Reprint', true); }
  else if (truthy(it.Reprint)) setCell(items, it, 'Reprint', false);
}

function clearReprint(me, b) {
  if (!me.isAdmin) return { ok: false, error: 'Only Chamath can clear the reprint list.' };
  var items = table('Items');
  var ids = (b.ids || []).map(norm);
  items.rows.forEach(function (it) { if (truthy(it.Reprint) && (!ids.length || ids.indexOf(norm(it.ItemID)) > -1)) setCell(items, it, 'Reprint', false); });
  return {};
}

var CAT_ORDER = ['Camera', 'Lens', 'Light', 'Stand / Tripod', 'Bag', 'Gimbal', 'Drone', 'Mic', 'Battery', 'Charger', 'Memory Card', 'Lens Filter', 'Cable', 'Miscellaneous', 'New Equipment (2026)'];
var CAT_NAMES = { 'Camera': 'Cameras', 'Lens': 'Lenses', 'Light': 'Lights', 'Stand / Tripod': 'Stands and tripods', 'Bag': 'Bags', 'Gimbal': 'Gimbals', 'Drone': 'Drones', 'Mic': 'Mics', 'Battery': 'Batteries', 'Charger': 'Chargers', 'Memory Card': 'Memory cards', 'Lens Filter': 'Lens filters', 'Cable': 'Cables', 'Miscellaneous': 'Other', 'New Equipment (2026)': 'New equipment' };

/* ------------------------------------------------ email look (dark like the app, light for the printable PDF) */
var MAIL_DARK = { bg: '#0B0C11', card: '#181A23', line: '#262935', text: '#F5F6FA', muted: '#9A9DA8', yellow: '#FFD43B', violet: '#9D8CFF', red: '#FF5C7A', green: '#3DDC84', warn: '#2A2512' };
var MAIL_LIGHT = { bg: '#FFFFFF', card: '#F5F6FA', line: '#E3E4EA', text: '#111111', muted: '#666A75', yellow: '#8A6D00', violet: '#5B4BD6', red: '#C0264A', green: '#1E8C4E', warn: '#FFF6DD' };

function mailShell(T, inner, pre) {
  return (pre ? '<div style="display:none;max-height:0;overflow:hidden;opacity:0">' + esc(pre) + '</div>' : '') + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + T.bg + '" style="background:' + T.bg + '"><tr><td align="center" style="padding:32px 20px 40px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;font-family:-apple-system,Helvetica,Arial,sans-serif;color:' + T.text + ';font-size:15px;line-height:1.5"><tr><td>' + inner + '</td></tr></table></td></tr></table>';
}
function mailHead(T, eyebrow, color, title, meta) {
  return '<div style="font-size:11px;font-weight:bold;letter-spacing:.12em;color:' + color + '">' + eyebrow + '</div>' +
    '<div style="font-size:28px;line-height:1.15;letter-spacing:-.02em;font-weight:bold;margin:8px 0 10px;color:' + T.text + '">' + esc(title) + '</div>' +
    '<div style="color:' + T.muted + ';font-size:14px;line-height:1.7;margin:0 0 28px">' + meta + '</div>';
}
function mailSection(T, label, color, n) {
  return '<div style="margin:26px 0 8px 4px;font-size:11px;font-weight:bold;letter-spacing:.1em;color:' + (color || T.muted) + '">' + label.toUpperCase() + (n !== undefined ? ' · ' + n : '') + '</div>';
}
/** One card of items, one line each. by(k) returns { who, note, typed }: who sits on the right, note (if any) under the name. */
function mailItems(T, m, list, accent, by, head) {
  if (!list.length) return '<div style="color:' + T.muted + ';font-size:13px;margin-left:4px">None</div>';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + T.card + '" style="background:' + T.card + ';border-radius:16px;border-collapse:separate">' +
    list.map(function (k, i) {
      var l = (by && by(k)) || {};
      var h = head ? head(k, i) : '';
      var top = i && !h ? 'border-top:1px solid ' + T.line + ';' : '';
      return (h ? '<tr><td colspan="3" style="' + (i ? 'border-top:1px solid ' + T.line + ';' : '') + 'padding:' + (i ? 16 : 14) + 'px 16px 2px;font-size:11px;font-weight:bold;letter-spacing:.1em;color:' + T.muted + '">' + h + '</td></tr>' : '') +
        '<tr><td valign="top" style="' + top + 'padding:12px 0 12px 16px;width:56px;white-space:nowrap;font-weight:bold;font-size:13px;line-height:1.45;color:' + accent + '">' + esc(k) + '</td>' +
        '<td valign="top" style="' + top + 'padding:12px 8px;font-size:14px;line-height:1.45;color:' + T.text + '">' + esc((m[k] || {}).Name || 'Unknown item') +
        (l.note ? '<div style="font-size:12px;margin-top:2px;color:' + (l.typed ? T.yellow : T.muted) + '">' + esc(l.note) + '</div>' : '') + '</td>' +
        '<td valign="top" align="right" style="' + top + 'padding:12px 16px 12px 0;white-space:nowrap;font-size:12px;line-height:1.7;color:' + (l.typed ? T.yellow : T.muted) + '">' + esc(l.who || '') + '</td></tr>';
    }).join('') + '</table>';
}
function mailTypedNote(T, list, sum) {
  if (!list.length) return '';
  return '<div style="background:' + T.warn + ';border-radius:16px;padding:14px 16px;margin:12px 0 0;color:' + T.yellow + ';font-size:14px;line-height:1.5"><b>' + list.length + ' typed in by hand, not scanned:</b> ' +
    list.map(function (k) { return '<span style="white-space:nowrap">' + esc(k) + '</span>'; }).join(', ') + '</div>';
}
function whoLine(verb, rec) {
  if (!rec) return null;
  var who = (verb ? verb + ' ' : '') + nameOf(rec.by);
  return rec.typed ? { who: who, note: 'Typed in · ' + rec.typed, typed: true } : { who: who };
}
function teamNames(s) { return String(s.Team || '').split(',').map(function (e) { return nameOf(e.trim()); }).filter(String).join(', '); }

/* Light, plain layout shared by the shoot emails and reports: the answer first, then only what needs a look. */
var LF = 'font-family:-apple-system,Helvetica,Arial,sans-serif;';
function liteShell(T, inner, pre) {
  return (pre ? '<div style="display:none;max-height:0;overflow:hidden;opacity:0">' + esc(pre) + '</div>' : '') +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + T.bg + '" style="background:' + T.bg + '"><tr><td align="center" style="padding:24px 16px 32px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;' + LF + 'color:' + T.text + ';font-size:15px;line-height:1.5"><tr><td>' + inner + '</td></tr></table></td></tr></table>';
}
function liteHead(T, eyebrow, title, meta) {
  return '<div style="' + LF + 'font-size:11px;font-weight:bold;letter-spacing:.12em;color:' + T.violet + '">' + esc(eyebrow) + '</div>' +
    '<div style="' + LF + 'font-size:26px;font-weight:bold;margin:6px 0 4px;color:' + T.text + '">' + esc(title) + '</div>' +
    '<div style="' + LF + 'font-size:14px;color:' + T.muted + ';margin:0 0 18px">' + meta + '</div>';
}
function liteAnswer(T, color, big, sub) {
  return '<div style="' + LF + 'border-left:4px solid ' + color + ';padding:4px 0 4px 14px;margin:0 0 18px">' +
    '<div style="font-size:18px;font-weight:bold;color:' + color + '">' + big + '</div>' +
    (sub ? '<div style="font-size:14px;color:' + T.muted + ';margin-top:3px">' + sub + '</div>' : '') + '</div>';
}
function liteTiles(T, tiles) {
  var w = Math.floor(100 / tiles.length) + '%';
  return '<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr>' + tiles.map(function (t) {
    return '<td width="' + w + '" align="center" style="border:1px solid ' + T.line + ';padding:12px 4px"><div style="' + LF + 'font-size:24px;font-weight:bold;color:' + t[2] + '">' + t[0] + '</div><div style="' + LF + 'font-size:12px;margin-top:2px;color:' + T.muted + '">' + t[1] + '</div></td>';
  }).join('') + '</tr></table>';
}
function liteSection(T, title, color, count, why) {
  return '<div style="' + LF + 'margin:30px 0 4px;font-size:17px;font-weight:bold;color:' + (color || T.text) + '">' + esc(title) + (count !== undefined ? ' <span style="color:' + T.muted + ';font-weight:normal">(' + count + ')</span>' : '') + '</div>' +
    (why ? '<div style="' + LF + 'font-size:13px;line-height:1.5;color:' + T.muted + ';margin:0 0 8px">' + why + '</div>' : '');
}
/** fn(k) gives { color, note, noteColor, who }; head(k, i) gives a small group heading before a row. */
function liteRows(T, m, list, fn, head) {
  return '<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;' + LF + '">' + list.map(function (k, i) {
    var l = fn(k) || {}, h = head ? head(k, i) : '';
    return (h ? '<tr><td colspan="3" style="padding:' + (i ? 14 : 4) + 'px 0 4px;font-size:13px;font-weight:bold;color:' + T.text + '">' + h + '</td></tr>' : '') +
      '<tr><td valign="top" style="border-top:1px solid ' + T.line + ';padding:9px 10px 9px 0;width:52px;font-size:13px;font-weight:bold;color:' + (l.color || T.text) + '">' + esc(k) + '</td>' +
      '<td valign="top" style="border-top:1px solid ' + T.line + ';padding:9px 8px;font-size:14px;line-height:1.45;color:' + T.text + '">' + esc((m[k] || {}).Name || 'Unknown item') +
      (l.note ? '<div style="font-size:13px;margin-top:2px;color:' + (l.noteColor || T.muted) + '">' + l.note + '</div>' : '') + '</td>' +
      '<td valign="top" align="right" style="border-top:1px solid ' + T.line + ';padding:9px 0 9px 8px;white-space:nowrap;font-size:12px;color:' + T.muted + '">' + esc(l.who || '') + '</td></tr>';
  }).join('') + '<tr><td colspan="3" style="border-top:1px solid ' + T.line + ';font-size:1px;line-height:1px">&nbsp;</td></tr></table>';
}
/** A list split by type. fold: each type is a dropdown (closed) in the email; mail apps that cannot fold show it open. */
function liteGrouped(T, m, codes, fn, fold) {
  var num = function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); };
  var groups = {};
  codes.forEach(function (k) { var c = (m[k] && m[k].Category) || 'Miscellaneous'; if (CAT_ORDER.indexOf(c) === -1) c = 'Miscellaneous'; (groups[c] = groups[c] || []).push(k); });
  var out = '';
  CAT_ORDER.forEach(function (c) {
    if (!groups[c]) return;
    var list = groups[c].sort(num);
    var flag = list.some(function (k) { return (fn(k) || {}).note; });
    var label = esc(CAT_NAMES[c] || c) + ' <span style="color:' + T.muted + ';font-weight:normal">(' + list.length + ')</span>' + (flag ? ' <span style="color:' + T.red + ';font-weight:normal">· needs a look</span>' : '');
    if (fold) {
      out += '<details style="border-top:1px solid ' + T.line + '"' + (flag ? ' open' : '') + '><summary style="' + LF + 'cursor:pointer;padding:12px 0;font-size:14px;font-weight:bold;color:' + T.text + '">' + label + '</summary>' +
        liteRows(T, m, list, fn) + '</details>';
    } else {
      out += '<div style="' + LF + 'padding:14px 0 4px;font-size:13px;font-weight:bold;color:' + T.text + '">' + label + '</div>' + liteRows(T, m, list, fn);
    }
  });
  return out + (fold ? '<div style="border-top:1px solid ' + T.line + ';font-size:1px;line-height:1px">&nbsp;</div>' : '');
}
function liteFoot(T, txt) { return '<div style="' + LF + 'color:' + T.muted + ';font-size:11px;margin:30px 0 0">' + txt + '</div>'; }
function liteList(names) { return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names.join(''); }
function shootMeta(s) { var team = teamNames(s); return 'Shoot on ' + esc(dayLabel(s.ShootDate)) + (team ? ' · Team: ' + esc(team) : ''); }

/** Email when packing is confirmed: one line saying what went out, stickers to fix, then the list by type. */
function packedEmailHtml(s, m, sum, me, T, eyebrow) {
  T = T || MAIL_LIGHT;
  var num = function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); };
  var late = !!eyebrow;
  var codes = Object.keys(sum.packed);
  var when = Utilities.formatDate(s.PackedAt instanceof Date && !late ? s.PackedAt : new Date(), 'Asia/Dubai', "EEE d MMM 'at' HH:mm");
  var typed = codes.filter(function (k) { return sum.packed[k].typed; }).sort(num);
  var packerList = codes.map(function (k) { return nameOf(sum.packed[k].by); }).filter(function (n, i, a) { return n && a.indexOf(n) === i; });
  if (!packerList.length) packerList = [nameOf(me.email)];
  var packers = liteList(packerList);
  var n = codes.length, items = n === 1 ? ' item' : ' items';
  var inner = liteHead(T, late ? 'ADDED AFTER PACKING' : 'GEAR OUT', s.ShootName, shootMeta(s)) +
    liteAnswer(T, T.violet, late ? n + ' more' + items + (n === 1 ? ' was' : ' were') + ' added after packing.' : n + items + ' went out for this shoot.', 'Packed by ' + esc(packers) + ', ' + when + '.');
  if (typed.length) inner += liteSection(T, 'Stickers to fix', T.yellow, typed.length, 'Typed in by hand because the sticker was missing, damaged or would not scan. These need new stickers.') +
    liteRows(T, m, typed, function (k) { return { color: T.yellow, note: esc(sum.packed[k].typed), who: nameOf(sum.packed[k].by) }; });
  inner += liteSection(T, late ? 'Added' : 'What went out', null, n, 'Tap a type to see its items.') +
    liteGrouped(T, m, codes, function (k) { return { who: packerList.length > 1 ? nameOf(sum.packed[k].by) : '' }; }, true);
  if (!late) inner += '<div style="' + LF + 'font-size:14px;line-height:1.6;color:' + T.muted + ';margin:26px 0 0">After the shoot, open Loadout and tap Check gear back. If it is not checked back within a day, a reminder goes out.</div>';
  inner += liteFoot(T, 'EyeStudio Loadout · Shoot ' + esc(s.SessionID));
  return { html: liteShell(T, inner, n + items + ' packed by ' + packers + (typed.length ? '. ' + typed.length + ' typed in by hand.' : '')), count: n };
}

/** Report when a shoot is closed: the answer first, then missing, damaged, extra and stickers to fix. No full list. */
function reportHtml(s, m, sum, T, forPdf) {
  T = T || MAIL_LIGHT;
  var num = function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); };
  var packed = Object.keys(sum.packed).sort(num);
  var back = packed.filter(function (k) { return sum.back[k]; });
  var missing = packed.filter(function (k) { return !sum.back[k]; });
  var extra = Object.keys(sum.extra).sort(num);
  var dmg = Object.keys(sum.damaged).sort(num);
  var typed = Object.keys(sum.typed).sort(num);
  var closed = Utilities.formatDate(s.ClosedAt ? new Date(s.ClosedAt) : new Date(), 'Asia/Dubai', "EEE d MMM 'at' HH:mm");
  var items = function (x) { return x + (x === 1 ? ' item' : ' items'); };
  var logged = back.length && back.every(function (k) { return sum.back[k].note === 'Logged after the shoot'; });
  var inner = liteHead(T, logged ? 'LOGGED AFTER THE SHOOT' : 'SHOOT CLOSED', s.ShootName, shootMeta(s)) +
    (logged ? '<div style="' + LF + 'font-size:13px;line-height:1.5;color:' + T.muted + ';margin:-8px 0 16px">This shoot was not packed in the app before it went out. ' + esc(nameOf(s.ClosedBy)) + ' scanned what was taken once the gear was back.</div>' : '') +
    liteAnswer(T, missing.length ? T.red : T.green,
      missing.length ? items(missing.length) + (missing.length === 1 ? ' is' : ' are') + ' missing.' : logged ? items(packed.length) + ' went out and ' + (packed.length === 1 ? 'is' : 'are') + ' back.' : (packed.length === 1 ? 'The 1 item is back.' : 'All ' + packed.length + ' items are back.'),
      back.length + ' of ' + packed.length + ' checked back' + (dmg.length ? ', ' + dmg.length + ' damaged' : '') + '. Closed by ' + esc(nameOf(s.ClosedBy)) + ', ' + closed + '.') +
    liteTiles(T, [[packed.length, 'Packed', T.text], [back.length, 'Back', T.violet], [missing.length, 'Missing', missing.length ? T.red : T.muted], [dmg.length, 'Damaged', dmg.length ? T.red : T.muted]]);
  if (missing.length) inner += liteSection(T, 'Missing', T.red, missing.length, 'Packed for this shoot but not checked back. Please look for these.') +
    liteRows(T, m, missing, function (k) { return { color: T.red, who: 'Packed by ' + nameOf(sum.packed[k].by) }; });
  if (dmg.length) inner += liteSection(T, 'Damaged', T.red, dmg.length, 'Marked as damaged when checked back.') +
    liteRows(T, m, dmg, function (k) { return { color: T.red, note: problemHtml(T, String(sum.damaged[k]).replace(/^Damaged\s*$/, '')), noteColor: T.muted, who: sum.damagedBy[k] ? nameOf(sum.damagedBy[k]) : '' }; });
  if (extra.length) inner += liteSection(T, 'Came back extra', null, extra.length, 'Checked back with this shoot but not packed for it.') +
    liteRows(T, m, extra, function (k) { return { who: nameOf(sum.extra[k].by) }; });
  if (typed.length) inner += liteSection(T, 'Stickers to fix', T.yellow, typed.length, 'Typed in by hand because the sticker was missing, damaged or would not scan. These need new stickers.') +
    liteRows(T, m, typed, function (k) { var t = sum.typed[k]; return { color: T.yellow, note: esc(t.reason) + ' · at ' + t.step, who: nameOf(t.by) }; });
  if (back.length) {
    var checkers = back.map(function (k) { return sum.back[k].by; }).filter(function (e, i, a) { return e && a.indexOf(e) === i; });
    inner += liteSection(T, 'What came back', null, back.length, 'Everything packed for this shoot that was checked back' + (checkers.length === 1 ? ' by ' + esc(nameOf(checkers[0])) : '') + '.' + (forPdf ? '' : ' Tap a type to see its items.')) +
      liteGrouped(T, m, back, function (k) { return { color: sum.damaged[k] ? T.red : '', note: sum.damaged[k] ? 'Damaged' : '', noteColor: T.red, who: checkers.length > 1 ? nameOf(sum.back[k].by) : '' }; }, !forPdf);
  }
  inner += liteFoot(T, 'EyeStudio Loadout · Shoot ' + esc(s.SessionID));
  return liteShell(T, inner, (missing.length ? items(missing.length) + ' missing' : 'All back') + '. ' + back.length + ' of ' + packed.length + ' back' + (dmg.length ? ', ' + dmg.length + ' damaged' : '') + '.');
}

function sendPackedEmail(s, items, scans, me) {
  var e = packedEmailHtml(s, itemMap(items), sessionSummary(s, scans), me);
  sendMail({ to: ADMIN_EMAIL, cc: teamCc(s), subject: 'Gear out · ' + s.ShootName + ' · ' + e.count + ' items', htmlBody: e.html, name: 'EyeStudio Loadout' });
}

/* ------------------------------------------------------- weekly equipment check */
/** One check at a time. Admin picks the day and the people; both can change until it is finished.
 *  Each tick is a Scans row with Session = CheckID and Direction SEEN. Finishing marks anything not seen as Missing. */
function checkTable() {
  if (!book().getSheetByName('Checks')) ensureCols(book(), 'Checks', COLS.Checks);
  return table('Checks');
}
function findCheck(t, id) {
  var c = t.rows.filter(function (r) { return String(r.CheckID) === String(id); })[0];
  if (!c) throw new Error('Check not found');
  return c;
}
function emailsOf(v) { return String(v || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(String); }
function checkTo() { var v = emailsOf(prop('CHECK_TO')); return v.length ? v : [ADMIN_EMAIL]; }
function dayLabel(d) { return d ? Utilities.formatDate(d instanceof Date ? d : new Date(d), 'Asia/Dubai', 'EEE d MMM') : ''; }
function namesOf(list) {
  var n = list.map(function (e) { return first_(nameOf(e)); });
  return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
}
function first_(n) { return String(n || '').split(' ')[0]; }

/** seen: { code: { by, at, typed, problem } }, found: codes that were missing and turned up in this check */
function checkSummaries(ids, scans) {
  var out = {};
  Object.keys(ids).forEach(function (id) { out[id] = { seen: {}, found: {}, backin: {} }; });
  scans.rows.forEach(function (r) {
    var sid = String(r.Session), d = String(r.Direction);
    if (d === 'SEEN' && out[sid]) {
      var m = String(r.Method || '');
      out[sid].seen[norm(r.Item)] = { by: r.ScannedBy, at: iso(r.Timestamp), typed: m.indexOf('Typed') === 0 ? m.replace(/^Typed:\s*/, '') : '', problem: truthy(r.Damaged) ? String(r.Note || 'Problem') : '', auto: m.indexOf('Auto') === 0 };
    }
    if (d === 'IN') {
      var f = String(r.Note || '').match(/^(Found in|Back in from) the equipment check (W\S+)$/);
      if (f && out[f[2]]) out[f[2]][f[1] === 'Found in' ? 'found' : 'backin'][norm(r.Item)] = String(r.Session);
    }
  });
  // new gear that was never scanned before this check did not go missing, so it is not "found again"
  Object.keys(out).forEach(function (id) {
    var o = out[id];
    Object.keys(o.found).forEach(function (k) {
      var at = o.seen[k] ? new Date(o.seen[k].at).getTime() : Infinity;
      var before = scans.rows.some(function (r) {
        return norm(r.Item) === k && String(r.Session) !== id && ['SEEN', 'OUT', 'IN'].indexOf(String(r.Direction)) > -1 &&
          !/^Found in the equipment check /.test(String(r.Note || '')) && new Date(r.Timestamp).getTime() < at;
      });
      if (!before) delete o.found[k];
    });
  });
  return out;
}

/** Items that have not left the office since the last finished check count as checked on their own:
 *  seen in that check (with no problem), no packing scan since, and still In. Scanning one still records a real tick. */
function autoSeen(c, scans, items) {
  // off: every item has to be scanned in every check, nothing is counted on its own
  return {};
  var id = String(c.CheckID);
  var prev = checkTable().rows.filter(function (r) { return r.Status === 'Done' && String(r.CheckID) !== id && r.DoneAt instanceof Date; })
    .sort(function (a, z) { return z.DoneAt.getTime() - a.DoneAt.getTime(); })[0];
  if (!prev) return {};
  // the first check of each month is a full check: everything gets scanned again
  if (fullCheck(c, prev)) return {};
  var want = {}; want[String(prev.CheckID)] = 1;
  var prevSeen = checkSummaries(want, scans)[String(prev.CheckID)].seen;
  var lastOut = {};
  scans.rows.forEach(function (r) {
    if (String(r.Direction) !== 'OUT' || !(r.Timestamp instanceof Date)) return;
    var k = norm(r.Item); lastOut[k] = Math.max(lastOut[k] || 0, r.Timestamp.getTime());
  });
  var out = {}, since = prev.DoneAt.getTime();
  items.rows.forEach(function (it) {
    if (!it.ItemID || it.Status !== 'In' || it.Condition === 'Out of service') return;
    var k = norm(it.ItemID), p = prevSeen[k];
    if (!p || p.problem) return;
    var seenAt = new Date(p.at).getTime() || since;
    if (lastOut[k] && lastOut[k] >= Math.min(seenAt, since)) return;
    out[k] = { by: '', at: iso(prev.DoneAt), typed: '', problem: '', auto: true, since: String(prev.CheckID) };
  });
  return out;
}
function monthOf(d) { return Utilities.formatDate(d instanceof Date ? d : new Date(d || Date.now()), 'Asia/Dubai', 'yyyy-MM'); }
function fullCheck(c, prev) {
  if (prev === undefined) {
    var id = String(c.CheckID);
    prev = checkTable().rows.filter(function (r) { return r.Status === 'Done' && String(r.CheckID) !== id && r.DoneAt instanceof Date; })
      .sort(function (a, z) { return z.DoneAt.getTime() - a.DoneAt.getTime(); })[0];
  }
  return !prev || monthOf(c.Date) !== monthOf(prev.Date);
}
function withAuto(c, seen, scans, items) {
  var a = autoSeen(c, scans, items);
  Object.keys(a).forEach(function (k) { if (!seen[k]) seen[k] = a[k]; });
  return seen;
}
function appendMany(t, objs) {
  if (!objs.length) return;
  var vals = objs.map(function (o) { return t.head.map(function (h) { return o[h] === undefined ? '' : o[h]; }); });
  var start = t.sh.getLastRow() + 1;
  t.sh.getRange(start, 1, vals.length, t.head.length).setValues(vals);
  objs.forEach(function (o, i) { o._r = start + i; t.rows.push(o); });
}

function checkList(scans, all) {
  try {
    if (!book().getSheetByName('Checks')) return [];
    var rows = table('Checks').rows.filter(function (r) { return r.CheckID; });
    rows.sort(function (a, b) { return (dateOnly(b.Date) + iso(b.CreatedAt)).localeCompare(dateOnly(a.Date) + iso(a.CreatedAt)); });
    if (!all) rows = rows.slice(0, 20);
    var want = {};
    rows.forEach(function (r) { if (r.Status !== 'Done') want[String(r.CheckID)] = 1; });
    var sums = checkSummaries(want, scans);
    var items = Object.keys(want).length ? table('Items') : null;
    return rows.map(function (r) {
      var id = String(r.CheckID), counts = {};
      try { counts = JSON.parse(r.Counts || '{}'); } catch (e) { }
      return {
        id: id, date: dateOnly(r.Date), people: emailsOf(r.People), status: String(r.Status || 'Planned'), createdBy: r.CreatedBy || '',
        startedAt: iso(r.StartedAt), doneAt: iso(r.DoneAt), doneBy: r.DoneBy || '', reportUrl: r.ReportUrl || '', counts: counts,
        seen: sums[id] ? (items ? withAuto(r, sums[id].seen, scans, items) : sums[id].seen) : {},
        full: r.Status !== 'Done' ? fullCheck(r) : false
      };
    });
  } catch (e) { return []; }
}

function planCheck(me, b) {
  if (!me.isAdmin) return { ok: false, error: 'Only Chamath can plan the check.' };
  var date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : dateOnly(new Date());
  var ppl = (b.people || []).map(function (x) { return String(x).trim().toLowerCase(); })
    .filter(function (x, i, a) { return x && a.indexOf(x) === i && person(x); });
  if (!ppl.length) return { ok: false, error: 'Pick who is doing the check.' };
  var t = checkTable();
  var row = t.rows.filter(function (r) { return String(r.CheckID) === String(b.id); })[0] ||
    t.rows.filter(function (r) { return r.CheckID && r.Status !== 'Done'; })[0];
  var day = new Date(date + 'T00:00:00'), today = dateOnly(new Date());
  if (row) {
    if (row.Status === 'Done') return { ok: false, error: 'This check is already finished.' };
    var was = { date: dateOnly(row.Date), people: emailsOf(row.People) };
    setCell(t, row, 'Date', day); setCell(t, row, 'People', ppl.join(', '));
    if (was.date !== date) { setCell(t, row, 'NotifiedAt', date === today ? new Date() : ''); setCell(t, row, 'ReminderSent', ''); }
    // no email when a check is planned or changed: admins tell the team themselves
    return { checkId: String(row.CheckID) };
  }
  var id = /^W[0-9A-Z-]{4,24}$/.test(String(b.id || '')) ? String(b.id) : 'W' + Utilities.formatDate(new Date(), 'Asia/Dubai', 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 4).toUpperCase();
  var c = append(t, {
    CheckID: id, Date: day, People: ppl.join(', '), Status: 'Planned', CreatedBy: me.email, CreatedAt: new Date(),
    StartedAt: '', DoneAt: '', DoneBy: '', ReportUrl: '', NotifiedAt: date === today ? new Date() : '', ReminderSent: '', Counts: ''
  });
  return { checkId: id };
}

function cancelCheck(me, b) {
  if (!me.isAdmin) return { ok: false, error: 'Only Chamath can cancel the check.' };
  var t = checkTable(), c = findCheck(t, b.checkId);
  if (c.Status === 'Done') return { ok: false, error: 'This check is already finished.' };
  var scans = table('Scans'), id = String(c.CheckID);
  scans.rows.filter(function (r) { return String(r.Session) === id && String(r.Direction) === 'SEEN'; })
    .map(function (r) { return r._r; }).sort(function (a, z) { return z - a; }).forEach(function (n) { scans.sh.deleteRow(n); });
  try { sendCheckCancelled(c, me); } catch (e) { console.error(e); }
  t.sh.deleteRow(c._r);
  return {};
}

function checkScan(me, b) {
  var t = checkTable(), c = findCheck(t, b.checkId);
  var items = table('Items'), scans = table('Scans');
  var code = norm(b.itemId), it = itemMap(items)[code];
  if (!it) return { result: 'unknown', code: code };
  if (GONE[String(it.Condition || '')]) return { result: 'gone', code: code, note: String(it.Notes || '') || 'Retired, not used any more' };
  if (c.Status === 'Done') {
    // a phone that was offline sends its ticks after someone finished: clear what finishing marked missing
    if (it.Status === 'Missing' && String(it.Session) === String(c.CheckID)) {
      scanRow(scans, { item: code, session: it.Session, dir: 'IN', by: me.email, clientId: b.clientId, note: 'Scanned after the equipment check was finished' });
      setCell(items, it, 'Status', 'In'); setCell(items, it, 'Session', ''); setCell(items, it, 'LastSeen', new Date());
      return { result: 'late', item: code, label: code + ' ' + it.Name };
    }
    return { result: 'closed' };
  }
  if (b.clientId && scans.rows.some(function (r) { return String(r.ClientID) === String(b.clientId); })) return { result: 'dup', item: code };
  var id = String(c.CheckID), label = code + ' ' + it.Name;
  if (scans.rows.some(function (r) { return String(r.Session) === id && String(r.Direction) === 'SEEN' && norm(r.Item) === code; })) return { result: 'already', item: code, label: label };
  if (c.Status !== 'Open') { setCell(t, c, 'Status', 'Open'); setCell(t, c, 'StartedAt', new Date()); }
  var method = b.typed ? 'Typed: ' + String(b.reason || 'No reason given').slice(0, 60) : 'Scanned';
  scanRow(scans, { item: code, session: id, dir: 'SEEN', by: me.email, clientId: b.clientId, method: method });
  markSticker(items, it, b);
  setCell(items, it, 'LastSeen', new Date());
  if (it.Status === 'Missing') {
    // it turned up: clear it. The report lists it under Found again, so no separate email.
    scanRow(scans, { item: code, session: it.Session, dir: 'IN', by: me.email, note: 'Found in the equipment check ' + id });
    setCell(items, it, 'Status', 'In'); setCell(items, it, 'Session', '');
    return { result: 'found', item: code, label: label };
  }
  if (it.Status === 'Out') {
    var sh = table('Sessions').rows.filter(function (x) { return String(x.SessionID) === String(it.Session); })[0];
    // packed for a shoot that has not left yet: it is in the bag, leave it on the shoot
    if (sh && sh.Phase === 'Packing') return { result: 'onshoot', item: code, label: label };
    // the shoot is out, but the item is here: it never left or nobody checked it back
    scanRow(scans, { item: code, session: it.Session, dir: 'IN', by: me.email, note: 'Back in from the equipment check ' + id });
    setCell(items, it, 'Status', 'In'); setCell(items, it, 'Session', '');
    return { result: 'backin', item: code, label: label, shoot: sh ? sh.ShootName : '' };
  }
  return { result: 'seen', item: code, label: label };
}

var PROBLEM_KINDS = ['Broken', 'Locked', 'Something else'];
function checkProblem(me, b) {
  var scans = table('Scans'), items = table('Items');
  var code = norm(b.itemId);
  var rows = scans.rows.filter(function (r) { return String(r.Session) === String(b.checkId) && String(r.Direction) === 'SEEN' && norm(r.Item) === code; });
  if (!rows.length) {
    // an item counted on its own (not moved since the last check) gets its tick now, so the problem has a row
    var ck = findCheck(checkTable(), b.checkId), a = autoSeen(ck, scans, items)[code];
    if (!a || ck.Status === 'Done') return { ok: false, error: 'Scan the item first.' };
    rows = [scanRow(scans, { item: code, session: String(b.checkId), dir: 'SEEN', by: me.email, method: 'Auto: not moved since ' + a.since })];
  }
  var r = rows[rows.length - 1];
  var kind = PROBLEM_KINDS.indexOf(b.kind) > -1 ? b.kind : 'Something else';
  var text = String(b.note || '').trim().slice(0, 400);
  var note = [kind === 'Something else' ? '' : kind, text].filter(String).join(': ') || 'Problem';
  note += ' (by ' + nameOf(me.email) + ')';
  if (b.photo && /^data:image\/(jpeg|png);base64,/.test(b.photo) && b.photo.length < 4e6) {
    var bytes = Utilities.base64Decode(b.photo.split(',')[1]);
    var f = photosFolder().createFile(Utilities.newBlob(bytes, 'image/jpeg', code + ' check ' + Utilities.formatDate(new Date(), 'Asia/Dubai', 'yyyy-MM-dd HHmm') + '.jpg'));
    note += ' Photo: ' + f.getUrl();
  }
  setCell(scans, r, 'Damaged', true);
  setCell(scans, r, 'Note', note);
  var it = itemMap(items)[code];
  if (it && kind === 'Broken') setCell(items, it, 'Condition', 'Damaged');
  return {};
}

/** Writes one column for many rows in a single call (setCell row by row is slow for 100+ items). */
function setColumn(t, col, changes) {
  var c = t.idx[col], n = t.sh.getLastRow() - 1;
  if (c === undefined || n < 1 || !changes.length) return;
  var rg = t.sh.getRange(2, c + 1, n, 1), v = rg.getValues();
  changes.forEach(function (x) { v[x.row._r - 2][0] = x.val; x.row[col] = x.val; });
  rg.setValues(v);
}

function finishCheck(me, b) {
  var t = checkTable(), c = findCheck(t, b.checkId);
  if (c.Status === 'Done') return { reportUrl: c.ReportUrl || '' };
  if (!me.isAdmin && emailsOf(c.People).indexOf(me.email) === -1) return { ok: false, error: 'Only ' + namesOf(emailsOf(c.People)) + ' or Chamath can finish this check.' };
  var items = table('Items'), scans = table('Scans'), st = table('Sessions');
  var id = String(c.CheckID);
  var prev = t.rows.filter(function (r) { return r.Status === 'Done' && String(r.CheckID) !== id; })
    .sort(function (a, z) { return iso(z.DoneAt).localeCompare(iso(a.DoneAt)); })[0];
  var want = {}; want[id] = 1; if (prev) want[String(prev.CheckID)] = 1;
  var sums = checkSummaries(want, scans), sum = sums[id], prevSum = prev ? sums[String(prev.CheckID)] : null;
  // gear that has not left since the last check counts as here: store a tick for each, so the next check can build on it
  var auto = autoSeen(c, scans, items), autoRows = [], now = new Date();
  Object.keys(auto).forEach(function (k) {
    if (sum.seen[k]) return;
    sum.seen[k] = auto[k];
    autoRows.push({ ScanID: Utilities.getUuid().slice(0, 8), Timestamp: now, Item: k, Session: id, Direction: 'SEEN', ScannedBy: '', Damaged: false, Note: '', ClientID: '', Method: 'Auto: not moved since ' + auto[k].since });
  });
  appendMany(scans, autoRows);
  var d = { seen: sum.seen, found: sum.found, backin: sum.backin, onShoot: [], newMissing: [], stillMissing: [], oos: [], prev: prev, prevSeen: prevSum ? prevSum.seen : {} };
  var shootName = {}, shootLate = {};
  st.rows.forEach(function (s) {
    shootName[String(s.SessionID)] = s.ShootName;
    if (s.Phase !== 'Closed' && s.Phase !== 'Packing' && Date.now() > dueTime(s)) shootLate[String(s.SessionID)] = dueTime(s);
  });
  d.shootName = shootName; d.shootLate = shootLate;
  var st2 = [], ss2 = [];
  items.rows.forEach(function (it) {
    if (!it.ItemID) return;
    var k = norm(it.ItemID);
    if (sum.seen[k]) return;
    if (it.Status === 'Out') { d.onShoot.push(k); return; }
    if (it.Status === 'Missing') { d.stillMissing.push(k); return; }
    // out of service gear is often at a repair shop: list it, do not mark it missing
    if (it.Condition === 'Out of service') { d.oos.push(k); return; }
    d.newMissing.push(k);
    st2.push({ row: it, val: 'Missing' }); ss2.push({ row: it, val: id });
  });
  setColumn(items, 'Status', st2); setColumn(items, 'Session', ss2);
  setCell(t, c, 'Status', 'Done'); setCell(t, c, 'DoneAt', new Date()); setCell(t, c, 'DoneBy', me.email);
  if (!c.StartedAt) setCell(t, c, 'StartedAt', new Date());
  var seenK = Object.keys(sum.seen);
  var counts = {
    total: items.rows.filter(function (r) { return r.ItemID; }).length, seen: seenK.length, onShoot: d.onShoot.length,
    notFound: d.newMissing.length, stillMissing: d.stillMissing.length, found: Object.keys(sum.found).length, oos: d.oos.length, backin: Object.keys(sum.backin).length,
    problems: seenK.filter(function (k) { return sum.seen[k].problem; }).length, typed: seenK.filter(function (k) { return sum.seen[k].typed; }).length,
    auto: seenK.filter(function (k) { return sum.seen[k].auto; }).length
  };
  setCell(t, c, 'Counts', JSON.stringify(counts));
  var url = makeCheckReport(c, items, d, counts);
  setCell(t, c, 'ReportUrl', url);
  return { reportUrl: url, counts: counts };
}

function saveCheckTo(me, b) {
  if (!me.isAdmin) return { ok: false, error: 'Only Chamath can change who gets the report.' };
  var list = (b.emails || []).map(function (x) { return String(x).trim().toLowerCase(); })
    .filter(function (x, i, a) { return /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(x) && a.indexOf(x) === i; });
  if (!list.length) return { ok: false, error: 'Keep at least one email.' };
  P().setProperty('CHECK_TO', list.join(','));
  return {};
}

/* ---------- check emails */
function checkPeopleTo(c) { return testMode() ? ADMIN_EMAIL : emailsOf(c.People).join(','); }
function checkProgress(c) {
  var items = table('Items'), scans = table('Scans'), id = String(c.CheckID);
  var want = {}; want[id] = 1;
  var seen = withAuto(c, checkSummaries(want, scans)[id].seen, scans, items), left = 0, total = 0, n = 0;
  items.rows.forEach(function (it) {
    if (!it.ItemID) return; total++;
    if (seen[norm(it.ItemID)]) n++; else if (it.Status !== 'Out') left++;
  });
  return { seen: n, left: left, total: total };
}
function checkNote(T, html) {
  return '<div style="background:' + T.card + ';border-radius:16px;padding:16px 18px;margin:0;font-size:14px;line-height:1.6;color:' + T.muted + '">' + html + '</div>';
}
function checkFoot(T, txt) { return '<div style="color:' + T.muted + ';opacity:.6;font-size:11px;margin:28px 4px 0">' + txt + '</div>'; }

function sendCheckPlanned(c, me, was) {
  var T = MAIL_LIGHT, ppl = emailsOf(c.People), d = dayLabel(c.Date), today = dateOnly(c.Date) === dateOnly(new Date());
  var moved = was && was.date !== dateOnly(c.Date);
  var meta = esc(namesOf(ppl)) + (ppl.length > 1 ? ' are' : ' is') + ' doing this week’s equipment check.' +
    (moved ? '<br>Moved from ' + esc(dayLabel(new Date(was.date + 'T00:00:00'))) + '.' : (was ? '<br>The people doing it changed.' : ''));
  var inner = mailHead(T, today ? 'EQUIPMENT CHECK · TODAY' : 'EQUIPMENT CHECK', T.violet, d, meta) +
    checkNote(T, '<b style="color:' + T.text + '">How it works</b><br>Open Loadout and tap <b style="color:' + T.text + '">Start Check</b> on the Check tab. ' +
      'Scan every item. Two phones can scan at the same time. Gear that is out on a shoot is counted already.<br><br>' +
      '<b style="color:' + T.text + '">When you are done</b><br>Tap Finish, then Download report. Reply all to this email with the PDF attached.') +
    checkFoot(T, 'Planned by ' + esc(nameOf(me.email)) + ' · EyeStudio Loadout');
  var subject = (was ? 'Changed: ' : '') + 'Equipment check · ' + (today ? 'Today' : d) + ' · ' + namesOf(ppl);
  var mail = { to: checkPeopleTo(c), subject: subject, htmlBody: mailShell(T, inner, namesOf(ppl) + ' on the equipment check, ' + d + '.'), name: 'EyeStudio Loadout', replyTo: ADMIN_EMAIL };
  // the admin team is copied, so a reply all with the report reaches everyone
  var cc = testMode() ? [] : checkTo().filter(function (e) { return ppl.indexOf(e) === -1; });
  if (cc.length) mail.cc = cc.join(',');
  sendMail(mail);
}
function sendCheckCancelled(c, me) {
  return; // equipment check emails are off: admins message the team themselves
  var T = MAIL_LIGHT, inner = mailHead(T, 'EQUIPMENT CHECK · CANCELLED', T.muted, dayLabel(c.Date), 'The check planned for ' + esc(dayLabel(c.Date)) + ' is off. You will get a new email when the next one is planned.') +
    checkFoot(T, 'Cancelled by ' + esc(nameOf(me.email)) + ' · EyeStudio Loadout');
  sendMail({ to: checkPeopleTo(c), subject: 'Cancelled: equipment check · ' + dayLabel(c.Date), htmlBody: mailShell(T, inner), name: 'EyeStudio Loadout' });
}
function sendCheckToday(c) {
  return; // equipment check emails are off: admins message the team themselves
  var T = MAIL_LIGHT, ppl = emailsOf(c.People);
  var inner = mailHead(T, 'TODAY', T.violet, 'Equipment check', esc(namesOf(ppl)) + ', the equipment check is today.') +
    checkNote(T, 'Open Loadout and tap <b style="color:' + T.text + '">Start Check</b> on the Check tab.') + checkFoot(T, 'EyeStudio Loadout');
  sendMail({ to: checkPeopleTo(c), subject: 'Today: equipment check · ' + namesOf(ppl), htmlBody: mailShell(T, inner, 'The equipment check is today.'), name: 'EyeStudio Loadout' });
}
function sendCheckReminder(c) {
  return; // equipment check emails are off: admins message the team themselves
  var T = MAIL_LIGHT, p = checkProgress(c), started = p.seen > 0;
  var inner = mailHead(T, 'NOT FINISHED YET', T.yellow, 'Equipment check', esc(dayLabel(c.Date)) + ' · ' + esc(namesOf(emailsOf(c.People))) + '<br>' +
    (started ? p.seen + ' checked, ' + p.left + ' still to check.' : 'Not started yet.')) +
    checkNote(T, 'Open Loadout and tap <b style="color:' + T.text + '">' + (started ? 'Continue Check' : 'Start Check') + '</b>. Everything scanned so far is saved.') + checkFoot(T, 'EyeStudio Loadout');
  sendMail({ to: checkPeopleTo(c), subject: 'Not finished yet · equipment check · ' + (started ? p.left + ' to go' : 'not started'), htmlBody: mailShell(T, inner, started ? p.left + ' items still to check.' : 'The check has not started yet.'), name: 'EyeStudio Loadout' });
}

function sendCheckStuck(c) {
  return; // equipment check emails are off: admins message the team themselves
  var T = MAIL_LIGHT, p = checkProgress(c);
  var inner = mailHead(T, 'CHECK NOT FINISHED', T.red, 'Equipment check', esc(dayLabel(c.Date)) + ' \u00b7 ' + esc(namesOf(emailsOf(c.People))) + '<br>' +
    (p.seen ? p.seen + ' checked, ' + p.left + ' still to check.' : 'Not started.') + ' Reminders to them have stopped.') +
    checkNote(T, 'Finish it, move it to another day, or cancel it from the Check tab.') + checkFoot(T, 'EyeStudio Loadout');
  sendMail({ to: ADMIN_EMAIL, subject: 'Equipment check from ' + dayLabel(c.Date) + ' is not finished', htmlBody: mailShell(T, inner, 'The check is three days late.'), name: 'EyeStudio Loadout' });
}

/** Hourly: morning email on the day (if it was planned on an earlier day), and a reminder from 6 pm each day until it is finished. */
function checkReminders() {
  if (!book().getSheetByName('Checks')) return;
  var t = table('Checks'), now = new Date(), today = dateOnly(now), hour = Number(Utilities.formatDate(now, 'Asia/Dubai', 'HH'));
  t.rows.forEach(function (c) {
    if (!c.CheckID || c.Status === 'Done') return;
    var d = dateOnly(c.Date);
    if (!d || today < d) return;
    if (today === d && hour >= 8 && !c.NotifiedAt) { sendCheckToday(c); setCell(t, c, 'NotifiedAt', now); }
    var late = Math.round((new Date(today + 'T00:00:00') - new Date(d + 'T00:00:00')) / 864e5);
    if (hour >= 18 && late <= 2 && dateOnly(c.ReminderSent) !== today) { sendCheckReminder(c); setCell(t, c, 'ReminderSent', now); }
    // after three days of reminders, stop reminding them and tell the admin once
    if (late >= 3 && hour >= 10 && !c.EscalatedAt) { sendCheckStuck(c); setCell(t, c, 'EscalatedAt', now); }
  });
}

/** Rows with a colour per item: fn(k) returns { color, who, whoColor, note, noteColor } */
function checkRows(T, m, list, fn, head) {
  if (!list.length) return '';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + T.card + '" style="background:' + T.card + ';border-radius:16px;border-collapse:separate">' +
    list.map(function (k, i) {
      var l = fn(k) || {}, h = head ? head(k, i) : '';
      var top = i && !h ? 'border-top:1px solid ' + T.line + ';' : '';
      return (h ? '<tr><td colspan="3" style="' + (i ? 'border-top:1px solid ' + T.line + ';' : '') + 'padding:' + (i ? 16 : 14) + 'px 16px 2px;font-size:11px;font-weight:bold;letter-spacing:.1em;color:' + T.muted + '">' + h + '</td></tr>' : '') +
        '<tr><td valign="top" style="' + top + 'padding:11px 0 11px 16px;width:56px;white-space:nowrap;font-weight:bold;font-size:13px;line-height:1.45;color:' + (l.color || T.muted) + '">' + esc(k) + '</td>' +
        '<td valign="top" style="' + top + 'padding:11px 8px;font-size:14px;line-height:1.45;color:' + T.text + '">' + esc((m[k] || {}).Name || 'Unknown item') +
        (l.note ? '<div style="font-size:12px;margin-top:2px;color:' + (l.noteColor || T.muted) + '">' + l.note + '</div>' : '') + '</td>' +
        '<td valign="top" align="right" style="' + top + 'padding:11px 16px 11px 0;white-space:nowrap;font-size:12px;line-height:1.7;color:' + (l.whoColor || T.muted) + '">' + esc(l.who || '') + '</td></tr>';
    }).join('') + '</table>';
}
function problemHtml(T, p) {
  var txt = String(p || '').replace(/\s*\(by [^)]*\)/, ''), url = '';
  var mm = txt.match(/\s*Photo: (\S+)/);
  if (mm) { url = mm[1]; txt = txt.replace(mm[0], ''); }
  return esc(txt) + (url ? ' · <a href="' + esc(url) + '" style="color:' + T.red + '">Photo</a>' : '');
}
function sinceLabel(it) { return it && it.LastSeen instanceof Date ? 'Last seen ' + dayLabel(it.LastSeen) : 'Never scanned'; }

function checkReportHtml(c, m, d, n, T, full) {
  var num = function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); };
  var seenK = Object.keys(d.seen).sort(num);
  var problems = seenK.filter(function (k) { return d.seen[k].problem; });
  var typed = seenK.filter(function (k) { return d.seen[k].typed; });
  var found = Object.keys(d.found).sort(num);
  var checkers = seenK.map(function (k) { return d.seen[k].by; }).filter(function (e, i, a) { return e && a.indexOf(e) === i; });
  var who = checkers.length ? checkers : emailsOf(c.People);
  var done = Utilities.formatDate(c.DoneAt instanceof Date ? c.DoneAt : new Date(), 'Asia/Dubai', 'HH:mm');
  var bad = n.notFound + n.stillMissing;
  function tile(v, label, color) { return '<td width="25%" align="center" style="padding:18px 2px 16px"><div style="font-size:24px;line-height:1.1;font-weight:bold;color:' + color + '">' + v + '</div><div style="font-size:12px;margin-top:6px;color:' + T.muted + '">' + label + '</div></td>'; }
  var inner = mailHead(T, bad ? 'EQUIPMENT CHECK · ' + bad + ' NOT FOUND' : 'EQUIPMENT CHECK · ALL ACCOUNTED FOR', bad ? T.red : T.violet, dayLabel(c.Date),
    'Checked by ' + esc(namesOf(who)) + ' · finished ' + done + '<br>' + (n.seen + n.onShoot) + ' of ' + n.total + ' items accounted for') +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + T.card + '" style="background:' + T.card + ';border-radius:16px"><tr>' +
    tile(n.seen, 'checked', T.violet) + tile(n.onShoot, 'on shoots', T.text) + tile(bad, 'not found', bad ? T.red : T.muted) + tile(problems.length, 'problems', problems.length ? T.red : T.muted) + '</tr></table>';
  inner += mailTypedNote(T, typed);
  if (d.newMissing.length) inner += mailSection(T, 'Not found', T.red, d.newMissing.length) +
    checkRows(T, m, d.newMissing, function (k) { return { color: T.red, who: sinceLabel(m[k]) }; });
  // problems go last, after everything else (and after the full list in the PDF)
  var probHtml = problems.length ? mailSection(T, 'Problems', T.red, problems.length) +
    checkRows(T, m, problems, function (k) {
      var again = d.prevSeen[k] && d.prevSeen[k].problem;
      return { color: T.red, note: problemHtml(T, d.seen[k].problem) + (again ? ' · also on ' + esc(dayLabel(d.prev.Date)) : ''), noteColor: T.red, who: first_(nameOf(d.seen[k].by)) };
    }) : '';
  if (found.length) inner += mailSection(T, 'Found again', T.green, found.length) +
    checkRows(T, m, found, function (k) { return { color: T.green, who: first_(nameOf(d.seen[k].by)), note: 'Was missing, now back in' }; });
  var backin = Object.keys(d.backin || {}).sort(num);
  if (backin.length) inner += mailSection(T, 'Here, but marked out on a shoot', T.yellow, backin.length) +
    checkRows(T, m, backin, function (k) { return { color: T.yellow, who: first_(nameOf(d.seen[k].by)), note: 'Was on ' + esc(d.shootName[d.backin[k]] || 'a shoot') + '. Now checked back in' }; });
  if (d.oos.length) inner += mailSection(T, 'Out of service, not scanned', null, d.oos.length) +
    checkRows(T, m, d.oos.sort(num), function (k) { return { color: T.muted, note: 'Not marked missing. It may be at a repair shop' }; });
  if (d.stillMissing.length) inner += mailSection(T, 'Still missing from before', T.red, d.stillMissing.length) +
    checkRows(T, m, d.stillMissing.sort(num), function (k) { var it = m[k] || {}, nm = d.shootName[String(it.Session)]; return { color: T.red, who: sinceLabel(it), note: nm ? 'Last on ' + esc(nm) : '' }; });
  if (!full) {
    if (d.onShoot.length) inner += mailSection(T, 'On shoots', null, d.onShoot.length) + checkNote(T, shootLines(T, m, d));
    inner += '<div style="background:' + T.card + ';border-radius:16px;padding:14px 16px;margin:28px 0 0;font-size:14px;line-height:1.5;color:' + T.muted + '"><b style="color:' + T.violet + '">' + n.seen + ' checked.</b> The full list, laid out like the printed sheet, is in the attached PDF.</div>';
  } else {
    // the whole list by type, like the paper sheet
    var groups = {};
    Object.keys(m).forEach(function (k) { var cat = m[k].Category || 'Miscellaneous'; if (CAT_ORDER.indexOf(cat) === -1) cat = 'Miscellaneous'; (groups[cat] = groups[cat] || []).push(k); });
    var ordered = [], headAt = {};
    CAT_ORDER.forEach(function (cat) {
      if (!groups[cat]) return;
      // items with a problem go to the end of their group
      var list = groups[cat].sort(function (x, y) { var px = d.seen[x] && d.seen[x].problem ? 1 : 0, py = d.seen[y] && d.seen[y].problem ? 1 : 0; return px - py || num(x, y); });
      headAt[ordered.length] = esc((CAT_NAMES[cat] || cat).toUpperCase()) + ' · ' + list.length;
      ordered = ordered.concat(list);
    });
    inner += mailSection(T, 'Every item', null, ordered.length) + checkRows(T, m, ordered, function (k) {
      var s = d.seen[k], it = m[k] || {};
      if (s) return { color: s.problem ? T.red : T.violet, who: '✓ ' + first_(nameOf(s.by)), whoColor: s.typed ? T.yellow : T.violet, note: s.problem ? problemHtml(T, s.problem) : (s.typed ? 'Typed in · ' + esc(s.typed) : ''), noteColor: s.problem ? T.red : T.yellow };
      if (d.onShoot.indexOf(k) > -1) return { color: T.text, who: 'On a shoot', note: esc(d.shootName[String(it.Session)] || '') + (d.shootLate[String(it.Session)] ? ' \u00b7 overdue' : ''), noteColor: d.shootLate[String(it.Session)] ? T.red : T.muted };
      if (d.oos.indexOf(k) > -1) return { color: T.muted, who: 'Out of service', note: 'Not scanned' };
      return { color: T.red, who: 'Not found', whoColor: T.red, note: d.stillMissing.indexOf(k) > -1 ? 'Missing from before' : '' };
    }, function (k, i) { return headAt[i] || ''; });
  }
  inner += probHtml;
  inner += checkFoot(T, 'EyeStudio Loadout · Check ' + esc(c.CheckID));
  return mailShell(T, inner, (bad ? bad + ' not found' : 'All accounted for') + '. ' + n.seen + ' checked, ' + n.onShoot + ' on shoots' + (problems.length ? ', ' + problems.length + ' with problems' : '') + '.');
}
function shootLines(T, m, d) {
  var by = {};
  var late = {};
  d.onShoot.forEach(function (k) { var sid = String((m[k] || {}).Session), nm = d.shootName[sid] || 'A shoot'; by[nm] = (by[nm] || 0) + 1; if (d.shootLate[sid]) late[nm] = d.shootLate[sid]; });
  return Object.keys(by).map(function (nm) {
    return '<b style="color:' + T.text + '">' + esc(nm) + '</b> \u00b7 ' + by[nm] + (by[nm] === 1 ? ' item' : ' items') +
      (late[nm] ? ' <span style="color:' + T.red + '">\u00b7 overdue since ' + esc(dayLabel(new Date(late[nm]))) + '</span>' : '');
  }).join('<br>') + '<br><span style="font-size:12px">Counted as accounted for. They get checked back on the shoot.</span>';
}

/** The check report, light and short: what needs doing first, the problems last. No full item list. */
function checkReportSimple(c, m, d, n, T) {
  var num = function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); };
  var seenK = Object.keys(d.seen).sort(num);
  var problems = seenK.filter(function (k) { return d.seen[k].problem; });
  var typed = seenK.filter(function (k) { return d.seen[k].typed; });
  var found = Object.keys(d.found).sort(num);
  var backin = Object.keys(d.backin || {}).sort(num);
  var checkers = seenK.map(function (k) { return d.seen[k].by; }).filter(function (e, i, a) { return e && a.indexOf(e) === i; });
  var who = checkers.length ? checkers : emailsOf(c.People);
  var done = Utilities.formatDate(c.DoneAt instanceof Date ? c.DoneAt : new Date(), 'Asia/Dubai', 'HH:mm');
  var day = Utilities.formatDate(c.Date instanceof Date ? c.Date : new Date(c.Date), 'Asia/Dubai', 'EEEE d MMMM');
  var missing = n.notFound + n.stillMissing;
  var F = 'font-family:Helvetica,Arial,sans-serif;';
  function plural(x, one, many) { return x + ' ' + (x === 1 ? one : many); }
  function section(title, color, count, why) {
    return '<div style="' + F + 'margin:30px 0 4px;font-size:17px;font-weight:bold;color:' + (color || T.text) + '">' + esc(title) + (count !== undefined ? ' <span style="color:' + T.muted + ';font-weight:normal">(' + count + ')</span>' : '') + '</div>' +
      (why ? '<div style="' + F + 'font-size:13px;line-height:1.5;color:' + T.muted + ';margin:0 0 8px">' + why + '</div>' : '');
  }
  function rows(list, fn) {
    return '<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;' + F + '">' + list.map(function (k) {
      var l = fn(k) || {};
      return '<tr><td valign="top" style="border-top:1px solid ' + T.line + ';padding:9px 10px 9px 0;width:52px;font-size:13px;font-weight:bold;color:' + (l.color || T.text) + '">' + esc(k) + '</td>' +
        '<td valign="top" style="border-top:1px solid ' + T.line + ';padding:9px 8px;font-size:14px;line-height:1.45;color:' + T.text + '">' + esc((m[k] || {}).Name || 'Unknown item') +
        (l.note ? '<div style="font-size:13px;margin-top:2px;color:' + (l.noteColor || T.muted) + '">' + l.note + '</div>' : '') + '</td>' +
        '<td valign="top" align="right" style="border-top:1px solid ' + T.line + ';padding:9px 0 9px 8px;white-space:nowrap;font-size:12px;color:' + T.muted + '">' + esc(l.who || '') + '</td></tr>';
    }).join('') + '<tr><td colspan="3" style="border-top:1px solid ' + T.line + ';font-size:1px;line-height:1px">&nbsp;</td></tr></table>';
  }
  function tile(v, label, color) { return '<td width="25%" align="center" style="border:1px solid ' + T.line + ';padding:12px 4px"><div style="' + F + 'font-size:24px;font-weight:bold;color:' + color + '">' + v + '</div><div style="' + F + 'font-size:12px;margin-top:2px;color:' + T.muted + '">' + label + '</div></td>'; }

  var h = '<div style="' + F + 'font-size:11px;font-weight:bold;letter-spacing:.12em;color:' + T.violet + '">EQUIPMENT CHECK</div>' +
    '<div style="' + F + 'font-size:26px;font-weight:bold;margin:6px 0 4px;color:' + T.text + '">' + esc(day) + '</div>' +
    '<div style="' + F + 'font-size:14px;color:' + T.muted + ';margin:0 0 18px">Checked by ' + esc(namesOf(who)) + ', finished at ' + done + '</div>';
  // the answer first, in one sentence
  h += '<div style="' + F + 'border-left:4px solid ' + (missing ? T.red : T.green) + ';padding:4px 0 4px 14px;margin:0 0 18px">' +
    '<div style="font-size:18px;font-weight:bold;color:' + (missing ? T.red : T.green) + '">' + (missing ? plural(missing, 'item is', 'items are') + ' missing.' : 'All ' + n.total + ' items are accounted for.') + '</div>' +
    '<div style="font-size:14px;color:' + T.muted + ';margin-top:3px">' + n.seen + ' checked in the office' + (n.auto ? ' (' + n.auto + ' of them had not moved since the last check, so they were counted on their own)' : '') + (n.onShoot ? ', ' + n.onShoot + ' out on shoots' : '') + (problems.length ? ', ' + plural(problems.length, 'item needs', 'items need') + ' attention' : '') + '.</div></div>';
  h += '<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tr>' +
    tile(n.seen, 'Checked', T.violet) + tile(n.onShoot, 'On shoots', T.text) + tile(missing, 'Missing', missing ? T.red : T.muted) + tile(problems.length, 'Need attention', problems.length ? T.red : T.muted) + '</tr></table>';

  if (d.newMissing.length) h += section('Missing', T.red, d.newMissing.length, 'Not seen in the office and not out on a shoot. Please look for these.') +
    rows(d.newMissing, function (k) { return { color: T.red, who: sinceLabel(m[k]) }; });
  if (d.stillMissing.length) h += section('Still missing from before', T.red, d.stillMissing.length, 'These were already missing at an earlier check.') +
    rows(d.stillMissing.sort(num), function (k) { var it = m[k] || {}, nm = d.shootName[String(it.Session)]; return { color: T.red, who: sinceLabel(it), note: nm ? 'Last on ' + esc(nm) : '' }; });
  if (found.length) h += section('Found again', T.green, found.length, 'These were missing before and turned up in this check.') +
    rows(found, function (k) { return { color: T.green, who: first_(nameOf(d.seen[k].by)) }; });
  if (d.onShoot.length) {
    var by = {};
    d.onShoot.forEach(function (k) { var sid = String((m[k] || {}).Session); (by[sid] = by[sid] || []).push(k); });
    h += section('Out on shoots', null, d.onShoot.length, 'With the shoot team, so they count as accounted for.') +
      rows(d.onShoot.slice().sort(num), function (k) { var sid = String((m[k] || {}).Session), late = d.shootLate[sid]; return { who: d.shootName[sid] || 'A shoot', note: late ? 'Overdue since ' + esc(dayLabel(new Date(late))) : '', noteColor: T.red }; });
  }
  if (backin.length) h += section('Back early', T.yellow, backin.length, 'Found in the office, but the app had them out on a shoot. They are now marked as back.') +
    rows(backin, function (k) { return { who: first_(nameOf(d.seen[k].by)), note: 'Was on ' + esc(d.shootName[d.backin[k]] || 'a shoot') }; });
  if (d.oos.length) h += section('Out of service', null, d.oos.length, 'Not checked, and not counted as missing. They may be at a repair shop.') +
    rows(d.oos.sort(num), function () { return {}; });
  if (typed.length) h += section('Stickers to fix', T.yellow, typed.length, 'Typed in by hand because the sticker was missing, damaged or would not scan. These need new stickers.') +
    rows(typed, function (k) { var s = d.seen[k]; return { color: T.yellow, who: first_(nameOf(s.by)), note: /^typed in$/i.test(s.typed) ? '' : esc(s.typed) }; });
  if (problems.length) {
    // the problems last, grouped by kind
    var kinds = { Broken: [], Locked: [], Other: [] };
    problems.forEach(function (k) { var p = String(d.seen[k].problem); kinds[/^Broken/.test(p) ? 'Broken' : /^Locked/.test(p) ? 'Locked' : 'Other'].push(k); });
    h += section('Needs attention', T.red, problems.length, 'Problems found during the check.');
    [['Broken', 'Broken'], ['Locked', 'Locked'], ['Other', 'Other notes']].forEach(function (g) {
      var list = kinds[g[0]]; if (!list.length) return;
      h += '<div style="' + F + 'margin:14px 0 4px;font-size:13px;font-weight:bold;color:' + T.text + '">' + g[1] + ' <span style="color:' + T.muted + ';font-weight:normal">(' + list.length + ')</span></div>' +
        rows(list, function (k) {
          var note = problemHtml(T, String(d.seen[k].problem).replace(/^(Broken|Locked):?\s*/, ''));
          var again = d.prevSeen[k] && d.prevSeen[k].problem;
          return { color: T.red, who: first_(nameOf(d.seen[k].by)), note: note + (again ? (note ? ' · ' : '') + 'also noted on ' + esc(dayLabel(d.prev.Date)) : ''), noteColor: T.muted };
        });
    });
  }
  // every item, by type, with what happened to it in this check
  var allK = seenK.concat(d.onShoot, d.newMissing, d.stillMissing, d.oos).filter(function (k, i, a) { return a.indexOf(k) === i; });
  var newMiss = {}, oldMiss = {}, onS = {}, oos = {};
  d.newMissing.forEach(function (k) { newMiss[k] = 1; }); d.stillMissing.forEach(function (k) { oldMiss[k] = 1; }); d.onShoot.forEach(function (k) { onS[k] = 1; }); d.oos.forEach(function (k) { oos[k] = 1; });
  h += section('Full list', null, allK.length, 'Every item and what happened to it in this check.') +
    liteGrouped(T, m, allK, function (k) {
      var s = d.seen[k];
      if (s && s.problem) return { color: T.red, who: first_(nameOf(s.by)), note: problemHtml(T, String(s.problem)), noteColor: T.red };
      if (s && s.auto) return { who: 'Not moved' };
      if (s) return { who: (d.found[k] ? 'Found · ' : '') + (s.typed ? 'Typed · ' : '') + first_(nameOf(s.by)) };
      if (onS[k]) return { who: 'On ' + (d.shootName[String((m[k] || {}).Session)] || 'a shoot') };
      if (newMiss[k]) return { color: T.red, who: 'Missing', note: '' };
      if (oldMiss[k]) return { color: T.red, who: 'Still missing' };
      if (oos[k]) return { who: 'Out of service' };
      return {};
    }, false);
  h += '<div style="' + F + 'color:' + T.muted + ';font-size:11px;margin:30px 0 0">EyeStudio Loadout · Check ' + esc(c.CheckID) + '</div>';
  return '<div style="background:' + T.bg + ';padding:8px 4px;color:' + T.text + '">' + h + '</div>';
}

/** The check report PDF in the 13 Dec look: violet codes, grey names, the answer first, problems near the top, then every item. Rows never split across pages. */
// Google's PDF maker prints colours much darker, so these are the app's own dark-theme colours, which come out like the 13 Dec report
var REPORT_LOOK = { text: '#111111', name: '#111111', title: '#111111', soft: '#F5F6FA', muted: '#111111', line: '#262935', violet: '#9D8CFF', red: '#FF5C7A', yellow: '#FFD43B', green: '#3DDC84', dark: '#111111' };
function checkReportClassic(c, m, d, n) {
  var L = REPORT_LOOK, F = 'font-family:Helvetica,Arial,sans-serif;';
  var num = function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); };
  var seenK = Object.keys(d.seen).sort(num);
  var problems = seenK.filter(function (k) { return d.seen[k].problem; });
  var typed = seenK.filter(function (k) { return d.seen[k].typed; });
  var found = Object.keys(d.found).sort(num);
  var backin = Object.keys(d.backin || {}).sort(num);
  var checkers = seenK.map(function (k) { return d.seen[k].by; }).filter(function (e, i, a) { return e && a.indexOf(e) === i; });
  var who = checkers.length ? checkers : emailsOf(c.People);
  var done = Utilities.formatDate(c.DoneAt instanceof Date ? c.DoneAt : new Date(), 'Asia/Dubai', 'HH:mm');
  var bad = n.notFound + n.stillMissing;
  var keep = 'page-break-inside:avoid;break-inside:avoid;';
  function head(label, color, count) {
    return '<div style="' + F + 'page-break-after:avoid;break-after:avoid;margin:30px 0 6px 4px;font-size:11px;font-weight:bold;letter-spacing:.12em;color:' + color + '">' + esc(label.toUpperCase()) + (count !== undefined ? ' · ' + count : '') + '</div>';
  }
  function sub(label, count) {
    return '<div style="' + F + 'page-break-after:avoid;break-after:avoid;margin:18px 0 4px 16px;font-size:11px;font-weight:bold;letter-spacing:.12em;color:' + L.dark + '">' + esc(label.toUpperCase()) + ' · ' + count + '</div>';
  }
  // one row is its own small table so the PDF never cuts it in half
  function row(k, l, last) {
    return '<table width="100%" cellpadding="0" cellspacing="0" border="0" style="' + keep + 'border-collapse:collapse;' + F + (last ? '' : 'border-bottom:1px solid ' + L.line + ';') + '"><tr>' +
      '<td valign="top" style="padding:10px 8px 10px 16px;width:58px;white-space:nowrap;font-size:13px;font-weight:bold;color:' + l.color + '">' + esc(k) + '</td>' +
      '<td valign="top" style="padding:10px 8px;font-size:14px;line-height:1.45;color:' + L.name + '">' + esc((m[k] || {}).Name || 'Unknown item') +
      (l.note ? '<div style="font-size:12px;margin-top:2px;color:' + (l.noteColor || L.muted) + '">' + l.note + '</div>' : '') + '</td>' +
      '<td valign="top" align="right" style="padding:10px 16px 10px 8px;white-space:nowrap;font-size:12px;color:' + (l.whoColor || L.text) + '">' + esc(l.who || '') + '</td></tr></table>';
  }
  function rows(list, fn) { return list.map(function (k, i) { return row(k, fn(k) || {}, i === list.length - 1); }).join(''); }
  function tile(v, label, color) { return '<td width="25%" align="center" style="padding:14px 2px"><div style="' + F + 'font-size:24px;font-weight:bold;color:' + color + '">' + v + '</div><div style="' + F + 'font-size:12px;margin-top:6px;color:' + L.muted + '">' + label + '</div></td>'; }

  var h = '<div style="' + F + 'font-size:11px;font-weight:bold;letter-spacing:.12em;color:' + (bad ? L.red : L.violet) + '">EQUIPMENT CHECK · ' + (bad ? bad + ' NOT FOUND' : 'ALL ACCOUNTED FOR') + '</div>' +
    '<div style="' + F + 'font-size:28px;font-weight:bold;margin:8px 0 10px;color:' + L.title + '">' + esc(dayLabel(c.Date)) + '</div>' +
    '<div style="' + F + 'font-size:14px;line-height:1.7;color:' + L.text + ';margin:0 0 22px">Checked by ' + esc(namesOf(who)) + ' · finished ' + done + '<br>' + (n.seen + n.onShoot) + ' of ' + n.total + ' items accounted for' + '</div>';
  h += '<table width="100%" cellpadding="0" cellspacing="0" border="0" style="' + keep + '"><tr>' +
    tile(n.seen, 'checked', L.violet) + tile(n.onShoot, 'on shoots', L.dark) + tile(bad, 'not found', bad ? L.red : L.dark) + tile(problems.length, 'problems', problems.length ? L.red : L.dark) + '</tr></table>';
  if (typed.length) h += '<div style="' + F + keep + 'margin:20px 16px 0;font-size:14px;line-height:1.5;color:' + L.yellow + '"><b>' + typed.length + ' typed in by hand, not scanned:</b> ' + typed.map(esc).join(', ') + '</div>';

  if (d.newMissing.length) h += head('Not found', L.red, d.newMissing.length) +
    rows(d.newMissing.slice().sort(num), function (k) { return { color: L.red, who: sinceLabel(m[k]), whoColor: L.red }; });
  if (d.stillMissing.length) h += head('Still missing from before', L.red, d.stillMissing.length) +
    rows(d.stillMissing.slice().sort(num), function (k) { var nm = d.shootName[String((m[k] || {}).Session)]; return { color: L.red, who: sinceLabel(m[k]), note: nm ? 'Last on ' + esc(nm) : '' }; });
  if (problems.length) h += head('Problems', L.red, problems.length) +
    rows(problems, function (k) {
      var again = d.prevSeen[k] && d.prevSeen[k].problem;
      return { color: L.red, who: first_(nameOf(d.seen[k].by)), note: problemHtml(L, String(d.seen[k].problem)) + (again ? ' · also on ' + esc(dayLabel(d.prev.Date)) : ''), noteColor: L.red };
    });
  if (found.length) h += head('Found again', L.green, found.length) +
    rows(found, function (k) { return { color: L.green, who: first_(nameOf(d.seen[k].by)), note: 'Back in', noteColor: L.green }; });
  if (backin.length) h += head('Back early', L.yellow, backin.length) +
    rows(backin, function (k) { return { color: L.yellow, who: first_(nameOf(d.seen[k].by)), note: 'Was on ' + esc(d.shootName[d.backin[k]] || 'a shoot') + '. Now checked back in', noteColor: L.yellow }; });

  // every item, by type
  var allK = seenK.concat(d.onShoot, d.newMissing, d.stillMissing, d.oos).filter(function (k, i, a) { return a.indexOf(k) === i; });
  var groups = {};
  allK.forEach(function (k) { var cat = (m[k] && m[k].Category) || 'Miscellaneous'; if (CAT_ORDER.indexOf(cat) === -1) cat = 'Miscellaneous'; (groups[cat] = groups[cat] || []).push(k); });
  h += head('Every item', L.dark, allK.length);
  CAT_ORDER.forEach(function (cat) {
    var list = groups[cat]; if (!list) return;
    list.sort(num);
    h += sub(CAT_NAMES[cat] || cat, list.length) + rows(list, function (k) {
      var s = d.seen[k], it = m[k] || {}, sid = String(it.Session);
      if (s) {
        var note = s.problem ? problemHtml(L, String(s.problem)) : d.found[k] ? 'Back in' : s.typed ? 'Typed in' + (/^typed in$/i.test(s.typed) ? '' : ' · ' + esc(s.typed)) : '';
        var nc = s.problem ? L.red : d.found[k] ? L.green : L.yellow;
        if (s.auto && !s.problem) return { color: L.violet, who: '✓ Not moved', whoColor: L.soft };
        return { color: s.problem ? L.red : L.violet, who: '✓ ' + first_(nameOf(s.by)), whoColor: L.violet, note: note, noteColor: nc };
      }
      if (d.onShoot.indexOf(k) > -1) return { color: L.dark, who: 'On a shoot', note: esc(d.shootName[sid] || '') + (d.shootLate[sid] ? ' · overdue' : ''), noteColor: d.shootLate[sid] ? L.red : L.muted };
      if (d.oos.indexOf(k) > -1) return { color: L.soft, who: 'Out of service', note: 'Not scanned' };
      return { color: L.red, who: 'Not found', whoColor: L.red, note: d.stillMissing.indexOf(k) > -1 ? 'Missing from before' : '', noteColor: L.red };
    });
  });
  // retired gear, at the bottom
  var retired = Object.keys(m).filter(function (k) { return String(m[k].Condition) === 'Retired'; }).sort(num);
  if (retired.length) h += head('Retired', L.dark, retired.length) + rows(retired, function (k) {
    var at = m[k].RetiredAt instanceof Date ? 'Retired ' + Utilities.formatDate(m[k].RetiredAt, 'Asia/Dubai', 'd MMM yyyy') : 'Retired';
    return { color: L.soft, who: at, note: esc(String(m[k].Notes || '')) };
  });
  h += '<div style="' + F + 'color:' + L.muted + ';font-size:11px;margin:30px 0 0 4px">EyeStudio Loadout · Check ' + esc(c.CheckID) + '</div>';
  return '<html><head><style>@page{margin:18mm 16mm}body{margin:0}</style></head><body><div style="max-width:620px;margin:0 auto">' + h + '</div></body></html>';
}

/** The report is a PDF the people download in the app and send by replying to the check email. Nothing is emailed here. */
function makeCheckReport(c, items, d, n) {
  var m = itemMap(items), T = MAIL_LIGHT;
  var pdf = Utilities.newBlob(checkReportClassic(c, m, d, n), 'text/html', 'check.html').getAs('application/pdf')
    .setName('Equipment check ' + dateOnly(c.Date) + '.pdf');
  return DriveApp.getFolderById(prop('REPORTS_FOLDER')).createFile(pdf).getUrl();
}

/** Makes a finished check's PDF again from what was recorded (used when the report layout changes). */
function remakeCheckReport(checkId) {
  var t = checkTable(), c = findCheck(t, checkId), items = table('Items'), scans = table('Scans'), st = table('Sessions'), id = String(c.CheckID);
  var want = {}; want[id] = 1; var sum = checkSummaries(want, scans)[id];
  var d = { seen: sum.seen, found: sum.found, backin: sum.backin, onShoot: [], newMissing: [], stillMissing: [], oos: [], prev: null, prevSeen: {}, shootName: {}, shootLate: {} };
  st.rows.forEach(function (s) { d.shootName[String(s.SessionID)] = s.ShootName; });
  items.rows.forEach(function (it) {
    var k = norm(it.ItemID); if (!k || sum.seen[k]) return;
    if (it.Status === 'Out') d.onShoot.push(k);
    else if (it.Status === 'Missing') (String(it.Session) === id ? d.newMissing : d.stillMissing).push(k);
    else if (it.Condition === 'Out of service') d.oos.push(k);
  });
  var n = JSON.parse(c.Counts || '{}');
  var url = makeCheckReport(c, items, d, n);
  setCell(t, c, 'ReportUrl', url);
  return url;
}

/** Sends the finished report back to the phone, so it downloads without needing Drive access. */
function checkReport(me, b) {
  var c = findCheck(checkTable(), b.checkId);
  if (c.Status !== 'Done') return { ok: false, error: 'Finish the check first.' };
  var id = String(c.ReportUrl || '').match(/\/d\/([\w-]+)/);
  if (!id) return { ok: false, error: 'The report is still being made. Try again in a minute.' };
  var blob = DriveApp.getFileById(id[1]).getBlob();
  return { name: 'Equipment check ' + dateOnly(c.Date) + '.pdf', data: Utilities.base64Encode(blob.getBytes()) };
}
