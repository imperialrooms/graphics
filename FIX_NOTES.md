# Task F fixes — 1 Dec 2026 (local only, NOT pushed, NOT deployed)

Production code in `apps-script/` was fixed in place after Task F engine
tests failed at step 1 (all writes failed; reads worked). Two root causes
were verified live; a third was found by inspection. Nothing here was
pushed to GitHub, deployed to Apps Script, or written to the Sheet.

## 1. Lock fix (root cause 1 — verified live)

- `Database.gs` `withSheetLock_()` used `LockService.getDocumentLock()`.
  In a standalone (non-container-bound) Apps Script project that returns
  `null`, so every write failed with
  `TypeError: Cannot read properties of null (reading tryLock)` at
  `withSheetLock_ (Database:115)` — seen live for `createSlot`
  (18:28:34 PKT) and `markNotificationsRead`.
- **Fix:** `LockService.getScriptLock()` (Database.gs). That is the
  correct lock for a standalone web app and serialises writes across
  all users of the script. Comment updated to explain why.
- Verified: no file still *calls* `getDocumentLock()` — the only
  remaining mentions are comments in Database.gs explaining the fix.
  No `getUserLock` / `getActiveUserLock` use existed anywhere.

## 2. Sheet-heading alignment (root cause 2 — code inspection)

The Sheet (Task C migration, authoritative) uses different headings
from what the code expected, and `readTab_()` keys rows by the exact
heading string, so `r.TaskId` was `undefined` and `appendRow_` wrote
values into the wrong columns. **The code was changed to match the
Sheet; no Sheet heading was changed and no column was dropped.**

### App_Tasks — 23 columns (from `app_tasks_migration.csv` header)
`TaskID, Title, Instructions, Website, Category, SlotID, ScheduledDate,
Priority, Designer, Owner, Status, OriginalStatus, OpenDate, CloseDate,
DesignerComment, ActualStart, CompletedAt, ElapsedMinutes, Version,
SourceRow, CreatedAt, UpdatedAt, UpdatedBy`

Code name → Sheet heading (everywhere, in Tasks.gs, Slots.gs,
Queue.gs, Settings.gs):
- `TaskId` → `TaskID` (`findAppTask_`, `normaliseTask_`, `nextId_`,
  `reorderQueue`, `markUrgent`)
- `Date` (task date) → `ScheduledDate` (`normaliseTask_` now returns
  both `scheduledDate` and a `date` alias for the client/queue sort;
  `updateTask` writes `ScheduledDate`)
- `SlotId` → `SlotID` (`normaliseTask_`, `createTask`, `approveSlot`,
  duplicate-activation guard)
- Column order in row arrays fixed: Owner now sits **after** Designer
  (col 10), not before Website. `createTask` and the slot-approval task
  row now write **23 values** in exact Sheet order (verified by count).
- `createTask` fills: Title, Instructions, Owner (= caller email),
  Website, Category, ScheduledDate (= input date), Priority, Designer,
  Status `Queued`, Version 1, CreatedAt/UpdatedAt = now, UpdatedBy =
  caller. It leaves OriginalStatus / OpenDate / CloseDate /
  DesignerComment / SourceRow blank (`''`), SlotID `''`, ActualStart /
  CompletedAt `''`, ElapsedMinutes 0.
- `approveSlot`-created tasks: same layout, plus SlotID = slot id,
  ScheduledDate = slot Date, and the slot's `TaskID` cell is now also
  set to the new task id (slot→task link, both directions).
- `normaliseTask_` now carries **all 23 fields** (including
  OriginalStatus, OpenDate, CloseDate, DesignerComment, SourceRow,
  CreatedAt, queueOrder) so nothing is silently lost in transit.
- `appTaskColumns_()` now returns the exact 23 Sheet headings.
- `docs/DATABASE.md` was corrected to the same 23 headings (it had
  listed 17 columns with TaskId/Date/SlotId — that stale doc is part
  of how this bug happened).

### App_Slots — 14 columns
`SlotID, Title, Instructions, Owner, Website, Category, Date,
Priority, Designer, Status, TaskID, Version, UpdatedAt, UpdatedBy`
- `createSlot` row was already 14 values in the right order — kept.
- `SlotId` → `SlotID` in `approveSlot` lookup and duplicate guard;
  `docs/DATABASE.md` corrected (`SlotId/TaskId` → `SlotID/TaskID`).
- Note: App_Slots `Date` (not ScheduledDate) is correct and unchanged.

