# Task H (part 2) — Automatic backups, retention, alerts, admin export — 2 Dec 2026 (local only, NOT pushed, NOT deployed)

Production code in `apps-script/` was changed in place. Nothing here was
pushed to GitHub, deployed to Apps Script, written to the Sheet, and no
trigger was created. Version 10 is still the live deployment; these
changes need a Version 11 deploy and a live test before they count as
working.

## 1. What already existed (reused, not re-implemented)

- Soft delete + Recycle Bin (part 1): deleteTask/deleteSlot snapshot
  the full record to Recycle_Bin, restore writes it back, purge is
  admin-only and not trigger-wired.
- Record-level history: logAudit_()/logActivity_() already wrote actor
  + Asia/Karachi time + action + record ID — BUT most audit details
  were empty or new-value-only ('Task updated' logged `''`,
  'Priority updated' logged only the new priority). See §5: the
  previous → updated values are now recorded.
- createBackup() / listBackups() already made a whole-spreadsheet copy
  with DriveApp.makeCopy() in the same Drive folder as the live sheet
  and logged it to Backup_Log (headings Time, Actor, BackupName,
  FileId, TotalRecords, Note). That behaviour is unchanged.
- Retention key pattern: getSettingValue_(key, default) in Settings.gs
  (already used for RecycleBinRetentionDays, default 90).

## 2. Scheduled backups — Backup.gs (306 lines)

Trigger entry points (no permission check would be wrong here — see
§4 for how the gap is closed):

- `runDailyBackup()` → `runBackup_('daily')` — daily 19:00 PKT.
- `runWeeklyBackup()` → `runBackup_('weekly')` — Saturday 19:30 PKT.
- `runMonthlyBackup()` → `runBackup_('monthly')` — 1st of month
  20:00 PKT, plus App_Tasks + App_Slots written as CSV files into the
  backup folder.

`runBackup_(type)` (shared core, never throws uncaught):

- Whole-spreadsheet copy via DriveApp.makeCopy(), named
  `Graphics Automation — backup <yyyy-MM-dd_HHmm> (<type>)`.
- Backup_Log row: `[nowPk_(), '(scheduled)', copyName, copyId, total,
  '<type> | tasks=N slots=N historical=N']`. The type lives in Note
  because Backup_Log has no Type column; rows without a type (Task C
  backup row, manual createBackup() rows) are treated as 'manual'.
- Monthly: two CSV files in the same folder as the copy
  (`folder.createFile(name, csv, MimeType.CSV)` on the spreadsheet's
  parent folder, via backupFolder_()).
- Audit row `Backup created (<type>)`, then retention runs; a
  retention failure is audit-logged but never turns a good backup
  into a failure.
- Failure path: FAILED row in Backup_Log (`FAILED <type> backup
  <stamp>`, error in Note), audit row `Backup failed (<type>)`, and
  an in-app notification to every active Super Admin via
  notifySuperAdmins_() (new helper: reads the Users tab, notifies
  each active Super Admin through notifyUser_()). Returns
  `{ok:false, type, error}` — a trigger failure never retries itself.

## 3. Retention — enforceBackupRetention_() (Backup.gs)

- Runs after every successful scheduled backup; also callable
  manually by an admin from the editor (permission-gated, §4).
- Candidates: only Backup_Log rows whose Note starts with
  daily/weekly/monthly. Manual rows are never auto-deleted.
- Cutoffs (Settings tab, all configurable via getSettingValue_):
  DailyBackupRetentionDays = 30, WeeklyBackupRetentionWeeks = 12
  (84 days), MonthlyBackupRetentionMonths = 12 (calendar months via
  Date.setMonth). Missing/unparseable keys fall back to the defaults.
- Guards, in order: the original spreadsheet ID (read at runtime
  from the GRAPHICS_SHEET_ID script property — never hardcoded) is
  never deleted; any ID in the Settings key ProtectedFileIds
  (comma-separated; the owner adds the Task C backup file ID there)
  is never deleted; only files listed in Backup_Log are touched.
- Expired copies are moved to Drive trash with
  `setTrashed(true)` — recoverable from trash for 30 days, never
  permanently erased — and the Backup_Log row is annotated
  (`retention: trashed <date>`), not removed. A file that is already
  gone or inaccessible is counted as skipped and the loop continues.
- Returns `{ok, trashed, kept, skipped}` and writes an audit row.

## 4. Admin-tab protection audit (code side)

Checked every server function that reads/writes an admin tab
(Users, Roles, Permissions, Settings, Backup_Log, Activity_Log):

