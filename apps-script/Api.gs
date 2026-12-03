/**
 * Api.gs — JSON API for the top-level HTTPS frontend (GitHub Pages).
 * Design: docs/FRONTEND.md. Local only — NOT pushed, NOT deployed.
 *
 * One backend, two frontends. The SAME Apps Script project serves:
 *   - the HTML app (doGet, Code.gs, existing deployment: execute as
 *     the user, Anyone with a Google Account) — UNCHANGED, stays live;
 *   - this JSON API (doPost, this file) on a NEW deployment:
 *     Execute as Me (the owner), Who has access Anyone.
 * The API deployment must be created separately (see FRONTEND.md §7);
 * doGet is NOT touched here and there is exactly one doGet, in Code.gs.
 *
 * AUTHENTICATION — Google ID tokens, verified server-side:
 * The Pages frontend signs the user in with Google Identity Services
 * and sends the Google ID token with every request (in the JSON body,
 * never in a header — the request must stay a CORS simple request).
 * This file verifies the token with Google's tokeninfo endpoint
 * (aud = the FRONTEND_CLIENT_ID script property, iss, exp,
 * email_verified), looks the email up in the Users tab, and only then
 * dispatches. The role and permissions come from the Users tab, never
 * from the token's claims. No function trusts a client-supplied email,
 * and any `email` field in the request body is ignored.
 *
 * THE AUTH_CACHE_ SEAM: Auth.gs getCallerRecord_() returns AUTH_CACHE_
 * first, before ever calling Session.getActiveUser(). After verifying
 * the token, apiCaller_() sets AUTH_CACHE_ to the Users-tab record —
 * so every existing requireAuthorisedUser_() / requirePermission_()
 * gate in Tasks.gs, Slots.gs, etc. returns the verified record and
 * never touches Session identity (which is unreliable in the
 * execute-as-owner deployment). Auth.gs getCallerEmail_() also
 * returns the cached email when the cache is set, so logAudit_()
 * stamps audit rows with the real caller, not the owner.
 * Invariant: AUTH_CACHE_ is set ONLY from a tokeninfo-verified email
 * (this file) or from Session identity matched to a Users row
 * (Auth.gs). Never from client input.
 *
 * WHITELIST: only the 40 actions the client calls (verified by grep
 * 3 Dec 2026) are dispatched. Anything else returns 'Unknown action.'
 * runTomorrowSlotReminder stays trigger-only; getHistoricalTasks /
 * getPermissions are not called by the client UI and are deliberately
 * NOT whitelisted. addUser / editUser / removeUser were added
 * 3 Dec 2026 for the Settings user-management UI; each is gated
 * server-side (user.create / user.edit / user.remove).
 *
 * QUOTA: tokeninfo is called once per doPost execution, except a
 * successful verification is cached for 10 minutes in CacheService,
 * keyed by the SHA-256 hash of the token (the token itself is never
 * stored). The cached email is reused only after re-checking exp
 * (and aud) from the token's decoded payload. A cache miss or failure
 * simply re-verifies — slower, still secure.
 *
 * RESPONSES: always JSON via ContentService ({ ok, result } or
 * { ok: false, error, code }). doPost never throws: an uncaught throw
 * would return an HTML error page the client cannot parse. Auth
 * failures say only the generic 'Access denied.' (the `code` field —
 * 'auth' = bad/expired token, 'denied' = verified token, account not
 * authorised — exists only so the client can choose between the
 * sign-in view and the not-authorised screen). Failed auth writes no
 * Activity_Log row (a prober must not be able to fill the log).
 *
 * No secret is in this file: the expected client ID comes from the
 * FRONTEND_CLIENT_ID script property, and the Sheet ID from
 * GRAPHICS_SHEET_ID (Database.gs). If FRONTEND_CLIENT_ID is missing,
 * every call fails closed with 'Setup required.'
 */

var API_ACTIONS_ = {
  getAuthenticatedUserProfile: getAuthenticatedUserProfile,
  getDashboardStats: getDashboardStats,
  getTasks: getTasks,
  getSlots: getSlots,
  listDesigners: listDesigners,
  listMembers: listMembers,
  listSalePersons: listSalePersons,
  getSlotCalendar: getSlotCalendar,
  getDesignerQueue: getDesignerQueue,
  getNotifications: getNotifications,
  markNotificationsRead: markNotificationsRead,
  getRecycleBin: getRecycleBin,
  getReports: getReports,
  getReminderTime: getReminderTime,
  setReminderTime: setReminderTime,
  listUsers: listUsers,
  setUserActive: setUserActive,
  addUser: addUser,
  editUser: editUser,
  removeUser: removeUser,
  getAuditLog: getAuditLog,
  listBackups: listBackups,
  exportBackupData: exportBackupData,
  createBackup: createBackup,
  createTask: createTask,
  updatePriority: updatePriority,
  startTask: startTask,
  resumeTask: resumeTask,
  restoreRecord: restoreRecord,
  reorderQueue: reorderQueue,
  pauseTask: pauseTask,
  markUrgent: markUrgent,
  deleteTask: deleteTask,
  deleteSlot: deleteSlot,
  createSlotMonth: createSlotMonth,
  createSlot: createSlot,
  bookSlotCell: bookSlotCell,
  assignDesigner: assignDesigner,
  approveSlot: approveSlot,
  completeTask: completeTask
};