### Other tabs
- `Users` (11 cols, verified): Email, Name, Role, Active, Status,
  Websites, WebsitesView, WebsitesEdit, OverridesGranted,
  OverridesDenied, CreatedAt. **Fix:** `addUser` in Settings.gs wrote
  only 10 values (no CreatedAt) — now writes all 11. Auth/Database
  Users reads already matched.
- `Activity_Log` (verified): Time, Actor, Action, **RecordID**,
  Detail. **Fix:** `getAuditLog` read `r.RecordId` (undefined) — now
  `r.RecordID || r.RecordId`.
- `Settings` (verified): Key, Value, Notes. Code already matched.
- `Notifications`: headings per docs are Time, Recipient, Text,
  **TaskID**, Read. Reader is now tolerant (`r.TaskID || r.TaskId`,
  `r.Recipient || r.RecipientEmail`) so either spelling reads; the
  append order (Time, Recipient, Text, TaskID, Read) is unchanged.
- `Backup_Log`: Time, Actor, BackupName, FileId, TotalRecords, Note —
  code already matched; no change.
- `Time_Log`: append order (TaskID, Event, Actor, Time, Note) matches
  docs; no change. `Roles` / `Permissions` / `Websites` /
  `Categories` / `Holidays` / `Recycle_Bin` headings were **not**
  re-verified from the live Sheet in this fix (only from
  docs/DATABASE.md and the Task C retry report) — see §5.
- `Permissions.gs` `saveRole`: wrote the permissions string by column
  position (col 2). Now writes by heading `Permissions` via
  `setCell_`, which throws a clear `Column not found: Permissions`
  instead of writing into the wrong column if the Roles tab headings
  differ. (The Permissions *tab* itself — 75 rows of role×permission
  reference data — is not read by the code; `rolePermissions_` is
  hardcoded in Permissions.gs plus custom roles from the Roles tab.
  That is a design gap to review, not a heading bug.)

## 3. Client fixes (Scripts.html; Index.html needed no change)

- **Designer dropdown:** `designerSelect` (Index.html) had only
  `Unassigned`. It is now populated from the server by a new
  `listDesigners()` (Settings.gs) — active Designers only, from the
  Users tab; no designer email is ever invented. Added because
  `listUsers()` requires `user.manage`, which a Manager
  (`task.assign`) does not hold, so assigning was impossible from the
  UI without it. `listDesigners()` returns only email + name, and any
  authorised user may call it. If the call fails or no Designer
  exists, controls fall back to `Unassigned`.
- **Assign control:** All Tasks table now shows an Assign select
  (Designers + Unassigned) for `can('task.assign')`, calling
  `assignDesigner(taskId, designerEmail, version)` with save
  confirmation / failed-save warning via the existing `call()` /
  `toast()` helpers and a reload on success. Server change to match:
  `assignDesigner('')` now **clears** the assignment (it previously
  threw `Assignee must be an active Designer`); a non-empty assignee
  must be an active Designer in Users.
- **Priority control:** All Tasks table now shows a P1–P4 select for
  `can('task.priority')`, calling `updatePriority(taskId, priority,
  version)`. Assign/Priority selects are hidden on Completed tasks.
- **My Queue:** My Tasks has a new `My Queue` tab calling
  `getDesignerQueue(profile.email)`, shown in date → priority order,
  with up/down buttons for Managers (`can('task.assign')`) calling
  `reorderQueue`. (A queue view is for the signed-in designer's own
  queue; a Manager reordering *another* designer's queue is not in
  this view.)
- **Dashboard quirk:** `Current and upcoming work` filtered only the
  loaded page (25 rows, all Completed) and showed `No matching
  tasks`. It now calls `loadOpenTasks()`, which fetches open tasks
  from the server by status (`In Progress`, `Ready to Start`,
  `Queued`, `Paused`) via `getTasks`, sorts by date then priority,
  and shows the first 25. If there really are no open tasks it shows
  `No open tasks — see All Tasks for the full list.` with an
  All Tasks button. Navigating (`go()`) resets the cached list so it
  reloads. No new server function was needed.
- **Approvals view:** used `s.SlotId` (undefined) — now `s.SlotID`.
  Slot Calendar already used `s.Date`, which is the correct App_Slots
  heading; its layout is unchanged.

## 4. QueueOrder — fails closed, needs a Sheet column

