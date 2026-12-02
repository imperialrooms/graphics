/**
 * Backup.gs — backup logging and export. Never deletes originals.
 *
 * A backup is a timestamped copy of the whole spreadsheet made with
 * DriveApp.makeCopy() by the administrator, plus a Backup_Log row
 * (time, actor, copy name, copy id, record counts). The original
 * spreadsheet is never deleted, replaced or overwritten by a backup
 * or a restore. Restore is a manual, admin-only, separately approved
 * operation — there is no automatic restore in this file.
 *
 * Task H (part 2): runDailyBackup() / runWeeklyBackup() /
 * runMonthlyBackup() are the time-driven trigger entry points (see
 * docs/DEPLOYMENT.md §7 for the schedules). They never throw uncaught:
 * a failure is logged to Backup_Log, written to the audit log and
 * notified to every active Super Admin. enforceBackupRetention_()
 * trashes (never permanently deletes) expired scheduled copies, using
 * Backup_Log as the record and the Settings keys
 * DailyBackupRetentionDays / WeeklyBackupRetentionWeeks /
 * MonthlyBackupRetentionMonths. exportBackupData() is the admin-only
 * manual CSV export.
 */

function createBackup() {
  var user = requirePermission_('backup.export');
  return withSheetLock_(function () {
    var book = openBook_();
    var file = DriveApp.getFileById(book.getId());
    var stamp = Utilities.formatDate(new Date(), 'Asia/Karachi', 'yyyy-MM-dd_HHmm');
    var copyName = 'Graphics Automation — backup ' + stamp;
    var copy = file.makeCopy(copyName);
    var counts = countHistorical_();
    appendRow_(book, 'Backup_Log', [nowPk_(), user.email, copyName, copy.getId(),
      counts.total, 'Backup created. Verify the copy opens before relying on it.']);
    logAudit_('Backup created', copy.getId(), copyName);
    return { ok: true, name: copyName, fileId: copy.getId(), total: counts.total };
  });
}

/** Historical counts, same filter as the read-only viewer (A and B non-empty). */
function countHistorical_() {
  var book = openBook_();
  var sheet = getSheetOrThrow_(book, 'Daily Task');
  var values = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 11).getDisplayValues();
  var data = values.slice(1).filter(function (r) { return r[0].trim() && r[1].trim(); });
  var counts = { total: data.length, COMPLETE: 0, 'IN PROCESS': 0, SKIPPED: 0, Blank: 0 };
  data.forEach(function (r) {
    var s = r[7] || 'Blank';
    counts[s] = (counts[s] || 0) + 1;
  });
  return counts;
}

function listBackups() {
  requirePermission_('backup.export');
  var book = openBook_();
  return readTab_(book, 'Backup_Log').map(function (r) {
    return { time: r.Time, actor: r.Actor, name: r.BackupName, fileId: r.FileId, total: r.TotalRecords, note: r.Note };
  }).reverse();
}

/* ------------------------------------------------------------------ */
/* Task H (part 2) — automatic scheduled backups, retention, alerts.  */
/*                                                                     */
/* Trigger entry points: runDailyBackup(), runWeeklyBackup(),          */
/* runMonthlyBackup(). They run as the user who installed the trigger  */
/* (the authorised company account — see docs/DEPLOYMENT.md §7), so   */
/* they do NOT call requirePermission_(): a time-driven trigger has no  */
/* interactive user and its identity is the trigger owner. They do     */
/* call withSheetLock_() for every Sheet write, and they NEVER throw   */
/* uncaught: a failure is logged to Backup_Log, written to the audit   */
/* log, and notified to every active Super Admin, and a status object  */
/* is returned. A backup copy is a whole-spreadsheet copy made with    */
/* DriveApp.makeCopy() in the SAME Drive folder as the live            */
/* spreadsheet (that folder is the backup folder — see                */
/* docs/DEPLOYMENT.md §7). The original spreadsheet is never deleted, */
/* replaced or overwritten by any function in this file.               */
/*                                                                     */
/* Backup_Log rows written here carry the backup type in Note          */
/* ('daily | tasks=… slots=…'), because Backup_Log has no Type        */
/* column. Rows without a type (the Task C backup row and manual       */
/* createBackup() rows) are treated as 'manual' and are NEVER          */
/* auto-deleted by retention.                                          */
/* ------------------------------------------------------------------ */

