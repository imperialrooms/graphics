/**
 * Auth.gs — server-side identity and authorisation (Task D, production branch).
 *
 * ARCHITECTURE — READ FIRST (see docs/AUTH.md for the full discussion):
 * The deployment runs as USER ACCESSING the web app (appsscript.json:
 * executeAs USER_ACCESSING, webapp access MYSELF). In that mode
 * Session.getActiveUser().getEmail() is the signed-in user's own Google
 * identity, and the identity check in Code.gs (active == effective) is
 * meaningful. Every server function below re-checks identity itself — no
 * function trusts a client-supplied email, a hidden form field, a URL
 * parameter, or browser localStorage. The client only ever displays the
 * profile the server returns from getAuthenticatedUserProfile().
 *
 * WARNING — Execute as owner: if the deployment is ever changed to run as
 * the owner, Session.getActiveUser().getEmail() is NOT reliable for
 * individual Gmail users (Google may return an empty string for consumer
 * accounts in that mode). Do NOT implement owner-level writes on the
 * strength of getActiveUser() alone. Before any owner-level write, a
 * separate verified identity check must be added and tested (Task D):
 * e.g. a free Google Identity Services / OAuth 2.0 token verification
 * backend that validates the ID token's `aud`, `iss`, `exp` and `email`
 * against the Users tab. Until that is tested, owner mode must stay
 * read-only / disabled. There is no fake auth bypass anywhere in this file.
 *
 * Authorisation source: the Users tab in the spreadsheet (created in
 * Task C). Columns are defined in docs/DATABASE.md. The first row is the
 * initial Super Admin, created by the company administrator — never by
 * self-registration. Unknown, disabled or unauthorised accounts are
 * rejected with a generic error (no hint about which check failed).
 */

// Cache per execution only — never shared across users / executions.
var AUTH_CACHE_ = null;

/** Verified identity of the caller, or throws. Never trusts client input. */
function getCallerEmail_() {
  // Top-level frontend (Api.gs): the caller was already verified from a
  // Google ID token and cached — return that identity, never Session's,
  // so audit rows (logAudit_) are stamped with the real caller when the
  // deployment runs as the owner. In the HTML path the cache holds the
  // Session-verified identity, so the result is the same there.
  if (AUTH_CACHE_ && AUTH_CACHE_.email) return String(AUTH_CACHE_.email).toLowerCase().trim();
  var email = Session.getActiveUser().getEmail();
  var effective = Session.getEffectiveUser().getEmail();
  if (!email || !effective || email.toLowerCase() !== effective.toLowerCase()) {
    throw new Error('Identity unavailable.');
  }
  return email.toLowerCase().trim();
}

/**
 * Load the caller's Users-tab record. Returns null (not an error object the
 * client can probe) when there is no matching active, authorised account.
 * The Users tab is read through Database.gs, which opens the sheet by the
 * GRAPHICS_SHEET_ID script property only — no ID is hardcoded here.
 */
function getCallerRecord_() {
  if (AUTH_CACHE_) return AUTH_CACHE_;
  var email = getCallerEmail_();
  var users = readUsersTab_(); // Database.gs — returns [] until Task C creates the tab
  var found = null;
  for (var i = 0; i < users.length; i++) {
    if (String(users[i].email || '').toLowerCase().trim() === email) { found = users[i]; break; }
  }
  if (!found || !found.active || String(found.status || '').toLowerCase() === 'disabled') return null;
  AUTH_CACHE_ = found;
  return found;
}

/**
 * Gate used by every public server function. Throws a generic error for
 * unknown, disabled or unauthorised accounts. Callers must not catch this
 * and continue with reduced privileges — they must let it fail the call.
 */
function requireAuthorisedUser_() {
  var user = getCallerRecord_();
  if (!user) throw new Error('Access denied.');
  return user;
}

/** Gate for a single permission (plus website scope where applicable). */
function requirePermission_(permission, website) {
  var user = requireAuthorisedUser_();
  if (!hasPermission_(user, permission, website)) throw new Error('Access denied.');
  return user;
}

/** True when the record holds the permission (role, override, or Super Admin). */
function hasPermission_(user, permission, website) {
  if (!user || !user.active) return false;
  if (isSuperAdmin_(user)) return true;
  if (website && !hasWebsiteAccess_(user, website, permission)) return false;
  var perms = effectivePermissions_(user);
  return perms.indexOf(permission) !== -1;
}

/** Role permissions + individual overrides, minus explicit denials. */
function effectivePermissions_(user) {
  var rolePerms = rolePermissions_(user.role); // Permissions.gs
  var granted = (user.overridesGranted || []).slice();
  var denied = user.overridesDenied || [];
  var out = {};
  rolePerms.concat(granted).forEach(function (p) { out[p] = true; });
  denied.forEach(function (p) { delete out[p]; });
  return Object.keys(out);
}

/** Website/brand scope: a permission only counts on brands the user may use.
 * The record's website is canonicalised first (a legacy grid alias
 * such as 'YB' reads as 'YSB'; a group value such as 'YSB, OXF'
 * passes when the user may view ANY of its codes; '*' means all
 * websites), and the user's own lists are canonicalised the same way,
 * so historical rows written with legacy codes stay visible. */
function hasWebsiteAccess_(user, website, permission) {
  if (!website) return true;
  var w = String(website).trim();
  if (w === '*') return true;
  var brands = user.websites || [];
  if (brands.indexOf('*') !== -1) return true;
  var isEdit = ['task.create', 'task.assign', 'task.priority', 'task.start', 'task.complete',
     'task.urgent', 'slot.create', 'slot.book', 'slot.approve', 'task.edit.own', 'task.edit.all',
     'slot.edit.own', 'slot.edit.all'].indexOf(permission) !== -1;
  // View permissions need view access; edit permissions need edit access.
  // The Users tab stores websitesView / websitesEdit lists; '*' means all.
  var list = (isEdit ? (user.websitesEdit || brands) : (user.websitesView || brands))
    .map(function (c) { return canonicalCode_(c); });
  if (list.indexOf('*') !== -1) return true;
  var codes = gridLabelToCodes_(w);
  for (var i = 0; i < codes.length; i++) {
    if (list.indexOf(codes[i]) !== -1) return true;
  }
  return false;
}

function isSuperAdmin_(user) {
  return user && String(user.role || '').toLowerCase() === 'super admin';
}

/** Server-side profile for the signed-in user — the only profile the UI uses. */
function getAuthenticatedUserProfile() {
  var user = requireAuthorisedUser_();
  return {
    email: user.email,
    name: user.name || user.email,
    role: user.role,
    permissions: effectivePermissions_(user),
    websitesView: user.websitesView || user.websites || [],
    websitesEdit: user.websitesEdit || [],
    active: true
  };
}
