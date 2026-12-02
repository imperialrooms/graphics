/**
 * Settings.gs — public google.script.run API surface + Users & Permissions.
 *
 * Every function here is a server function called from Scripts.html via
 * google.script.run with success/failure handlers. Each one re-checks
 * authorisation itself (requireAuthorisedUser_ / requirePermission_) —
 * the client is never trusted. Direct backend calls (e.g. calling these
 * functions from another script / URL) are rejected the same way, because
 * there is no session cookie or client token to forge: identity comes
 * from Session.getActiveUser() on the server.
 *
 * Users & Permissions (Task D):
 * - addUser / editUser / setUserActive / removeUser require user.manage
 *   (or the finer user.create / user.edit / user.disable / user.remove).
 * - The last Super Admin can never be disabled, removed or demoted:
 *   every one of those paths counts active Super Admins first and throws
 *   'Cannot remove the last Super Admin.' All changes are audit-logged.
 * - The initial Super Admin is created by the company administrator in
 *   the Users tab (Task C) — there is no self-registration endpoint.
 */

function getPermissions() {
  var user = requireAuthorisedUser_();
  return {
    permissions: effectivePermissions_(user),
    websitesView: user.websitesView || user.websites || [],
    websitesEdit: user.websitesEdit || []
  };
}

function getDashboardStats() {
  var user = requirePermission_('task.view');
  var book = openBook_();
  var rows = readTab_(book, 'App_Tasks');
  // Soft-deleted records never appear in normal lists (Task H).
  var visible = rows.filter(function (r) { return r.Status !== 'Deleted' && hasWebsiteAccess_(user, r.Website, 'task.view'); });
  var count = function (status) { return visible.filter(function (r) { return r.Status === status; }).length; };
  var slots = [];
  try { slots = readTab_(book, 'App_Slots'); } catch (e) { /* App_Slots created in Task C. */ }
  return {
    totalTasks: visible.length,
    inProgress: count('In Progress'),
    completed: count('Completed'),
    ready: count('Ready to Start'),
    queued: count('Queued'),
    paused: count('Paused'),
    awaitingApproval: slots.filter(function (s) { return s.Status === 'Pending'; }).length,
    historical: countHistorical_()
  };
}

/** Paginated, server-filtered task list: search, status, website, designer. */
function getTasks(page, pageSize, filters) {
  var user = requirePermission_('task.view');
  filters = filters || {};
  var book = openBook_();
  var rows = readTab_(book, 'App_Tasks');
  var q = String(filters.query || '').toLowerCase();
  var visible = rows.map(function (r) { return normaliseTask_(r); }).filter(function (t) {
    if (t.status === 'Deleted') return false; // soft-deleted: Recycle Bin only
    if (!hasWebsiteAccess_(user, t.website, 'task.view')) return false;
    if (filters.status && filters.status !== 'All' && t.status !== filters.status) return false;
    if (filters.website && filters.website !== 'All' && t.website !== filters.website) return false;
    if (filters.designer && filters.designer !== 'All' && t.designer !== filters.designer) return false;
    if (q && [t.id, t.title, t.instructions, t.owner, t.designer].join(' ').toLowerCase().indexOf(q) === -1) return false;
    return true;
  });
  var size = Math.min(100, Math.max(1, Number(pageSize) || 25));
  var p = Math.max(1, Number(page) || 1);
  var start = (p - 1) * size;
  return { page: p, pageSize: size, total: visible.length, rows: visible.slice(start, start + size) };
}

/** Historical records, read-only, same filter as the viewer (A and B non-empty). */
function getHistoricalTasks(page, pageSize) {
  var user = requirePermission_('task.view');
  var book = openBook_();
  var sheet = getSheetOrThrow_(book, 'Daily Task');
  var values = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 11).getDisplayValues();
  var data = values.slice(1)
    .filter(function (r) { return r[0].trim() && r[1].trim(); })
    .map(function (r) {
      return { t: r[0], task: r[1], instruction: r[2], assignBy: r[3], department: r[4],
        priority: r[5], designer: r[6], status: r[7], mappedStatus: mapStatus_(r[7]),
        openDate: r[8], closeDate: r[9], comment: r[10] };
    });
  var size = Math.min(100, Math.max(1, Number(pageSize) || 25));
  var p = Math.max(1, Number(page) || 1);
  var start = (p - 1) * size;
  return { page: p, pageSize: size, total: data.length, rows: data.slice(start, start + size) };
}

function getReports() {
  var user = requirePermission_('report.view');
  var book = openBook_();
  var rows = readTab_(book, 'App_Tasks');
  var visible = rows.filter(function (r) { return r.Status !== 'Deleted' && hasWebsiteAccess_(user, r.Website, 'report.view'); });
  var byDesigner = {};
  visible.forEach(function (r) {
    var d = r.Designer || 'Unassigned';
    byDesigner[d] = byDesigner[d] || { designer: d, completed: 0, open: 0, elapsedMinutes: 0 };
    if (r.Status === 'Completed') byDesigner[d].completed++;
    else byDesigner[d].open++;
    byDesigner[d].elapsedMinutes += Number(r.ElapsedMinutes || 0);
  });
  return { byDesigner: Object.keys(byDesigner).map(function (k) { return byDesigner[k]; }), total: visible.length };
}

