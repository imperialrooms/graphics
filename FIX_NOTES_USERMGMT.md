# User management UI + GIS one-tap — build notes (3 Dec 2026)

User request 3 Dec 2026 18:17 PKT: the app has no way to add users —
build the full user-management system (designers and team members),
so that a Gmail added in the backend signs in directly with its own
Google account when the app link is opened in the browser where that
Gmail is signed in.

## 1. What changed (branch production-dev, NOT deployed)

| File | Lines | Change |
|---|---|---|
| apps-script/Api.gs | 234 → 239 | Whitelist addUser, editUser, removeUser (37 → 40 actions) |
| frontend/app.js | 685 → 768 | Users add/edit/remove form; GIS one-tap prompt() |
| apps-script/Scripts.html | 630 → 705 | Same Users form (google.script.run pattern) |
| docs/FRONTEND.md | 485 → 533 | §4.5 (40 actions), §5.2 (one-tap), §5.5 (user management), §8 step 5 |
| docs/DEPLOYMENT.md | 346 → 370 | §10 deploy steps for this build |
| FIX_NOTES_USERMGMT.md | — | This file |

No server function changed: addUser / editUser / setUserActive /
removeUser / listUsers in Settings.gs were already written (Task D)
and already gated (user.create / user.edit / user.disable /
user.remove); the UI only calls them now. No new OAuth scope, no
Sheet change, no doGet change (still exactly one, Code.gs).

## 2. The form (both frontends, identical)

Settings → Users & Permissions, gated on can('user.manage')
(Super Admin + Admin). Add user: Gmail (required, type=email),
Name, Role dropdown (the five built-in roles from Permissions.gs:
Super Admin, Admin, Manager, Task Owner, Designer), Websites
(default '*'). Edit: same fields, Gmail shown read-only (it is the
account key). Remove: in-app confirm dialog (no native confirm()).

Websites: '*' = all websites, or comma-separated canonical codes
(IMP, OXF, YSB, MLB, RP). The client sends the parsed array as both
websitesView and websitesEdit, matching how addUser writes the Users
row (Websites column = websitesView). New accounts are created Active
— the server creates them so; there is no Active checkbox to forget.

## 3. Guards (server-side; the client never bypasses them)

- Last Super Admin: disable, demote or remove is refused by the
  server ('Cannot remove the last Super Admin.') and the client shows
  the error as a toast (call()'s failure handler in both frontends).
- Duplicate Gmail: addUser refuses ('A user with this email already
  exists.').
- Role/websites validation: the client parses websites against the
  known codes and refuses empty/invalid input with a toast before
  calling; the server re-validates email + role.
- Every add/edit/disable/remove is audit-logged (Settings.gs).

## 4. One-tap sign-in (frontend only)

After google.accounts.id.initialize() + renderButton(), app.js calls
google.accounts.id.prompt() in try/catch. A user with an active
Google session sees 'Sign in as …' immediately and signs in with one
tap; a dismissed or unavailable prompt fails silently (no error toast)
and the Sign in button still works. auto_select stays false — the
prompt asks, it never signs anyone in without a tap. Token handling
is unchanged: memory only, never localStorage/sessionStorage/cookie.

## 5. Testing-mode test users (the step people forget)

Adding a Gmail to the Users tab is NOT enough on the frontend while
the OAuth app is in Testing mode: the Gmail must ALSO be a test user
on the GCP OAuth consent screen, or GIS sign-in fails before the app
is reached. The Apps Script HTML app has no such requirement (it
signs in through the Apps Script deployment, not the OAuth client).

## 6. Known limits

- Custom roles from the Roles tab are not listed in the Role
  dropdown (listRoles is permission.manage-gated and not whitelisted
  for the client UI). A custom-role user can still be added by an
  admin writing the role in the Sheet, or by whitelisting listRoles
  deliberately later.
- The Gmail itself can never be changed from the form (it is the
  account key); to change it, remove and re-add the account.
- Remove deletes the Users row: there is no un-remove in the app
  (re-adding is a fresh Add). Disable is the reversible alternative.
- Not live-tested yet: needs the next version on each deployment
  (HTML app + JSON API) and a browser run — add a test Designer,
  sign in as them via one-tap, remove them. See DEPLOYMENT.md §10.