/** Daily backup — run by a time-driven trigger (19:00 PKT, after office hours). */
function runDailyBackup() { return runBackup_('daily'); }

/** Weekly backup — run by a time-driven trigger (Saturday 19:30 PKT). */
function runWeeklyBackup() { return runBackup_('weekly'); }

/** Monthly backup — run by a time-driven trigger (1st of month, 20:00 PKT).
 *  Also writes App_Tasks + App_Slots as CSV files next to the copy. */
function runMonthlyBackup() { return runBackup_('monthly'); }

/** Shared core for the three scheduled backups. Never throws. */
function runBackup_(type) {
  var stamp = Utilities.formatDate(new Date(), 'Asia/Karachi', 'yyyy-MM-dd_HHmm');
  try {
    // Fail closed, like every other server function: under a time-driven
    // trigger Session.getActiveUser() is the trigger owner, so this
    // passes only when the trigger was installed under an account that
    // holds backup.export (the company admin account — see
    // docs/DEPLOYMENT.md §7). An interactive caller without the
    // permission, or a trigger installed under the wrong account, lands
    // in the failure path below (logged + Super Admins alerted) instead
    // of silently making a backup — or silently trashing old ones.
    requirePermission_('backup.export');
    var result = withSheetLock_(function () {
      var book = openBook_();
      var file = DriveApp.getFileById(book.getId());
      var copyName = 'Graphics Automation — backup ' + stamp + ' (' + type + ')';
      var copy = file.makeCopy(copyName);
      var counts = countHistorical_();
      var tasks = readTab_(book, 'App_Tasks').filter(function (r) { return r.Status !== 'Deleted'; });
      var slots = readTab_(book, 'App_Slots').filter(function (r) { return r.Status !== 'Deleted'; });
      var note = type + ' | tasks=' + tasks.length + ' slots=' + slots.length + ' historical=' + counts.total;
      appendRow_(book, 'Backup_Log', [nowPk_(), '(scheduled)', copyName, copy.getId(), counts.total, note]);
      if (type === 'monthly') {
        // Monthly export: App_Tasks + App_Slots as CSV files in the same
        // folder as the backup copy (the spreadsheet's parent folder).
        var folder = backupFolder_(book);
        var csvName = 'Graphics Automation — export ' + stamp;
        folder.createFile(csvName + ' — App_Tasks.csv', tasksCsv_(), MimeType.CSV);
        folder.createFile(csvName + ' — App_Slots.csv', slotsCsv_(), MimeType.CSV);
        appendRow_(book, 'Backup_Log', [nowPk_(), '(scheduled)', csvName + ' (CSV export)', copy.getId(),
          counts.total, type + ' | csv export written to the backup folder']);
      }
      logAudit_('Backup created (' + type + ')', copy.getId(), copyName);
      return { ok: true, type: type, name: copyName, fileId: copy.getId(), total: counts.total,
        tasks: tasks.length, slots: slots.length };
    });
    // Retention runs after a successful backup, inside its own lock, and
    // a retention failure must never turn a good backup into a failure.
    try { enforceBackupRetention_(); } catch (e) { logAudit_('Backup retention failed', '', String(e && e.message || e)); }
    return result;
  } catch (e) {
    var msg = String(e && e.message || e);
    // Failure path: log to Backup_Log AND the audit log AND alert every
    // active Super Admin in-app. Never rethrow from a trigger.
    try {
      withSheetLock_(function () {
        var book = openBook_();
        appendRow_(book, 'Backup_Log', [nowPk_(), '(scheduled)', 'FAILED ' + type + ' backup ' + stamp, '',
          0, type + ' | FAILED: ' + msg]);
      });
    } catch (e2) { /* Backup_Log itself unavailable — audit + alert still run. */ }
    try { logAudit_('Backup failed (' + type + ')', '', msg); } catch (e3) { /* never throw */ }
    try { notifySuperAdmins_('Backup failed (' + type + '): ' + msg, ''); } catch (e4) { /* never throw */ }
    return { ok: false, type: type, error: msg };
  }
}

