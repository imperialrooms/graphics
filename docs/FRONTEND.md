# Top-level HTTPS frontend — design (3 Dec 2026, local only, NOT pushed, NOT deployed)

The desktop-notification fallback from the Task G brief: the app as a
top-level HTTPS page (GitHub Pages) talking to the same Apps Script
backend as a JSON API, so the Notification API works like a normal
website. The existing Version 14 Apps Script HTML app stays live and
working meanwhile — this frontend is an ADDITIONAL way into the SAME
backend data, not a replacement and not a migration.

## 1. The problem (verified live, 2–3 Dec 2026)

- Inside the Apps Script HTML Service iframe, `Notification.permission`
  is `'denied'` even on a fresh browser profile with no user action;
  Enable shows no prompt, Test shows no system notification, and the
  user's own Chrome shows empty allow/block lists. The denial comes
  from the browser/iframe itself (its default/policy), not from any
  site setting — so no settings toggle fixes it.
- In-app bell + sound work. The reminder, the notification centre, the
  polling and the dedupe all work — only the desktop (system)
  notification is blocked, because the page is not top-level.
- The user chose this frontend on 3 Dec 2026 ("Top-level frontend
  banao (notification theek chalegi)").

## 2. Architecture — one backend, two frontends

```
GitHub Pages (imperialrooms.github.io/graphics/frontend/)
  │  fetch POST, JSON body {action, token, args}, text/plain
  │  Google Identity Services sign-in (GIS), ID token in memory only
  ▼
Apps Script project "Graphics Management System" — NEW deployment
  doPost only (Api.gs) — Execute as owner, access Anyone
  token verified via Google tokeninfo → Users tab → existing gates
  ▼
Same Sheet (GRAPHICS_SHEET_ID) — same tabs, same functions, same data

Apps Script HTML app (Version 14) — EXISTING deployment, unchanged
  Execute as user, Anyone with a Google Account, ?view=app — stays live
```

- The backend code is the SAME project: `Api.gs` is a thin JSON
  wrapper around the existing server functions. No business logic is
  duplicated and no existing function is re-implemented for the API.
- Both frontends share the Sheet, the Users tab, the permissions, the
  audit log, the triggers (reminder, backups) and the Recycle Bin. A
  task created in either frontend appears in the other; the Sheet sync
  (dual-write, delete marker) is unchanged because it lives in the
  server functions both frontends call.
- `doGet` is NOT touched. There is exactly one `doGet`, in `Code.gs`,
  and it stays exactly as is. `Api.gs` adds only `doPost`.

## 3. Hosting — GitHub Pages, and the old demo (DECISION for the parent)

- Hosting: GitHub Pages (free, no paid service). The Pages site
  already exists at `imperialrooms.github.io/graphics` and currently
  serves `main` branch `index.html` — the old fictional localStorage
  demo (3 seed tasks, no live data).
- Recommendation: **switch the Pages source branch to
  `production-dev`, put the frontend in `frontend/`, and replace the
  root `index.html` on `production-dev` with a tiny redirect to
  `frontend/`** (built locally in this task as `index.html` at the
  repo root). The old demo is then retired from the live URL — it
  stays in git history on `main`, nothing is deleted from history,
  and the team can no longer mistake the demo for the real app.
- **DECISION — do NOT change any Pages setting in this task.** The
  parent must decide and do two things in the repo Settings:
  (1) Pages → Build and deployment → Source: Deploy from a branch →
  branch `production-dev`, folder `/(root)`; (2) confirm the demo at
  the root is retired (the redirect) rather than kept reachable.
  Until the switch happens, the frontend files exist only in the
  branch and the live Pages URL still shows the demo — that is
  expected, not a failure.
- Alternative the parent may choose instead: merge the frontend to
  `main` when it is ready and keep Pages on `main` (main = releases,
  production-dev = development). The frontend files are identical
  either way; only the Pages source branch differs.

## 4. Backend API — `apps-script/Api.gs` (same project, new deployment)

### 4.1 Two deployments of one project

| | Existing (HTML app) | NEW (JSON API) |
|---|---|---|
| Entry point | `doGet` → `?view=app` | `doPost` → JSON |
| Execute as | User accessing the web app | **Me (the owner)** |
| Who has access | Anyone with a Google Account | **Anyone** (anonymous) |
| Identity | `Session.getActiveUser()` | Google ID token, verified server-side |
| URL | the live exec URL (unchanged) | a NEW deployment exec URL (record it as `API_URL`) |

- "Anyone" on the API deployment is required: a cross-origin `fetch`
  from GitHub Pages cannot present a Google session (no cookies are
  sent cross-site, and an unauthenticated request is redirected to a
  sign-in page that is not CORS-enabled). The ID token in the request
  body is the credential instead. **Widening a deployment to Anyone
  is a security-sensitive change** (same rule as DEPLOYMENT.md §3):
  explicit approval first, record who approved it and when.
- `doGet` on the API deployment fails closed by itself: with no
  session, `Session.getActiveUser()` is empty and the identity check
  in `Code.gs` throws ("Access unavailable"). The API deployment URL
  is for API calls only — the team keeps opening the HTML app at the
  existing URL.

### 4.2 Request / response / CORS

- Request: `fetch(API_URL, { method: 'POST', mode: 'cors',
  headers: { 'Content-Type': 'text/plain' },
  body: JSON.stringify({ action, token, args }) })`.
  `text/plain` makes it a CORS **simple request** (no preflight —
  Apps Script does not answer OPTIONS). The token is in the JSON
  body, **never in an `Authorization` header**, precisely to keep the
  request simple. No cookies are sent (`credentials` is not set).
- Response: `ContentService` JSON, `{ ok: true, result }` or
  `{ ok: false, error, code }`. Apps Script's ContentService sets
  `Access-Control-Allow-Origin: *` on its responses — that header is
  what lets the Pages origin read the reply. **This is the one
  external behaviour the design depends on; the live-test checklist
  (§8, step 1) proves it from the Pages origin before anything else
  is tested.** If it ever did not hold, there is no client-side fix
  and no workaround that disables a security check — the frontend
  must not be rolled out until the cause is found.
- The API returns JSON only. It never serves HTML, never redirects
  the browser, and never sets a cookie.

### 4.3 Authentication — ID token, verified server-side

1. The frontend signs the user in with Google Identity Services
   (GIS) and sends the Google ID token (JWT) with every request.
2. `Api.gs` verifies the token with Google's tokeninfo endpoint
   (`https://oauth2.googleapis.com/tokeninfo?id_token=…`, via
   `UrlFetchApp`): HTTP 200, `aud` equals the expected client ID,
   `iss` is `https://accounts.google.com` (or `accounts.google.com`),
   `exp` is in the future, `email_verified` is `'true'`.
   The expected client ID is read from the script property
   `FRONTEND_CLIENT_ID` — never hardcoded; if the property is
   missing, every API call fails closed ("Setup required.").
3. The verified `email` is looked up in the Users tab with the
   existing `getCallerRecordByEmail_()`; the record must exist,
   be active and not Disabled — otherwise access is denied.
4. **The role and permissions come from the Users tab, never from
   the token's claims.** The token proves *which Google account*
   is calling; the Users tab decides *what that account may do*.

### 4.4 The `AUTH_CACHE_` seam — how the existing gates are reused

- `Auth.gs` `getCallerRecord_()` returns `AUTH_CACHE_` first, before
  ever calling `Session.getActiveUser()`. `Api.gs` verifies the token,
  loads the Users record, and sets `AUTH_CACHE_ = record` **before**
  dispatching — so every existing `requireAuthorisedUser_()` /
  `requirePermission_()` gate in `Tasks.gs`, `Slots.gs`, etc. returns
  the verified record and never touches `Session` identity.
- **One small change to `Auth.gs` is part of this design:**
  `getCallerEmail_()` must return `AUTH_CACHE_.email` when the cache
  is set, before falling through to `Session`. Reason: `logAudit_()`
  (AuditLog.gs) calls `getCallerEmail_()` directly to stamp the audit
  actor. Without this change, audit rows written from API calls
  would be stamped with the *owner* (the deployment's effective
  user) instead of the verified caller. The change is correct in
  both paths: in the HTML path the cache is set from the Session
  identity, in the API path from the verified token — in both cases
  the cached email IS the verified caller. In trigger runs the cache
  is unset and the behaviour is unchanged (trigger owner / `(system)`).
- Invariant (enforced by construction, stated here so a reviewer can
  check it): `AUTH_CACHE_` is set **only** from a tokeninfo-verified
  email (API path) or from `Session` identity matched to a Users row
  (HTML path). It is never set from any client-supplied value, and
  the token's own claims are never used for authorisation.
- Failed API authentication writes **no** Activity_Log row (the
  existing code does not log failed auth either, and a probing
  attacker must not be able to fill the log). Failures are visible
  in the Apps Script Executions log.

### 4.5 Whitelist — exactly the 40 actions the client calls

`Api.gs` dispatches only these actions (the exact set `Scripts.html`
calls via `call('…')`, verified by grep 3 Dec 2026). Anything else
returns `{ ok: false, error: 'Unknown action.' }`. No action is
added silently — if the UI later needs another server function, the
whitelist is extended deliberately and the reason recorded.

```
getAuthenticatedUserProfile, getDashboardStats, getTasks, getSlots,
listDesigners, listMembers, listSalePersons, getSlotCalendar,
getDesignerQueue, getNotifications, markNotificationsRead,
getRecycleBin, getReports, getReminderTime, setReminderTime,
listUsers, setUserActive, addUser, editUser, removeUser, getAuditLog,
listBackups, exportBackupData,
createBackup, createTask, updatePriority, startTask, resumeTask,
restoreRecord, reorderQueue, pauseTask, markUrgent, deleteTask,
deleteSlot, createSlotMonth, createSlot, bookSlotCell,
assignDesigner, approveSlot, completeTask
```

- Deliberately NOT whitelisted: `runTomorrowSlotReminder` (trigger
  only, gated on `notification.remind`), `getHistoricalTasks` /
  `getPermissions` (defined server-side but never called by the
  client UI). `addUser` / `editUser` / `removeUser` were added
  3 Dec 2026 for the Settings user-management UI (§5.5); each is
  gated server-side (`user.create` / `user.edit` / `user.remove`).

### 4.6 Tokeninfo quota protection (CacheService)

- Every `doPost` is one execution; verifying the token on every call
  would cost one `UrlFetchApp` call per API request. With the 30 s
  notification poll + 60 s refresh that is ~5 verifications/minute
  per open tab — a real share of the free UrlFetch daily quota.
- So `Api.gs` caches a successful verification in
  `CacheService.getScriptCache()`, keyed by the SHA-256 hash of the
  token (the token itself is never stored), value = the verified
  email, TTL 10 minutes. On each call the cached email is reused
  only after re-checking `exp` from the token's decoded payload
  (the payload is base64url JSON — decoding it proves nothing, the
  signature was verified on first use; the 10-minute cache TTL is
  far inside the token's 1-hour life). A cache miss re-verifies via
  tokeninfo. If the cache is unavailable, verification simply runs
  every time (slower, still secure — a cache failure never opens
  access).
- The Users-tab lookup still runs on every call (cheap, local), so
  disabling a user in the Users tab takes effect within at most one
  cache TTL (10 minutes) even if their token is still valid.

### 4.7 Failure behaviour (fail closed, generic messages)

| Situation | API response | Client behaviour |
|---|---|---|
| Token missing / malformed / tokeninfo rejects it / expired | `{ ok:false, error:'Access denied.', code:'auth' }` | Show the sign-in view ("Sign in again") |
| Token verifies, email not in Users / disabled | `{ ok:false, error:'Access denied.', code:'denied' }` | Show "Your Google account is not authorised for this workspace. Ask the administrator to add it to the Users tab." |
| Unknown action | `{ ok:false, error:'Unknown action.' }` | Toast, as today |
| Business error (e.g. designer busy) | The function's own message, as today | Toast, as today |
| `FRONTEND_CLIENT_ID` property missing | `{ ok:false, error:'Setup required.' }` | "Frontend not configured" screen |
| tokeninfo unreachable | `{ ok:false, error:'Access denied.', code:'auth' }` | Sign-in view (fail closed, never fail open) |

The error *message* stays generic ("Access denied.") in both auth
cases, exactly like the existing gates. The `code` field exists only
so the client can choose between the sign-in view and the
not-authorised screen — an attacker holding a valid token for their
own account learns nothing they could not learn by opening the
Apps Script app.

## 5. Frontend — `frontend/`

### 5.1 Files

```
frontend/
  index.html   — shell: GIS library, sign-in view, app shell, config.js + app.js
  config.js    — PUBLIC config: API_URL, CLIENT_ID (filled at deploy time; empty = "not configured")
  styles.css   — Styles.html content verbatim (strip the <style> tags)
  app.js       — Scripts.html content with the transport + auth swap (§5.3)
index.html     — repo-root redirect to frontend/ (takes effect only after the Pages source switch, §3)
```

- `config.js` values are **public, not secrets**: the API URL is a
  public endpoint and the OAuth client ID is designed to be embedded
  in web pages. Neither value grants anything without a verified
  token for a Users-tab account. No secret of any kind goes in the
  frontend (no Sheet ID, no deployment ID other than the API URL,
  no key, no password).
- The frontend loads only first-party code plus Google's GIS library
  (`https://accounts.google.com/gsi/client`). No trackers, no
  analytics, no third-party scripts.

### 5.2 Sign-in (Google Identity Services)

- `google.accounts.id.initialize({ client_id: CONFIG.CLIENT_ID,
  callback: onSignIn, auto_select: false })` and
  `google.accounts.id.renderButton(...)` in the sign-in view.
  `auto_select: false` is deliberate: with several Google accounts
  signed in, the user must pick the team account explicitly instead
  of being signed in as the wrong one.
- The callback receives `{ credential }` — the Google ID token.
  It is stored in a module-level `let idToken = null` — **in memory
  only, never in `localStorage`, `sessionStorage` or a cookie**:
  a stored token is readable by any script on the page and survives
  the tab; an in-memory token dies with the tab and must be
  re-issued by a fresh Google sign-in. The profile the UI shows
  (name, role, permissions) always comes from the server's
  `getAuthenticatedUserProfile`, never from the token's claims.
- One-tap (3 Dec 2026): after `renderButton`, the client also calls
  `google.accounts.id.prompt()`. A user with an active Google session
  sees "Sign in as …" immediately and signs in with one tap — so a
  team member opening the link in the browser where their Gmail is
  already signed in does not have to hunt for the button. A dismissed
  or unavailable prompt fails silently (no error, no toast); the Sign
  in button stays as the fallback. `auto_select` stays `false`: the
  prompt asks, it never signs anyone in without a tap. Token handling
  is unchanged (memory only, never storage).
- The app shell is hidden until the first `getAuthenticatedUserProfile`
  call succeeds. Sign-out is a button in the sidebar: it clears
  `idToken` and reloads the page (GIS `disableAutoSelect` is also
  called so the next visit does not silently re-pick an account).
- ID tokens live 1 hour. After that the API starts denying calls and
  the client shows the sign-in view again. The client distinguishes
  the two denials from the server's `code` field (§4.7): `code:
  'auth'` (bad/expired token) → the sign-in view ("Your session
  expired — please sign in again."); `code: 'denied'` (token valid,
  account not in the Users tab) → the sign-in view with the
  not-authorised message and the Google button still visible, so the
  user can try a different Google account. Re-sign-in is one click
  on the Google button.

### 5.3 What changes vs `Scripts.html` (exact list — nothing else)

1. **`call(fn, args, onOk)` is replaced by a `fetch` transport**
   (same signature, same loading/sync/toast behaviour):
   `POST CONFIG.API_URL`, `Content-Type: text/plain`, body
   `{ action: fn, token: idToken, args: args || [] }`; on
   `{ ok: true }` call `onOk(data.result)`; on `{ ok: false }`
   throw `new Error(data.error)`; on a network failure show the
   same "Save / load failed" toast. If the response says the token
   is bad/expired (`code: 'auth'`), clear `idToken` and show the
   sign-in view instead of toasting in a loop.
2. **Sign-in gate**: `loadAll()` runs only after a token exists;
   the GIS button + sign-in view are added; a Sign out button is
   added. Everything after the profile loads is unchanged.
3. **Settings → Notifications text**: the iframe warning is removed
   ("may be blocked inside the Apps Script iframe") and replaced
   with the top-level truth: "Desktop notifications need browser
   permission. If the browser is closed, no notification arrives —
   the centre still has it when you reopen." `notifDesktopNote`
   defaults are updated the same way.
4. Header comment rewritten for the new transport. Nothing else.

### 5.4 What stays identical (reused verbatim)

- All pages and their behaviour: Dashboard, Slot Calendar (grid,
  booking dialog, month create), All Tasks, My Tasks (Assigned /
  Requested / Queue), Approvals, Reports, Recycle Bin, Settings
  (Preferences, Notifications, Slot reminders incl. the
  `ReminderTime` time input, Users & Permissions, Activity history,
  Backups + CSV export).
- Permission-gated menus (`can('…')` from the server profile) —
  cosmetic only, as before; enforcement stays server-side.
- Notification logic unchanged: `notifSeen` dedupe, `tag` = the
  notification id, `fireDesktop` / `showDesktop` / `enableDesktop` /
  `testNotification`, the two-tone beep, the 30 s notification poll
  and the 60 s refresh, the in-app centre and the bell count.
  On the top-level origin `Notification.permission` starts as
  `'default'`, so Enable shows the browser prompt and Test shows a
  real desktop notification — that is the whole point of this
  frontend.
- Display preferences in `localStorage` stay exactly as they are
  (dark mode, notification/sound toggles, last Assign By name) —
  display preferences only, never auth state, never data.
- No `google.script.run` anywhere in `frontend/` — verified by grep.
  No native `confirm()` / `alert()` / `prompt()` — the in-app
  `<dialog>` is reused. (`google.accounts.id.prompt()` is the GIS
  one-tap call (§5.2), not the native prompt.)

### 5.5 User management — Settings → Users & Permissions (3 Dec 2026)

- The section is gated on `user.manage` (Super Admin + Admin, as
  before). It now does the whole job: **Add user** (Gmail, name, role,
  websites), **Edit** (role and websites — the Gmail itself is the
  account key and is never changed), **Enable / Disable** (as before),
  **Remove** (in-app confirm dialog; the Users row is deleted).
- Roles are the five built-in roles from `Permissions.gs`
  (`Super Admin`, `Admin`, `Manager`, `Task Owner`, `Designer`).
  Custom roles defined in the Roles tab are not listed here
  (`listRoles` is `permission.manage` gated and is not exposed to
  the client UI).
- Websites: `*` means all websites, or comma-separated canonical
  codes (`IMP`, `OXF`, `YSB`, `MLB`, `RP`). The same value is stored
  as both WebsitesView and WebsitesEdit (matching how `addUser`
  writes the Users row). New accounts are created **Active**.
- The Gmail is the account. Once added, that person opens the app
  link and signs in with their own Google account (one-tap or the
  Sign in button) — no password is set, sent or stored anywhere.
- **Testing mode:** adding a Gmail to the Users tab is NOT enough on
  this frontend while the OAuth app is in Testing mode — the Gmail
  must ALSO be a test user on the GCP OAuth consent screen (§6, §7
  step 1), or GIS sign-in fails before the app is even reached
  (Google error, not an app error). The Apps Script HTML app has no
  such requirement: it signs in through the Apps Script deployment,
  not through the OAuth client.
- Guards (server-side, never bypassed client-side): the last Super
  Admin cannot be disabled, demoted or removed — the server refuses
  (`Cannot remove the last Super Admin.`) and the client shows the
  error as a toast. Adding a Gmail that already exists is refused
  the same way. All changes are audit-logged.
- The same form exists in the Apps Script app (`Scripts.html`),
  same fields, same server functions — both frontends stay in sync.

## 6. Security analysis

**What an attacker with the public frontend code can do:**
- Read `config.js` (API URL + OAuth client ID — public by design)
  and call the API. Every call without a Google ID token for an
  email in the Users tab fails closed. They learn nothing about the
  Sheet, the users, or the data.
- Mint a Google ID token for *their own* Google account (anyone can):
  tokeninfo verifies it fine, but the Users-tab lookup fails and the
  API returns "Access denied." A token for an account that IS in the
  Users tab is exactly that user's own sign-in — it grants only that
  user's role and website scope, enforced by the same gates the
  Apps Script app uses.

**What they cannot do:**
- Call any function not in the 40-action whitelist; call a
  whitelisted function for a website they may not use; act as
  another user (the email comes from the verified token, never from
  the request body — any `email` field in the body is ignored);
  read the Sheet directly (it stays restricted — the API runs as
  owner but exposes only gated actions, never raw sheet access);
  use an expired token, a token for another client ID, or a forged
  token (tokeninfo rejects all three).

**Token handling:** in-memory only (§5.2); ≤ 1 hour life; if leaked
it grants only that user's own permissions; Google-side revocation
works (revoking the grant invalidates future tokeninfo checks).
The frontend's only third-party code is Google's GIS library.

**Anonymous deployment:** the API deployment is access=Anyone, so
anyone on the internet can POST to it — but every call is
token-gated, and `doGet` on that deployment fails closed (§4.1).
The Sheet sharing is unchanged (Reader link for the historical
viewer; the app tabs are not shared with team members directly).

**OAuth consent screen (Testing mode):** the GCP OAuth app stays in
Testing until/unless the company goes through Google verification.
In Testing mode only the Gmails listed as *test users* on the
consent screen can sign in with GIS — every team member's Gmail
must be added there, or their sign-in fails (fail closed, with a
Google error, not an app error). This is a deployment step (§7.1),
not a code problem.

## 7. Deployment steps (exact sequence for the parent)

1. **OAuth client (GCP Console, free).** Open the Apps Script
   project → Project Settings → Google Cloud Platform (GCP) Project
   → open that project in Cloud Console → APIs & Services →
   Credentials → Create credentials → OAuth client ID → Web
   application → Authorised JavaScript origins:
   `https://imperialrooms.github.io` (nothing else). Copy the
   client ID. On the OAuth consent screen (same project, Testing
   mode) add every team member's Gmail as a test user.
2. **Script property.** In the Apps Script editor → Project Settings
   → Script properties: add `FRONTEND_CLIENT_ID` = the client ID
   from step 1 (same value that goes in `config.js`). Never put it
   in a file or a commit message.
3. **Push.** Push `apps-script/Api.gs`, `apps-script/Auth.gs`
   (one-line `getCallerEmail_()` change, §4.4), `frontend/`,
   `index.html` (root redirect), `docs/FRONTEND.md`,
   `FIX_NOTES_FRONTEND.md` to `production-dev`.
4. **Sync into the editor.** Add `Api.gs` as a new file; apply the
   one-line `Auth.gs` change; verify the editor line counts match
   the branch; verify `doGet` in `Code.gs` is untouched and there is
   still exactly one `doGet` in the project. No other file changes.
   No Sheet change, no sharing change, no trigger.
5. **New deployment (approval required).** Deploy → New deployment
   → Web app → Execute as: **Me** → Who has access: **Anyone** →
   Deploy. Record the new deployment ID and exec URL — that URL is
   `API_URL`. (Widening access to Anyone needs explicit approval;
   record who approved it and when.)
6. **Configure the frontend.** Fill `frontend/config.js` with
   `API_URL` (step 5) and `CLIENT_ID` (step 1). Push.
7. **Pages switch (parent decision, §3).** Repo Settings → Pages →
   Build and deployment → Source: Deploy from a branch → branch
   `production-dev`, folder `/(root)`. The root `index.html`
   redirects to `frontend/`.
8. **Live test** per the checklist (§8). The Apps Script HTML app
   stays live on its existing URL throughout — verify it still
   works after the API deployment (it must: nothing in its
   deployment changed).

## 8. Live-test checklist (needs the deploy above; browser task)

1. **CORS pre-check.** From the Pages origin, `fetch` the API URL
   with a `{ action: 'getDashboardStats', token: '', args: [] }`
   body: the response must be readable JSON (not a CORS error) and
   say "Access denied." — a readable denial proves CORS works and
   the gate works.
2. **Sign-in.** Open the Pages app as the Super Admin: the Google
   sign-in button appears, signing in loads the Dashboard with the
   live counts (1344 / 1 / 1312 / 35 — recheck, do not assume).
   Sign out returns to the sign-in view.
3. **Notifications (the point of this frontend).** Settings →
   Notifications: status says "not asked yet". Click Enable — the
   browser permission prompt appears; Allow. Click Test — a REAL
   desktop notification appears outside the tab, and the beep plays.
   Then Task G conditions 1–7 (FIX_NOTES_G.md §5): another tab
   active, browser minimised, another app active, app toggle OFF
   (no desktop, no beep, bell still rises), denied-then-enabled
   (status line explains re-enable; after Allow + reload, Enable
   works), cross-user (needs a second signed-in account — same
   blocker as Task F).
4. **In-app centre + sound + dedupe.** Trigger a real notification;
   desktop + beep fire once, do NOT re-fire on the next 30 s poll
   or after reload; reload with unread alerts — none fire on load.
5. **Settings.** ReminderTime loads (17:30), saves a new time, and
   the server value changes. Users: add a test user (Gmail, role
   Designer, websites `*`) — the list shows them; edit their
   role/websites; disable then enable; try removing the last Super
   Admin (refused with an error); remove the test user again.
   Backups list + Export CSV downloads two files.
6. **Slots + tasks.** Book a cell, create a task (designer-busy
   refusal is expected while Ahmad holds TK-1356), delete + restore
   a slot (title returns to the cell without a reload — Version 14
   behaviour), delete + restore a task (Daily Task marker appears
   and is stripped). Clean up every test record; Dashboard back to
   baseline.
7. **Negative tests.** Sign in with a Google account NOT in the
   Users tab → the not-authorised screen. A token minted for a
   different client ID → denied. Wait out the 1-hour token (or
   sign in, then clear the in-memory token by reloading) → the
   sign-in view returns and re-sign-in works.
8. **Regression.** The Apps Script HTML app on its existing URL
   still loads, still shows the same counts, and its notification
   status still says denied in the iframe (unchanged — that is the
   old frontend's known limit, not a regression).

## 9. Known limits / honest notes

- **No push/email when the browser is closed.** The frontend has no
  push service and no email — a closed browser still gets nothing.
  The reminder stays in the notification centre for the next visit.
  This is unchanged from the Task G brief; fixing it needs a push
  service (not free / not in scope) or email (separate decision).
- **No Microsoft Teams integration.** Unchanged.
- **1-hour sessions.** ID tokens expire after 1 hour; an open tab
  asks for re-sign-in after that (§5.2). This is a GIS property,
  not a bug.
- **GIS CDN dependency.** If `accounts.google.com/gsi/client` fails
  to load, the sign-in view shows an error and the app cannot start.
- **Testing-mode test users.** Every team Gmail must be a test user
  on the OAuth consent screen (§6), or GIS sign-in fails for them.
- **CORS header.** The design depends on ContentService's
  `Access-Control-Allow-Origin: *` (§4.2); the first live test
  proves it. If it ever did not hold, do not roll the frontend out
  and do not work around it by disabling a security check.
- **Two frontends to keep.** The Apps Script HTML app and this
  frontend share the backend, so a server change reaches both — but
  a client change must be made in both places until one of them is
  retired (a decision for the architect, not this task).
