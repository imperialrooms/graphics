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

### Original — preserved untouched

| Tab | Notes |
|---|---|
| Daily Task | Historical source of truth. Never deleted, replaced or overwritten. |
| Slot | Original slot data, rendered unchanged in the historical view. |

### Application tabs (created in Task C)

| Tab | Columns (row 1) | Notes |
|---|---|---|
| App_Tasks | TaskID, Title, Instructions, Website, Category, SlotID, ScheduledDate, Priority, Designer, Owner, Status, OriginalStatus, OpenDate, CloseDate, DesignerComment, ActualStart, CompletedAt, ElapsedMinutes, Version, SourceRow, CreatedAt, UpdatedAt, UpdatedBy | One authoritative record per task; TaskID unique. **Corrected 1 Dec 2026 (Task F fix): the old doc listed TaskId/Date/SlotId and 17 columns — the Sheet created in Task C has 23 columns with TaskID/ScheduledDate/SlotID and Owner after Designer. Code now matches the Sheet.** QueueOrder is an additional column used by manager reordering (see Queue.gs); the migrated Sheet has no QueueOrder column yet, so reorderQueue fails closed until the administrator adds one. |
| App_Slots | SlotID, Title, Instructions, Owner, Website, Category, Date, Priority, Designer, Status, TaskID, Version, UpdatedAt, UpdatedBy | TaskID filled on approval. **Corrected 1 Dec 2026: SlotId/TaskId -> SlotID/TaskID.** |
| Users | Email, Name, Role, Active, Status, Websites, WebsitesView, WebsitesEdit, OverridesGranted, OverridesDenied, CreatedAt | Email is the key. Active=true/false. First row: initial Super Admin. |
| Roles | Role, Permissions, UpdatedAt | Custom roles only; built-in roles live in Permissions.gs. |
| Permissions | Permission, Description | Reference list of permission names. |
| Websites | Code, Name, Active | Codes: YB, OXF, IR, MB, RP (config only). |
| Categories | Category, Active | Sale banners, Email campaign, Blog images, Listing images. |
| Notifications | NotificationID, RecipientEmail, Text, TaskID, Time, Read | In-app only; no external email yet. **Corrected 2 Dec 2026: the doc used to list Time, Recipient, Text, TaskID, Read — the live tab has NotificationID first and RecipientEmail, and the old append order put 'false' in the Time column, which is why notification times displayed as 'FALSE'. Code now matches the live headings; getNotifications() also repairs pre-fix rows (timestamp in NotificationID, FALSE in Time).** |
| Activity_Log | Time, Actor, Action, RecordID, Detail | Append-only audit trail. **Corrected 1 Dec 2026: RecordId -> RecordID.** |
| Time_Log | TaskId, Event, Actor, Time, Note | start / pause / complete events. |
| Holidays | Date, Name | Days with no slot capacity / no queue eligibility. |
| Recycle_Bin | RecordID, Type, Title, DeletedBy, DeletedAt, OriginalData | Soft-deleted records; restore is admin-only. **Corrected 2 Dec 2026: the doc used to list RecordId and Data — the live tab has RecordID and OriginalData (full record as JSON).** OriginalData holds the complete snapshot (all 23 App_Tasks fields or all 14 App_Slots fields). |
| Settings | Key, Value, Notes | Application settings. RecycleBinRetentionDays (default 90) controls purge retention. |
| Backup_Log | Time, Actor, BackupName, FileId, TotalRecords, Note | One row per backup (Backup.gs). |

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

## Status mapping (original → application)

| Original (Daily Task STATUS) | Application (App_Tasks Status) |
|---|---|
| COMPLETE | Completed |
| IN PROCESS | In Progress |
| SKIPPED | Skipped |
| (blank) | (blank) — review, **not** auto-activated |

The original value is kept alongside the mapped value where the
migration records it, so the mapping is auditable. Blank statuses
must be reviewed by a Manager before the task is queued.

## Synchronisation with the original tabs

- Daily Task / Slot are the historical source; App_Tasks / App_Slots
  are the working application records.
- Migration (Task C) copies each qualifying Daily Task row once into
  App_Tasks, preserving the original task ID (T column), instructions,
  task owner (ASSIGN BY), website/department, priority, designer,
  comments and dates. No historical task is activated automatically.
- After migration, approved changes flow through the server functions
  (Tasks.gs / Slots.gs), which update App_Tasks / App_Slots and write
  an audit row. A controlled sync (Task C) mirrors approved changes
  back to Daily Task where the architect requires it; direct edits to
  App_Tasks never rewrite history rows.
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
