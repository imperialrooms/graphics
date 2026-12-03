# Database

The Google Sheet "Graphics Automation" is the authoritative data
source. The spreadsheet ID is stored only in the `GRAPHICS_SHEET_ID`
script property — never in this repo.

## Baseline (verified 1 Dec 2026, recheck before migrating)

- Daily Task rows where columns A (T) and B (TASK) are both non-empty:
  **1,344** — COMPLETE 1,312, SKIPPED 29, IN PROCESS 1, Blank 2.
- Daily Task headings (row 1, exact): T, TASK, INSTRUCTION, ASSIGN BY,
  DEPARTMENT, PRIORITY, DESIGNER, STATUS, OPEN DATE, CLOSE DATE,
  DESIGNER COMMENT.
- Slot tab: 33 rows returned on 1 Dec 2026 (32 with non-empty column A).
- The Daily Task grid is 2,220 rows — 1,344 is the count after the
  A-and-B filter, not necessarily every non-empty row. Inspect before
  migrating; do not assume.

## Tabs

### Original — live-synced (Workflow v2, 2 Dec 2026)

| Tab | Notes |
|---|---|
| Daily Task | Historical source of truth, AND the live mirror for new app tasks: every app task create/update writes its row here in the exact 11-column format (dual-write, Tasks.gs). New rows take the next TK number; updates touch only the task's own row (App_Tasks.SourceRow). Soft delete marks the row ('[Deleted in app] ' prepended to DESIGNER COMMENT, STATUS preserved); restore strips the marker and re-syncs the row. The row itself is never removed. Historical rows are never edited in bulk. |
| Slot | Original slot data — the month calendar grid (see below). Bookings write into grid cells; Super Admin month creation appends new date rows. Footer rows ('Skipped', 'Extra', 'web not assigned to anyone') are never touched. |

### Application tabs (created in Task C)

| Tab | Columns (row 1) | Notes |
|---|---|---|
| App_Tasks | TaskID, Title, Instructions, Website, Category, SlotID, ScheduledDate, Priority, Designer, Owner, Status, OriginalStatus, OpenDate, CloseDate, DesignerComment, ActualStart, CompletedAt, ElapsedMinutes, Version, SourceRow, CreatedAt, UpdatedAt, UpdatedBy | One authoritative record per task; TaskID unique. **Corrected 1 Dec 2026 (Task F fix): the old doc listed TaskId/Date/SlotId and 17 columns — the Sheet created in Task C has 23 columns with TaskID/ScheduledDate/SlotID and Owner after Designer. Code now matches the Sheet.** QueueOrder is an additional column used by manager reordering (see Queue.gs); the migrated Sheet has no QueueOrder column yet, so reorderQueue fails closed until the administrator adds one. |
| App_Slots | SlotID, Title, Instructions, Owner, Website, Category, Date, Priority, Designer, Status, TaskID, Version, UpdatedAt, UpdatedBy | TaskID filled on approval. **Corrected 1 Dec 2026: SlotId/TaskId -> SlotID/TaskID.** |
| Users | Email, Name, Role, Active, Status, Websites, WebsitesView, WebsitesEdit, OverridesGranted, OverridesDenied, CreatedAt | Email is the key. Active=true/false. First row: initial Super Admin. |
| Roles | Role, Permissions, UpdatedAt | Custom roles only; built-in roles live in Permissions.gs. |
| Permissions | Permission, Description | Reference list of permission names. |
| Websites | Code, Name, Active | Canonical codes (user decision 2 Dec 2026): IMP, OXF, YSB, MLB, RP (config only). The Slot tab's grid headers still read YB/IR/MB — grid labels only, mapped at the grid boundary (Database.gs GRID_ALIAS_). |
| Categories | Category, Active | Sale banners, Email campaign, Blog images, Listing images. |
| Notifications | NotificationID, RecipientEmail, Text, TaskID, Time, Read | In-app only; no external email yet. **Corrected 2 Dec 2026: the doc used to list Time, Recipient, Text, TaskID, Read — the live tab has NotificationID first and RecipientEmail, and the old append order put 'false' in the Time column, which is why notification times displayed as 'FALSE'. Code now matches the live headings; getNotifications() also repairs pre-fix rows (timestamp in NotificationID, FALSE in Time).** |
| Activity_Log | Time, Actor, Action, RecordID, Detail | Append-only audit trail. **Corrected 1 Dec 2026: RecordId -> RecordID.** |
| Time_Log | TaskId, Event, Actor, Time, Note | start / pause / complete events. |
| Holidays | Date, Name | Days with no slot capacity / no queue eligibility. |
| Recycle_Bin | RecordID, Type, Title, DeletedBy, DeletedAt, OriginalData | Soft-deleted records; restore is admin-only. **Corrected 2 Dec 2026: the doc used to list RecordId and Data — the live tab has RecordID and OriginalData (full record as JSON).** OriginalData holds the complete snapshot (all 23 App_Tasks fields or all 14 App_Slots fields). |
| Settings | Key, Value, Notes | Application settings. Retention keys (Task H, part 2): DailyBackupRetentionDays (default 30), WeeklyBackupRetentionWeeks (default 12), MonthlyBackupRetentionMonths (default 12), RecycleBinRetentionDays (default 90), ProtectedFileIds (comma-separated file IDs never auto-deleted — e.g. the Task C backup file). Missing keys fall back to the defaults in code; the rows are created by an admin via saveSetting() or directly in the Sheet. |
| Backup_Log | Time, Actor, BackupName, FileId, TotalRecords, Note | One row per backup (Backup.gs). Scheduled rows carry the type in Note ('daily \| tasks=… slots=… historical=…'); manual rows (Task C backup, createBackup()) have no type and are never auto-deleted by retention. A failed scheduled backup writes a row with BackupName 'FAILED <type> backup <stamp>' and the error in Note, plus an audit row and a Super Admin notification. |

