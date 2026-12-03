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

## 8. Workflow v2 — Version 12 (2 Dec 2026)

The app was rebuilt around the team's real Slot / Daily Task flow
(see FIX_NOTES_WF2.md for the full notes). Deploy it like any other
version (§4), syncing these files from the branch tip:

| File | Lines | What changed |
|---|---|---|
| `Tasks.gs` | 738 | v2 task flow (designer assign starts the task), dual-write to Daily Task, TK IDs, rollback on sync failure |
| `Slots.gs` | 481 | Slot calendar grid read, bulk month create, cell booking, grid-cell delete/restore |
| `Permissions.gs` | 110 | `slot.book` (all roles), `slot.create` Super Admin only, full daily-task access for all roles |
| `Auth.gs` | 132 | `slot.book` is an edit-scope permission |
| `Database.gs` | 172 | Department ↔ website-code maps, `todayTextPk_()` (Sheet date text) |
| `Queue.gs` | 158 | P5 in queue order; urgent tasks mirror to Daily Task |
| `RecycleBin.gs` | 288 | Slot delete clears the grid cell; restore re-syncs Daily Task / grid cell |
| `Settings.gs` | 272 | `listMembers()` (Assign By dropdown, names in lists) |
| `Scripts.html` | 589 | v2 task form, calendar grid, booking dialog, month create, names in lists |
| `Index.html` | 50 | Form built by JS; booking dialog added |
| `Styles.html` | 14 | Grid calendar table styles |

### Login (decided, not configurable here)

**Google login stays.** The user delegated the choice ('best, no
issues, perfect'): real per-user identity, roles enforced server-side,
one-click AccountChooser links per user (`accounts.google.com/
AccountChooser?continue=<app URL>&Email=<user>` — the link opens the
app as that account even when other accounts are also signed in).
No shared password, no anonymous deployment change. Do NOT implement
a 12345 shared password: anyone knowing it could act as anyone,
including Super Admin.

### What to verify live (Version 12 checklist)

- Create a task WITH a designer: App_Tasks + Daily Task rows appear
  with the same next TK number, status IN PROCESS, Open Date set.
- Create a task WITHOUT a designer: Queued, Daily status blank.
- Complete it: CLOSE DATE + COMPLETE in Daily Task.
- Slot Calendar opens the live grid; book an empty cell (title
  appears in the cell + App_Slots row); booking a filled cell is
  refused; a member sees no slot-create controls; Super Admin does.
- Bulk month create adds a new month's rows without touching any
  existing row. App load time is not regressed.
- Dashboard counts are unchanged (1,344 baseline) and no historical
  Daily Task / Slot row was edited except through its own task/cell.

## 9. Tomorrow's slot reminder — time chosen in Settings (Workflow v2 follow-up, 2 Dec 2026; time made selectable 2 Dec 2026 17:46 PKT)

The person whose slot is **tomorrow** must add the task **today**.
A trigger runs `runTomorrowSlotReminder()` (Notifications.gs) every
15 minutes; at/after the time the team chose, it notifies each
tomorrow-slot booker in-app: *"Reminder: tomorrow (Wednesday, Dec 3)
your slot 'Blog Posts — MLB' is due… Add the task today so the
designer can start it tomorrow. [S-1234]"*.

- **Who is reminded:** the slot's Owner (the booker) only. The
  designer is NOT reminded here — the designer is notified when the
  task is created, which is the existing flow.
- **Skipped:** a slot whose task is already added (an App_Tasks row
  links its SlotID), and any slot already reminded today (one
  reminder per slot per day — the function re-run sends nothing new,
  even if the time is changed later in the day).
- **Sundays:** no slots, no reminder. If tomorrow is a Sunday the
  function logs 'tomorrow is Sunday' and sends nothing.
- **Legacy grid cells:** a non-empty cell in tomorrow's grid row with
  no App_Slots row (booked in the Sheet before the app, so no booker
  is known) is collected into ONE summary notification to all Super
  Admins, listing date, category, site label and cell text.
- **Delivery:** the in-app notification centre (bell + sound when
  the app is open; a desktop alert only when the tab is open and the
  browser allows it). **A closed browser gets nothing** — there is no
  push service, email or Teams, and none is added here. The reminder
  is visible the next time the user opens the app, and it is also
  written to Activity_Log (`Tomorrow-slot reminder sent`,
  `notified=… skipped=… adminNotified=…`).
- **Permission:** the function is trigger/editor-only and is gated
  on `notification.remind` (Super Admin + Admin). It is NOT listed
  in Scripts.html — and that alone would not be a gate, because
  `google.script.run` can call any global function, so the gate is
  what actually keeps it out of the client. The time itself is
  changed through `getReminderTime()` / `setReminderTime()`
  (Settings.gs, gated on `settings.edit`), which ARE client-callable.

### The time is chosen in Settings — nothing is fixed

The reminder time is the Settings key **`ReminderTime`**, value
`HH:MM` in 24-hour Asia/Karachi time, **default 5:30 PM** when the
key is missing or unreadable. Change it in the app: **Settings →
Slot reminders** — pick the time, press **Save reminder time**
(admin / `settings.edit` only). No code change and no trigger change
is needed; the next trigger run picks the new time up. The time is
not fixed anywhere: the only `17:30` literal in code is the default
fallback in Settings.gs.

### The exact-minute limitation — read this before promising a time

Apps Script triggers fire on a schedule, not at an exact minute.
The trigger below runs every 15 minutes, so the reminder lands
**within 15 minutes after the chosen time** — never exactly on it.
Do not tell the team it will arrive at the chosen minute sharp. The
notification text itself carries the full date and slot, so the exact
minute does not change what the user must do. Before the chosen time
each run exits early (`{ok: true, sent: false, reason: 'before
configured reminder time'}`) after one small Settings read — no
App_Slots / Notifications / grid reads, no lock, no audit row — so
the 15-minute cadence costs almost nothing.

### Trigger configuration (manual — no trigger is created by code)

Create it in the Apps Script editor under the **authorised company
account** (the account that owns the deployment), Triggers → Add
Trigger — the same account as the backup triggers (§7), because the
trigger owner is the account the reminder runs as, and it must hold
`notification.remind`. A trigger installed under any other account
fails closed (the failure is logged to Activity_Log and the function
returns `{ok: false, error: 'Access denied.'}`).

| Function | Schedule (Asia/Karachi) | Notes |
|---|---|---|
| `runTomorrowSlotReminder` | Every 15 minutes | Sends only at/after the configured ReminderTime; early-exits before it. |

### How to test (no trigger needed)

1. Book a test slot for **tomorrow** (any empty grid cell, via the
   app — Status 'Booked', Owner = the signed-in user).
2. In the editor, Run → `runTomorrowSlotReminder` (as the Super
   Admin). Check the execution log: `{ok: true, notified: 1, …}`.
3. Open the app as the booker: the notification centre shows the
   reminder with tomorrow's weekday + date, the slot's category,
   website and title, and the `[S-…]` marker.
4. Run the function again from the editor: `notified: 0` and no
   duplicate notification appears (dedupe).
5. Create the task for that slot, run the function again: still no
   reminder (task already added).
6. If tomorrow's grid row has a legacy cell (non-empty, no booking
   on file), the Super Admins get ONE summary notification; if there
   is no such cell, no admin message is sent.