// ---- Users & Permissions management ----

function listUsers() {
  requirePermission_('user.manage');
  return readUsersTab_().map(function (u) {
    return { email: u.email, name: u.name, role: u.role, active: u.active,
      websitesView: u.websitesView, websitesEdit: u.websitesEdit,
      overridesGranted: u.overridesGranted, overridesDenied: u.overridesDenied };
  });
}

// Active Designers, for the assign/designer dropdowns in Scripts.html.
// listUsers() requires user.manage, which a Manager (task.assign) does not
// hold, so assigning would be impossible from the UI without this.
// Any authorised user may call it; it returns only email + name + role
// of active Designers — no permissions, overrides or other users.
function listDesigners() {
  requireAuthorisedUser_();
  return readUsersTab_().filter(function (u) {
    return u.active && String(u.role || '').toLowerCase() === 'designer';
  }).map(function (u) { return { email: u.email, name: u.name || u.email }; });
}

// Workflow v2: every active member (email + name) for showing names
// instead of emails in the task list. Any authorised user may call
// it; it returns no roles, permissions or other account details.
function listMembers() {
  requireAuthorisedUser_();
  return readUsersTab_().filter(function (u) {
    return u.active;
  }).map(function (u) { return { email: u.email, name: u.name || u.email }; });
}

// Sale persons for the task form's Assign By dropdown — the Daily
// Task tab's V-column list (protected range V1:Y14, header
// 'SALE PERSON'), read live at runtime so the team can maintain it
// in the Sheet without a code change. Falls back to the list verified
// 2 Dec 2026 only when the read fails or the column is empty.
var SALE_PERSONS_FALLBACK_ = ['Miss Annie', 'Rizwana Nasir', 'Maham Khalid',
  'Abubakar', 'Zeeshan', 'Arslan', 'Muzamil', 'Sharjeel', 'Usman'];
function salePersons_(book) {
  try {
    var sheet = book.getSheetByName('Daily Task');
    if (!sheet) return SALE_PERSONS_FALLBACK_.slice();
    var values = sheet.getRange(2, 22, 19, 1).getDisplayValues(); // V2:V20
    var names = values.map(function (r) { return String(r[0] || '').trim(); }).filter(Boolean);
    return names.length ? names : SALE_PERSONS_FALLBACK_.slice();
  } catch (e) {
    return SALE_PERSONS_FALLBACK_.slice();
  }
}
function listSalePersons() {
  requireAuthorisedUser_();
  return salePersons_(openBook_());
}

function addUser(input) {
  requirePermission_('user.create');
  if (!input || !input.email || !input.role) throw new Error('Email and role are required.');
  if (String(input.email).indexOf('@') === -1) throw new Error('A valid email address is required.');
  return withSheetLock_(function () {
    var book = openBook_();
    if (getCallerRecordByEmail_(input.email)) throw new Error('A user with this email already exists.');
    var sheet = getSheetOrThrow_(book, 'Users');
    // Users has 11 columns (Task C): Email, Name, Role, Active, Status,
    // Websites, WebsitesView, WebsitesEdit, OverridesGranted,
    // OverridesDenied, CreatedAt. The old code wrote only 10 values.
    sheet.appendRow([input.email.toLowerCase().trim(), input.name || '', input.role, 'true', 'Active',
      (input.websitesView || []).join(', '), (input.websitesView || []).join(', '),
      (input.websitesEdit || []).join(', '), (input.overridesGranted || []).join(', '),
      (input.overridesDenied || []).join(', '), nowPk_()]);
    logAudit_('User added', input.email, 'role=' + input.role);
    return { ok: true };
  });
}

function editUser(email, patch) {
  requirePermission_('user.edit');
  return withSheetLock_(function () {
    var book = openBook_();
    var target = getCallerRecordByEmail_(email);
    if (!target) throw new Error('User not found.');
    // Demoting the last Super Admin is refused, like disabling/removing them.
    if (isSuperAdmin_(target) && patch.role && patch.role !== 'Super Admin') {
      assertNotLastSuperAdmin_(email);
    }
    var sheet = getSheetOrThrow_(book, 'Users');
    if (patch.name !== undefined) setCell_(sheet, target._row, 'Name', patch.name);
    if (patch.role !== undefined) setCell_(sheet, target._row, 'Role', patch.role);
    if (patch.websitesView !== undefined) setCell_(sheet, target._row, 'WebsitesView', patch.websitesView.join(', '));
    if (patch.websitesEdit !== undefined) setCell_(sheet, target._row, 'WebsitesEdit', patch.websitesEdit.join(', '));
    if (patch.overridesGranted !== undefined) setCell_(sheet, target._row, 'OverridesGranted', patch.overridesGranted.join(', '));
    if (patch.overridesDenied !== undefined) setCell_(sheet, target._row, 'OverridesDenied', patch.overridesDenied.join(', '));
    logAudit_('User edited', email, 'role=' + (patch.role || target.role));
    return { ok: true };
  });
}