- PASS already: listUsers/addUser/editUser/setUserActive/removeUser
  (user.manage / user.create / user.edit / user.disable /
  user.remove), listRoles/saveRole (permission.manage),
  saveSetting (settings.edit), getAuditLog (audit.view),
  listBackups/createBackup (backup.export), getRecycleBin/
  restoreRecord/purgeRecycleBin (trash.restore), markNotificationsRead
  (own rows only), getNotifications (own rows only).
- GAP FOUND AND FIXED: the new trigger functions are global, so a
  non-admin could have called runDailyBackup() / runWeeklyBackup() /
  runMonthlyBackup() / enforceBackupRetention_() interactively via
  google.script.run. `runBackup_()` and `enforceBackupRetention_()`
  now start with `requirePermission_('backup.export')`. Under a
  time-driven trigger Session.getActiveUser() is the trigger owner,
  so the check passes only when the trigger was installed under an
  account holding backup.export (the company admin account — see
  docs/DEPLOYMENT.md §7). A trigger installed under the wrong account
  fails closed and the failure is logged + Super Admins are alerted.
- BY DESIGN (not a gap): getSettings() is readable by any authorised
  user — the Settings tab holds operational config (retention days),
  not secrets; the Sheet ID lives in script properties, never in
  Settings. listDesigners() returns only email + name of active
  Designers, by design. logAudit_/logActivity_/logTime_ are internal
  append-only helpers.
- NOT done in code (owner action, see §7): Sheet-level protection
  of the admin tabs (protecting ranges / hiding tabs from editors in
  Drive). Server-side checks already stop the app from bypassing
  them, but a user with direct Sheet edit access can still edit the
  tabs by hand — that is a Drive sharing setting, not a code fix.

## 5. Record-level history — previous → updated values (Tasks.gs, Slots.gs)

The brief requires every change persisted with previous/updated
values, user and timestamp. Deletes already snapshot the full record
(part 1); edits did not. Fixed with a new helper:

- `changeDetail_([[field, old, new], …])` → `'Field: "old" -> "new"'`
  for each field that actually changed; unchanged fields omitted.
- updateTask: Title / Instructions / Category / ScheduledDate old →
  new (was `''`). assignDesigner: Designer old → new + Status
  change when a Ready to Start task is re-queued. updatePriority:
  Priority old → new (was new value only). startTask_: Status +
  ActualStart. pauseTask_: Status. resumeTask: Status.
  completeTask_: Status + CompletedAt. approveSlot (Slots.gs):
  Status Pending → Approved/Rejected (was `''`).
- Actor + Asia/Karachi time were already in every audit row
  (logAudit_ uses the server-verified email and nowPk_()).

## 6. Admin export — exportBackupData() + app UI

- Server: `exportBackupData()` (backup.export, Admin/Super Admin
  only) returns `{ok, stamp, tasks, slots, tasksCsv, slotsCsv}`.
  CSV is built by tasksCsv_()/slotsCsv_()/rowsToCsv_()/csvCell_()
  (RFC 4180 quoting) over the exact Sheet headings
  (App_Tasks 23 via appTaskColumns_(), App_Slots 14 inline).
  Soft-deleted rows are excluded. Audit-logged.
- Client (Scripts.html, Settings page, only when
  can('backup.export')): new "Backups" section with "Back up now"
  (createBackup), "Export data (CSV)" (exportBackupData → two Blob
  downloads in the browser, no third party), and the 10 most recent
  backups from listBackups(). No native confirm()/alert()/prompt()
  anywhere (the new buttons use call()/toast() only).

## 7. Docs

- docs/DEPLOYMENT.md §7 (new): backup folder (same Drive folder as
  the live spreadsheet — makeCopy puts the copy there; no separate
  folder to configure), trigger table (daily 19:00, weekly Saturday
  19:30, monthly 1st 20:00 PKT, Asia/Karachi, installed under the
  company account via Triggers → Add Trigger; note the one-hour
  window Google applies), retention table, failed-backup alerts, and
  a step-by-step recovery procedure (verify the backup copy, get
  approval, whole-spreadsheet restore by re-pointing
  GRAPHICS_SHEET_ID at a verified copy, or single-record restore via
  Recycle Bin / Activity_Log previous values, then re-backup).
- docs/DATABASE.md: Settings row lists all five retention keys;
  Backup_Log row documents the type-in-Note convention and the
  FAILED row format; new "Scheduled backups and retention (Task H,
  part 2)" section.

## 8. Owner actions still needed (after the Version 11 deploy)