## Soft delete and Recycle Bin (Task H, part 1)

- Deleting a task or slot is soft only: its Status becomes `Deleted`
  and a full snapshot (OriginalData, JSON) is copied to Recycle_Bin
  with DeletedBy / DeletedAt. No row is ever removed from App_Tasks
  or App_Slots by a delete — see RecycleBin.gs.
- Deleted records are excluded from getTasks, getDashboardStats,
  getReports, getSlots and getDesignerQueue; they appear only in the
  Recycle Bin view (admin only).
- Restore writes the snapshot back into the original row (in place)
  with its original Status, removes the Recycle_Bin entry, and is
  audit-logged. Restoring a record whose live version already exists
  throws instead of overwriting.
- Retention: RecycleBinRetentionDays in the Settings tab, default 90
  days. purgeRecycleBin() (admin only) removes only Recycle_Bin
  copies older than the retention; it is not wired to any automatic
  trigger yet.

## Scheduled backups and retention (Task H, part 2)

- Trigger functions in Backup.gs: `runDailyBackup()` (daily),
  `runWeeklyBackup()` (weekly), `runMonthlyBackup()` (monthly + CSV
  export of App_Tasks and App_Slots). Each makes a whole-spreadsheet
  copy with DriveApp.makeCopy() in the same Drive folder as the live
  spreadsheet, logs to Backup_Log with the type in Note, and runs
  retention afterwards. They never throw uncaught: a failure writes a
  FAILED row to Backup_Log, an audit row, and an in-app notification
  to every active Super Admin.
- Retention is enforced by `enforceBackupRetention_()` after every
  successful scheduled backup. Only scheduled copies listed in
  Backup_Log are candidates; manual rows (Task C backup,
  createBackup()) are never auto-deleted. The original spreadsheet
  (GRAPHICS_SHEET_ID) and any ID in the Settings key ProtectedFileIds
  are never deleted. Expired copies are moved to Drive trash (soft
  delete — recoverable from trash for 30 days), never permanently
  erased, and the Backup_Log row is annotated, not removed.
- Retention defaults (Settings tab, all configurable):
  DailyBackupRetentionDays 30, WeeklyBackupRetentionWeeks 12,
  MonthlyBackupRetentionMonths 12, RecycleBinRetentionDays 90.
- Admin export: `exportBackupData()` (backup.export, Admin/Super Admin
  only) returns App_Tasks + App_Slots as CSV text (soft-deleted rows
  excluded); the app downloads them in the browser. No data leaves
  through any third party.
- Schedules, backup folder and the recovery procedure are in
  docs/DEPLOYMENT.md §7. Triggers are created manually in the editor
  under the company account — no trigger is created by code.

## Status mapping (original ↔ application)

| Original (Daily Task STATUS) | Application (App_Tasks Status) |
|---|---|
| COMPLETE | Completed |
| IN PROCESS | In Progress |
| SKIPPED | Skipped |
| (blank) | (blank) — review, **not** auto-activated |

The original value is kept alongside the mapped value where the
migration records it, so the mapping is auditable. Blank statuses
must be reviewed by a Manager before the task is queued.

### Workflow v2 — application → Daily Task (dual-write)

