'use strict';
/* app.js — top-level frontend client logic (GitHub Pages + Apps Script JSON API).
   No fictional seed data. No localStorage as a database: the only
   localStorage uses are display preferences — dark mode, notification
   on/off, sound on/off, and the last-chosen Assign By name (no tasks,
   no users, no auth state). All data comes from the server through
   fetch POSTs to CONFIG.API_URL, authenticated with a Google Identity
   Services ID token held in memory only (never stored). This file uses
   fetch + Google Identity Services only — no Apps Script client runner.
   Every save shows a confirmation on success and a failed-save warning
   on error.
   Menus are role-based, but that is cosmetic only — every server
   function re-checks permissions (Auth.gs / Permissions.gs). */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* Canonical website codes (user decision 2 Dec 2026, FIX_NOTES_WF2.md
   §15): IMP, OXF, YSB, MLB, RP. The Slot tab's grid headers still
   read YB/IR/MB — those are grid labels only, never stored codes. */
const brands = ['IMP', 'OXF', 'YSB', 'MLB', 'RP', 'Inspire'];
let profile = null, perms = [], page = 'Dashboard', query = '', statusFilter = 'All',
  brandFilter = 'All', designerFilter = 'All', taskPage = 1, taskTotal = 0,
  tasks = [], stats = null, slots = [], notifications = [], myTab = 'Assigned',
  month = 11, year = 2026, kind = 'slot', editing = null, refreshTimer = null, syncing = false,
  designers = [], members = [], salePersons = [], queue = [], queueLoaded = false, openTasks = [], openLoaded = false, openLoading = false,
  bin = [], binPage = 1, binTotal = 0, binLoaded = false, usersList = [],
  calendar = null, calendarLoaded = false, calendarLoading = false, bookCell = null;

const can = p => perms.indexOf(p) !== -1;
function has(p) { return can(p); }

/* fetch transport: loading indicator + sync state + failure warning.
   Same signature as before; posts { action, token, args } to the JSON API. */
let idToken = null;
function call(fn, args, onOk) {
  setSync(true);
  $('loading').style.display = '';
  fetch(CONFIG.API_URL, {
    method: 'POST', mode: 'cors',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ action: fn, token: idToken, args: args || [] })
  })
  .then(function (res) { return res.json(); })
  .then(function (data) {
    $('loading').style.display = 'none';
    if (!data || data.ok !== true) {
      var err = new Error((data && data.error) || 'Request failed.');
      err.code = data && data.code;
      throw err;
    }
    setSync(false, true);
    onOk(data.result);
  })
  .catch(function (err) {
    $('loading').style.display = 'none'; setSync(false, false);
    if (err && err.code === 'auth') { idToken = null; showSignIn('Your session expired — please sign in again.'); return; }
    if (err && err.code === 'denied') { idToken = null; showSignIn('Your Google account is not authorised for this workspace. Ask the administrator to add it to the Users tab.'); return; }
    if (err && err.code === 'setup') { showSignIn('This frontend is not configured yet — ask the administrator to set the API URL and sign-in client ID.'); return; }
    toast('Save / load failed: ' + (err && err.message ? err.message : err), true);
  });
}
/* ---- Top-level frontend: Google Identity Services sign-in ----
   The ID token lives in `idToken` (memory only — never localStorage,
   sessionStorage or a cookie). loadAll() runs only after sign-in. */
function showSignIn(msg) {
  if (msg) $('signinMsg').textContent = msg;
  document.body.classList.add('signed-out');
}
function showApp() { document.body.classList.remove('signed-out'); }
function onSignIn(response) {
  idToken = response.credential;
  showApp();
  loadAll();
}
function signOut() {
  idToken = null;
  try { google.accounts.id.disableAutoSelect(); } catch (e) {}
  location.reload();
}
function initGis() {
  if (!window.google || !google.accounts || !google.accounts.id) {
    showSignIn('Google sign-in could not be loaded. Check your connection and reload.');
    return;
  }
  google.accounts.id.initialize({ client_id: CONFIG.CLIENT_ID, callback: onSignIn, auto_select: false });
  google.accounts.id.renderButton($('gsiButton'), { theme: 'outline', size: 'large', text: 'signin_with' });
  /* One-tap (3 Dec 2026): a user with an active Google session sees
     'Sign in as …' immediately, instead of hunting for the button —
     so a team member opening the link in the browser where their
     Gmail is already signed in signs in with one tap. A dismissed or
     unavailable prompt fails silently: no error toast, and the Sign
     in button above still works. Token handling is unchanged (memory
     only, never storage). */
  try { google.accounts.id.prompt(); } catch (e) { /* one-tap unavailable: button fallback */ }
}

function setSync(busy, ok) {
  syncing = busy;
  const el = $('sync');
  el.classList.toggle('syncing', !!busy);
  el.classList.toggle('offline', ok === false);
  $('syncText').textContent = busy ? 'Syncing…' : ok === false ? 'Sync failed — retrying' : 'Live · synced ' + new Date().toLocaleTimeString('en-GB');
}
function toast(msg, isError) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast' + (isError ? ' error' : '');
  t.style.display = ''; setTimeout(() => { t.style.display = 'none'; }, 5000);
}
/* In-app confirmation (replaces native confirm(), 2 Dec 2026). The
   Apps Script app cannot use native confirm() (it never appears in
   the HTML Service iframe), so this frontend keeps the same in-app
   dialog for identical behaviour. askConfirm() shows the
   #confirmDialog with the message and stores the action; confirmYes()
   runs it, confirmNo() (or Escape) drops it. The pending action is
   captured at click time — id/version are bound into the closure, never
   read back from a re-rendered row. */
let confirmAction = null;
function askConfirm(message, onYes) {
  $('confirmText').textContent = message;
  confirmAction = onYes;
  $('confirmDialog').showModal();
}
function confirmYes() {
  const fn = confirmAction; confirmAction = null;
  $('confirmDialog').close();
  if (fn) fn();
}
function confirmNo() { confirmAction = null; $('confirmDialog').close(); }
/* Escape dismisses the dialog: drop the pending action so a later
   Confirm can never run a stale one. (askConfirm() always overwrites
   confirmAction first, so this is belt-and-braces.) */
$('confirmDialog').addEventListener('cancel', () => { confirmAction = null; });
function toggleDark() {
  document.body.classList.toggle('dark');
  try { localStorage.setItem('graphics-dark', document.body.classList.contains('dark') ? '1' : '0'); } catch (e) {}
}
try { if (localStorage.getItem('graphics-dark') === '1') document.body.classList.add('dark'); } catch (e) {}

