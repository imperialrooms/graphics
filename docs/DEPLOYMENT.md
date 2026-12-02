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

## 7. Automatic backups — triggers, folder, retention, recovery (Task H, part 2)

### Backup folder

Backup copies live in the **same Google Drive folder as the live
spreadsheet** ("Graphics Automation"). `createBackup()` and the
scheduled functions use `DriveApp.makeCopy()` on the spreadsheet file,
and Drive puts the copy next to the original; the monthly CSV exports
are written into that same folder. There is no separate backup folder
to configure — whoever can see the spreadsheet's folder can see the
copies. If the spreadsheet is later moved to a dedicated folder, the
backups follow it automatically.

### Trigger configuration (manual — no trigger is created by code)

Create these in the Apps Script editor under the **authorised company
account** (the account that owns the deployment), Triggers → Add
Trigger. The trigger owner is the account the backups run as, so it
must be a Super Admin that holds `backup.export`; a trigger installed
under any other account fails closed (the failure is logged to
Backup_Log and every Super Admin is notified in-app — see Backup.gs).

| Function | Schedule (Asia/Karachi) | Notes |
|---|---|---|
| `runDailyBackup` | Daily, 19:00 | After office hours (09:30–18:30, Mon–Sat). Whole-spreadsheet copy. |
| `runWeeklyBackup` | Weekly, Saturday 19:30 | Saturday is the last working day; the weekly copy is the end-of-week state. |
| `runMonthlyBackup` | Monthly, 1st of month, 20:00 | Whole-spreadsheet copy + App_Tasks and App_Slots exported as CSV files in the backup folder. |

Apps Script time-driven triggers: choose "Time-driven", then "Day
timer" (19:00–20:00 for daily), "Week timer" (Saturday, 19:00–20:00
for weekly), "Month timer" (day 1, 20:00–21:00 for monthly). The exact
hour is a one-hour window chosen by Google; the functions themselves
stamp the copy with the real Asia/Karachi time. Failure notification
is "Hour timer" only if the owner prefers a tighter window — the
recommended timers above are sufficient.

### Retention

Enforced automatically by `enforceBackupRetention_()` after every
successful scheduled backup (and callable manually by an admin from
the editor, `backup.export` required). Defaults, all configurable in
the Settings tab:

| Type | Setting key | Default |
|---|---|---|
| Daily | `DailyBackupRetentionDays` | 30 days |
| Weekly | `WeeklyBackupRetentionWeeks` | 12 weeks |
| Monthly | `MonthlyBackupRetentionMonths` | 12 months |
| Recycle Bin | `RecycleBinRetentionDays` | 90 days |

Only scheduled copies listed in Backup_Log are candidates. Manual
backups (the Task C backup file and any `createBackup()` copy) are
never auto-deleted. The original spreadsheet (GRAPHICS_SHEET_ID) and
any file ID listed in the Settings key `ProtectedFileIds`
(comma-separated) are never deleted — add the Task C backup file ID
there after the first deploy. Expired copies are moved to **Drive
trash** (recoverable for 30 days), never permanently erased, and the
Backup_Log row is annotated with the trash date.

### Failed-backup alerts

A scheduled backup that fails (Drive quota, Sheet locked, wrong
trigger owner, missing tab) writes a FAILED row to Backup_Log, an
audit-log row, and an in-app notification to **every active Super
Admin**. Check the Notification centre and Backup_Log the next
morning; a failure does not retry itself — fix the cause, then run the
matching function once manually from the editor (Run → select the
function) to confirm it works, before the next scheduled run.

### Recovery procedure (restore from a backup)

There is **no automatic restore** — restoring is a deliberate,
admin-only, separately approved operation, because it replaces live
data. Steps:

1. In the app (Settings → Backups, admin only) open the recent
   backups list, or open Backup_Log in the Sheet. Pick the newest
   backup **before** the bad change. Note its FileId.
2. Open the backup copy in Drive. Verify it opens and the counts
   match the Backup_Log row (TotalRecords; check All Tasks in the
   copy's own tabs if you open it as a spreadsheet — do **not** point
   the live app at it yet).
3. Get approval from the administrator/owner to restore, and tell the
   team the app will be briefly inconsistent while you work.
4. Restore one of two ways (choose per incident, never both):
   - **Whole-spreadsheet restore (corrupted / lost live sheet):**
     make a copy of the backup file, rename it clearly (e.g.
     "Graphics Automation — restored <date>"), verify its counts,
     then in Project Settings change `GRAPHICS_SHEET_ID` to the
     restored copy's ID. The old live sheet is left untouched (never
     deleted) so the change is reversible. Re-verify the live URL
     counts immediately.
   - **Single-record restore (one bad task/slot):** use the app's
     Recycle Bin (Settings → Recycle Bin) if the record was soft-
     deleted — restore returns its original values. If the record was
     edited (not deleted), find its previous values in Activity_Log
     (every change is logged with previous/updated values, actor and
     time) or in the backup copy's App_Tasks tab, and correct the live
     row from those values. Record the correction in Activity_Log.
5. After restoring, run a manual backup (`createBackup()` from the
   app, or `runDailyBackup()` from the editor) so the restored state
   is itself backed up, and check Backup_Log for the new row.
6. If the backup copy itself is missing or will not open, check Drive
   trash (retention moves expired copies there, recoverable for 30
   days) and then the Task C backup file ("Graphics Automation —
   Backup 2026-12-01") as the last resort — it holds the 1,344
   migrated rows as of 1 Dec 2026, not later changes.
