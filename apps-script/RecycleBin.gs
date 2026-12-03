/**
 * RecycleBin.gs — soft delete + recycle bin + restore (Task H, part 1).
 *
 * Rules (Task H):
 * - NOTHING is ever hard-deleted from App_Tasks / App_Slots. Deleting a
 *   task or slot only sets its Status to 'Deleted' and copies the full
 *   record (all original values) into the Recycle_Bin tab, with
 *   DeletedAt / DeletedBy. The original row stays in place, so the
 *   record is recoverable and the audit trail is never broken.
 *   Workflow v2 (§17): deleting a task ALSO marks its Daily Task row
 *   ('[Deleted in app] ' prepended to DESIGNER COMMENT — STATUS and
 *   every other Daily column are left untouched, so the original
 *   status survives for restore). Deleting a slot also clears its
 *   grid cell (Slots.gs). No Daily Task row is ever removed.
 * - Recycle_Bin headings are the exact live Sheet headings (read
 *   2 Dec 2026): RecordID, Type, Title, DeletedBy, DeletedAt,
 *   OriginalData. OriginalData is the full record as JSON (all 23
 *   App_Tasks fields, or all 14 App_Slots fields) — never a summary.
 * - Every delete and restore is written to Activity_Log (logAudit_)
 *   AND Activity_Log via logActivity_(), with the previous status /
 *   previous values in the detail, the actor (server-verified email)
 *   and an Asia/Karachi timestamp. The task/slot owner is notified.
 * - Delete (task.delete / slot.delete) and restore (trash.restore) are
 *   Super Admin and Admin only — see Permissions.gs. Manager, Task
 *   Owner and Designer get 'Access denied'. Website scope is checked
 *   too: an admin may only delete/restore records on websites they
 *   may edit.
 * - Retention: Recycle_Bin entries older than RecycleBinRetentionDays
 *   (Settings tab, default 90) may be purged by purgeRecycleBin(), an
 *   admin-only function. It is NOT wired to any automatic trigger yet
 *   — triggers are a later Task H step. Purging removes only the
 *   Recycle_Bin copy; the soft-deleted row in App_Tasks / App_Slots
 *   is left untouched, so a purged record can still be restored by
 *   setting its Status back (admin, via restore from the snapshot in
 *   Activity_Log) — it is never silently lost.
 * - Restore removes the Recycle_Bin entry (its audit copy lives on in
 *   Activity_Log) and writes the snapshot values back into the
 *   original row, restoring its original Status. If the original row
 *   is somehow gone, the snapshot is appended back instead.
 * - Deleted records never appear in normal lists: getTasks,
 *   getDashboardStats, getReports, getSlots and getDesignerQueue all
 *   exclude Status 'Deleted' (see those files).
 */

/** Exact Recycle_Bin Sheet headings (live, 2 Dec 2026). */
function recycleBinColumns_() {
  return ['RecordID', 'Type', 'Title', 'DeletedBy', 'DeletedAt', 'OriginalData'];
}

/** Full record snapshot as JSON, without the internal _row marker. */
function snapshotRow_(rec) {
  var snap = {};
  Object.keys(rec).forEach(function (k) { if (k !== '_row') snap[k] = rec[k]; });
  return JSON.stringify(snap);
}

/** Soft-delete a task: Status -> 'Deleted', snapshot -> Recycle_Bin,
 * and the Daily Task row is marked: '[Deleted in app] ' is prepended
 * to its DESIGNER COMMENT (RecycleBin §17 — STATUS and every other
 * Daily column are left untouched, so the original status survives
 * for restore). The Daily mark never fails the delete: a missing
 * Daily row is recorded in the audit detail and the App delete
 * still stands. */