/* ---- Task G: desktop notifications + sound alerts (client only) ----
   Desktop notifications are OPTIONAL and degrade gracefully. The app
   never used the Notification API before this; the step-1 check found
   no `new Notification` / `requestPermission` anywhere, and the
   the browser may block the API entirely on a top-level page too
   (native confirm() is blocked the same way, which is why the app uses
   an in-app dialog). Every desktop attempt is wrapped in try/catch:
   if the API is absent, denied or throws, the in-app centre and sound
   keep working and the Settings status line says so.
   - notifEnabled / soundEnabled: manual ON/OFF toggles, localStorage
     display preferences only, default ON (key absent means ON).
   - notifSeen: in-memory Set of notification ids already handled this
     session. The FIRST load only seeds it (pre-existing unread alerts
     must NOT all fire as desktop notifications on load); later loads
     fire desktop + sound only for ids never seen before. tag = the
     notification id, so the browser replaces rather than duplicates.
   - No auto-prompt on load: requestPermission() runs only from the
     Enable button (a user gesture). */
let notifSeen = null; // null until the first loadNotifications() seeds it
let notifDesktopNote = ''; // last desktop failure, shown in Settings
function notifEnabled() { try { return localStorage.getItem('graphics-notif') !== '0'; } catch (e) { return true; } }
function soundEnabled() { try { return localStorage.getItem('graphics-sound') !== '0'; } catch (e) { return true; } }
function setNotifEnabled(v) { try { localStorage.setItem('graphics-notif', v ? '1' : '0'); } catch (e) {} render(); }
function setSoundEnabled(v) { try { localStorage.setItem('graphics-sound', v ? '1' : '0'); } catch (e) {} render(); }
/* 'granted' | 'denied' | 'default', or 'unsupported' / 'blocked' when
   the API is absent or throws (browser blocks it). Never throws. */
function notifApiState() {
  try {
    if (!('Notification' in window) || typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  } catch (e) { return 'blocked'; }
}
function notifKey(x) { return String(x.id || ('row-' + (x._row || '')) || x.text || ''); }
function notifStatusText() {
  const s = notifApiState();
  let base;
  if (s === 'granted') base = 'Desktop notifications: allowed by the browser.';
  else if (s === 'denied') base = 'Desktop notifications: blocked by the browser (permission denied). Re-enable them in your browser\'s site settings — this app cannot re-ask.';
  else if (s === 'default') base = 'Desktop notifications: not asked yet. Use "Enable desktop notifications" to ask.';
  else base = 'Desktop notifications: not supported / blocked in this browser.';
  if (!notifEnabled()) base += ' App notifications are OFF.';
  else if (!soundEnabled()) base += ' Sound alerts are OFF.';
  if (notifDesktopNote) base += ' ' + notifDesktopNote;
  return base;
}
function desktopBtnLabel() {
  if (notifApiState() !== 'granted') return 'Enable desktop notifications';
  return notifEnabled() ? 'Disable desktop notifications' : 'Enable desktop notifications';
}
/* Ask for permission — user gesture only, never on load. */
function enableDesktop() {
  const s = notifApiState();
  if (s === 'unsupported' || s === 'blocked') { toast('Desktop notifications are not supported or are blocked in this browser.', true); render(); return; }
  if (s === 'denied') { toast('Permission was denied earlier. Re-enable notifications in your browser site settings.', true); render(); return; }
  try {
    const p = Notification.requestPermission();
    if (p && typeof p.then === 'function') {
      p.then(res => { toast('Desktop notification permission: ' + res + '.'); if (res === 'granted') setNotifEnabled(true); render(); })
        .catch(() => { toast('Could not ask for notification permission.', true); render(); });
    } else { render(); /* legacy callback-style API: next render reads the live value */ }
  } catch (e) {
    notifDesktopNote = 'Desktop notifications are blocked in this browser — in-app alerts still work.';
    toast('Desktop notifications are blocked in this browser.', true); render();
  }
}
function toggleDesktop() {
  if (notifApiState() !== 'granted') return enableDesktop();
  /* Permission itself cannot be revoked from code; Disable only turns
     off the app-level toggle. */
  setNotifEnabled(!notifEnabled());
  toast(notifEnabled() ? 'Desktop notifications turned on.' : 'Desktop notifications turned off in the app.');
}
/* Show a desktop notification. Returns true only if one was shown.
   showDesktop() checks permission only; fireDesktop() also respects
   the app-level ON/OFF toggle. */
function showDesktop(n) {
  if (notifApiState() !== 'granted') return false;
  try {
    const note = new Notification('Graphics Workspace', { body: n.text || '', tag: String(n.id || 'graphics') });
    note.onclick = function () { try { window.focus(); } catch (e) {} go('Notifications'); };
    return true;
  } catch (e) {
    notifDesktopNote = 'Desktop notifications are blocked in this browser — in-app alerts still work.';
    return false;
  }
}
function fireDesktop(n) { if (!notifEnabled()) return false; return showDesktop(n); }
/* Test button: an explicit user gesture, so it bypasses the app-level
   ON/OFF toggle for the desktop notification itself (sound still
   respects its toggle) and always reports what happened. */
function testNotification() {
  playBeep();
  const ok = showDesktop({ id: 'graphics-test', text: 'Test notification — Graphics Workspace' });
  if (ok) toast('Test notification sent.');
  else if (notifApiState() === 'granted') toast('Desktop notification could not be shown in this browser. In-app alerts still work.', true);
  else toast('Desktop notifications: ' + notifApiState() + '. In-app alerts still work.', true);
  render();
}
/* Sound alert: short two-tone beep via Web Audio, no external file.
   Browsers require a user gesture before audio; the context is resumed
   on the first click anywhere (and on every play attempt). */
let audioCtx = null;
function ensureAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { audioCtx = null; }
}
document.addEventListener('click', ensureAudio);
function playBeep() {
  if (!soundEnabled()) return;
  try {
    ensureAudio();
    if (!audioCtx) return;
    [880, 1174].forEach((freq, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      const t = audioCtx.currentTime + i * 0.16;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t); o.stop(t + 0.15);
    });
  } catch (e) { /* sound is best-effort; never break the app */ }
}

function loadAll() {
  call('getAuthenticatedUserProfile', [], p => {
    profile = p; perms = p.permissions || [];
    $('whoLine').textContent = 'Signed in as ' + p.name + ' · ' + p.role;
    $('newSlot').hidden = !can('slot.create');
    renderNav(); loadStats(); loadTasks(); loadSlots(); loadNotifications(); loadDesigners(); loadMembers(); loadSalePersons();
  });
}
function loadStats() { call('getDashboardStats', [], s => { stats = s; render(); }); }
function loadTasks() {
  call('getTasks', [taskPage, 25, { query, status: statusFilter, website: brandFilter, designer: designerFilter }],
    res => { tasks = res.rows; taskTotal = res.total; render(); });
}
function loadSlots() { call('getSlots', [1, 100, {}], res => { slots = res.rows; render(); }); }
/* Active Designers from the Users tab (server listDesigners). No designer
   email is ever invented client-side; if the call fails or no Designer
   exists, every designer control falls back to 'Unassigned'. */
