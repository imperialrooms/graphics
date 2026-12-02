# Graphics Management System — Production branch

Production structure for the Imperial Rooms Graphics Management System.
This directory is a **local preparation of the production branch only**:
nothing here has been pushed to GitHub, the `main` branch and the live
Apps Script project are untouched, and the GitHub Pages demo at the
repo root is preserved.

## Demo vs production

| | Demo (`index.html` on `main`) | Production (this branch) |
|---|---|---|
| Data | Fictional seed data, browser localStorage | Google Sheets, via server functions |
| Auth | Demo user switcher (not a security boundary) | Server-verified Google identity + Users tab |
| Backend | None | Apps Script (`apps-script/*.gs`) |
| Frontend | `index.html` at repo root | `apps-script/Index.html` + `Styles.html` + `Scripts.html`, served by the single `doGet` in `Code.gs` (`?view=app`) |

The demo `index.html` stays at the repo root, unchanged, on `main`.
In this branch it is **not** overwritten — the production frontend
lives in `apps-script/`.

## Structure

```
apps-script/
  Code.gs          Preserved read-only historical viewer (33-line checkpoint)
                   + the single ?view=app branch. The only doGet.
  Auth.gs          Server-side identity, authorisation gates
  Database.gs      Sheet access by script property only, locks, versions
  Permissions.gs   Roles (Admin, Manager, Task Owner, Designer, custom),
                   permission names, website scope
  Tasks.gs         Create/update/start/pause/resume/complete, assign, priority
  Slots.gs         Slot requests, manager approval, slot-to-task linking
  Queue.gs         Designer queues, auto next-task, urgent interruption
  Notifications.gs In-app notifications only (no external email yet)
  RecycleBin.gs    Soft delete, Recycle Bin, restore, retention purge
  Backup.gs        Backup copies + Backup_Log
  AuditLog.gs      Append-only audit trail
  Settings.gs      Public google.script.run API + Users & Permissions
  Index.html       Production frontend shell (demo design preserved)
  Styles.html      Demo CSS, preserved + sync/spinner/toast styles
  Scripts.html     Client logic via google.script.run
  appsscript.json  Manifest: Asia/Karachi, V8, USER_ACCESSING, MYSELF
tests/
  README.md, manual-test-checklist.md
docs/
  DEPLOYMENT.md, AUTH.md, DATABASE.md
README.md
.gitignore
```

## Setup (summary — see docs/DEPLOYMENT.md for the full steps)

1. Copy `apps-script/` into the existing Apps Script project.
2. Confirm the `GRAPHICS_SHEET_ID` script property and the
   Asia/Karachi time zone in Project Settings.
3. Deploy as **User accessing the web app / Only myself** for private
   testing, as a new version. Verify the historical view and
   `?view=app` before widening access (approval required).

## Rules that apply to this branch

- No spreadsheet ID, email, password, access token or real company
  record is committed anywhere in this repo. Configuration lives in
  the script property and the sheet's Users / Settings tabs.
- No paid services. Slot Calendar layout is unchanged.
- The sheet is not made public by this branch; the deployment stays
  "Only myself" until the architect approves widening it.
- Nothing here is a successful deployment until it has actually been
  tested — see `tests/manual-test-checklist.md`.

## Status

- Task B (this branch structure): prepared locally, **not pushed**.
- Task C (backup + database tabs): not yet run — the application tabs
  in `docs/DATABASE.md` do not exist in the sheet yet; server
  functions fail closed until they do.
- Task D (authentication): architecture documented in `docs/AUTH.md`;
  owner-level writes are **not** enabled — a verified identity check
  must be tested first.
- Task E (production frontend): implemented in `apps-script/`
  (Index/Styles/Scripts.html); sync tests not yet run.
- Task F (engine): implemented in `Tasks.gs` / `Slots.gs` /
  `Queue.gs`; two-session tests not yet run (second Gmail account
  needed).