function deleteTask(taskId, expectedVersion) {
  var user = requirePermission_('task.delete');
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    if (!hasWebsiteAccess_(user, rec.website, 'task.delete')) throw new Error('Access denied.');
    if (rec.status === 'Deleted') throw new Error('Task is already deleted.');
    checkVersion_(rec, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Tasks');
    var previousStatus = rec.status;
    appendRow_(book, 'Recycle_Bin', [rec.id, 'Task', rec.title, user.email, nowPk_(), snapshotRow_(rec)]);
    setCell_(sheet, rec._row, 'Status', 'Deleted');
    bumpVersion_(sheet, rec._row, rec.version);
    var dailyMarked = false;
    try { dailyMarked = markDailyTaskDeleted_(book, rec); } catch (e) { dailyMarked = false; }
    logAudit_('Task deleted', rec.id, 'previous status=' + previousStatus + '; snapshot in Recycle_Bin' + (dailyMarked ? '; Daily Task row marked deleted' : '; no Daily Task row to mark'));
    logActivity_('Task deleted', rec.id, user.email);
    notifyUser_(rec.owner, 'Deleted: ' + rec.title, rec.id);
    selectNextTaskForDesigner_(rec.designer);
    return { ok: true, id: rec.id };
  });
}

/** Soft-delete a slot: Status -> 'Deleted', snapshot -> Recycle_Bin.
 * Workflow v2: a booked grid cell is also cleared (the cell is found
 * by date + category + site + title; a cell holding something else is
 * left alone). The grid clear is best effort — if it fails, the
 * soft delete still goes ahead and the audit row says so. */
function deleteSlot(slotId, expectedVersion) {
  var user = requirePermission_('slot.delete');
  return withSheetLock_(function () {
    var book = openBook_();
    var rows = readTab_(book, 'App_Slots');
    var rec = null;
    rows.forEach(function (r) { if (String(r.SlotID) === String(slotId)) rec = r; });
    if (!rec) throw new Error('Slot not found.');
    if (!hasWebsiteAccess_(user, rec.Website, 'slot.delete')) throw new Error('Access denied.');
    if (rec.Status === 'Deleted') throw new Error('Slot is already deleted.');
    checkVersion_({ version: rec.Version }, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Slots');
    var previousStatus = rec.Status;
    appendRow_(book, 'Recycle_Bin', [rec.SlotID, 'Slot', rec.Title, user.email, nowPk_(), snapshotRow_(rec)]);
    setCell_(sheet, rec._row, 'Status', 'Deleted');
    bumpVersion_(sheet, rec._row, rec.Version);
    var cellCleared = clearSlotGridCell_(book, rec);
    logAudit_('Slot deleted', rec.SlotID, 'previous status=' + previousStatus + '; snapshot in Recycle_Bin' + (cellCleared ? '; grid cell cleared' : '; no grid cell to clear'));
    logActivity_('Slot deleted', rec.SlotID, user.email);
    notifyUser_(rec.Owner, 'Deleted slot: ' + rec.Title, rec.SlotID);
    return { ok: true, id: rec.SlotID, cellCleared: cellCleared };
  });
}

/** Paginated Recycle_Bin list, newest first. Admin only. */
function getRecycleBin(page, pageSize) {
  requirePermission_('trash.restore');
  var book = openBook_();
  var rows = readTab_(book, 'Recycle_Bin');
  var size = Math.min(100, Math.max(1, Number(pageSize) || 25));
  var p = Math.max(1, Number(page) || 1);
  var start = (p - 1) * size;
  var reversed = rows.slice().reverse();
  return {
    page: p, pageSize: size, total: rows.length,
    rows: reversed.slice(start, start + size).map(function (r) {
      var data = null;
      try { data = JSON.parse(r.OriginalData || 'null'); } catch (e) { data = null; }
      return { recordId: r.RecordID, type: r.Type, title: r.Title,
        deletedBy: r.DeletedBy, deletedAt: r.DeletedAt, data: data, _row: r._row };
    })
  };
}

/** Restore a Recycle_Bin entry to its original tab. Admin only. */
function restoreRecord(recordId) {
  var user = requirePermission_('trash.restore');
  return withSheetLock_(function () {
    var book = openBook_();
    var binSheet = getSheetOrThrow_(book, 'Recycle_Bin');
    var rows = readTab_(book, 'Recycle_Bin');
    var bin = null;
    rows.forEach(function (r) { if (String(r.RecordID) === String(recordId)) bin = r; });
    if (!bin) throw new Error('Recycle Bin entry not found.');
    var snap = null;
    try { snap = JSON.parse(bin.OriginalData || 'null'); } catch (e) { snap = null; }
    if (!snap) throw new Error('Stored snapshot is unreadable; cannot restore.');
    var type = bin.Type;
    var gridNote = '';
    if (type === 'Task') {
      if (!hasWebsiteAccess_(user, snap.website, 'trash.restore')) throw new Error('Access denied.');
      restoreTaskRow_(book, snap);
    } else if (type === 'Slot') {
      if (!hasWebsiteAccess_(user, snap.Website, 'trash.restore')) throw new Error('Access denied.');
      // Record whether the grid cell was actually re-filled: a silent
      // no-op here was the Version 13 restore mystery (FIX_NOTES_WF2.md
      // §19) — the audit must say so instead of assuming it worked.
      var refilled = restoreSlotRow_(book, snap);
      gridNote = refilled ? '; grid cell re-filled' : '; grid cell NOT re-filled (occupied or not found)';
    } else {
      throw new Error('Unknown Recycle Bin type: ' + type);
    }
    // The bin entry is removed; its audit copy lives on in Activity_Log.
    binSheet.deleteRow(bin._row);
    logAudit_(type + ' restored', recordId, 'restored from Recycle_Bin; previous status=' + (snap.status || snap.Status || '') + gridNote);
    logActivity_(type + ' restored', recordId, user.email);
    notifyUser_(snap.owner || snap.Owner, 'Restored: ' + (snap.title || snap.Title), recordId);
    return { ok: true, type: type, id: recordId };
  });
}

function restoreTask(recordId) {
  var bin = getRecycleBinEntry_(recordId);
  if (bin && bin.type !== 'Task') throw new Error('This Recycle Bin entry is not a task.');
  return restoreRecord(recordId);
}

function restoreSlot(recordId) {
  var bin = getRecycleBinEntry_(recordId);
  if (bin && bin.type !== 'Slot') throw new Error('This Recycle Bin entry is not a slot.');
  return restoreRecord(recordId);
}

/** Read one Recycle_Bin entry (type check only; no lock needed). */
function getRecycleBinEntry_(recordId) {
  requirePermission_('trash.restore');
  var book = openBook_();
  var rows = readTab_(book, 'Recycle_Bin');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].RecordID) === String(recordId)) {
      return { recordId: rows[i].RecordID, type: rows[i].Type, title: rows[i].Title };
    }
  }
  return null;
}