function loadDesigners() { call('listDesigners', [], d => { designers = d || []; }); }
/* Workflow v2: every active member (email + name) for showing names
   instead of emails in the task list. */
function loadMembers() { call('listMembers', [], m => { members = m || []; render(); }); }
/* Sale persons for the task form's Assign By dropdown — the Daily
   Task V-column list, read live by the server (listSalePersons).
   The last-chosen name is remembered in localStorage (display
   preference only, like dark mode — never auth); otherwise the
   dropdown starts blank on 'Select your name'. */
function loadSalePersons() { call('listSalePersons', [], names => { salePersons = names || []; render(); }); }
function lastAssignBy() {
  try { return localStorage.getItem('graphics-assignBy') || ''; } catch (e) { return ''; }
}
function saveAssignBy(name) {
  try { if (name) localStorage.setItem('graphics-assignBy', name); } catch (e) { /* best effort */ }
}
function nameOf(email) {
  if (!email) return 'Unassigned';
  const m = members.find(x => x.email === email);
  return m ? (m.name || m.email) : email;
}
function designerOptions(selected) {
  return '<option value="">Unassigned</option>' + designers.map(d => '<option value="' + esc(d.email) + '"' + (d.email === selected ? ' selected' : '') + '>' + esc(d.name || d.email) + '</option>').join('');
}
/* Workflow v2: Slot calendar grid (live Slot tab). Lazy-loaded only
   when the Slots page opens — the dashboard never pays for it. */
function loadCalendar() {
  if (calendarLoading) return; calendarLoading = true;
  const m = year + '-' + String(month + 1).padStart(2, '0');
  call('getSlotCalendar', [m], c => { calendar = c; calendarLoaded = true; calendarLoading = false; render(); });
}
function openBook(date, col) {
  if (!can('slot.book')) return toast('You do not have permission to book a slot.', true);
  bookCell = { date, column: col };
  $('bookTitle').value = '';
  $('bookWhen').textContent = date;
  $('bookDialog').showModal();
}
function doBook() {
  if (!bookCell) return;
  const title = $('bookTitle').value.trim();
  if (!title) return toast('Enter a title for the booking.', true);
  $('bookDialog').close();
  call('bookSlotCell', [{ date: bookCell.date, column: bookCell.column, title }], r => {
    toast('Slot booked: ' + r.id); calendarLoaded = false; loadCalendar(); loadSlots(); loadNotifications();
  });
  bookCell = null;
}
/* Open (non-Completed) tasks for the Dashboard, fetched from the server by
   status — the Dashboard must NOT filter only the loaded page (25 rows),
   which is why it used to show 'No matching tasks' while open work existed. */
function loadOpenTasks() {
  if (openLoading) return; openLoading = true; openTasks = [];
  const statuses = ['In Progress', 'Ready to Start', 'Queued', 'Paused'];
  const order = { 'P1': 1, 'P2': 2, 'P3': 3, 'P4': 4 };
  let i = 0;
  const next = () => {
    if (i >= statuses.length) {
      openLoading = false; openLoaded = true;
      openTasks.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || (order[a.priority] || 9) - (order[b.priority] || 9));
      render(); return;
    }
    call('getTasks', [1, 25, { status: statuses[i++] }], res => { openTasks = openTasks.concat(res.rows || []); next(); });
  };
  next();
}
/* Task G: new arrivals fire desktop + sound once each. The first load
   only seeds notifSeen (old unread alerts must not all fire on load);
   later loads fire for ids never seen before, and only for unread rows.
   The bell count and centre still update from the same load. */
function loadNotifications() {
  call('getNotifications', [], n => {
    const list = n || [];
    if (notifSeen === null) {
      notifSeen = new Set(list.map(notifKey));
    } else {
      list.forEach(x => {
        const k = notifKey(x);
        if (!notifSeen.has(k)) {
          notifSeen.add(k);
          if (!x.read) { fireDesktop(x); playBeep(); }
        }
      });
    }
    notifications = list; render();
  });
}

function renderNav() {
  const pages = ['Dashboard', ...(can('slot.view') ? ['Slot Calendar'] : []),
    ...(can('task.view') ? ['All Tasks', 'My Tasks'] : []),
    ...(can('slot.approve') ? ['Approvals'] : []),
    ...(can('report.view') ? ['Reports'] : []),
    ...(can('trash.restore') ? ['Recycle Bin'] : []), 'Settings'];
  if (!pages.includes(page) && page !== 'Notifications') page = 'Dashboard';
  $('nav').innerHTML = pages.map(p => '<button class="' + (p === page ? 'active' : '') + '" onclick="go(\'' + p + '\')">' + p + '</button>').join('');
  $('heading').textContent = page;
  const unread = notifications.filter(n => !n.read).length;
  $('bell').textContent = 'Alerts' + (unread ? ' (' + unread + ')' : '');
}
function go(p) { page = p; query = ''; statusFilter = brandFilter = designerFilter = 'All'; taskPage = 1; openLoaded = false; binLoaded = false; loadTasks(); render(); }
function shift(n) { month += n; if (month < 0) { year--; month = 11; } if (month > 11) { year++; month = 0; } calendarLoaded = false; render(); }
function badge(s) { return '<span class="pill ' + esc(s) + '">' + esc(s) + '</span>'; }
function btn(label, code, cls) { return '<button type="button" class="' + (cls || '') + '" onclick="' + code + '">' + label + '</button>'; }