| App_Tasks Status | Daily Task STATUS |
|---|---|
| In Progress | IN PROCESS |
| Completed | COMPLETE |
| Queued | (blank) — not started yet |
| Ready to Start | (blank) — not started yet |
| Paused | IN PROCESS (the work did start) |
| Skipped | SKIPPED |

Open Date / Close Date are written in the Sheet's text format
('Tuesday, Dec 2'). Designer and Assign By are written as NAMES
(Users.Name), never emails. **Assign By comes from the Daily Task
V-column SALE PERSON list** (Miss Annie, Rizwana Nasir, Maham Khalid,
Abubakar, Zeeshan, Arslan, Muzamil, Sharjeel, Usman — read live by
`listSalePersons()`; the chosen name is written unchanged and is
preserved on later re-syncs, because App_Tasks stores only the owner
email). Department is written as the name;
App_Tasks.Website holds the canonical code (IMP=Imperial, OXF=Oxford,
YSB=Yorkshire, MLB=Moonlight, RP=Rugs Pile — user decision 2 Dec 2026;
the Sheet X-list legacy values MOON, ASP, SUP, BL, HAFA are NOT used;
**Inspire has no code** and
is stored as the literal value 'Inspire' — do not invent a code).

## Workflow v2 — dual-write, IDs, slot grid, permissions (2 Dec 2026)

### Dual-write (the user's 'backup' = live Sheet sync)

- Every app task create/update ALSO writes the original Daily Task
  tab in its exact 11 columns, so the Sheet stays usable if the app
  goes off. The scheduled whole-spreadsheet copies (Task H) are a
  second layer; they run at night on triggers and never touch page load.
- **ID rule:** new tasks take the NEXT TK number in the Daily Task
  sequence, read live at runtime (max existing TK + 1; after TK-2229
  comes TK-2230 — the Sheet is the authority, never this doc).
  App_Tasks.TaskID uses the SAME TK number. New tasks no longer use
  the T- prefix; the soft-deleted T-1360… test tasks stay as they are.
  The 873 ID-only stubs hold TK numbers and count toward the max, so
  skipping them would collide. Never invent an ID.
- **One row only:** App_Tasks.SourceRow records the Daily Task row
  number; updates write only that row (verified by matching T value
  first). A task with no Daily row yet gets one appended and SourceRow
  recorded (repair path for pre-v2 tasks; also `repairDailySync()`).
- **Failure behaviour:** App_Tasks is written FIRST, Daily Task
  second. On create, a Daily failure deletes the just-appended
  App_Tasks row (rollback) and throws. On update, a Daily failure
  restores the App_Tasks row from the pre-change snapshot (best
  effort), writes a FAILED audit row, notifies Super Admins, and
  throws. The App and the Sheet never silently diverge.
- **Soft delete** marks the Daily Task row: '[Deleted in app] ' is
  prepended to its DESIGNER COMMENT, preserving the existing comment
  and the original STATUS (the STATUS validation list is
  IN PROCESS/SKIPPED/PENDING/COMPLETE — 'DELETED' is not an allowed
  value, so it can never be written there). The Daily row itself is
  never removed: deleting a row would shift every row below it and
  break SourceRow pinning. **Restore** strips the marker and
  re-syncs the Daily row from the restored record. See FIX_NOTES_WF2.md §17.

### Slot calendar grid (live Slot tab)

- Rows are dates 1..N with weekday names; Sundays are holidays.
  Columns are categories with website sub-columns: Sale Banners
  (All Websites), Email campaign (YB, OXF | IR, MB), Blog Posts
  (YB, OXF, IR, MB, RP), Listing Images (YB, OXF, IR, MB, RP).
  Those sub-column labels are the Sheet's own grid headers, mirrored
  exactly. They map to canonical codes at the grid boundary
  (YB→YSB, IR→IMP, MB→MLB, OXF→OXF, RP→RP); a booked cell's stored
  Website is always canonical (e.g. 'MLB', never 'MB').
  Two header rows (categories, then websites) sit above each month's
  dates. A cell holds a count ('2') or a booking note; an empty cell
  is bookable. The structure is mirrored, never redesigned.
- **Bulk month create (Super Admin only):** year + month + categories
  appends the two header rows + date rows after the last existing
  date row (footer rows shift down untouched in content). Refuses
  when the month already exists. Sundays get the existing pink.
- **Booking (every authorised role, `slot.book`):** clicking an empty
  cell writes the title into the cell AND creates an App_Slots row
  (Status 'Booked'). A filled cell is refused, never overwritten.
  No approval is needed for a booking. Group columns ('YB, OXF',
  '(IR, MB)') pass when the user may view any of the group's codes.