1. Create the three triggers in the Apps Script editor under the
   company (Super Admin) account: runDailyBackup daily 19:00,
   runWeeklyBackup Saturday 19:30, runMonthlyBackup 1st of month
   20:00 (Asia/Karachi). No trigger is created by code.
2. Add the Task C backup file ID to the Settings key
   ProtectedFileIds (comma-separated) so retention can never trash
   it. The ID is in ~/workspace/graphics-task-c/
   inspection_summary.json (backup_id) — it is deliberately NOT
   hardcoded in code.
3. Sheet-level admin-tab protection in Drive (protect Users, Roles,
   Permissions, Settings, Backup_Log, Activity_Log ranges/tabs so
   non-admin editors cannot bypass the app by editing the Sheet
   directly). Server-side checks already enforce this inside the app.
4. Optionally add the five retention keys as Settings rows
   (DailyBackupRetentionDays=30, WeeklyBackupRetentionWeeks=12,
   MonthlyBackupRetentionMonths=12, RecycleBinRetentionDays=90,
   ProtectedFileIds=<Task C backup ID>); missing keys use the code
   defaults, so this is optional, not required.

## 9. Live-test checklist for Version 11

- [ ] Deploy Version 11 from the branch tip; verify Backup.gs,
      Tasks.gs, Slots.gs, Scripts.html line counts in the editor.
- [ ] Run runDailyBackup() once manually from the editor: Backup_Log
      gains a 'daily | …' row, a copy appears in the spreadsheet's
      Drive folder, counts match (tasks/slots/historical).
- [ ] Run runMonthlyBackup() once manually: copy + two CSV files in
      the backup folder; open the CSVs and check the 23 / 14 headings
      and row counts.
- [ ] Retention: with an old test backup row (or a temporarily
      lowered DailyBackupRetentionDays), run enforceBackupRetention_()
      and verify only the expired scheduled copy is trashed, the
      original and the Task C backup are untouched, and the Backup_Log
      row is annotated.
- [ ] Failed backup: run a backup with the trigger owner wrong (or
      simulate by revoking the permission) and verify a FAILED
      Backup_Log row + audit row + Super Admin notification appear.
- [ ] Admin export: Settings → Backups → Export data (CSV); verify
      both files download and match the live counts; verify a
      non-admin does not see the Backups section.
- [ ] Record history: edit a task's title/priority, assign a
      designer, start/pause/complete a task; verify Activity_Log
      Detail shows previous → updated values for each.
- [ ] Restore: create a temporary task, delete it (soft), restore
      from a backup copy's App_Tasks tab values if needed, and
      confirm the restored record matches the original values
      (compare all fields, not just the title).
- [ ] Confirm purgeRecycleBin() is on NO trigger yet (it is not
      wired to one in code).

## 10. Files changed

- apps-script/Backup.gs — 306 lines (was 48): runDailyBackup,
  runWeeklyBackup, runMonthlyBackup, runBackup_, notifySuperAdmins_,
  backupFolder_, enforceBackupRetention_, retentionDays_, daysAgo_,
  monthsAgo_, backupTypeOf_, parseBackupTime_, exportBackupData,
  tasksCsv_, slotsCsv_, rowsToCsv_, csvCell_.
- apps-script/Tasks.gs — 375 lines (was 350): changeDetail_()
  helper; previous → new audit detail in updateTask,
  assignDesigner, updatePriority, startTask_, pauseTask_,
  resumeTask, completeTask_.
- apps-script/Slots.gs — 85 lines: approveSlot audit detail now
  records Status Pending → Approved/Rejected.
- apps-script/Scripts.html — 467 lines (was 432): Backups section
  in Settings (admin only), doBackupNow(), doExportData(),
  downloadCsv().
- docs/DEPLOYMENT.md — 198 lines (was ~120): new §7 (triggers,
  folder, retention, alerts, recovery procedure).
- docs/DATABASE.md — 132 lines: Settings + Backup_Log rows,
  "Scheduled backups and retention" section.
- FIX_NOTES_H2.md — this file.

## Verification (local only)

- node --check on all 12 .gs files — all pass; Scripts.html script
  block extracted and checked — passes.
- Grep: no getDocumentLock() call anywhere (only explanatory
  comments in Database.gs, unchanged).
- Grep: no Sheet/deployment/script ID or email hardcoded in the
  changed code (the Task C backup ID is read from Settings at
  runtime via ProtectedFileIds; the original's ID from the script
  property). The ID appears only in this notes file and in
  inspection_summary.json, not in code or docs.
- Grep: no native confirm()/alert()/prompt() calls in Scripts.html
  (the three 'confirm(' hits are comments about the in-app dialog).
