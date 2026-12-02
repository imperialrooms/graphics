# Authentication architecture

## Decision (production branch)

**Execute as the accessing user, with server-side authorisation against
the Users tab.** The deployment runs as `USER_ACCESSING` with webapp
access `MYSELF` for private testing (see `DEPLOYMENT.md`). Identity is
`Session.getActiveUser().getEmail()` on the server, checked against
`Session.getEffectiveUser().getEmail()` first (the same check the
preserved read-only viewer uses). Every server function re-checks
identity and permissions itself (`Auth.gs`: `requireAuthorisedUser_()`,
`requirePermission_()`). No function trusts a client-supplied email,
a hidden form field, a URL parameter, or browser localStorage.

Authorisation source: the **Users tab** (Task C). A user exists only if
the administrator put them there, with a role, active status, website
view/edit lists, and individual permission overrides. Unknown, disabled
or unauthorised accounts are rejected with a generic "Access denied"
(no hint about which check failed). All permission changes are written
to the audit log (`AuditLog.gs`), and the last Super Admin cannot be
disabled, removed or demoted (`Settings.gs`:
`assertNotLastSuperAdmin_()`).

Roles: Super Admin, Admin, Manager, Task Owner, Designer, plus custom
roles stored in the Roles tab (`Permissions.gs`). Website/brand scope
is IMP, OXF, YSB, MLB, RP (canonical codes, user decision 2 Dec 2026;
the Slot tab's grid headers still read YB/IR/MB — grid labels only,
mapped at the grid boundary): view and edit are
separate lists per user, and every server function checks both the
permission and the brand.

## Why unrestricted sheet editing is NOT the solution

Google Apps Script running as the accessing user inherits that user's
Google Sheets permissions. If every user were given Editor access to
the spreadsheet, any user could open the sheet directly and change,
delete or export any record — bypassing roles, website scope, audit
logging and the queue engine entirely. That would make the whole
permission system cosmetic. So:

- The spreadsheet stays restricted. Ordinary users have **no direct
  sheet access at all** (or Reader access only where the read-only
  historical viewer requires it — a decision for the architect).
- All writes go through server functions, under a document lock, with
  version checks and an audit row.
- The frontend hides buttons it should not show, but that is cosmetic
  only; the server is the enforcement point.

## The Execute-as-owner problem

If the deployment is changed to run as the owner, the server code runs
with the owner's sheet access — which is what makes owner-level writes
possible — but `Session.getActiveUser().getEmail()` becomes unreliable
for individual Gmail users: Google may return an empty string for
consumer accounts in that mode, so the server can no longer tell
*which* team member made the call. Acting on that empty/unreliable
identity would let any signed-in Google account act as "the owner".

**Therefore: do not enable owner-level writes on the strength of
`getActiveUser()` alone.** Before that mode is used, a separate
verified identity check must be added and tested (Task D).

## Free verification options to test before owner-level writes

All free; test in a copy project before touching the live deployment:

1. **Stay Execute-as-user (preferred, no new backend).** Keep the
   deployment as `USER_ACCESSING` and give the *script* its access
   through the sheet sharing that the *user* already has — i.e. each
   authorised user gets the minimum sheet access the server functions
   need, and the server still enforces roles/website/audit on top.
   Limitation: a user with direct sheet access can still open the
   sheet; mitigate by keeping direct access at Reader where possible
   and treating the sheet as a database, not a UI. Test: sign in as
   two different authorised users and confirm each sees only their
   permitted data and can only perform their permitted actions.
2. **Google Identity Services / OAuth 2.0 ID-token verification.**
   The client obtains a Google ID token (GIS) for the signed-in user;
   the server (a second Apps Script web app, or the same project in
   a separate function) validates the token by calling Google's
   `tokeninfo` endpoint / verifying `aud` (the client ID), `iss`
   (`https://accounts.google.com`), `exp` and `email`, then looks
   that email up in the Users tab. Cost: free. Test: a token from
   account A must pass, a token from unknown account B must fail,
   an expired token must fail, a token minted for a different client
   ID must fail.
3. **Service-account-free check via Admin SDK / People API.**
   Not recommended for consumer Gmail accounts — it needs a Workspace
   domain the company does not have. Listed only so it is not tried
   by accident.

Option 1 is the architecture implemented in this branch. Option 2 is
the path to test if the architect decides owner-level writes are
required; do not implement it untested, and do not ship it alongside
a `getActiveUser()` fallback that would silently weaken it.

## What is deliberately NOT implemented

- No self-registration endpoint. The initial Super Admin is created
  by the company administrator in the Users tab.
- No client-side auth, no passwords or tokens stored in the sheet,
  no email address typed in by the user to "log in".
- No external email sending yet (`Notifications.gs` writes in-app
  notifications only). Sending mail needs a separate decision on
  sender identity and quota.
