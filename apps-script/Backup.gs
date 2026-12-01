/**
 * Backup.gs — backup logging and export. Never deletes originals.
 *
 * A backup is a timestamped copy of the whole spreadsheet made with
 * DriveApp.makeCopy() by the administrator, plus a Backup_Log row
 * (time, actor, copy name, copy id, record counts). The original
 * spreadsheet is never deleted, replaced or overwritten by a backup
 * or a restore. Restore is a manual, admin-only, separately approved
 * operation — there is no automatic restore in this file.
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