/** Write a task snapshot back into App_Tasks (in place if the row still exists).
 * Workflow v2: the Daily Task row is re-synced from the restored record
 * and the '[Deleted in app] ' marker is stripped from its DESIGNER
 * COMMENT first (the re-sync alone would drop the prefix, since the
 * App record never held it — the explicit strip makes the restore
 * correct even if the sync path changes). A Daily sync failure is
 * audit-logged and alerted but does NOT fail the restore — the App
 * record is the authority and the row can be repaired with
 * repairDailySync(). */
function restoreTaskRow_(book, snap) {
  var sheet = getSheetOrThrow_(book, 'App_Tasks');
  var existing = findAppTask_(book, snap.id);
  if (existing && existing.status !== 'Deleted') {
    throw new Error('A live task with this ID already exists.');
  }
  if (existing) {
    var updates = {};
    appTaskColumns_().forEach(function (col) {
      var key = columnToSnapshotKey_(col);
      if (snap[key] !== undefined) updates[col] = snap[key];
    });
    updates['Status'] = snap.status; // original status, not 'Deleted'
    applyUpdates_(sheet, existing._row, updates, appTaskColumns_());
    bumpVersion_(sheet, existing._row, existing.version);
    try { unmarkDailyTaskDeleted_(book, { id: snap.id, sourceRow: snap.sourceRow }); } catch (e) { /* the re-sync below still removes the marker */ }
    try {
      var restored = findAppTask_(book, snap.id);
      if (restored) syncTaskToDaily_(book, restored);
    } catch (e) {
      logAudit_('Daily Task sync failed on restore', snap.id, e.message);
      try { notifySuperAdmins_('Daily Task sync failed on restore for ' + snap.id + ': ' + e.message, snap.id); } catch (ignored) { /* restore already succeeded */ }
    }
    return;
  }
  // Original row is gone (should not happen — deletes are soft only):
  // re-append the full snapshot in exact Sheet order.
  var row = appTaskColumns_().map(function (col) {
    var v = snap[columnToSnapshotKey_(col)];
    return v === undefined ? '' : v;
  });
  appendRow_(book, 'App_Tasks', row);
  try { unmarkDailyTaskDeleted_(book, { id: snap.id, sourceRow: snap.sourceRow }); } catch (e) { /* the re-sync below still removes the marker */ }
  try {
    var appended = findAppTask_(book, snap.id);
    if (appended) syncTaskToDaily_(book, appended);
  } catch (e) {
    logAudit_('Daily Task sync failed on restore', snap.id, e.message);
  }
}