- **Slot delete (Super Admin/Admin):** clears the grid cell AND
  soft-deletes the App_Slots row. Restore re-fills the cell when it
  is empty and never overwrites a cell that now holds something else.
  The client re-fetches the calendar after a delete AND after a
  restore (doDeleteSlot / doRestore both invalidate the cached grid
  — the Version 13 restore looked broken only because doRestore did
  not, FIX_NOTES_WF2.md §19). Grid lookup matches a stored Date as
  ISO ('2026-12-03') or Sheet-style ('3 Dec'); the restore result is
  written into the audit detail so a silent no-op is visible.
- The calendar is the shared planning board: every authorised user
  sees the whole grid (as in the shared Sheet). Website filtering
  applies to App_Slots lists, not to the grid itself.

### Permissions v2 (2 Dec 2026)

- `slot.create`: Super Admin ONLY (single + bulk month).
- `slot.book` (new): every authorised role — Super Admin, Admin,
  Manager, Task Owner, Designer.
- All authorised roles: FULL daily-task add/edit/complete, Dashboard,
  My Tasks, Slots view + booking, notifications, reports view.
- `task.delete` / `slot.delete` / `trash.restore`: Admin only (as
  before). `slot.approve` stays with Admin/Manager (old-way slots).
- **Login stays Google** (user delegated the choice: 'best, no
  issues, perfect'). Real per-user identity, roles enforced
  server-side by Session email, one-click AccountChooser links, no
  passwords to store or manage, no anonymous deployment change. The
  shared-password idea (12345 for everyone) was NOT implemented:
  anyone knowing it could act as anyone, including Super Admin.
- **Approval:** assigning a designer STARTS the task immediately
  (In Progress + Open Date auto-set), exactly as the old Sheet flow.
  No separate manager-approval gate on tasks — slot planning (Super
  Admin creates the month grid) is the control point. This deviates
  from the original Task F brief; see FIX_NOTES_WF2.md.

### Task lifecycle notifications (Workflow v2, 2 Dec 2026)

All in-app only (Notifications tab), via `notifyUser_()` — no email,
no Teams. Full audit in FIX_NOTES_WF2.md §18.

- **Task started** (`notifyTaskStarted_`, Tasks.gs): when a task
  transitions to In Progress — create/approval WITH a designer,
  assign, or the Start button — the task's **Owner email** gets
  `Designer <name> has started your task '<title>' (<id>).` Exactly
  once per transition; no self-notification when owner == designer.
  Assign By is only a sale-person name with no account, so it cannot
  receive a notification — adding that person's Gmail to the Users
  tab is what makes `createTask` resolve them as Owner.
- **Task completed** (`completeTask_`): the owner already got
  `'Completed: <title>'` — verified present, kept as-is, no second
  notice added.
- **Next task ready:** on completion, the promoted task's owner +
  designer already got `'Next task ready: <title>'`. Promotion to
  Ready to Start alone sends no *started* notification — Ready is
  not Started; the started notice fires only on the real In Progress
  transition.

### Speed

- The calendar grid is read ONLY when the Slots page opens (lazy);
  the dashboard never pays for it. Pagination stays at 25 rows.
- No new polling and no new load-time server calls were added.
- The night trigger backups run server-side and never touch page load.

## Synchronisation with the original tabs

- Daily Task / Slot are the historical source; App_Tasks / App_Slots
  are the working application records.
- Migration (Task C) copies each qualifying Daily Task row once into
  App_Tasks, preserving the original task ID (T column), instructions,
  task owner (ASSIGN BY), website/department, priority, designer,
  comments and dates. No historical task is activated automatically.
- After migration, approved changes flow through the server functions
  (Tasks.gs / Slots.gs), which update App_Tasks / App_Slots and write
  an audit row — and, since Workflow v2, mirror the change into the
  original Daily Task / Slot tab in the same format (dual-write, see
  above). Direct edits to App_Tasks never rewrite history rows in bulk;
  only the task's own Daily Task row is ever written.
- Duplicate IDs: the migration must report any duplicate T values
  before importing; duplicates are not silently merged.
- `#REF!` date errors in the original sheet are investigated, not
  invented: a missing date stays missing and is flagged for review.

## Concurrency

Every write takes the SCRIPT lock (`LockService.getScriptLock()`) and
stamps a `Version` number. **Corrected 1 Dec 2026: getDocumentLock()
returns null in a standalone Apps Script project and broke every
write; see Database.gs.** Writers pass the version they read; a mismatch
throws "Record changed by another user. Please reload." See
`Database.gs` and `Tasks.gs`.