function table(ts) {
  return '<div class="scroll"><table><thead><tr>' + ['Task / instructions', 'Website', 'Date', 'Assign By', 'Designer', 'Priority', 'Status', 'Actions'].map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' +
    ts.map(t => '<tr><td><strong>' + esc(t.id) + ' · ' + esc(t.title) + '</strong><br><small>' + esc(t.instructions) + '</small></td><td>' + esc(t.website) + '</td><td>' + esc(t.date) + '</td><td>' + esc(nameOf(t.owner)) + '</td><td>' + esc(nameOf(t.designer)) + '</td><td>' + badge(t.priority) + '</td><td>' + badge(t.status) + '</td><td>' +
    (t.designer === profile.email && t.status === 'Ready to Start' && can('task.start') ? btn('Start', "doStart('" + t.id + "'," + t.version + ")", 'primary') : '') + ' ' +
    (t.designer === profile.email && t.status === 'In Progress' && can('task.complete') ? btn('Complete', "doComplete('" + t.id + "'," + t.version + ")", 'primary') : '') + ' ' +
    (t.designer === profile.email && t.status === 'In Progress' ? btn('Pause', "doPause('" + t.id + "'," + t.version + ")") : '') + ' ' +
    (t.designer === profile.email && t.status === 'Paused' ? btn('Resume', "doResume('" + t.id + "'," + t.version + ")") : '') + ' ' +
    (can('task.urgent') && t.designer && ['Ready to Start', 'Queued', 'Paused'].indexOf(t.status) !== -1 ? btn('Urgent', "doUrgent('" + t.id + "'," + t.version + ")") : '') +
    (can('task.delete') ? ' ' + btn('Delete', "doDeleteTask('" + t.id + "'," + t.version + ")") : '') +
    (can('task.assign') && t.status !== 'Completed' ? ' <select aria-label="Assign designer" onchange="doAssign(\'' + t.id + '\', this.value, ' + t.version + ')">' + designerOptions(t.designer) + '</select>' : '') +
    (can('task.priority') && t.status !== 'Completed' ? ' <select aria-label="Priority" onchange="doPriority(\'' + t.id + '\', this.value, ' + t.version + ')">' + ['P1', 'P2', 'P3', 'P4', 'P5'].map(p => '<option' + (p === t.priority ? ' selected' : '') + '>' + p + '</option>').join('') + '</select>' : '') +
    '</td></tr>').join('') + '</tbody></table>' + (!ts.length ? '<p class="muted" style="padding:12px">No matching tasks.</p>' : '') + '</div>';
}
function pager() {
  const pages = Math.max(1, Math.ceil(taskTotal / 25));
  return '<div class="pager"><button type="button" ' + (taskPage <= 1 ? 'disabled' : '') + ' onclick="taskPage--;loadTasks()">Previous</button><span>Page ' + taskPage + ' of ' + pages + ' · ' + taskTotal + ' tasks</span><button type="button" ' + (taskPage >= pages ? 'disabled' : '') + ' onclick="taskPage++;loadTasks()">Next</button></div>';
}
function doStart(id, v) { call('startTask', [id, v], () => { toast('Task started.'); loadTasks(); loadStats(); }); }
function doComplete(id, v) { call('completeTask', [id, v], r => { toast('Task completed.' + (r.nextTaskId ? ' Next task: ' + r.nextTaskId : '')); loadTasks(); loadStats(); loadNotifications(); }); }
function doPause(id, v) { call('pauseTask', [id, v], () => { toast('Task paused.'); loadTasks(); }); }
function doResume(id, v) { call('resumeTask', [id, v], () => { toast('Task resumed — Ready to Start.'); loadTasks(); }); }
function doUrgent(id, v) { askConfirm('Mark this task urgent? The designer\'s current task will be paused.', () => call('markUrgent', [id, v], () => { toast('Urgent task promoted.'); loadTasks(); })); }
/* Soft delete (Task H): the record is NOT removed — its Status becomes
   'Deleted' and a full snapshot goes to the Recycle Bin, where an admin
   can restore it. Confirm first, then reload. */
function doDeleteTask(id, v) { askConfirm('Delete this task? It will move to the Recycle Bin and can be restored by an administrator.', () => call('deleteTask', [id, v], () => { toast('Task deleted — moved to the Recycle Bin.'); loadTasks(); loadStats(); loadNotifications(); })); }
function doDeleteSlot(id, v) { askConfirm('Delete this slot? It will move to the Recycle Bin and can be restored by an administrator.', () => call('deleteSlot', [id, v], () => { toast('Slot deleted — moved to the Recycle Bin.'); if (calendarLoaded) { calendarLoaded = false; loadCalendar(); } loadSlots(); loadTasks(); loadStats(); loadNotifications(); })); }
function loadRecycleBin() { call('getRecycleBin', [binPage, 25], res => { bin = res.rows || []; binTotal = res.total || 0; binLoaded = true; render(); }); }
function doRestore(recordId) { askConfirm('Restore this record to its original list with its original values?', () => call('restoreRecord', [recordId], r => { toast('Restored: ' + (r.id || recordId) + '.'); if (calendarLoaded) { calendarLoaded = false; loadCalendar(); } loadRecycleBin(); loadTasks(); loadSlots(); loadStats(); })); }
function doAssign(id, designerEmail, v) { call('assignDesigner', [id, designerEmail, v], r => { toast(designerEmail ? (r && r.status === 'In Progress' ? 'Designer assigned — task started.' : 'Designer assigned.') : 'Designer unassigned.'); loadTasks(); loadStats(); }); }
function doPriority(id, priority, v) { call('updatePriority', [id, priority, v], () => { toast('Priority updated to ' + priority + '.'); loadTasks(); }); }
function loadQueue() { call('getDesignerQueue', [profile.email], q => { queue = q || []; queueLoaded = true; render(); }); }
function moveQueue(i, dir) {
  const j = i + dir; if (j < 0 || j >= queue.length) return;
  const ids = queue.map(t => t.id); const tmp = ids[i]; ids[i] = ids[j]; ids[j] = tmp;
  call('reorderQueue', [profile.email, ids], () => { toast('Queue reordered.'); loadQueue(); });
}
function approve(id, yes, v) { call('approveSlot', [id, yes, v], r => { toast(yes ? 'Slot approved. Task ' + (r.taskId || '') + ' created.' : 'Slot rejected.'); loadSlots(); loadTasks(); loadStats(); loadNotifications(); }); }

/* User management (3 Dec 2026): the five built-in roles from
   Permissions.gs ROLE_PERMISSIONS (the Roles tab holds custom roles
   only — they are not listed here; listRoles is permission.manage
   gated and not exposed to the client UI). */
const ROLES = ['Super Admin', 'Admin', 'Manager', 'Task Owner', 'Designer'];
/* Websites field for the user form: '*' = all websites, or
   comma-separated canonical codes (IMP, OXF, YSB, MLB, RP). Returns
   the array addUser/editUser expect (websitesView/websitesEdit), or
   null when nothing valid was entered. */
