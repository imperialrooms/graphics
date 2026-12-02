# Task H (part 1) — Soft delete + Recycle Bin, notification display fix — 2 Dec 2026 (local only, NOT pushed, NOT deployed)

Production code in `apps-script/` was changed in place. Nothing here was
pushed to GitHub, deployed to Apps Script, or written to the Sheet.
Version 7 (commit ff709eca) is still the live deployment; these changes
need a Version 8 deploy and a live test before they count as working.

## 1. Why this was needed

Task F engine testing (2 Dec 2026) found Version 7 has NO delete /
recycle function anywhere — no Delete button in Index.html /
Scripts.html, no deleteTask / deleteSlot or move-to-Recycle-Bin
function in Tasks.gs, Slots.gs, Backup.gs or Code.gs (Backup.gs states
it "Never deletes originals"). Test records S-034, T-1360, T-1361 are
stuck in the live app until a delete function exists.

## 2. Soft delete + Recycle Bin — new file RecycleBin.gs (261 lines)

### Live headings used (read from the Sheet 2 Dec 2026, read-only)
Recycle_Bin: `RecordID, Type, Title, DeletedBy, DeletedAt, OriginalData`
— the old docs/DATABASE.md said `RecordId, …, Data`, which was wrong
on both names. docs/DATABASE.md is corrected, and a "Soft delete and
Recycle Bin" section was added. Settings tab live headings are
`Key, Value, Notes` (docs said Key, Value, UpdatedAt — also corrected;
saveSetting() appends the timestamp into Notes, pre-existing behaviour).

### New server functions (all in RecycleBin.gs, all under withSheetLock_ / getScriptLock)
- `deleteTask(taskId, expectedVersion)` — permission `task.delete`,
  website-scope checked. Sets App_Tasks Status to `'Deleted'`
  (row stays in place), appends the FULL record snapshot (all 23
  App_Tasks fields as JSON) to Recycle_Bin, logs to Activity_Log
  (logAudit_) AND Activity_Log (logActivity_) with previous status,
  notifies the task owner, and calls selectNextTaskForDesigner_() so
  the designer's next task can be promoted. Version-checked.
  Refuses an already-Deleted task.
- `deleteSlot(slotId, expectedVersion)` — same, permission
  `slot.delete`, 14 App_Slots fields snapshotted, owner notified.
- `restoreRecord(recordId)` — permission `trash.restore`. Reads the
  Recycle_Bin entry, parses OriginalData, writes the snapshot back
  into the original row IN PLACE with its ORIGINAL Status (via
  restoreTaskRow_ / restoreSlotRow_), removes the Recycle_Bin entry
  (its audit copy lives on in Activity_Log), logs the restore and
  notifies the owner. Throws instead of overwriting if a live record
  with the same ID already exists. If the original row is somehow
  gone, the snapshot is re-appended in exact Sheet order.
- `restoreTask(recordId)` / `restoreSlot(recordId)` — type-checked
  wrappers around restoreRecord().
- `getRecycleBin(page, pageSize)` — permission `trash.restore`,
  newest first, returns the parsed snapshot with each entry.
- `purgeRecycleBin()` — permission `trash.restore`. Removes only
  Recycle_Bin entries older than RecycleBinRetentionDays (Settings
  tab, default 90 — see below). NOT wired to any automatic trigger;
  triggers are a later Task H step. The soft-deleted rows in
  App_Tasks / App_Slots are left untouched by a purge.
- Helpers: `recycleBinColumns_()`, `snapshotRow_()` (JSON, `_row`
  stripped), `columnToSnapshotKey_()` (Sheet heading -> snapshot key:
  TaskID->id, ScheduledDate->scheduledDate, SlotID->slotId, otherwise
  first letter lowercased), `getRecycleBinEntry_()`.

### Permissions (Permissions.gs)
- `task.delete` and `slot.delete` added to the **Admin** role.
  Super Admin already has every permission.