/** In-app notification to every active Super Admin (failed-backup alert).
 * Uses notifyUser_() per admin so the notification rows are identical
 * to every other alert. Never throws. */
function notifySuperAdmins_(text, recordId) {
  try {
    readUsersTab_().forEach(function (u) {
      if (u.active && u.role === 'Super Admin') notifyUser_(u.email, text, recordId);
    });
  } catch (e) { /* Users tab unavailable — the Backup_Log + audit rows still record the failure. */ }
}

/** The Drive folder that holds the backup copies: the live spreadsheet's
 * parent folder (makeCopy puts the copy there). Falls back to the Drive
 * root when the spreadsheet has no parent folder. */
function backupFolder_(book) {
  try {
    var parents = DriveApp.getFileById(book.getId()).getParents();
    if (parents.hasNext()) return parents.next();
  } catch (e) { /* fall through to the root folder */ }
  return DriveApp.getRootFolder();
}

/* ------------------------- retention ------------------------- */

/** Delete (trash) backup copies older than the configured retention.
 * Reads Backup_Log as the record of what exists; only rows whose Note
 * starts with a scheduled type (daily/weekly/monthly) are candidates —
 * manual rows (Task C backup, createBackup()) are never auto-deleted.
 * Guarded, in order: the original spreadsheet's own ID is never
 * deleted; any ID listed in the Settings key ProtectedFileIds
 * (comma-separated, e.g. the Task C backup file) is never deleted;
 * only files listed in Backup_Log are touched. Trashed files are
 * recoverable from Drive trash for 30 days — this is a soft delete,
 * not a permanent erase. Retention (Settings tab, defaults in
 * brackets): DailyBackupRetentionDays (30), WeeklyBackupRetentionWeeks
 * (12), MonthlyBackupRetentionMonths (12). Runs inside withSheetLock_;
 * returns a summary and never throws for a single bad row. Permission-
 * gated (backup.export) so it cannot be run interactively by a
 * non-admin through google.script.run; runBackup_() calls it after its
 * own identical check. */
function enforceBackupRetention_() {
  requirePermission_('backup.export');
  return withSheetLock_(function () {
    var book = openBook_();
    var originalId = PropertiesService.getScriptProperties().getProperty('GRAPHICS_SHEET_ID') || '';
    var protectedIds = splitList_(getSettingValue_('ProtectedFileIds', ''));
    var isProtected = function (id) {
      return !id || id === originalId || protectedIds.indexOf(id) !== -1;
    };
    var rows = readTab_(book, 'Backup_Log');
    var now = new Date();
    var cutoff = {
      daily: daysAgo_(now, retentionDays_('DailyBackupRetentionDays', 30)),
      weekly: daysAgo_(now, retentionDays_('WeeklyBackupRetentionWeeks', 12) * 7),
      monthly: monthsAgo_(now, retentionDays_('MonthlyBackupRetentionMonths', 12))
    };
    var trashed = 0, kept = 0, skipped = 0;
    var sheet = getSheetOrThrow_(book, 'Backup_Log');
    rows.slice().reverse().forEach(function (r) {
      var type = backupTypeOf_(r.Note);
      if (!type) { kept++; return; } // manual row — never auto-deleted
      if (isProtected(r.FileId)) { kept++; return; }
      var when = parseBackupTime_(r.Time);
      if (!when || when >= cutoff[type]) { kept++; return; }
      try {
        DriveApp.getFileById(r.FileId).setTrashed(true);
        setCell_(sheet, r._row, 'Note', (r.Note || '') + ' | retention: trashed ' + todayPk_());
        trashed++;
      } catch (e) { skipped++; } // file already gone / no access — leave the row, keep going
    });
    logAudit_('Backup retention enforced', '', 'trashed=' + trashed + ' kept=' + kept + ' skipped=' + skipped);
    return { ok: true, trashed: trashed, kept: kept, skipped: skipped };
  });
}