/** JSON entry point for the Pages frontend. Never throws. */
function doPost(e) {
  try {
    var body = {};
    try {
      body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    } catch (parseErr) {
      return apiJson_({ ok: false, error: 'Invalid request.' });
    }
    var action = body.action;
    if (!action || typeof action !== 'string' || !API_ACTIONS_.hasOwnProperty(action)) {
      return apiJson_({ ok: false, error: 'Unknown action.' });
    }
    var args = body.args || [];
    if (!Array.isArray(args)) {
      return apiJson_({ ok: false, error: 'Invalid request.' });
    }
    apiCaller_(body.token); // throws apiError_('Access denied.', 'auth'|'denied') or ('Setup required.', 'setup')
    var result = API_ACTIONS_[action].apply(null, args);
    return apiJson_({ ok: true, result: result === undefined ? null : result });
  } catch (err) {
    var code = err && err.code;
    var msg = String((err && err.message) || err || 'Request failed.');
    if (code === 'auth' || code === 'denied') {
      return apiJson_({ ok: false, error: 'Access denied.', code: code });
    }
    if (code === 'setup' || msg === 'Setup required.') {
      return apiJson_({ ok: false, error: 'Setup required.', code: 'setup' });
    }
    return apiJson_({ ok: false, error: msg });
  }
}

/** Verify the ID token and return the caller's Users-tab record.
 * Sets AUTH_CACHE_ (see the file header) before returning. Throws
 * apiError_ on any failure — the caller never proceeds. */
function apiCaller_(token) {
  var email = apiVerifyToken_(token);
  var user = getCallerRecordByEmail_(email);
  if (!user || !user.active || String(user.status || '').toLowerCase() === 'disabled') {
    throw apiError_('Access denied.', 'denied');
  }
  AUTH_CACHE_ = user;
  return user;
}

/** Verify a Google ID token; return the verified email (lowercase).
 * Throws apiError_('Access denied.', 'auth') on any failure and
 * apiError_('Setup required.', 'setup') when the expected client ID
 * is not configured. */
function apiVerifyToken_(token) {
  if (!token || typeof token !== 'string') throw apiError_('Access denied.', 'auth');
  var clientId = PropertiesService.getScriptProperties().getProperty('FRONTEND_CLIENT_ID');
  if (!clientId) throw apiError_('Setup required.', 'setup');
  var nowSec = Math.floor(Date.now() / 1000);
  var hash = apiTokenHash_(token);
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) { cache = null; }
  // Reuse a verification from the last 10 minutes (quota protection,
  // §4.6): only for this exact token, and only while its own payload
  // still says it is unexpired and minted for this client ID.
  if (cache) {
    try {
      var cachedEmail = cache.get('tok_' + hash);
      if (cachedEmail) {
        var payload = apiTokenPayload_(token);
        if (payload && Number(payload.exp || 0) > nowSec && payload.aud === clientId) {
          return cachedEmail;
        }
      }
    } catch (e) { /* cache miss/error: verify below */ }
  }
  var resp = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) throw apiError_('Access denied.', 'auth');
  var info;
  try { info = JSON.parse(resp.getContentText()); } catch (e) { throw apiError_('Access denied.', 'auth'); }
  if (!info || info.aud !== clientId) throw apiError_('Access denied.', 'auth');
  var iss = String(info.iss || '');
  if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') {
    throw apiError_('Access denied.', 'auth');
  }
  if (!info.exp || Number(info.exp) <= nowSec) throw apiError_('Access denied.', 'auth');
  if (String(info.email_verified) !== 'true') throw apiError_('Access denied.', 'auth');
  var email = String(info.email || '').toLowerCase().trim();
  if (!email) throw apiError_('Access denied.', 'auth');
  if (cache) { try { cache.put('tok_' + hash, email, 600); } catch (e) { /* quota: re-verify next time */ } }
  return email;
}

/** SHA-256 hex of the token — the cache key. The token itself is never stored. */
function apiTokenHash_(token) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token);
  var hex = '';
  for (var i = 0; i < digest.length; i++) {
    var b = digest[i] < 0 ? digest[i] + 256 : digest[i];
    hex += ('0' + b.toString(16)).slice(-2);
  }
  return hex;
}

/** Decode a JWT payload (base64url JSON) WITHOUT verifying it — the
 * caller uses it only to re-check exp/aud of a token whose signature
 * Google already verified (tokeninfo, or the earlier cached check).
 * Returns null for any malformed token. Decoding proves nothing. */
function apiTokenPayload_(token) {
  try {
    var parts = String(token).split('.');
    if (parts.length !== 3) return null;
    var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var text = Utilities.newBlob(Utilities.base64Decode(b64)).getDataAsString();
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

function apiError_(message, code) {
  var e = new Error(message);
  e.code = code;
  return e;
}

function apiJson_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