- `trash.restore` REMOVED from the **Manager** role — restore is
  admin-only (DATABASE.md). Manager, Task Owner and Designer get
  'Access denied' on delete and restore. All other callers are
  rejected server-side; hiding the buttons in the UI is cosmetic only.

### Retention setting (Settings.gs)
- New helper `getSettingValue_(key, defaultValue)`; purge uses
  `RecycleBinRetentionDays` with default **90**. No such row exists in
  the live Settings tab yet (only SheetIDConfigured and SyncRule) —
  an admin must add it via saveSetting() or directly in the Sheet, or
  the 90-day default applies. Office hours 9:30–18:30 Mon–Sat and
  the "admin tabs protected from direct Sheet editing" rule are
  Sheet-permission / trigger matters, NOT code — not attempted here.

### Deleted records are hidden everywhere else
- getTasks, getDashboardStats, getReports (Settings.gs), getSlots
  (Slots.gs) and getDesignerQueue (Queue.gs) now exclude Status
  `'Deleted'`. Deleted records appear only in the Recycle Bin view.

### Client (Scripts.html, 242 lines)
- Delete button on task rows (can('task.delete')) and on slot rows in
  Approvals (can('slot.delete')); confirm() first, toast on success,
  failed-save warning on error, lists reloaded.
- New **Recycle Bin** nav section (only when can('trash.restore')),
  listing deleted records with a Restore button (confirm first),
  paginated, with a `binLoaded` flag so it cannot reload-loop.
- No change to Index.html / Styles.html; Slot Calendar untouched.

## 3. Notification display fix — root cause FOUND in the live Sheet

The test reported notification times showing as `'FALSE'` and the
centre showing stale 'No alerts yet' after approving a slot until
reload. Both causes were verified by a read-only read of the live
Notifications tab on 2 Dec 2026 10:03 PKT:

- Live Notifications headings are
  `NotificationID, RecipientEmail, Text, TaskID, Time, Read` — NOT
  `Time, Recipient, Text, TaskID, Read` as docs/DATABASE.md claimed.
  The old notifyUser_() appended `[time, email, text, id, 'false']`
  into that 6-column layout, so the string `'false'` landed in the
  **Time** column (Sheets stores it as boolean FALSE, displayed
  "FALSE") and Read stayed empty. Live proof: the two S-034 rows read
  `["2026-12-02 09:56:30", "imperialrooms2@gmail.com", "Slot approval
  requested: …", "S-034", "FALSE"]` — timestamp in NotificationID,
  FALSE in Time, Read missing.
- The stale centre: approve() and the create form's success handler
  reloaded tasks/slots/stats but never notifications, and the 60 s
  auto-refresh also skipped notifications.

Fixes (Notifications.gs, 82 lines):
- notifyUser_() now appends in exact live order:
  `['N-' + Utilities.getUuid(), email, text, recordId, nowPk_(), 'false']`.
- getNotifications() filters on RecipientEmail (Recipient kept as
  fallback) and repairs pre-fix rows: if Time is empty or boolean
  FALSE/TRUE, it shows NotificationID (which holds the real timestamp
  for those rows) — so the two existing S-034 alerts will display
  their real times after deploy, with no Sheet edit.
- markNotificationsRead() now matches RecipientEmail first.
- docs/DATABASE.md Notifications row corrected to the live headings.

Fixes (Scripts.html):
- approve(), the create-slot/create-task form submit, and the 60 s
  auto-refresh now all call loadNotifications() alongside
  loadTasks()/loadSlots()/loadStats().
- doComplete() already reloaded notifications; doDeleteTask() /
  doDeleteSlot() also do.

## 4. listDesigners anomaly — investigated, no code cause found

Version 7 test: one listDesigners() call ran 128 s, another completed
in 2 s. Inspection of Settings.gs listDesigners():
- It calls requireAuthorisedUser_() then readUsersTab_(), which does
  ONE read of the Users tab (currently 1 row: the Super Admin) and a
  filter + map. No lock, no loop over a large tab, no second read, no
  recursion. Nothing in the function can hang for 128 s on its own.
