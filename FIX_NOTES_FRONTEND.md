# Task G fallback — top-level HTTPS frontend — 3 Dec 2026 (local only, NOT pushed, NOT deployed)

Design + build, local only. Nothing here was pushed to GitHub,
deployed to Apps Script, or written to the Sheet. Version 14 is still
the live deployment; the existing Apps Script HTML app stays live and
working — this frontend is an ADDITIONAL way into the SAME backend
data. Full design: `docs/FRONTEND.md` (read that first).

## 1. Why (verified live, 2–3 Dec 2026)

Desktop notifications are denied inside the Apps Script HTML Service
iframe: `Notification.permission` is `'denied'` even on a fresh
browser profile with no user action, Enable shows no prompt, Test
shows no system notification, and the user's own Chrome shows empty
allow/block lists. The denial comes from the browser/iframe itself
(its default/policy), not from any site setting — so no settings
toggle fixes it. Tried in both cloud-browser environments (2 Dec in
the Version 13 task, 3 Dec twice more at the user's request): the
settings UI is unreachable from the agent (viewport-only view, no
toolbar, `chrome://` navigation rejected, DevTools unreachable,
iframe `src` undiscoverable). In-app bell + sound work. The user
chose the top-level frontend on 3 Dec 2026.

## 2. Architecture — one backend, two frontends

- Same Apps Script project, same Sheet, same Users tab, same server
  functions, same triggers. The frontend is GitHub Pages
  (`imperialrooms.github.io/graphics/frontend/`) talking to a NEW
  `doPost` deployment of the same project (execute as owner, Anyone)
  as a JSON API. The existing HTML deployment (execute as user,
  `?view=app`) is untouched and stays live.
- Auth: Google Identity Services sign-in on the frontend; the Google
  ID token is sent per request (in the JSON body, never in a header,
  so the request stays a CORS simple request with `text/plain`).
  `Api.gs` verifies the token with Google's tokeninfo endpoint
  (`aud` = the `FRONTEND_CLIENT_ID` script property, `iss`, `exp`,
  `email_verified`), looks the email up in the Users tab, and only
  then dispatches. Role/permissions come from the Users tab, never
  from the token's claims.
- The `AUTH_CACHE_` seam: `getCallerRecord_()` returns the cache
  first, so after `Api.gs` sets it from the verified token, every
  existing `requireAuthorisedUser_()` / `requirePermission_()` gate
  works unchanged and never touches `Session` identity (unreliable
  in the execute-as-owner deployment). One-line change in `Auth.gs`:
  `getCallerEmail_()` returns the cached email when set, so
  `logAudit_()` stamps audit rows with the real caller, not the
  owner. Invariant: the cache is set only from a tokeninfo-verified
  email or from Session identity matched to a Users row — never from
  client input.
- Whitelist: exactly the 37 actions the client calls (verified
  mechanically against `Scripts.html`). `runTomorrowSlotReminder`
  stays trigger-only; `addUser` / `editUser` / `removeUser` /
  `getHistoricalTasks` / `getPermissions` are not whitelisted (the
  UI never calls them).
- Tokeninfo quota: a successful verification is cached 10 minutes in
  `CacheService`, keyed by the SHA-256 hash of the token (the token
  itself is never stored); `exp`/`aud` are re-checked from the
  decoded payload on reuse. A cache failure simply re-verifies.
- CORS: `ContentService` JSON responses carry
  `Access-Control-Allow-Origin: *` — the one external behaviour the
  design depends on; the live-test checklist proves it first from
  the Pages origin. If it ever did not hold, do not roll the
  frontend out and do not work around it by disabling a security
  check.
- Hosting decision (for the parent, NOT done here): switch the Pages
  source branch to `production-dev`; the root `index.html` redirects
  to `frontend/`; the old fictional demo is retired from the live
  URL (it stays in git history on `main`).

## 3. What was built (local only)

| File | Lines | What |
|---|---|---|
| `apps-script/Api.gs` (new) | 234 | `doPost`, token verification, cache, 37-action whitelist, JSON responses, never throws |
| `apps-script/Auth.gs` (1 line) | 145 → 151 | `getCallerEmail_()` returns the cached email when set (audit actor in the API path) |
| `frontend/index.html` (new) | 59 | Shell from `Index.html` + GIS library, sign-in view, Sign out button, `config.js` + `app.js` |
| `frontend/config.js` (new) | 7 | Public config: `API_URL`, `CLIENT_ID` (empty until deploy time) |
| `frontend/styles.css` (new) | 20 | `Styles.html` verbatim + sign-in-view rules |
| `frontend/app.js` (new) | 685 | `Scripts.html` logic with the fetch transport + GIS sign-in; diff shows only the specified changes |
| `index.html` (new, repo root) | 10 | Redirect to `frontend/` (active only after the Pages source switch) |
| `docs/FRONTEND.md` (new) | 485 | Full design: hosting, API, frontend, security, deployment steps, live-test checklist |
| `FIX_NOTES_FRONTEND.md` (new) | this file | Summary |

- `app.js` vs `Scripts.html`: the diff is exactly the specified
  changes — `call()` replaced by the fetch transport (with the
  `auth` / `denied` / `setup` branches), GIS sign-in handling,
  gated start-up (no API call before a token exists), the Settings
  notifications text (iframe warning → top-level wording), and the
  header comment. All pages, forms, calendar, recycle bin, settings
  (incl. `ReminderTime`), sound, polling (30 s / 60 s) and dedupe
  are reused verbatim. Zero `google.script.run` in `frontend/`.
- The ID token lives in the `idToken` variable only — never in
  `localStorage`, `sessionStorage` or a cookie. `localStorage` keeps
  only the pre-existing display preferences (dark mode, toggles,
  last Assign By).
- Cleanup pass (3 Dec 2026, after the build): the remaining stale
  "iframe" wording in two user-visible toasts, one comment and the
  confirm-dialog comments was reworded to the top-level truth. The
  one remaining "iframe" mention is the accurate historical note in
  the `askConfirm` comment (why the Apps Script app uses the dialog).

## 4. Security notes (for the parent / architect)

- The API URL and OAuth client ID are public by design — neither
  grants anything without a Google ID token for a Users-tab email.
  Every call is verified server-side; the Sheet stays restricted;
  the API exposes only the 37 whitelisted, gated actions.
- The API deployment is access=Anyone (required: cross-origin fetch
  cannot present a Google session). Anyone can POST, but without a
  valid token every call fails closed; `doGet` on that deployment
  fails closed on its own. Widening access needs explicit approval
  (DEPLOYMENT.md §3 rule) — record who approved it and when.
- The GCP OAuth app stays in Testing mode: every team Gmail must be
  a test user on the consent screen, or GIS sign-in fails for them
  (fail closed).
- Tokens live 1 hour (re-sign-in is one click); the frontend loads
  only first-party code + Google's GIS library. No push/email when
  the browser is closed; no Teams. See `docs/FRONTEND.md` §6/§9.

## 5. Verification (local, 3 Dec 2026)

- `node --check` passes on `Api.gs`, `Auth.gs`, `frontend/app.js`,
  `frontend/config.js`.
- Whitelist check (scripted): 37 whitelisted = 37 client-called,
  no extras, no omissions, no duplicates; every whitelisted name
  exists as a function in the `.gs` files.
- Diffs: `app.js` vs `Scripts.html` script content — only the
  specified hunks; `index.html` vs `Index.html` — only the GIS /
  sign-in / script-tag changes; `styles.css` — `Styles.html`
  verbatim + sign-in rules.
- Greps clean: no `google.script.run` in `frontend/` or root
  `index.html`; no `getDocumentLock()`; no `12345`; no Sheet /
  deployment / script IDs or emails in the new files; no executable
  `confirm()` / `alert()` / `prompt()` calls (matches are comments
  and the in-app dialog's own names only); no token in storage.
- No existing file was modified except `Auth.gs` (one line);
  `Api.gs` is new. `doGet` untouched; still exactly one `doGet`.

## 6. Deployment steps (for the parent — NOT done here)

`docs/FRONTEND.md` §7, exact sequence: (1) create the GCP OAuth
client (same GCP project as the Apps Script project; origin
`https://imperialrooms.github.io`) + add team Gmails as test users;
(2) set the `FRONTEND_CLIENT_ID` script property; (3) push
`Api.gs`, `Auth.gs`, `frontend/`, root `index.html`, docs to
`production-dev`; (4) sync `Api.gs` + the `Auth.gs` line into the
editor, verify line counts, `doGet` untouched; (5) NEW deployment —
Execute as Me, Anyone (approval required) — record the exec URL as
`API_URL`; (6) fill `frontend/config.js`, push; (7) Pages source →
`production-dev` (parent decision, §3); (8) live test per the
checklist below.

## 7. Live-test checklist (needs the deploy above; browser task)

`docs/FRONTEND.md` §8: (1) CORS pre-check from the Pages origin —
a readable "Access denied." proves CORS + the gate; (2) sign-in as
Super Admin, Dashboard live counts, sign-out; (3) Enable → browser
prompt → Allow → Test shows a REAL desktop notification + beep,
then Task G conditions 1–7; (4) centre + sound + dedupe; (5)
Settings (`ReminderTime`, Users, Backups, CSV export); (6) slots +
tasks incl. delete/restore, then cleanup to baseline; (7) negative
tests (unknown Google account, wrong-client-ID token, expired
token); (8) regression — the Apps Script HTML app on its existing
URL still works and still reports denied in the iframe.

## 8. Known limits / unresolved (honest)

- The CORS header (§2) is proven only by the live test, not locally.
- GIS depends on `accounts.google.com/gsi/client` loading.
- 1-hour token life → re-sign-in after an hour of open-tab time.
- Testing-mode test users are a manual GCP step (§4).
- Two frontends to keep until one is retired (architect decision).
- The reminder still cannot reach a closed browser (no push/email).