`reorderQueue` wrote a `QueueOrder` column that the migrated 23-col
App_Tasks does **not** have, so it would have thrown
`Column not found: QueueOrder` live. It now checks for the heading
first and throws a clear error asking the administrator to add a
`QueueOrder` column (after UpdatedBy) — it does not silently drop the
reorder and does not rewrite dates/priorities. `queueComparator_`
sorts by QueueOrder first when present, then date → priority →
Paused-first → id. `normaliseTask_` carries `queueOrder` (0 when the
column is absent).

## 5. What still needs a Designer user account (not fixed here)

- `assignDesigner` requires the assignee to be an **active Designer
  in the Users tab**. Currently only the Super Admin exists there —
  **no designer email was invented**. Until a Designer user is created
  in Users (Task D, by the administrator), assign / start / complete
  cannot be fully tested end-to-end: the dropdown will show only
  `Unassigned`, and assigning will fail server-side with
  `Assignee must be an active Designer.`
- Historical Designer values in App_Tasks are **names** (Ahmad, Adil,
  Hasnain), not Users-tab emails, so historical rows show `Unassigned`
  in the Assign select and do not appear in any designer's email-keyed
  queue. Designer identity for historical rows (name → email mapping)
  needs an architect/administrator decision; it was not invented here.
- Queue date eligibility (`date <= today`) only works reliably for
  ISO dates (`yyyy-MM-dd`, as new tasks get from the date input).
  Historical ScheduledDate values are year-less text
  (`Thursday, Aug 27`), which string-compare as later than today, so
  historical Queued/Paused tasks are not auto-promoted — fail-closed,
  by design, until dates are normalised.
- Roles/Permissions/Websites/Categories/Holidays/Recycle_Bin/
  Time_Log headings were not re-read from the live Sheet in this fix;
  verify them live before relying on `saveRole` / `listRoles` /
  `logTime_` (they fail closed with `Column not found` / silent log
  skip if the headings differ).
- New task ids use the `T-` prefix (`nextId_` scans App_Tasks.TaskID;
  max historical is TK-1359, so the next new id is T-1360), while
  historical ids use `TK-`. That is the pre-existing design, kept
  as-is; confirm the architect is happy with two prefixes.

## Verification performed (local only)

- `node --check` on every `.gs` file (copied to `.js` first) — all 11
  pass; `Scripts.html` script block extracted and `node --check`ed —
  passes. Brace/paren balance 0 in all 11 `.gs` files.
- `grep`: no file *calls* `getDocumentLock()` (only comments
  explaining the fix); no `TaskId` / `SlotId` / `r.Date` remains as an
  App_Tasks/App_Slots field name, except the deliberate tolerant
  fallbacks in Notifications.gs (`r.TaskID || r.TaskId`), the
  `nextTaskId` client property name, the `reorderQueue` function name,
  and comments explaining the rename.
- Row-array counts: `createTask` App_Tasks row = **23 values**,
  `approveSlot` App_Tasks row = **23 values**, `createSlot`
  App_Slots row = **14 values** — all in exact Sheet order.
- **Not tested live:** no deployment, no Sheet writes were made in
  this fix. Live re-test of Task F (createSlot, assign, start/pause/
  resume/complete, urgent, queue, reorder) still needs: the fixed
  files deployed, a Designer user in the Users tab, and (for the
  QueueOrder test) a QueueOrder column added to App_Tasks.

## Files changed
- apps-script/Database.gs (140 lines) — script lock + heading notes
- apps-script/Tasks.gs (350 lines) — 23-col layout, normaliseTask_,
  createTask, updateTask, assignDesigner (unassign), nextId_
- apps-script/Slots.gs (85 lines) — SlotID/TaskID, 23-col approval row,
  slot TaskID link-back
- apps-script/Queue.gs (153 lines) — TaskID, QueueOrder fail-closed,
  comparator
- apps-script/Notifications.gs (62 lines) — tolerant TaskID/Recipient
  reads
- apps-script/AuditLog.gs (39 lines) — RecordID
- apps-script/Settings.gs (244 lines) — addUser CreatedAt,
  listDesigners()
- apps-script/Permissions.gs (103 lines) — saveRole by heading
- apps-script/Scripts.html (224 lines) — designers, Assign/Priority,
  My Queue, Dashboard open tasks, Approvals SlotID
- docs/DATABASE.md (85 lines) — App_Tasks/App_Slots/Users/
  Notifications/Activity_Log headings + script-lock note
- FIX_NOTES.md (this file)
- Unchanged: Code.gs, Auth.gs, Backup.gs, Index.html, Styles.html,
  appsscript.json, tests/, README.md, .gitignore