const USER_WEBSITES = ['*', 'IMP', 'OXF', 'YSB', 'MLB', 'RP'];
function parseWebsites(v) {
  const parts = String(v || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  if (!parts.length) return null;
  if (parts.some(p => USER_WEBSITES.indexOf(p) === -1)) return null;
  return parts;
}

/* Workflow v2 forms — the fields are built per kind, because the task
   form is now the old Sheet's form: Assign By (the Daily Task
   SALE PERSON list, defaults to the last-chosen name), Department,
   Priority P1–P5, Designer, optional booked slot,
   date, designer comment, instructions. Selecting a designer starts
   the task (In Progress + Open Date auto-set) — see Tasks.gs. The slot
   form is the Super Admin's single-slot request; 'month' is the Super
   Admin's bulk month create. Designer / member / sale-person lists
   come only from the server (listDesigners / listMembers /
   listSalePersons); nothing is invented. */
function openForm(k, id) {
  kind = k; editing = id || null;
  if (k === 'slot' && !can('slot.create')) return toast('You do not have permission to request a slot.', true);
  if (k === 'task' && !can('task.create')) return toast('You do not have permission to create a task.', true);
  if (k === 'month' && !can('slot.create')) return toast('Only the Super Admin creates months.', true);
  if (k === 'user' && !can('user.manage')) return toast('Only an administrator manages users.', true);
  const f = $('form');
  const deptOptions = ['Imperial', 'Yorkshire', 'Oxford', 'Moonlight', 'Rugs Pile', 'Inspire'].map(d => '<option>' + d + '</option>').join('');
  const priOptions = ['P1', 'P2', 'P3', 'P4', 'P5'].map(p => '<option' + (p === 'P3' ? ' selected' : '') + '>' + p + '</option>').join('');
  if (k === 'user') {
    /* Add a team member/designer, or edit an existing one (editing =
       their email — the Gmail itself is never changed, it is the
       account key). The server creates new accounts Active; the last
       Super Admin cannot be demoted (server refuses, error shown). */
    const u = editing ? usersList.find(x => x.email === editing) : null;
    const roleOptions = ROLES.map(r => '<option' + (u && u.role === r ? ' selected' : '') + '>' + r + '</option>').join('');
    const sites = u ? (u.websitesView || []).join(', ') : '*';
    f.innerHTML =
      '<label>Gmail<input name="email" type="email" required maxlength="120" ' + (u ? 'value="' + esc(u.email) + '" disabled' : '') + '></label>' +
      '<label>Name<input name="name" maxlength="120" value="' + esc(u ? (u.name || '') : '') + '"></label>' +
      '<label>Role<select name="role">' + roleOptions + '</select></label>' +
      '<label>Websites<input name="websites" maxlength="60" value="' + esc(sites) + '"></label>' +
      '<p class="muted">Websites: * for all websites, or comma-separated codes (IMP, OXF, YSB, MLB, RP). New accounts are created Active. Once added, the person signs in with their own Google account — no password.</p>' +
      '<div class="wide toolbar"><button type="submit" class="primary">' + (u ? 'Save changes' : 'Add user') + '</button><button type="button" onclick="document.getElementById(\'modal\').close()">Cancel</button></div>';
    $('formTitle').textContent = u ? 'Edit user' : 'Add user';
  } else if (k === 'task') {
    const last = lastAssignBy();
    const assignOptions = '<option value="">Select your name</option>' +
      salePersons.map(n => '<option' + (n === last ? ' selected' : '') + '>' + esc(n) + '</option>').join('');
    f.innerHTML =
      '<label>Task title<input name="title" required maxlength="120"></label>' +
      '<label>Assign By<select name="assignBy" required>' + assignOptions + '</select></label>' +
      '<label>Department<select name="department">' + deptOptions + '</select></label>' +
      '<label>Priority<select name="priority">' + priOptions + '</select></label>' +
      '<label>Designer<select name="designer">' + designerOptions('') + '</select></label>' +
      '<label>Slot (optional)<select name="slotId"><option value="">No slot</option>' + slots.filter(s => s.Status === 'Booked').map(s => '<option value="' + esc(s.SlotID) + '">' + esc(s.SlotID) + ' · ' + esc(s.Title) + ' · ' + esc(s.Date) + '</option>').join('') + '</select></label>' +
      '<label>Slot date<input name="date" type="date" required></label>' +
      '<label>Designer comment<input name="designerComment" maxlength="200"></label>' +
      '<label class="wide">Instructions<textarea name="instructions"></textarea></label>' +
      '<div class="wide toolbar"><button type="submit" class="primary">Save</button><button type="button" onclick="document.getElementById(\'modal\').close()">Cancel</button></div>';
    f.elements.date.value = new Date().toISOString().slice(0, 10);
    $('formTitle').textContent = 'New task';
  } else if (k === 'month') {
    const now = new Date();
    const cats = ['Sale Banners', 'Email campaign', 'Blog Posts', 'Listing Images'];
    f.innerHTML =
      '<label>Year<input name="year" type="number" min="2000" max="2100" value="' + now.getFullYear() + '" required></label>' +
      '<label>Month<select name="month">' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((n, i) => '<option value="' + (i + 1) + '"' + (i === now.getMonth() ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
      '<div class="wide">Categories' + cats.map(c => '<label class="check"><input type="checkbox" name="categories" value="' + c + '" checked> ' + c + '</label>').join('') + '</div>' +
      '<div class="wide toolbar"><button type="submit" class="primary">Create month</button><button type="button" onclick="document.getElementById(\'modal\').close()">Cancel</button></div>';
    $('formTitle').textContent = 'Create month slots';
  } else {
    f.innerHTML =
      '<label>Task title<input name="title" required maxlength="120"></label>' +
      '<label>Website<select name="brand"><option>IMP</option><option>OXF</option><option>YSB</option><option>MLB</option><option>RP</option></select></label>' +
      '<label>Category<select name="category"><option>Sale banners</option><option>Email campaign</option><option>Blog images</option><option>Listing images</option></select></label>' +
      '<label>Slot date<input name="date" type="date" required></label>' +
      '<label>Priority<select name="priority">' + priOptions + '</select></label>' +
      '<label>Assigned designer<select name="designer">' + designerOptions('') + '</select></label>' +
      '<label class="wide">Instructions<textarea name="instructions" required></textarea></label>' +
      '<div class="wide toolbar"><button type="submit" class="primary">Save</button><button type="button" onclick="document.getElementById(\'modal\').close()">Cancel</button></div>';
    f.elements.date.value = new Date().toISOString().slice(0, 10);
    $('formTitle').textContent = 'New slot request';
  }
  $('modal').showModal();
}
$('form').onsubmit = e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (kind === 'user') {
    /* Add (editing is null) or edit (editing is the Gmail key — the
       disabled email input does not submit, so the key comes from
       `editing`, never from the form). Errors (duplicate email, last
       Super Admin, bad role) come back from the server and are shown
       by the toast in call(); nothing is bypassed client-side. */
    const email = editing || String(d.email || '').trim().toLowerCase();
    const sites = parseWebsites(d.websites);
    if (!email || email.indexOf('@') === -1) return toast('Enter a valid Gmail address.', true);
    if (!sites) return toast('Enter websites: * for all, or comma-separated codes (IMP, OXF, YSB, MLB, RP).', true);
    if (editing) {
      call('editUser', [email, { name: d.name || '', role: d.role, websitesView: sites, websitesEdit: sites }], () => {
        $('modal').close(); toast('User updated: ' + email + '.'); render();
      });
    } else {
      call('addUser', [{ email: email, name: d.name || '', role: d.role, websitesView: sites, websitesEdit: sites }], () => {
        $('modal').close(); toast('User added: ' + email + ' — they can now sign in with their Google account.'); render();
      });
    }
    return;
  }
  if (kind === 'month') {
    const cats = Array.from(e.target.querySelectorAll('input[name="categories"]:checked')).map(x => x.value);
    call('createSlotMonth', [{ year: Number(d.year), month: Number(d.month), categories: cats }], r => {
      $('modal').close(); toast('Month created: ' + r.days + ' days.'); calendarLoaded = false; loadCalendar();
    });
    return;
  }
  if (kind === 'task') {
    const payload = { title: d.title, assignBy: d.assignBy, department: d.department, priority: d.priority, designer: d.designer, slotId: d.slotId || '', date: d.date, designerComment: d.designerComment || '', instructions: d.instructions };
    saveAssignBy(d.assignBy);
    call('createTask', [payload], r => {
      $('modal').close();
      toast('Task created: ' + r.id + (r.status === 'In Progress' ? ' — started.' : ' — queued.'));
      loadTasks(); loadSlots(); loadStats(); loadNotifications();
    });
    return;
  }
  const payload = { title: d.title, website: d.brand, category: d.category, date: d.date, priority: d.priority, designer: d.designer, instructions: d.instructions };
  call('createSlot', [payload], r => { $('modal').close(); toast('Slot requested: ' + r.id); loadTasks(); loadSlots(); loadStats(); loadNotifications(); });
};

function render() {
  renderNav();
  let h = '';
  if (page === 'Dashboard' && stats) {
    if (!openLoaded && !openLoading) loadOpenTasks();
    h = '<div class="cards">' + [['Total tasks', stats.totalTasks], ['In progress', stats.inProgress], ['Completed', stats.completed], ['Awaiting approval', stats.awaitingApproval]].map(x => '<div class="card"><small>' + x[0] + '</small><strong>' + x[1] + '</strong></div>').join('') + '</div>' +
      '<section><h2>Current and upcoming work</h2>' + (!openLoaded ? '<p class="muted" style="padding:12px">Loading open tasks…</p>' : openTasks.length ? table(openTasks.slice(0, 25)) : '<p class="muted" style="padding:12px">No open tasks — see All Tasks for the full list.</p>' + btn('All Tasks', "go('All Tasks')", 'primary')) + '</section>';
  } else if (page === 'Slot Calendar') {
    /* Workflow v2: the live Slot tab grid — dates down, categories /
       websites across, Sundays marked holiday. Loaded lazily (once
       per month view); an empty cell books on click, a filled cell is
       refused server-side. The old week-grid view is replaced. */
    if (!calendarLoaded && !calendarLoading) loadCalendar();
    const title = calendar ? calendar.label : new Date(year, month, 1).toLocaleString('en', { month: 'long', year: 'numeric' });
    h = '<section><div class="toolbar">' + btn('Previous', 'shift(-1)') + '<h2>' + esc(title) + '</h2>' + btn('Next', 'shift(1)') +
      (can('slot.create') ? btn('Create month', "openForm('month')", 'primary') : '') + '</div>';
    if (!calendarLoaded) {
      h += '<p class="muted" style="padding:12px">Loading calendar…</p>';
    } else if (!calendar.found) {
      h += '<p class="muted" style="padding:12px">No slot grid for ' + esc(calendar.label) + ' yet.' + (can('slot.create') ? ' Use “Create month” to build it.' : '') + '</p>';
    } else {
      const cols = calendar.columns;
      let catRow = '<tr><th rowspan="2">Date</th>';
      let siteRow = '<tr>';
      let i = 0;
      while (i < cols.length) {
        let j = i;
        while (j < cols.length && cols[j].category === cols[i].category) j++;
        catRow += '<th colspan="' + (j - i) + '">' + esc(cols[i].category) + '</th>';
        for (let k = i; k < j; k++) siteRow += '<th>' + esc(cols[k].site) + '</th>';
        i = j;
      }
      h += '<div class="scroll"><table class="gridcal"><thead>' + catRow + '</tr>' + siteRow + '</tr></thead><tbody>';
      calendar.days.forEach(day => {
        h += '<tr class="' + (day.holiday ? 'holiday' : '') + '"><td><strong>' + esc(day.dateText) + '</strong><br><small>' + esc(day.weekday) + '</small></td>';
        day.cells.forEach(cell => {
          if (cell.value) {
            h += '<td class="booked">' + esc(cell.value) + (can('slot.delete') && cell.slotId ? ' ' + btn('×', "doDeleteSlot('" + esc(cell.slotId) + "'," + (cell.version || 1) + ")") : '') + '</td>';
          } else if (day.holiday) {
            h += '<td class="holiday"></td>';
          } else {
            h += '<td class="bookable" onclick="openBook(\'' + day.date + '\',' + cell.col + ')" title="Book this slot"></td>';
          }
        });
        h += '</tr>';
      });
      h += '</tbody></table></div><p class="muted">Click an empty cell to book it. Sundays are holidays.</p>';
    }
    h += '</section>';
  } else if (page === 'Approvals') {
    h = '<section><h2>Slot requests</h2>' + slots.map(s => '<article><strong>' + esc(s.SlotID) + ' · ' + esc(s.Title) + '</strong><p>' + esc(s.Date) + ' · ' + esc(s.Website) + ' · ' + badge(s.Status) + '</p>' + (s.Status === 'Pending' ? btn('Approve', "approve('" + s.SlotID + "',true," + (s.Version || 1) + ")", 'primary') + ' ' + btn('Reject', "approve('" + s.SlotID + "',false," + (s.Version || 1) + ")") : '') + (can('slot.delete') ? ' ' + btn('Delete', "doDeleteSlot('" + s.SlotID + "'," + (s.Version || 1) + ")") : '') + '</article>').join('') + '</section>';
  } else if (page === 'All Tasks') {
    h = '<section><div class="toolbar">' + (can('task.create') ? btn('+ New task', "openForm('task')", 'primary') : '') +
      '<input id="search" placeholder="Search ID or task" value="' + esc(query) + '" onchange="query=this.value;taskPage=1;loadTasks()">' +
      '<select aria-label="Website" onchange="brandFilter=this.value;taskPage=1;loadTasks()">' + ['All'].concat(brands).map(b => '<option ' + (b === brandFilter ? 'selected' : '') + '>' + b + '</option>').join('') + '</select>' +
      '<select aria-label="Status" onchange="statusFilter=this.value;taskPage=1;loadTasks()">' + ['All', 'Queued', 'Ready to Start', 'In Progress', 'Paused', 'Completed', 'Skipped'].map(s => '<option ' + (s === statusFilter ? 'selected' : '') + '>' + s + '</option>').join('') + '</select></div>' +
      table(tasks) + pager() + '</section>';
  } else if (page === 'My Tasks') {
    if (myTab === 'Queue' && !queueLoaded) loadQueue();
    h = '<section><div class="toolbar">' + btn('Assigned', "myTab='Assigned';render()", myTab === 'Assigned' ? 'primary' : '') + btn('Requested', "myTab='Requested';render()", myTab === 'Requested' ? 'primary' : '') + btn('My Queue', "myTab='Queue';queue=[];queueLoaded=false;render()", myTab === 'Queue' ? 'primary' : '') + '</div>' +
      (myTab === 'Queue'
        ? '<p class="muted">Designer queue, in scheduled-date then priority order. A Manager can reorder it with the up/down buttons' + (can('task.assign') ? '' : ' (reordering needs task.assign).') + '</p>' +
          (queue.length ? '<ol>' + queue.map((t, i) => '<li><strong>' + esc(t.id) + ' · ' + esc(t.title) + '</strong> — ' + esc(t.date || '') + ' · ' + esc(t.priority) + ' · ' + badge(t.status) + (can('task.assign') ? ' ' + btn('↑', 'moveQueue(' + i + ',-1)') + ' ' + btn('↓', 'moveQueue(' + i + ',1)') : '') + '</li>').join('') + '</ol>' : '<p class="muted">No tasks in your queue.</p>')
        : table(tasks.filter(t => myTab === 'Assigned' ? t.designer === profile.email : t.owner === profile.email))) + '</section>';
  } else if (page === 'Reports') {
    h = '<section><h2>Designer workload</h2><p class="muted">Reports load from the server. Export is available to authorised roles.</p></section>';
    call('getReports', [], r => { $('view').innerHTML = '<section><h2>Designer workload</h2>' + r.byDesigner.map(u => '<article><strong>' + esc(u.designer) + '</strong> ' + u.completed + ' completed · ' + u.open + ' open · ' + u.elapsedMinutes + ' min tracked</article>').join('') + '</section>'; });
  } else if (page === 'Notifications') {
    h = '<section><h2>Notification centre</h2>' + btn('Mark all read', "markRead()") +
      notifications.map(n => '<article><strong>' + esc(n.text) + (n.read ? '' : ' · New') + '</strong><small>' + esc(n.time) + '</small></article>').join('') + (!notifications.length ? '<p class="muted">No alerts yet.</p>' : '') + '</section>';
  } else if (page === 'Recycle Bin') {
    if (!binLoaded) loadRecycleBin();
    h = '<section><h2>Recycle Bin</h2><p class="muted">Soft-deleted tasks and slots. Nothing here is permanently gone: restoring puts the record back with its original values and status. Entries older than the retention period (Settings: RecycleBinRetentionDays, default 90 days) can be purged by an administrator.</p>' +
      (!binLoaded ? '<p class="muted">Loading…</p>' :
      (bin.length ? bin.map(b => '<article><strong>' + esc(b.recordId) + ' · ' + esc(b.type) + ' · ' + esc(b.title) + '</strong><p>Deleted by ' + esc(b.deletedBy) + ' · ' + esc(b.deletedAt) + '</p>' + btn('Restore', "doRestore('" + esc(b.recordId) + "')", 'primary') + '</article>').join('') : '<p class="muted">Recycle Bin is empty.</p>')) +
      '<div class="pager"><button type="button" ' + (binPage <= 1 ? 'disabled' : '') + ' onclick="binPage--;binLoaded=false;loadRecycleBin()">Previous</button><span>Page ' + binPage + ' · ' + binTotal + ' records</span><button type="button" ' + (binPage * 25 >= binTotal ? 'disabled' : '') + ' onclick="binPage++;binLoaded=false;loadRecycleBin()">Next</button></div></section>';
  } else if (page === 'Settings') {
    h = '<section><h2>Preferences</h2><label class="check"><input type="checkbox" ' + (document.body.classList.contains('dark') ? 'checked' : '') + ' onchange="toggleDark()"> Dark mode</label><p class="muted">Signed in as ' + esc(profile.name) + ' (' + esc(profile.email) + ') · role ' + esc(profile.role) + '. Permissions are managed by an administrator in Users &amp; Permissions.</p></section>';
    /* Task G: desktop notifications, permission status, test, ON/OFF.
       No Microsoft Teams integration; no email. The toggles are
       display preferences in localStorage (same pattern as dark mode).
       Disable cannot revoke a granted browser permission — it only
       turns off the app-level toggle; full revoke is in the browser's
       site settings. */
    h += '<section><h2>Notifications</h2><p class="muted">' + esc(notifStatusText()) + '</p>' +
      '<div class="toolbar">' + btn(desktopBtnLabel(), "toggleDesktop()", 'primary') + ' ' + btn('Test notification', "testNotification()") + '</div>' +
      '<label class="check"><input type="checkbox" ' + (notifEnabled() ? 'checked' : '') + ' onchange="setNotifEnabled(this.checked)"> Notifications (desktop + sound)</label>' +
      '<label class="check"><input type="checkbox" ' + (soundEnabled() ? 'checked' : '') + ' onchange="setSoundEnabled(this.checked)"> Sound alerts</label>' +
      '<p class="muted">Desktop notifications need browser permission. If the browser is closed, no notification arrives — the centre still has it when you reopen. New alerts also appear in the centre (bell count) and play a sound when enabled.</p></section>';
    /* Workflow v2 follow-up (2 Dec 2026): tomorrow-slot reminder time.
       Chosen by the team in Settings (Settings key ReminderTime) — never
       hardcoded. Admin/settings.edit only; the value loads from the
       server when the Settings page opens. */
    if (can('settings.edit')) {
      h += '<section><h2>Slot reminders</h2><p class="muted">Every day, each person whose slot is tomorrow is reminded in-app to add the task today. Choose the time (Pakistan time) — the reminder is sent within 15 minutes after this time. Default 5:30 PM.</p>' +
        '<label>Reminder time <input type="time" id="reminderTime"></label>' +
        '<div class="toolbar">' + btn('Save reminder time', "saveReminderTime()", 'primary') + '</div></section>';
      call('getReminderTime', [], t => { var el = $('reminderTime'); if (el) el.value = t || ''; });
    }
    if (can('user.manage')) {
      /* User management (3 Dec 2026): add team members and designers
         by Gmail, edit role/websites, enable/disable, remove. The
         Gmail is the account: once added here, that person signs in
         with their own Google account (one-tap or the Sign in
         button) — no password is set or stored anywhere. New
         accounts are created Active (the server creates them so);
         the last Super Admin cannot be disabled, demoted or removed
         — the server refuses and the error is shown, never bypassed. */
      h += '<section><h2>Users &amp; Permissions</h2><p class="muted">Add team members and designers by Gmail. A Gmail added here can sign in with its own Google account — no password is set or stored anywhere.</p>' +
        '<div class="toolbar">' + btn('+ Add user', "openForm('user')", 'primary') + '</div><div id="usersBox"><p class="muted">Loading users from the server…</p></div></section>';
      call('listUsers', [], users => {
        usersList = users || [];
        $('usersBox').innerHTML = usersList.map(u => '<article><strong>' + esc(u.name || u.email) + '</strong><br><small>' + esc(u.email) + ' · ' + esc(u.role) + ' · ' + (u.active ? 'Active' : 'Disabled') + ((u.websitesView || []).length ? ' · ' + esc(u.websitesView.join(', ')) : '') + '</small> ' +
          btn('Edit', "openForm('user','" + esc(u.email) + "')") + ' ' +
          (u.active ? btn('Disable', "setActive('" + esc(u.email) + "',false)") : btn('Enable', "setActive('" + esc(u.email) + "',true)")) + ' ' +
          btn('Remove', "doRemoveUser('" + esc(u.email) + "')") + '</article>').join('');
      });
    }
    if (can('audit.view')) {
      h += '<section><h2>Activity history</h2><div id="auditBox"><p class="muted">Loading…</p></div></section>';
      call('getAuditLog', [1, 25], a => {
        $('auditBox').innerHTML = a.rows.map(l => '<article>' + esc(l.action) + ' · ' + esc(l.recordId) + '<br><small>' + esc(l.actor) + ' · ' + esc(l.time) + '</small></article>').join('') || '<p class="muted">No activity yet.</p>';
      });
    }
    /* Task H (part 2): backups + admin export. Admin only (backup.export).
       "Back up now" makes a whole-spreadsheet copy in the backup folder
       (same folder as the live spreadsheet). "Export data (CSV)" returns
       App_Tasks + App_Slots as CSV text and downloads them in the browser
       — no data goes through any third party. Scheduled backups run from
       time-driven triggers, not from here (see docs/DEPLOYMENT.md §7). */
    if (can('backup.export')) {
      h += '<section><h2>Backups</h2><p class="muted">Scheduled backups run automatically (daily 19:00, weekly Saturday 19:30, monthly 1st 20:00 PKT) from time-driven triggers under the company account. Copies live in the same Drive folder as the live spreadsheet.</p>' +
        '<div class="toolbar">' + btn('Back up now', "doBackupNow()", 'primary') + ' ' + btn('Export data (CSV)', "doExportData()") + '</div>' +
        '<div id="backupBox"><p class="muted">Loading recent backups…</p></div></section>';
      call('listBackups', [], list => {
        $('backupBox').innerHTML = (list || []).slice(0, 10).map(b => '<article><strong>' + esc(b.name || '') + '</strong><br><small>' + esc(b.time || '') + ' · ' + esc(b.actor || '') + ' · ' + esc(b.total || '') + ' records · ' + esc(b.note || '') + '</small></article>').join('') || '<p class="muted">No backups yet.</p>';
      });
    }
  }
  $('view').innerHTML = h;
}
function markRead() { call('markNotificationsRead', [], () => { loadNotifications(); toast('All notifications marked read.'); }); }
/* Task H (part 2): manual backup + CSV export (admin only, backup.export).
   The export downloads two CSV files in the browser via a Blob — the
   CSV text comes from the server, never through a third party. */
function doBackupNow() { call('createBackup', [], r => { toast('Backup created: ' + r.name + '.'); render(); }); }
/* Workflow v2 follow-up (2 Dec 2026): save the reminder time chosen in
   Settings. The time input returns HH:MM (some browsers add seconds);
   the server validates HH:MM and refuses anything else. */
function saveReminderTime() {
  var el = $('reminderTime');
  var v = el ? String(el.value || '') : '';
  if (v.length === 8) v = v.slice(0, 5); // 'HH:MM:SS' -> 'HH:MM'
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)) return toast('Enter a valid time (HH:MM).', true);
  call('setReminderTime', [v], () => { toast('Reminder time saved: ' + v + '.'); });
}
function downloadCsv(filename, text) {
  try {
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } catch (e) { toast('Could not download the file in this browser.', true); }
}
function doExportData() {
  call('exportBackupData', [], r => {
    downloadCsv('Graphics Automation — App_Tasks ' + r.stamp + '.csv', r.tasksCsv);
    downloadCsv('Graphics Automation — App_Slots ' + r.stamp + '.csv', r.slotsCsv);
    toast('Exported ' + r.tasks + ' tasks and ' + r.slots + ' slots as CSV.');
  });
}
function setActive(email, active) {
  if (!active) return askConfirm('Disable this account? The user will be rejected on their next request.', () => call('setUserActive', [email, false], () => { toast('Account disabled.'); render(); }));
  call('setUserActive', [email, true], () => { toast('Account enabled.'); render(); });
}
/* Remove a user (3 Dec 2026): deletes the Users row, so the account
   can no longer sign in. The server refuses to remove the last Super
   Admin — the error is shown by the toast, never bypassed. Disable is
   the reversible alternative; Remove is for accounts that should be
   gone (re-adding one later is a fresh Add). */