- The 2 s run proves the function itself is fast when the platform
  responds. The 128 s run is consistent with an Apps Script platform
  cold start / infrastructure delay (the same run also had the 60 s
  auto-refresh firing overlapping getTasks/getDashboardStats calls),
  not with a code defect.
- Status: UNRESOLVED as a code issue — no change made. If it recurs
  after deploy, capture the Executions log entry (function, start
  time, duration) and check whether it coincides with a cold start or
  with concurrent refresh calls; consider staggering the auto-refresh
  (notifications were just added to it — watch for the same symptom).

## 5. Verification (local only)
- `node --check` on all 12 `.gs` files (copied to `.js`) — all pass;
  Scripts.html `<script>` block extracted and checked — passes.
- Grep: no `getDocumentLock` call anywhere (only comments in
  Database.gs explaining the 1 Dec 2026 fix).
- Grep: `deleteRow` appears ONLY in RecycleBin.gs, and only on the
  Recycle_Bin sheet (bin-entry removal on restore; expired-copy
  removal in purgeRecycleBin). No deleteRow / clear in Tasks.gs,
  Slots.gs, Backup.gs or Code.gs — soft delete only.
- Secret scan: no Sheet ID, deployment ID, script ID, email or token
  in the new/changed files.
- Live headings verified by read-only Sheets reads 2 Dec 2026:
  Notifications, Recycle_Bin, Settings, App_Tasks (23 cols),
  App_Slots (14 cols), Activity_Log, Users — all match the code as
  fixed. (Recycle_Bin and Settings rows were read at 10:03 PKT.)

## 6. Files changed
- apps-script/RecycleBin.gs (261 lines, NEW)
- apps-script/Notifications.gs (82 lines)
- apps-script/Permissions.gs (103 lines)
- apps-script/Settings.gs (261 lines)
- apps-script/Slots.gs (85 lines)
- apps-script/Queue.gs (153 lines)
- apps-script/Scripts.html (242 lines)
- docs/DATABASE.md (Notifications + Recycle_Bin + Settings headings corrected, Soft delete section added)
- docs/DEPLOYMENT.md + README.md (RecycleBin.gs added to the project file list)
- FIX_NOTES_H.md (this file)
- Unchanged: Code.gs, Auth.gs, Database.gs, Tasks.gs, Backup.gs, AuditLog.gs, Index.html, Styles.html, appsscript.json, tests/

## 7. Still needs a live test (after deploy as Version 8)
- Deploy all files from the branch tip (RecycleBin.gs is NEW — the
  editor copy must include it, and the Version 5 lesson applies:
  verify line counts and key function names in the editor before
  redeploying).
- Create a clearly labelled temporary task AND slot, delete both via
  the app (Delete buttons), verify: Status 'Deleted' in App_Tasks /
  App_Slots, snapshot rows in Recycle_Bin with full original values,
  Activity_Log rows with previous status, owner notified, records
  gone from All Tasks / Approvals / Dashboard counts.
- Restore both from the Recycle Bin view, verify original values and
  status are back and the bin entries are gone.
- Verify the notification centre shows real Asia/Karachi timestamps
  (including the two old S-034 alerts), and that approving a slot
  updates the centre without a manual reload.
- Verify a Manager / Designer account gets 'Access denied' on delete
  and cannot see the Recycle Bin nav (needs a second Gmail account —
  same blocker as Task F steps 4–8).
- Add the Settings row RecycleBinRetentionDays = 90 (or accept the
  90-day default), and confirm purgeRecycleBin() is NOT on any
  trigger yet.
- The stuck Version 7 test records (S-034, T-1360, T-1361) can then
  be deleted through the app and restored if needed — do NOT delete
  them by hand in the Sheet.

## 8. Native confirm() replaced with an in-app dialog — 2 Dec 2026 (local only, NOT pushed, NOT deployed)