/** Retention setting as a positive integer, with the default when the
 * Settings row is missing or unparseable. */
function retentionDays_(key, defaultValue) {
  var n = parseInt(getSettingValue_(key, String(defaultValue)), 10);
  return (isNaN(n) || n < 0) ? defaultValue : n;
}

function daysAgo_(now, days) { return new Date(now.getTime() - days * 24 * 60 * 60 * 1000); }
function monthsAgo_(now, months) {
  var d = new Date(now.getTime());
  d.setMonth(d.getMonth() - months);
  return d;
}

/** Backup type from a Backup_Log Note ('daily | …' → 'daily'); '' for
 * rows with no type (manual backups — never auto-deleted). */
function backupTypeOf_(note) {
  var m = String(note || '').match(/^(daily|weekly|monthly)\b/);
  return m ? m[1] : '';
}

/** Parse a Backup_Log Time value ('yyyy-MM-dd HH:mm:ss', Asia/Karachi).
 * The timestamp is stored as display text; parsing it as a local date
 * is exact enough for a retention cutoff measured in days. */
function parseBackupTime_(value) {
  var m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

/* ------------------------- admin export ------------------------- */

/** Admin export (backup.export): the current App_Tasks + App_Slots as
 * CSV text, for manual download in the browser. Deleted (soft-deleted)
 * records are excluded. No data leaves through any third party — the
 * CSV is returned to the signed-in admin's browser and downloaded
 * there as a file. Row counts are included so the admin can verify
 * the export against the app. */
function exportBackupData() {
  requirePermission_('backup.export');
  var book = openBook_();
  var tasks = readTab_(book, 'App_Tasks').filter(function (r) { return r.Status !== 'Deleted'; });
  var slots = readTab_(book, 'App_Slots').filter(function (r) { return r.Status !== 'Deleted'; });
  var stamp = Utilities.formatDate(new Date(), 'Asia/Karachi', 'yyyy-MM-dd_HHmm');
  logAudit_('Data exported', '', 'tasks=' + tasks.length + ' slots=' + slots.length);
  return { ok: true, stamp: stamp, tasks: tasks.length, slots: slots.length,
    tasksCsv: tasksCsv_(), slotsCsv: slotsCsv_() };
}

/** CSV for App_Tasks (all 23 exact Sheet headings, in Sheet order). */
function tasksCsv_() {
  var book = openBook_();
  var cols = appTaskColumns_();
  var rows = readTab_(book, 'App_Tasks').filter(function (r) { return r.Status !== 'Deleted'; });
  return rowsToCsv_(cols, rows);
}

/** CSV for App_Slots (all 14 exact Sheet headings, in Sheet order). */
function slotsCsv_() {
  var book = openBook_();
  var cols = ['SlotID', 'Title', 'Instructions', 'Owner', 'Website', 'Category', 'Date',
    'Priority', 'Designer', 'Status', 'TaskID', 'Version', 'UpdatedAt', 'UpdatedBy'];
  var rows = readTab_(book, 'App_Slots').filter(function (r) { return r.Status !== 'Deleted'; });
  return rowsToCsv_(cols, rows);
}

/** Rows (heading-keyed objects) to CSV text, with RFC 4180 quoting. */
function rowsToCsv_(cols, rows) {
  var lines = [cols.map(csvCell_).join(',')];
  rows.forEach(function (r) {
    lines.push(cols.map(function (c) { return csvCell_(r[c]); }).join(','));
  });
  return lines.join('\r\n');
}

function csvCell_(value) {
  var s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
