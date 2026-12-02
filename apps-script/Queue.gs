/**
 * Queue.gs — designer queues, auto next-task selection, urgent interruption.
 *
 * Queue order: scheduled date first, then priority (P1 before P2 before
 * P3 before P4), then Paused before Queued (a paused task resumes first),
 * then task id. Only tasks dated on or before today are eligible.
 * A designer has at most one In Progress task and at most one
 * Ready to Start task at a time — duplicate activation is prevented by
 * checking both before promoting anything.
 *
 * Urgent interruption (task.urgent, authorised users only): the urgent
 * task is promoted to Ready to Start at P1, every In Progress / Ready
 * task for the same designer is paused (elapsed time is banked), and the
 * urgent task's owner and designer are notified. When the urgent task
 * completes, completeTask_() calls selectNextTaskForDesigner_(), which
 * promotes the earliest Paused task first — previously paused tasks
 * resume after urgent work, in queue order.
 */

var PRIORITY_ORDER = { 'P1': 1, 'P2': 2, 'P3': 3, 'P4': 4, 'P5': 5 };

function queueComparator_(a, b) {
  // A manager reorder (QueueOrder > 0, see reorderQueue) wins over
  // date/priority; tasks without an explicit order keep the default order.
  if ((a.queueOrder || 0) !== (b.queueOrder || 0)) return (a.queueOrder || 0) - (b.queueOrder || 0);
  var byDate = String(a.date || '').localeCompare(String(b.date || ''));
  if (byDate) return byDate;
  var byPriority = (PRIORITY_ORDER[a.priority] || 9) - (PRIORITY_ORDER[b.priority] || 9);
  if (byPriority) return byPriority;
  var byPaused = (b.status === 'Paused' ? 1 : 0) - (a.status === 'Paused' ? 1 : 0);
  if (byPaused) return byPaused;
  return String(a.id).localeCompare(String(b.id));
}

/** Designer-specific queue, ordered as above. Server-filtered by caller. */
function getDesignerQueue(designerEmail) {
  var user = requireAuthorisedUser_();
  var target = designerEmail || user.email;
  if (target !== user.email && !hasPermission_(user, 'task.view', null)) {
    throw new Error('Access denied.');
  }
  var book = openBook_();
  var rows = readTab_(book, 'App_Tasks');
  var queue = rows
    .map(function (r) { return normaliseTask_(r); })
    .filter(function (t) { return t.designer === target && t.status !== 'Completed' && t.status !== 'Skipped' && t.status !== 'Deleted'; })
    .sort(queueComparator_);
  return queue;
}

/**
 * Promote the next eligible task for a designer to Ready to Start.
 * Returns the promoted task or null. Safe to call after completion,
 * assignment or approval — it is a no-op when the designer already has
 * an In Progress or Ready to Start task, or no eligible task exists.
 * Must be called inside a withSheetLock_() block (callers do this).
 */
function selectNextTaskForDesigner_(designerEmail) {
  if (!designerEmail) return null;
  var book = openBook_();
  var rows = readTab_(book, 'App_Tasks');
  var tasks = rows.map(function (r) { return normaliseTask_(r); });
  var busy = tasks.some(function (t) {
    return t.designer === designerEmail &&
      (t.status === 'In Progress' || t.status === 'Ready to Start');
  });
  if (busy) return null;
  var today = todayPk_();
  var eligible = tasks
    .filter(function (t) {
      return t.designer === designerEmail && t.date <= today &&
        (t.status === 'Queued' || t.status === 'Paused');
    })
    .sort(queueComparator_);
  if (!eligible.length) return null;
  var next = eligible[0];
  var sheet = getSheetOrThrow_(book, 'App_Tasks');
  setCell_(sheet, next._row, 'Status', 'Ready to Start');
  bumpVersion_(sheet, next._row, next.version);
  // Workflow v2 (§17): the promotion is a status change in the app,
  // so it is mirrored to Daily Task — a Paused task's Daily STATUS
  // goes from 'IN PROCESS' to blank (a Queued task's stays blank, a
  // Daily no-op). Best effort: a mirror failure must not fail the
  // promotion — it is audit-logged and repairable with
  // repairDailySync().
  syncTaskBestEffort_(book, next, 'next-task promotion');
  logAudit_('Task ready', next.id, 'designer=' + designerEmail);
  return next;
}

