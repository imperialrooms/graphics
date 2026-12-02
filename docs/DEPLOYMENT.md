# Deployment

How to deploy the production branch, test it privately, and roll back.
Nothing in this document changes the live deployment on its own — every
step below is a manual action in the Apps Script editor.

## Prerequisites

- Google account: the company administrator account (the deploying
  account). Do not deploy from a personal account that is not the
  company-controlled admin.
- The spreadsheet "Graphics Automation" (Task C backup already made).
- This branch checked out locally; the live Apps Script project still
  contains only the preserved Code.gs checkpoint until you copy files in.

## 1. Copy the files into the Apps Script project

1. Open the existing project "Graphics Management System" in the editor.
2. Add each file in `apps-script/` with the same name:
   `Code.gs` (replace the existing file — it is the preserved checkpoint
   plus the single `?view=app` branch), `Auth.gs`, `Database.gs`,
   `Permissions.gs`, `Tasks.gs`, `Slots.gs`, `Queue.gs`,
   `Notifications.gs`, `RecycleBin.gs`, `Backup.gs`, `AuditLog.gs`, `Settings.gs`,
   `Index.html`, `Styles.html`, `Scripts.html`, `appsscript.json`.
   Do not create a second `doGet` anywhere. There is exactly one,
   in `Code.gs`.
3. Project Settings → Script properties: confirm `GRAPHICS_SHEET_ID`
   is set. Never paste the ID into a file, a commit message or a chat
   message that will be stored in the repo.
4. Project Settings → Time zone: `(GMT+05:00) Pakistan Standard Time –
   Karachi` (Asia/Karachi). This is already the project time zone;
   verify it, do not assume it.

## 2. Private testing — "Only myself"

For initial private testing the deployment must be:

- Execute as: **User accessing the web app**
- Who has access: **Only myself**

Deploy → Manage deployments → select the active Web app deployment →
Edit → set the two values above → Deploy. This creates a new version;
note the version number and time in the test record. Only the deploying
account can open the URL in this mode — that is the point of private
testing. Verify:

- The historical view (no `?view=app`) still shows the live counts
  (baseline: 1,344 tasks / 1,312 Complete / 1 In process / 29 Skipped,
  1 Dec 2026 — recheck the current counts, do not assume they are
  unchanged).
- `?view=app` loads the production shell for the deploying account and
  rejects an unauthorised account (see `tests/manual-test-checklist.md`).

## 3. Widening access (only when the architect approves)

Changing "Who has access" to "Anyone with a Google Account" is a
security-sensitive change: get explicit approval first, record who
approved it and when, and re-verify the live URL immediately after.
The sheet itself stays restricted — widening the deployment does not
widen sheet access, and must never be used as a substitute for adding
users to the Users tab.

## 4. New versions

Every code change is deployed as a new version (Deploy → Manage
deployments → Edit → Deploy). Never edit code in the editor and assume
the live URL picked it up — the live URL serves the deployed version
only. Record version number, time and what changed for each deploy.

## 5. Rollback

Deploy → Manage deployments → select the deployment → Edit → choose
the previous version number from the Version dropdown → Deploy.
Rollback restores code only; it does not undo sheet writes. If a
deployed version wrote bad data, restore from the backup created in
Task C / Backup.gs (see `DATABASE.md`), do not hand-edit history rows.

## 6. Recovery

- Deployment URL lost: Deploy → Manage deployments shows the current
  Web app URL and deployment ID.
- Script property lost: re-add `GRAPHICS_SHEET_ID` in Project Settings
  (value from the administrator's secure record, never from the repo).
- Sheet lost / corrupted: restore from the timestamped backup copy
  listed in Backup_Log, verify the copy opens and the counts match,
  then point the property at the restored copy only with approval.
- Apps Script project lost: the code in this branch is the recovery
  source — create a new project, copy the files, set the property,
  deploy as above. Do not create a duplicate project while the
  original still exists.