/** Write a slot snapshot back into App_Slots (in place if the row still exists).
 * Workflow v2: a booked grid cell is re-filled with the slot title when
 * the cell is empty; a cell that now holds something else is left alone.
 * Returns whether the grid cell was re-filled, so the caller
 * (restoreRecord) can audit it instead of assuming it worked. */
function restoreSlotRow_(book, snap) {
  var sheet = getSheetOrThrow_(book, 'App_Slots');
  var rows = readTab_(book, 'App_Slots');
  var existing = null;
  rows.forEach(function (r) { if (String(r.SlotID) === String(snap.SlotID)) existing = r; });
  if (existing && existing.Status !== 'Deleted') {
    throw new Error('A live slot with this ID already exists.');
  }
  var cols = ['SlotID', 'Title', 'Instructions', 'Owner', 'Website', 'Category',
    'Date', 'Priority', 'Designer', 'Status', 'TaskID', 'Version', 'UpdatedAt', 'UpdatedBy'];
  if (existing) {
    var updates = {};
    cols.forEach(function (col) { if (snap[col] !== undefined) updates[col] = snap[col]; });
    updates['Status'] = snap.Status; // original status, not 'Deleted'
    applyUpdates_(sheet, existing._row, updates, cols);
    bumpVersion_(sheet, existing._row, existing.Version);
    return restoreSlotGridCell_(book, snap);
  }
  appendRow_(book, 'App_Slots', cols.map(function (col) {
    var v = snap[col];
    return v === undefined ? '' : v;
  }));
  return restoreSlotGridCell_(book, snap);
}

/** Map an App_Tasks Sheet heading to its normaliseTask_() snapshot key. */
function columnToSnapshotKey_(col) {
  var map = { 'TaskID': 'id', 'ScheduledDate': 'scheduledDate', 'SlotID': 'slotId' };
  if (map[col]) return map[col];
  return col.charAt(0).toLowerCase() + col.slice(1);
}

/**
 * Purge Recycle_Bin entries older than the retention period.
 * Admin only (trash.restore). Retention comes from the Settings tab key
 * RecycleBinRetentionDays (default 90 days). NOT wired to any automatic
 * trigger yet — triggers are a later Task H step; call it manually.
 * Only the Recycle_Bin copies are removed; the soft-deleted rows in
 * App_Tasks / App_Slots are left untouched.
 */
function purgeRecycleBin() {
  requirePermission_('trash.restore');
  var days = parseInt(getSettingValue_('RecycleBinRetentionDays', '90'), 10);
  if (isNaN(days) || days < 1) days = 90;
  return withSheetLock_(function () {
    var book = openBook_();
    var sheet = getSheetOrThrow_(book, 'Recycle_Bin');
    var rows = readTab_(book, 'Recycle_Bin');
    var cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    var removed = 0;
    // Delete from the bottom up so row numbers stay valid.
    rows.slice().reverse().forEach(function (r) {
      var when = new Date(String(r.DeletedAt || '').replace(' ', 'T') + '+05:00').getTime();
      if (!isNaN(when) && when < cutoff) { sheet.deleteRow(r._row); removed++; }
    });
    logAudit_('Recycle Bin purged', removed + ' entries', 'retention=' + days + ' days');
    return { ok: true, removed: removed, retentionDays: days };
  });
}