### Why (live failure, Version 8)
The live delete/restore test failed in the cloud browser, not on the
server: clicking Delete calls `doDeleteTask()`, which used native
`confirm("Delete this task? It will move to the Recycle Bin…")`, but
NO confirmation dialog ever appeared (6+ attempts, reload, pixel
click, Enter) — no toast, no error, and the Executions log shows
`deleteTask` was never called. The same applied to every other native
`confirm()` in the app. It is unknown whether the cloud browser
auto-dismisses native dialogs or the Apps Script HTML Service iframe
sandbox blocks `confirm()`; either way native `confirm()` is
unreliable here and is now gone from the client.

### What was replaced (Scripts.html only; no .gs file touched)
A second `<dialog id="confirmDialog">` was added in Index.html, next
to the existing form modal (`#modal`), using the same generic `dialog`
styling and the same button classes (`.primary` Confirm, plain Cancel).
New helpers in Scripts.html (lines ~54–69):
- `askConfirm(message, onYes)` — sets `#confirmText`, stores the
  action in `confirmAction`, calls `showModal()`.
- `confirmYes()` — clears the stored action, closes the dialog, runs it.
- `confirmNo()` — clears the action, closes the dialog, does nothing.
- A `cancel` listener clears `confirmAction` when the dialog is
  dismissed with Escape, so a later Confirm can never run a stale
  action (askConfirm() overwrites it first in any case).
- The 60-second auto-refresh now also skips while `#confirmDialog` is
  open, so a re-render cannot happen under an open confirmation.
- The pending action is captured in a closure at click time (id /
  version bound in), never read back from a re-rendered row.
- The create-form modal (`#modal`, `openForm`, form submit) is
  untouched.

Every former `confirm()` site now routes through the dialog, with the
same message text, same server function and arguments, same toast on
success, same failed-save warning (via `call()`), and same reloads:
- `doUrgent(id, v)` → askConfirm('Mark this task urgent? The
  designer's current task will be paused.', …) → `markUrgent`
- `doDeleteTask(id, v)` → askConfirm('Delete this task? It will move
  to the Recycle Bin and can be restored by an administrator.', …)
  → `deleteTask`, then loadTasks / loadStats / loadNotifications
- `doDeleteSlot(id, v)` → askConfirm('Delete this slot? It will move
  to the Recycle Bin and can be restored by an administrator.', …)
  → `deleteSlot`, then loadSlots / loadTasks / loadStats /
  loadNotifications
- `doRestore(recordId)` → askConfirm('Restore this record to its
  original list with its original values?', …) → `restoreRecord`,
  then loadRecycleBin / loadTasks / loadSlots / loadStats
- `setActive(email, false)` → askConfirm('Disable this account? The
  user will be rejected on their next request.', …) →
  `setUserActive(email, false)`; enabling an account (`active=true`)
  never asked for confirmation and still does not.

### Verification (local only)
- `node --check` on the extracted Scripts.html script block — passes.
- Grep: no `confirm()` / `alert()` / `prompt()` CALLS remain in
  Scripts.html or Index.html (the word "confirm" survives only in
  comments and in the new `askConfirm`/`confirmYes`/`confirmNo`/
  `confirmDialog` identifiers).
- The dialog markup sits in the DOM before the Scripts include, so
  the top-level `cancel` listener binds after the element exists;
  `confirmYes`/`confirmNo` are top-level function declarations, so
  the inline `onclick` handlers in Index.html can reach them.

### Still needs a live test (Version 9 deploy from the branch tip)
- Deploy Scripts.html + Index.html (only these two files changed in
  this fix) and verify the editor line counts before redeploying.
- Delete a clearly labelled temporary task via the app: the in-app
  dialog must appear, Cancel must do nothing, Confirm must call
  `deleteTask` (visible in Executions), move the record to the
  Recycle Bin, and show the toast. Then restore it from the Recycle
  Bin the same way.
- Repeat for a slot (Delete) and for Urgent and for Disable user
  (the latter needs a second account to test safely — do not disable
  the only Super Admin).
- After the dialog test passes, the stuck test records can be
  soft-deleted through the app: S-034, T-1360, T-1361 (Version 7)
  plus T-1362, S-1361, T-1363 (Version 8 test) — All Tasks was 1348
  at last count vs the 1344 baseline.