/** Manager-authorised queue reordering: only a Manager/Admin may reorder. */
function reorderQueue(designerEmail, orderedTaskIds) {
  var user = requirePermission_('task.assign');
  if (!designerEmail || !orderedTaskIds || !orderedTaskIds.length) {
    throw new Error('Designer and an ordered task list are required.');
  }
  return withSheetLock_(function () {
    var book = openBook_();
    var sheet = getSheetOrThrow_(book, 'App_Tasks');
    var rows = readTab_(book, 'App_Tasks');
    // Reordering is recorded as an explicit queue position (QueueOrder),
    // not by rewriting dates or priorities. This preserves history.
    // QueueOrder is an explicit column in App_Tasks in the original design
    // (docs/DATABASE.md), but the migrated 23-col Sheet has no QueueOrder
    // column. Write it only when the column exists; otherwise fail closed
    // with a clear message instead of silently dropping the reorder or
    // rewriting dates/priorities. The administrator adds a QueueOrder
    // column (after UpdatedBy) to enable this.
    var headings = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
    if (headings.indexOf('QueueOrder') === -1) {
      throw new Error('QueueOrder column is not present in App_Tasks. Ask the administrator to add a QueueOrder column (after UpdatedBy) before reordering a queue.');
    }
    orderedTaskIds.forEach(function (id, index) {
      var rec = rows.filter(function (r) { return String(r.TaskID) === String(id); })[0];
      if (!rec) throw new Error('Task not found: ' + id);
      if (rec.Designer !== designerEmail) throw new Error('Task ' + id + ' is not in this designer queue.');
      setCell_(sheet, rec._row, 'QueueOrder', index + 1);
    });
    logAudit_('Queue reordered', designerEmail, orderedTaskIds.join(','));
    logActivity_('Queue reordered', designerEmail, user.email);
    return { ok: true };
  });
}

/** Authorised urgent task: pause the designer's current work, promote this one. */
function markUrgent(taskId, expectedVersion) {
  var user = requirePermission_('task.urgent');
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    if (!hasWebsiteAccess_(user, rec.website, 'task.urgent')) throw new Error('Access denied.');
    if (!rec.designer) throw new Error('Assign a designer before marking a task urgent.');
    if (['Queued', 'Paused', 'Ready to Start'].indexOf(rec.status) === -1) {
      throw new Error('Only a Queued, Paused or Ready task can be marked urgent.');
    }
    checkVersion_(rec, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Tasks');
    var rows = readTab_(book, 'App_Tasks');
    rows.forEach(function (r) {
      if (r.Designer === rec.designer && r.TaskID !== rec.id &&
          (r.Status === 'In Progress' || r.Status === 'Ready to Start')) {
        var other = normaliseTask_(r);
        stopElapsed_(sheet, other);
        setCell_(sheet, r._row, 'Status', 'Paused');
        bumpVersion_(sheet, r._row, other.version);
        // Workflow v2 (§17): a Ready to Start task paused here has its
        // Daily STATUS change from blank to 'IN PROCESS', so it is
        // mirrored. (In Progress -> Paused is a Daily no-op: both map
        // to 'IN PROCESS'.) Best effort — see syncTaskBestEffort_.
        syncTaskBestEffort_(book, other, 'paused for urgent task');
        logAudit_('Paused for urgent task', r.TaskID, 'urgent=' + rec.id);
        notifyUser_(r.Owner, 'Task paused: ' + r.Title, r.TaskID);
        notifyUser_(r.Designer, 'Task paused: ' + r.Title, r.TaskID);
      }
    });
    setCell_(sheet, rec._row, 'Priority', 'P1');
    setCell_(sheet, rec._row, 'Status', 'Ready to Start');
    bumpVersion_(sheet, rec._row, rec.version);
    // Workflow v2: the urgent task's Priority + Status change is mirrored
    // to Daily Task before any notification fires (a failed mirror rolls
    // the urgent task back). The tasks paused above are mirrored too
    // (best effort, inside the loop): a Ready to Start task paused
    // here has its Daily STATUS change from blank to 'IN PROCESS'.
    syncTaskOrRollback_(book, rec);
    logAudit_('Urgent override', rec.id, 'designer=' + rec.designer);
    notifyUser_(rec.owner, 'URGENT: ' + rec.title, rec.id);
    notifyUser_(rec.designer, 'URGENT: ' + rec.title, rec.id);
    return { ok: true, version: rec.version + 1 };
  });
}