7. **Time selection:** in Settings → Slot reminders, set the time
   to a time later than now and run the function from the editor —
   it returns `{ok: true, sent: false, reason: 'before configured
   reminder time'}` and nothing is sent. Set it to a time earlier
   than now and run it again — the reminder is sent. After a send,
   change the time to a later time today and run it again — still no
   second send (once per slot per day). Set the time back to the
   team's chosen time when done. An invalid time (e.g. `25:00`) is
   refused with an error and the stored value is unchanged.
8. Clean up: soft-delete the test task and test slot via the app,
   and verify the Dashboard is back to the 1,344 baseline.

## 10. User management + one-tap sign-in (3 Dec 2026)

- What changed in the branch: `Api.gs` whitelists `addUser` /
  `editUser` / `removeUser` (40 actions, was 37); `Scripts.html` and
  `frontend/app.js` add the Settings → Users & Permissions form
  (add / edit / remove); `frontend/app.js` also calls
  `google.accounts.id.prompt()` after GIS initialises (one-tap).
  No new OAuth scope, no Sheet change, no `doGet` change. See
  `FIX_NOTES_USERMGMT.md` for the full notes.
- Deploy like any other version (§4), syncing `Api.gs` and
  `Scripts.html` into the editor and creating the next version on
  BOTH deployments (the HTML app and the JSON API). The frontend
  itself needs no deployment step — pushing to `production-dev`
  updates the Pages site.
- For each Gmail added in the app: while the OAuth app is in Testing
  mode, also add that Gmail as a test user on the GCP OAuth consent
  screen (FRONTEND.md §7 step 1), or their GIS sign-in fails. The
  Apps Script HTML app does not need this.
- Live-test (after deploy): add a test user as Designer with
  websites `*`, sign in as them from the frontend link (one-tap
  shows "Sign in as …"), confirm the Dashboard loads with their
  role, remove the test user, and confirm the last-Super-Admin
  guard refuses. See FRONTEND.md §8 step 5.
