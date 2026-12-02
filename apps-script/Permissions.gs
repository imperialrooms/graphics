/**
 * Permissions.gs — roles, permission names and website scope (Task D).
 *
 * Roles: Super Admin, Admin, Manager, Task Owner, Designer, plus custom
 * roles defined in the Roles tab (Task C). A custom role is a named set of
 * permissions stored in the Roles / Permissions tabs — never hardcoded in
 * the client. The demo's permission names are preserved so the production
 * UI can reuse the same menus:
 *   slot.view, slot.create, slot.book, slot.approve, task.view, task.create,
 *   task.assign, task.priority, task.start, task.complete, task.urgent,
 *   report.view, user.manage, audit.view, trash.restore, backup.export,
 *   notification.remind (Super Admin + Admin only — the ~17:30 PKT
 *   tomorrow-slot reminder trigger; see Notifications.gs)
 * plus, in production: slot.edit.own, slot.edit.all, task.edit.own,
 * task.edit.all, slot.delete, task.delete, report.export, user.create,
 * user.edit, user.disable, user.remove, permission.manage, settings.edit.
 *
 * Website/brand scope (config only — no real data): IMP, OXF, YSB, MLB, RP.
 * Canonical codes decided by the user 2 Dec 2026 (see FIX_NOTES_WF2.md
 * §15). The Slot tab's grid headers still read YB/IR/MB — those are
 * grid labels only, mapped to canonical codes at the grid boundary
 * (Database.gs GRID_ALIAS_); they are never stored as Website values.
 * A user may view a brand, edit a brand, or neither. Every server function
 * checks both the permission AND the brand (Auth.gs hasWebsiteAccess_()).
 * Hiding a menu button in the UI is cosmetic only; enforcement is here.
 */

var ALL_PERMISSIONS = [
  'slot.view', 'slot.create', 'slot.book', 'slot.edit.own', 'slot.edit.all', 'slot.approve', 'slot.delete',
  'task.view', 'task.create', 'task.edit.own', 'task.edit.all', 'task.assign', 'task.priority',
  'task.start', 'task.complete', 'task.urgent', 'task.delete',
  'report.view', 'report.export', 'user.manage', 'user.create', 'user.edit',
  'user.disable', 'user.remove', 'permission.manage', 'settings.edit',
  'audit.view', 'trash.restore', 'backup.export', 'notification.remind'
];

var ROLE_PERMISSIONS = {
  'Super Admin': ALL_PERMISSIONS.slice(),
  /* Workflow v2 (2 Dec 2026): slot.create is Super Admin ONLY — the
   * Super Admin plans the month grid (single + bulk create). Every
   * other role books cells in that grid (slot.book) instead. All
   * authorised roles get FULL daily-task add/edit/complete; nobody
   * gets slot creation except the Super Admin. */
  'Admin': ['slot.view', 'slot.book', 'slot.edit.all', 'slot.approve', 'slot.delete',
    'task.view', 'task.create', 'task.edit.all', 'task.assign', 'task.priority',
    'task.start', 'task.complete', 'task.urgent', 'task.delete', 'report.view', 'report.export',
    'user.manage', 'user.create', 'user.edit', 'user.disable', 'user.remove',
    'permission.manage', 'settings.edit', 'audit.view', 'trash.restore', 'backup.export',
    'notification.remind'],
  'Manager': ['slot.view', 'slot.book', 'slot.edit.all', 'slot.approve',
    'task.view', 'task.create', 'task.edit.all', 'task.assign', 'task.priority',
    'task.start', 'task.complete', 'task.urgent', 'report.view', 'report.export', 'audit.view'],
  'Task Owner': ['slot.view', 'slot.book', 'slot.edit.own',
    'task.view', 'task.create', 'task.edit.own', 'task.priority',
    'task.start', 'task.complete', 'report.view'],
  'Designer': ['slot.view', 'slot.book', 'task.view', 'task.create', 'task.edit.own',
    'task.priority', 'task.start', 'task.complete', 'report.view']
};

// Website/brand codes — configuration only, no company data.
var WEBSITES = ['IMP', 'OXF', 'YSB', 'MLB', 'RP'];

/** Permissions for a role; custom roles are read from the Roles tab. */
function rolePermissions_(role) {
  if (ROLE_PERMISSIONS[role]) return ROLE_PERMISSIONS[role].slice();
  try {
    var book = openBook_();
    var rows = readTab_(book, 'Roles');
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].Role || '').trim() === role) {
        return splitList_(rows[i].Permissions);
      }
    }
  } catch (e) { /* Roles tab not yet created — no custom role resolves. */ }
  return [];
}

/** Admin-only: list every role and its permissions (for Settings UI). */
function listRoles() {
  requirePermission_('permission.manage');
  var roles = Object.keys(ROLE_PERMISSIONS).map(function (name) {
    return { name: name, permissions: ROLE_PERMISSIONS[name].slice(), builtIn: true };
  });
  try {
    var book = openBook_();
    readTab_(book, 'Roles').forEach(function (r) {
      roles.push({ name: r.Role, permissions: splitList_(r.Permissions), builtIn: false });
    });
  } catch (e) { /* Roles tab optional until Task C. */ }
  return roles;
}

/** Admin-only: create or update a custom role. Built-in roles cannot be edited. */
function saveRole(roleName, permissions) {
  requirePermission_('permission.manage');
  if (ROLE_PERMISSIONS[roleName]) throw new Error('Built-in roles cannot be changed.');
  var clean = (permissions || []).filter(function (p) { return ALL_PERMISSIONS.indexOf(p) !== -1; });
  return withSheetLock_(function () {
    var book = openBook_();
    var sheet = getSheetOrThrow_(book, 'Roles');
    var rows = readTab_(book, 'Roles');
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].Role || '').trim() === roleName) {
        // Write by heading, not by column position: the Roles tab headings
        // are Role, Permissions, UpdatedAt (docs/DATABASE.md). setCell_
        // throws 'Column not found: Permissions' if the tab was created
        // with different headings, instead of writing into the wrong column.
        setCell_(sheet, rows[i]._row, 'Permissions', clean.join(', '));
        logAudit_('Role updated', roleName, '');
        return { ok: true };
      }
    }
    sheet.appendRow([roleName, clean.join(', '), nowPk_()]);
    logAudit_('Role created', roleName, '');
    return { ok: true };
  });
}