function doRemoveUser(email) {
  askConfirm('Remove this account (' + email + ')? They will no longer be able to sign in. Use Disable instead to suspend an account reversibly.', () => call('removeUser', [email], () => { toast('User removed: ' + email + '.'); render(); }));
}
/* Automatic background refresh every 60 seconds; skipped while a modal
   or the confirmation dialog is open.
   Notifications are refreshed too, so the centre never shows stale
   'No alerts yet' after an approval or a new task. */
refreshTimer = setInterval(() => { if (!$('modal').open && !$('confirmDialog').open && profile) { loadStats(); loadTasks(); loadNotifications(); } }, 60000);
/* Task G: notifications are polled every 30 s on their own so a new
   desktop alert / sound fires promptly; the 60 s refresh above reloads
   stats and tasks. (Before this, only the 60 s refresh loaded
   notifications — the step-1 finding's "30 s polling" was the 60 s
   timer, not a separate poll.) Skipped while a modal/dialog is open. */
setInterval(() => { if (!$('modal').open && !$('confirmDialog').open && profile) { loadNotifications(); } }, 30000);
/* Start-up: no API call before a token exists. If the frontend is not
   configured, show the sign-in view with the not-configured message;
   otherwise render the Google sign-in button. */
window.addEventListener('load', function () {
  if (!CONFIG.API_URL || !CONFIG.CLIENT_ID) {
    showSignIn('This frontend is not configured yet — ask the administrator to set the API URL and sign-in client ID.');
    return;
  }
  initGis();
});