function setUserActive(email, active) {
  requirePermission_('user.disable');
  return withSheetLock_(function () {
    var target = getCallerRecordByEmail_(email);
    if (!target) throw new Error('User not found.');
    if (!active && isSuperAdmin_(target)) assertNotLastSuperAdmin_(email);
    var book = openBook_();
    var sheet = getSheetOrThrow_(book, 'Users');
    setCell_(sheet, target._row, 'Active', active ? 'true' : 'false');
    setCell_(sheet, target._row, 'Status', active ? 'Active' : 'Disabled');
    logAudit_(active ? 'User enabled' : 'User disabled', email, '');
    return { ok: true };
  });
}

function removeUser(email) {
  requirePermission_('user.remove');
  return withSheetLock_(function () {
    var target = getCallerRecordByEmail_(email);
    if (!target) throw new Error('User not found.');
    if (isSuperAdmin_(target)) assertNotLastSuperAdmin_(email);
    var book = openBook_();
    var sheet = getSheetOrThrow_(book, 'Users');
    sheet.deleteRow(target._row);
    logAudit_('User removed', email, '');
    return { ok: true };
  });
}

/** Throws when the named user is the only active Super Admin. */
function assertNotLastSuperAdmin_(email) {
  var supers = readUsersTab_().filter(function (u) { return isSuperAdmin_(u) && u.active; });
  if (supers.length <= 1 && supers[0] &&
      String(supers[0].email).toLowerCase() === String(email).toLowerCase()) {
    throw new Error('Cannot remove the last Super Admin.');
  }
}

// ---- Settings tab ----

/** Template helper used by Index.html: <?!= include('Styles'); ?> */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function getSettings() {
  var user = requireAuthorisedUser_();
  var book = openBook_();
  var rows = [];
  try { rows = readTab_(book, 'Settings'); } catch (e) { /* Settings tab created in Task C. */ }
  var out = {};
  rows.forEach(function (r) { out[r.Key || r.Setting] = r.Value; });
  return out;
}

/** One Settings value, with a default when the key has no row yet.
 * Used for configurable values such as RecycleBinRetentionDays (90).
 * The row itself is created by an admin via saveSetting() or directly
 * in the Sheet; until then the default applies. */
function getSettingValue_(key, defaultValue) {
  try {
    var book = openBook_();
    var rows = readTab_(book, 'Settings');
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].Key || rows[i].Setting || '') === key) return rows[i].Value;
    }
  } catch (e) { /* Settings tab missing — use the default. */ }
  return defaultValue;
}

function saveSetting(key, value) {
  requirePermission_('settings.edit');
  return withSheetLock_(function () {
    var book = openBook_();
    var sheet = getSheetOrThrow_(book, 'Settings');
    var rows = readTab_(book, 'Settings');
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].Key || rows[i].Setting || '') === key) {
        setCell_(sheet, rows[i]._row, 'Value', value);
        logAudit_('Setting updated', key, '');
        return { ok: true };
      }
    }
    sheet.appendRow([key, value, nowPk_()]);
    logAudit_('Setting created', key, '');
    return { ok: true };
  });
}

// ---- Tomorrow-slot reminder time (Workflow v2 follow-up, 2 Dec 2026) ----

/** Default reminder time (HH:MM, Asia/Karachi) when no ReminderTime
 * Settings row exists or the stored value is unreadable. This is the
 * ONLY literal of its kind in code — the time itself is chosen by the
 * team in the app's Settings page, never hardcoded anywhere else. */
var REMINDER_TIME_DEFAULT_ = '17:30';

/** HH:MM, 24-hour (00:00–23:59). */
function isReminderTime_(v) {
  return /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(String(v || ''));
}

/** Configured reminder time, or the default. Never throws. Read by
 * runTomorrowSlotReminder() (Notifications.gs) on every trigger run. */
function reminderTimeValue_() {
  var v = getSettingValue_('ReminderTime', REMINDER_TIME_DEFAULT_);
  return isReminderTime_(v) ? String(v) : REMINDER_TIME_DEFAULT_;
}

/** Current reminder time for the Settings page. Admin/settings.edit
 * only — the section is only shown to users who can change it. */
function getReminderTime() {
  requirePermission_('settings.edit');
  return reminderTimeValue_();
}

/** Save the reminder time chosen in Settings. Validates HH:MM; the
 * Settings row is created on first save (saveSetting). */
function setReminderTime(time) {
  requirePermission_('settings.edit');
  if (!isReminderTime_(time)) throw new Error('Enter a valid time (HH:MM, 00:00–23:59).');
  saveSetting('ReminderTime', String(time));
  return { ok: true, time: String(time) };
}
