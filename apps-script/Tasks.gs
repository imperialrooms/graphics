/**
 * Tasks.gs — create / update / start / pause / resume / complete (Task F, Workflow v2).
 *
 * WORKFLOW v2 (2 Dec 2026 — the user's real Slot / Daily Task flow):
 * - A member adds a task with dropdowns: Assign By (own name), Department
 *   (site), Priority, Designer. Selecting a designer STARTS the task
 *   immediately: Status 'In Progress', Open Date auto-set (Sheet text
 *   format 'Weekday, Mon D'), ActualStart recorded. No separate manager
 *   approval gate on tasks — slot planning (Super Admin creates the
 *   month grid) is the control point. This is a deliberate deviation
 *   from the original Task F brief (manager approval on tasks); see
 *   FIX_NOTES_WF2.md.
 * - Creating WITHOUT a designer leaves the task 'Queued' with no Open Date.
 * - Completing sets Status 'Completed', Close Date + CompletedAt = now.
 * - Re-assigning a designer on an In Progress task keeps the original
 *   Open Date (never overwritten). Pause and resume keep it too.
 * - One In Progress task per designer: assigning/starting when the
 *   designer already has another In Progress task fails closed.
 *
 * DUAL-WRITE (the user's 'backup' = live Sheet sync): every app task
 * create/update ALSO writes the original Daily Task tab in its exact
 * 11 columns (T, TASK, INSTRUCTION, ASSIGN BY, DEPARTMENT, PRIORITY,
 * DESIGNER, STATUS, OPEN DATE, CLOSE DATE, DESIGNER COMMENT), so the
 * Sheet stays usable if the app goes off. New tasks take the NEXT TK
 * number in the Daily Task sequence (read at runtime, never hardcoded)
 * and App_Tasks.TaskID uses the SAME number — no more T- prefix for
 * new tasks. App_Tasks.SourceRow records the Daily Task row number;
 * updates write ONLY that row. Soft delete MARKS the Daily Task row:
 * '[Deleted in app] ' is prepended to DESIGNER COMMENT (STATUS and
 * every other column are left untouched, so the original status
 * survives for restore); restore strips the prefix and re-syncs the
 * row (RecycleBin.gs). The Daily row itself is never removed —
 * deleting a row would shift every row below it and break SourceRow
 * pinning for all of them. 'DELETED' is never written to STATUS (the
 * Daily Task validation list is IN PROCESS/SKIPPED/PENDING/COMPLETE
 * only — see FIX_NOTES_WF2.md §17).
 * Status map App_Tasks -> Daily Task: In Progress -> 'IN PROCESS',
 * Completed -> 'COMPLETE', Queued -> '' (blank), Ready to Start -> ''
 * (blank, not started yet), Paused -> 'IN PROCESS', Skipped -> 'SKIPPED'.
 * Designer / Assign By are written as NAMES (Users.Name), never emails.
 * Department is written as the name; App_Tasks.Website holds the code
 * (Inspire has no code — stored as 'Inspire', see Database.gs).
 *
 * Failure behaviour: App_Tasks is written FIRST, Daily Task second.
 * On create, a Daily failure deletes the just-appended App_Tasks row
 * (rollback) and throws. On update, a Daily failure restores the
 * App_Tasks row from the pre-change snapshot (best effort), writes a
 * FAILED audit row, notifies Super Admins, and throws. Nothing here
 * trusts a client-supplied email or status.
 *
 * Every write is locked (LockService) and version-checked: the caller
 * passes the version it read; a mismatch throws and the UI must reload.
 */

var TASK_STATUSES = ['Queued', 'Ready to Start', 'In Progress', 'Paused', 'Completed', 'Skipped'];
var TASK_PRIORITIES = ['P1', 'P2', 'P3', 'P4', 'P5'];

/**
 * Shared task creation used by createTask() and by approveSlot()
 * (Slots.gs). f: {title, instructions, website, department, category,
 * slotId, date, priority, designerEmail, ownerEmail, assignByName,
 * designerComment}. App_Tasks row first, Daily Task row second; a Daily
 * failure deletes the App row and throws (see file header). Returns
 * {ok, id, dailyRow, status}.
 */
function createAppTaskRecord_(book, f, user) {
  var id = nextDailyTaskId_(book);
  var started = !!f.designerEmail;
  var openText = started ? todayTextPk_() : '';
  var now = nowPk_();
  // Row order is the exact 23-col App_Tasks Sheet layout (Task C).
  var row = [id, f.title, f.instructions || '', f.website, f.category || '',
    f.slotId || '', f.date || todayPk_(), f.priority || 'P3',
    f.designerEmail || '', f.ownerEmail,
    started ? 'In Progress' : 'Queued', '', openText, '',
    f.designerComment || '', started ? now : '', '', 0, 1, '', now, now, user.email];
  var appRow = appendRow_(book, 'App_Tasks', row);
  var dailyRow;
  try {
    dailyRow = appendDailyTaskRow_(book, {
      id: id, title: f.title, instructions: f.instructions || '',
      assignBy: f.assignByName, department: f.department,
      priority: f.priority || 'P3',
      designerName: f.designerEmail ? userNameByEmail_(book, f.designerEmail) : '',
      status: started ? 'IN PROCESS' : '', openDate: openText, closeDate: '',
      designerComment: f.designerComment || ''
    });
  } catch (e) {
    getSheetOrThrow_(book, 'App_Tasks').deleteRow(appRow);
    logAudit_('Task create rolled back', id, 'Daily Task write failed: ' + e.message);
    throw new Error('Task could not be saved to the Daily Task sheet: ' + e.message);
  }
  setCell_(getSheetOrThrow_(book, 'App_Tasks'), appRow, 'SourceRow', dailyRow);
  if (started) logTime_('start', id, user.email);
  logAudit_('Task created', id, 'website=' + f.website + '; daily row=' + dailyRow);
  logActivity_('Task created', id, user.email);
  // Created WITH a designer = started immediately (§18): the owner is
  // told the designer has started their work. The record is fully
  // persisted by now (App row + Daily row + SourceRow), so the
  // notification fires only on a real, saved start. The designer gets
  // their own 'New task' notice from createTask() (not from here —
  // approveSlot() also creates through this function and must not
  // double-notify the designer).
  if (started) notifyTaskStarted_(book, { id: id, title: f.title, owner: f.ownerEmail, designer: f.designerEmail });
  return { ok: true, id: id, dailyRow: dailyRow, status: started ? 'In Progress' : 'Queued' };
}

function createTask(input) {
  if (!input || !input.title || !input.department) throw new Error('Title and department are required.');
  var dept = String(input.department).trim();
  var website = codeForDepartment_(dept);
  if (website === undefined) throw new Error('Unknown department.');
  if (input.priority && TASK_PRIORITIES.indexOf(input.priority) === -1) throw new Error('Unknown priority.');
  // Website scope is checked with the derived code (Inspire has no code
  // and is stored as 'Inspire', so it is scoped like any other value).
  var user = requirePermission_('task.create', website);
  // Assign By is a NAME from the form dropdown (the Daily Task V
  // SALE PERSON list, Settings.gs listSalePersons); the chosen name
  // is written to Daily Task unchanged. It resolves to an owner email
  // only when it matches a Users member — a sale person who has no
  // Users account (e.g. 'Maham Khalid') keeps the caller as owner.
  var ownerEmail = user.email, assignByName = user.name || user.email;
  if (input.assignBy) {
    assignByName = String(input.assignBy).trim();
    var member = findUserByName_(assignByName);
    if (member) { ownerEmail = member.email; assignByName = member.name; }
  }
  var designerEmail = '';
  if (input.designer) {
    var designer = getCallerRecordByEmail_(input.designer);
    if (!designer || designer.role !== 'Designer' || !designer.active) {
      throw new Error('Designer must be an active Designer.');
    }
    designerEmail = designer.email;
  }
  return withSheetLock_(function () {
    var book = openBook_();
    // Optional slot link: the slot must be a Booked slot with no live
    // task yet; it is linked to the new task below.
    var slotId = '';
    if (input.slotId) {
      var slot = findAppSlot_(book, input.slotId);
      if (!slot) throw new Error('Slot not found.');
      if (slot.Status !== 'Booked') throw new Error('Only a Booked slot can be linked to a task.');
      var linked = readTab_(book, 'App_Tasks').filter(function (t) {
        return String(t.SlotID || '') === String(input.slotId) && String(t.Status || '') !== 'Deleted';
      });
      if (linked.length) throw new Error('That slot already has a task.');
      slotId = input.slotId;
    }
    if (designerEmail && designerHasInProgress_(book, designerEmail, null)) {
      throw new Error('Designer already has a task In Progress.');
    }
    var created = createAppTaskRecord_(book, {
      title: input.title, instructions: input.instructions, website: website,
      department: dept, category: input.category || '', slotId: slotId,
      date: input.date, priority: input.priority, designerEmail: designerEmail,
      ownerEmail: ownerEmail, assignByName: assignByName,
      designerComment: input.designerComment || ''
    }, user);
    if (slotId) {
      var slotSheet = getSheetOrThrow_(book, 'App_Slots');
      setCell_(slotSheet, slot._row, 'TaskID', created.id);
    }
    if (designerEmail) notifyUser_(designerEmail, 'New task: ' + input.title, created.id);
    return created;
  });
}

function updateTask(id, patch, expectedVersion) {
  if (!id) throw new Error('Task id is required.');
  var user = requireAuthorisedUser_();
  if (patch.department !== undefined && codeForDepartment_(patch.department) === undefined) {
    throw new Error('Unknown department.');
  }
  if (patch.priority !== undefined && TASK_PRIORITIES.indexOf(patch.priority) === -1) {
    throw new Error('Unknown priority.');
  }
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, id);
    if (!rec) throw new Error('Task not found.');
    var canAll = hasPermission_(user, 'task.edit.all', rec.website);
    var canOwn = hasPermission_(user, 'task.edit.own', rec.website) && rec.owner === user.email;
    if (!canAll && !canOwn) throw new Error('Access denied.');
    if (['In Progress', 'Completed'].indexOf(rec.status) !== -1) {
      throw new Error('A task that is In Progress or Completed cannot be edited here.');
    }
    checkVersion_(rec, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Tasks');
    var updates = { Title: patch.title, Instructions: patch.instructions,
      Category: patch.category, ScheduledDate: patch.date,
      DesignerComment: patch.designerComment };
    if (patch.department !== undefined) updates['Website'] = codeForDepartment_(patch.department);
    if (patch.priority !== undefined) updates['Priority'] = patch.priority;
    applyUpdates_(sheet, rec._row, updates, appTaskColumns_());
    bumpVersion_(sheet, rec._row, rec.version);
    syncTaskOrRollback_(book, rec);
    // Record-level history (Task H): previous -> updated values in the
    // audit detail, so a bad edit can be reversed from Activity_Log.
    // Only fields actually being changed are listed (an untouched
    // field must not log a false 'old -> ""' change).
    var changes = [
      ['Title', rec.title, patch.title],
      ['Instructions', rec.instructions, patch.instructions],
      ['Category', rec.category, patch.category],
      ['ScheduledDate', rec.scheduledDate, patch.date],
      ['DesignerComment', rec.designerComment, patch.designerComment]
    ];
    if (patch.department !== undefined) changes.push(['Website', rec.website, updates['Website']]);
    if (patch.priority !== undefined) changes.push(['Priority', rec.priority, patch.priority]);
    logAudit_('Task updated', id, changeDetail_(changes));
    return { ok: true, version: rec.version + 1 };
  });
}

/**
 * Workflow v2: assigning a designer STARTS the task (no approval gate).
 * Queued / Ready to Start + designer -> 'In Progress', Open Date and
 * ActualStart set now (only when blank — a re-assign keeps the original
 * Open Date). An In Progress task keeps its status and dates and only
 * changes designer. A Paused task keeps Paused. Finished tasks refuse.
 */
function assignDesigner(taskId, designerEmail, expectedVersion) {
  var user = requirePermission_('task.assign');
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    if (!hasWebsiteAccess_(user, rec.website, 'task.assign')) throw new Error('Access denied.');
    if (['Completed', 'Skipped', 'Deleted'].indexOf(rec.status) !== -1) {
      throw new Error('A finished task cannot be reassigned.');
    }
    var designer = null;
    if (designerEmail) {
      designer = getCallerRecordByEmail_(designerEmail);
      if (!designer || designer.role !== 'Designer' || !designer.active) {
        throw new Error('Assignee must be an active Designer.');
      }
      if (designerHasInProgress_(book, designerEmail, taskId)) {
        throw new Error('Designer already has a task In Progress.');
      }
    }
    checkVersion_(rec, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Tasks');
    var oldDesigner = rec.designer, oldStatus = rec.status;
    var newStatus = rec.status;
    var newOpen = rec.openDate, newStart = rec.actualStart;
    if (designerEmail && (rec.status === 'Queued' || rec.status === 'Ready to Start')) {
      newStatus = 'In Progress';
      if (!newOpen) newOpen = todayTextPk_();
      if (!newStart) newStart = nowPk_();
    }
    setCell_(sheet, rec._row, 'Designer', designerEmail || '');
    if (newStatus !== oldStatus) setCell_(sheet, rec._row, 'Status', newStatus);
    if (newOpen !== rec.openDate) setCell_(sheet, rec._row, 'OpenDate', newOpen);
    if (newStart !== rec.actualStart) setCell_(sheet, rec._row, 'ActualStart', newStart);
    bumpVersion_(sheet, rec._row, rec.version);
    syncTaskOrRollback_(book, rec);
    logAudit_(designerEmail ? 'Designer assigned' : 'Designer unassigned', taskId,
      changeDetail_([['Designer', oldDesigner, designerEmail || ''],
        ['Status', oldStatus, newStatus],
        ['OpenDate', rec.openDate, newOpen]]));
    if (newStatus === 'In Progress' && oldStatus !== 'In Progress') {
      logTime_('start', taskId, user.email);
      if (designerEmail) notifyUser_(designerEmail, 'New task: ' + rec.title, taskId);
      // One transition, one started notification (§18): the owner is
      // told the designer has started their work. Re-assigning an
      // already In Progress task does not re-fire (no transition).
      notifyTaskStarted_(book, { id: taskId, title: rec.title, owner: rec.owner, designer: designerEmail });
    }
    selectNextTaskForDesigner_(oldDesigner);
    selectNextTaskForDesigner_(designerEmail);
    return { ok: true, version: rec.version + 1, status: newStatus };
  });
}

/**
 * Notify a task's owner that its designer has started it — exactly once
 * per transition to In Progress (§18). Called from the three places a
 * task can BECOME In Progress: createAppTaskRecord_ (create / slot
 * approval WITH a designer), assignDesigner (Queued/Ready + designer),
 * and startTask_ (Start button on a Ready task). One call site per
 * transition, so one assign-and-start sends one notification, never two.
 *
 * Ready to Start is NOT a start: promotion (selectNextTaskForDesigner_)
 * sends nothing here — the 'Next task ready' notice already goes out
 * from completeTask_. Restore is NOT a start either: it returns the
 * task to its pre-delete status, and the owner was already told when
 * it first started.
 *
 * Recipient is rec.Owner (the signed-in app user who owns the task).
 * Assign By is only a sale-person NAME with no account, so it cannot
 * receive an in-app notification — adding that person's Gmail to the
 * Users tab is what makes createTask resolve them as Owner (see
 * createTask). Skips silently when there is no owner/designer or the
 * owner IS the designer (no self-notification). Best effort:
 * notifyUser_() never throws, so a notification failure can never
 * fail the task action itself. `book` is needed only to resolve the
 * designer's display name.
 */
function notifyTaskStarted_(book, rec) {
  var owner = String(rec.owner || '').trim();
  var designer = String(rec.designer || '').trim();
  if (!owner || !designer) return;
  if (owner.toLowerCase() === designer.toLowerCase()) return;
  var name = designer;
  try { name = userNameByEmail_(book, designer) || designer; } catch (e) { /* keep the email */ }
  notifyUser_(owner, 'Designer ' + name + ' has started your task \'' + rec.title + '\' (' + rec.id + ').', rec.id);
}

function updatePriority(taskId, priority, expectedVersion) {
  var user = requirePermission_('task.priority');
  if (TASK_PRIORITIES.indexOf(priority) === -1) throw new Error('Unknown priority.');
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    if (!hasWebsiteAccess_(user, rec.website, 'task.priority')) throw new Error('Access denied.');
    checkVersion_(rec, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Tasks');
    setCell_(sheet, rec._row, 'Priority', priority);
    bumpVersion_(sheet, rec._row, rec.version);
    syncTaskOrRollback_(book, rec);
    logAudit_('Priority updated', taskId, changeDetail_([['Priority', rec.priority, priority]]));
    return { ok: true, version: rec.version + 1 };
  });
}

function updateStatus(taskId, status, expectedVersion) {
  var user = requireAuthorisedUser_();
  if (TASK_STATUSES.indexOf(status) === -1) throw new Error('Unknown status.');
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    // Only the assigned designer (or an authorised manager/admin) may
    // drive the lifecycle; the UI routes Start/Complete through the
    // dedicated functions below, which record real times.
    if (status === 'In Progress') return startTask_(book, rec, user, expectedVersion);
    if (status === 'Completed') return completeTask_(book, rec, user, expectedVersion);
    if (status === 'Paused') return pauseTask_(book, rec, user, expectedVersion);
    throw new Error('Use the Start, Pause, Resume or Complete action for this status.');
  });
}

function startTask(taskId, expectedVersion) {
  var user = requireAuthorisedUser_();
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    return startTask_(book, rec, user, expectedVersion);
  });
}

function startTask_(book, rec, user, expectedVersion) {
  if (rec.status !== 'Ready to Start') throw new Error('Only a task that is Ready to Start can be started.');
  if (rec.designer !== user.email && !hasPermission_(user, 'task.start', rec.website)) {
    throw new Error('Access denied.');
  }
  if (!hasPermission_(user, 'task.start', rec.website)) throw new Error('Access denied.');
  if (designerHasInProgress_(book, rec.designer, rec.id)) {
    throw new Error('Designer already has a task In Progress.');
  }
  checkVersion_(rec, expectedVersion);
  var sheet = getSheetOrThrow_(book, 'App_Tasks');
  setCell_(sheet, rec._row, 'Status', 'In Progress');
  setCell_(sheet, rec._row, 'ActualStart', nowPk_()); // real start time, only on Start
  if (!rec.openDate) setCell_(sheet, rec._row, 'OpenDate', todayTextPk_());
  bumpVersion_(sheet, rec._row, rec.version);
  syncTaskOrRollback_(book, rec);
  logTime_('start', rec.id, user.email);
  logAudit_('Task started', rec.id, changeDetail_([['Status', rec.status, 'In Progress'],
    ['ActualStart', rec.actualStart, nowPk_()]]));
  // The designer has actually started the work (§18): tell the owner.
  notifyTaskStarted_(book, rec);
  return { ok: true, version: rec.version + 1, startedAt: nowPk_() };
}

function pauseTask(taskId, expectedVersion) {
  var user = requireAuthorisedUser_();
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    return pauseTask_(book, rec, user, expectedVersion);
  });
}

function pauseTask_(book, rec, user, expectedVersion) {
  if (rec.status !== 'In Progress') throw new Error('Only an In Progress task can be paused.');
  if (rec.designer !== user.email && !hasPermission_(user, 'task.edit.all', rec.website)) {
    throw new Error('Access denied.');
  }
  checkVersion_(rec, expectedVersion);
  var sheet = getSheetOrThrow_(book, 'App_Tasks');
  stopElapsed_(sheet, rec);
  setCell_(sheet, rec._row, 'Status', 'Paused');
  bumpVersion_(sheet, rec._row, rec.version);
  syncTaskOrRollback_(book, rec); // Open Date is kept; Daily status stays 'IN PROCESS'
  logTime_('pause', rec.id, user.email);
  logAudit_('Task paused', rec.id, changeDetail_([['Status', rec.status, 'Paused']]));
  return { ok: true, version: rec.version + 1 };
}

function resumeTask(taskId, expectedVersion) {
  var user = requireAuthorisedUser_();
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    if (rec.status !== 'Paused') throw new Error('Only a Paused task can be resumed.');
    if (rec.designer !== user.email && !hasPermission_(user, 'task.edit.all', rec.website)) {
      throw new Error('Access denied.');
    }
    checkVersion_(rec, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Tasks');
    setCell_(sheet, rec._row, 'Status', 'Ready to Start');
    bumpVersion_(sheet, rec._row, rec.version);
    syncTaskOrRollback_(book, rec); // Open Date is kept; Daily status goes blank until Start
    logAudit_('Task resumed (Ready to Start)', rec.id, changeDetail_([['Status', rec.status, 'Ready to Start']]));
    return { ok: true, version: rec.version + 1 };
  });
}

function completeTask(taskId, expectedVersion) {
  var user = requireAuthorisedUser_();
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    return completeTask_(book, rec, user, expectedVersion);
  });
}

function completeTask_(book, rec, user, expectedVersion) {
  if (rec.status !== 'In Progress') throw new Error('Only an In Progress task can be completed.');
  if (rec.designer !== user.email && !hasPermission_(user, 'task.complete', rec.website)) {
    throw new Error('Access denied.');
  }
  if (!hasPermission_(user, 'task.complete', rec.website)) throw new Error('Access denied.');
  checkVersion_(rec, expectedVersion);
  var sheet = getSheetOrThrow_(book, 'App_Tasks');
  stopElapsed_(sheet, rec);
  var completedAt = nowPk_();
  setCell_(sheet, rec._row, 'Status', 'Completed');
  setCell_(sheet, rec._row, 'CompletedAt', completedAt);
  setCell_(sheet, rec._row, 'CloseDate', todayTextPk_()); // Daily Task CLOSE DATE, Sheet text format
  bumpVersion_(sheet, rec._row, rec.version);
  syncTaskOrRollback_(book, rec);
  logTime_('complete', rec.id, user.email);
  logAudit_('Task completed', rec.id, changeDetail_([['Status', rec.status, 'Completed'],
    ['CompletedAt', rec.completedAt, completedAt]]));
  logActivity_('Task completed', rec.id, user.email);
  // Notify the task owner, then ready the next eligible task for this
  // designer (Queue.gs) and notify its owner and designer.
  notifyUser_(rec.owner, 'Completed: ' + rec.title, rec.id);
  var next = selectNextTaskForDesigner_(rec.designer);
  if (next) {
    notifyUser_(next.owner, 'Next task ready: ' + next.title, next.id);
    notifyUser_(next.designer, 'Next task ready: ' + next.title, next.id);
  }
  return { ok: true, version: rec.version + 1, completedAt: completedAt, nextTaskId: next ? next.id : null };
}

// ---- Dual-write: App_Tasks <-> original Daily Task tab (Workflow v2) ----

/** Next task ID in the Daily Task sequence: max existing TK number + 1,
 * read live at runtime (never hardcoded — the next unused number after
 * TK-2229 is TK-2230, but the Sheet is the authority, not this note).
 * The 873 ID-only stubs count too: they hold TK numbers, so skipping
 * them would collide. Format is 4 digits (TK-0001 style). */
function nextDailyTaskId_(book) {
  var sheet = getSheetOrThrow_(book, 'Daily Task');
  var lastRow = sheet.getLastRow();
  var max = 0;
  if (lastRow >= 2) {
    var values = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    values.forEach(function (r) {
      var m = String(r[0] || '').trim().match(/^TK-(\d+)$/);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    });
  }
  return 'TK-' + String(max + 1).padStart(4, '0');
}

/** App_Tasks status -> Daily Task STATUS text. Queued / Ready to Start
 * have no started state yet, so they stay blank (never auto-activated);
 * Paused keeps 'IN PROCESS' because the work did start. */
function appStatusToDaily_(status) {
  var map = { 'In Progress': 'IN PROCESS', 'Completed': 'COMPLETE',
    'Skipped': 'SKIPPED', 'Paused': 'IN PROCESS' };
  return map[status] || '';
}

/** Marker prepended to a Daily Task row's DESIGNER COMMENT when its
 * task is soft-deleted in the app (see §17). The Daily Task STATUS
 * validation list (IN PROCESS/SKIPPED/PENDING/COMPLETE) has no
 * 'DELETED' value, so the comment — the only free-text column — is
 * the marker the Sheet's own format allows. The original STATUS is
 * preserved for restore. The row itself is NEVER removed: deleting a
 * Daily row would shift every row below it and break SourceRow
 * pinning for all of them. */
var DELETED_MARKER_ = '[Deleted in app] ';

/** Daily Task row for an App_Tasks record: App_Tasks.SourceRow, but
 * only after verifying that row still holds this task's T value;
 * otherwise the row is found by scanning column A for the T value.
 * Returns the row number, or 0 when no Daily row exists for the task.
 * (Extracted from syncTaskToDaily_ so the delete/restore mirrors use
 * exactly the same row resolution.) */
function findDailyRowForTask_(book, rec) {
  if (rec.sourceRow) {
    var sheet = getSheetOrThrow_(book, 'Daily Task');
    var t = sheet.getRange(Number(rec.sourceRow), 1).getDisplayValue();
    if (String(t).trim() === String(rec.id).trim()) return Number(rec.sourceRow);
  }
  return findDailyTaskRow_(book, rec.id);
}

/** Prepend the deleted marker to the Daily row's DESIGNER COMMENT
 * (delete mirror). Preserves the existing comment after the prefix;
 * an already-marked row is left alone (idempotent — never
 * double-prepended). Returns true when a Daily row was found
 * (marked or already marked), false when there is no Daily row to
 * mark — the caller logs a note and never fails the delete. */
function markDailyTaskDeleted_(book, rec) {
  var row = findDailyRowForTask_(book, rec);
  if (!row) return false;
  var sheet = getSheetOrThrow_(book, 'Daily Task');
  var headings = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  var col = headings.indexOf('DESIGNER COMMENT') + 1;
  if (col < 1) return false;
  var current = sheet.getRange(row, col).getDisplayValue();
  if (String(current || '').indexOf(DELETED_MARKER_) === 0) return true;
  sheet.getRange(row, col).setValue(DELETED_MARKER_ + String(current || ''));
  return true;
}

/** Strip exactly one deleted marker from the Daily row's DESIGNER
 * COMMENT (restore mirror). The full re-sync that follows a restore
 * rewrites the comment from the App record anyway (the App record
 * never held the prefix), so this is belt-and-braces: the prefix is
 * gone even if the sync path changes. Returns true when a Daily row
 * was found, false when there is none. */
function unmarkDailyTaskDeleted_(book, rec) {
  var row = findDailyRowForTask_(book, rec);
  if (!row) return false;
  var sheet = getSheetOrThrow_(book, 'Daily Task');
  var headings = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  var col = headings.indexOf('DESIGNER COMMENT') + 1;
  if (col < 1) return false;
  var current = sheet.getRange(row, col).getDisplayValue();
  if (String(current || '').indexOf(DELETED_MARKER_) === 0) {
    sheet.getRange(row, col).setValue(String(current).slice(DELETED_MARKER_.length));
  }
  return true;
}

/** Mirror one App_Tasks record to Daily Task WITHOUT ever failing the
 * caller's operation. Used for SECONDARY mirrors — a task promoted
 * or paused as a side effect of another action (Queue.gs). A failure
 * is audit-logged (repairable with repairDailySync()) and swallowed:
 * the primary action already succeeded and must not be reported as
 * failed because a side-effect mirror could not be written. The
 * primary record's own mirror still uses syncTaskOrRollback_(). */
function syncTaskBestEffort_(book, rec, context) {
  try {
    var fresh = findAppTask_(book, rec.id) || rec;
    syncTaskToDaily_(book, fresh);
  } catch (e) {
    logAudit_('Daily Task sync failed (' + context + ')', rec.id,
      e.message + ' — repair with repairDailySync().');
  }
}

/** Users.Name for an email (Daily Task holds names, never emails).
 * An input that is already a name (no '@', e.g. a historical value)
 * passes through unchanged; an unknown email falls back to itself. */
function userNameByEmail_(book, email) {
  if (!email) return '';
  if (String(email).indexOf('@') === -1) return String(email);
  var users = readUsersTab_();
  for (var i = 0; i < users.length; i++) {
    if (String(users[i].email || '').toLowerCase() === String(email).toLowerCase()) {
      return users[i].name || email;
    }
  }
  return email;
}

/** Active user record by display name (Assign By dropdown sends names). */
function findUserByName_(name) {
  if (!name) return null;
  var want = String(name).trim().toLowerCase();
  var users = readUsersTab_();
  for (var i = 0; i < users.length; i++) {
    if (users[i].active && String(users[i].name || '').trim().toLowerCase() === want) return users[i];
  }
  return null;
}

/** Daily Task row values in the exact 11-column order. */
function dailyTaskRowValues_(f) {
  return [f.id, f.title, f.instructions, f.assignBy, f.department,
    f.priority, f.designerName, f.status, f.openDate, f.closeDate,
    f.designerComment];
}

function appendDailyTaskRow_(book, fields) {
  var sheet = getSheetOrThrow_(book, 'Daily Task');
  sheet.appendRow(dailyTaskRowValues_(fields));
  return sheet.getLastRow();
}

/** Sheet row number of a Daily Task row by its T value, or 0. */
function findDailyTaskRow_(book, id) {
  var sheet = getSheetOrThrow_(book, 'Daily Task');
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  var values = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || '').trim() === String(id).trim()) return i + 2;
  }
  return 0;
}

/** Overwrite one Daily Task row by heading (never by position). */
function writeDailyTaskRow_(book, row, fields) {
  var sheet = getSheetOrThrow_(book, 'Daily Task');
  var headings = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  var values = dailyTaskRowValues_(fields);
  DAILY_TASK_HEADINGS.forEach(function (h, i) {
    var col = headings.indexOf(h) + 1;
    if (col < 1) throw new Error('Daily Task column not found: ' + h);
    sheet.getRange(row, col).setValue(values[i]);
  });
}

/** App_Tasks record -> Daily Task field values. */
function appTaskToDailyFields_(book, rec) {
  return {
    id: rec.id, title: rec.title, instructions: rec.instructions,
    assignBy: userNameByEmail_(book, rec.owner),
    department: deptForWebsite_(rec.website),
    priority: rec.priority,
    designerName: rec.designer ? userNameByEmail_(book, rec.designer) : '',
    status: appStatusToDaily_(rec.status),
    openDate: rec.openDate || '', closeDate: rec.closeDate || '',
    designerComment: rec.designerComment || ''
  };
}

/**
 * Mirror one App_Tasks record into its Daily Task row. Trusts
 * App_Tasks.SourceRow only after verifying that row still holds this
 * task's ID; otherwise finds the row by T value; appends one (and
 * records SourceRow) when no Daily row exists yet (pre-v2 tasks).
 * Writes ONLY that task's row — never a bulk rewrite.
 */
function syncTaskToDaily_(book, rec) {
  var row = findDailyRowForTask_(book, rec);
  if (!row) {
    row = appendDailyTaskRow_(book, appTaskToDailyFields_(book, rec));
    setCell_(getSheetOrThrow_(book, 'App_Tasks'), rec._row, 'SourceRow', row);
    return row;
  }
  var fields = appTaskToDailyFields_(book, rec);
  // Preserve the Assign By name already in the Daily row (the sale
  // person chosen at create time). App_Tasks stores only the owner
  // email, so re-deriving the name from the owner here would
  // overwrite e.g. 'Maham Khalid' with the owner's Users name.
  try {
    var dSheet = getSheetOrThrow_(book, 'Daily Task');
    var dHeadings = dSheet.getRange(1, 1, 1, dSheet.getLastColumn()).getDisplayValues()[0];
    var abCol = dHeadings.indexOf('ASSIGN BY') + 1;
    if (abCol > 0) {
      var existing = dSheet.getRange(row, abCol).getDisplayValue();
      if (String(existing || '').trim()) fields.assignBy = String(existing).trim();
    }
  } catch (e) { /* keep the derived name */ }
  writeDailyTaskRow_(book, row, fields);
  return row;
}

/**
 * After an App_Tasks write, mirror to Daily Task; on mirror failure,
 * restore the App_Tasks row from the pre-change snapshot (best effort),
 * log a FAILED audit row, alert Super Admins, and throw so the client
 * shows the failure. The App and the Sheet never silently diverge.
 * Called with the PRE-change normalised record (rec).
 */
function syncTaskOrRollback_(book, oldRec) {
  var updated = findAppTask_(book, oldRec.id) || oldRec;
  try {
    syncTaskToDaily_(book, updated);
  } catch (e) {
    try { restoreAppTaskRow_(book, oldRec); } catch (ignored) { /* keep the original error */ }
    logAudit_('Daily Task sync failed', oldRec.id, e.message);
    try { notifySuperAdmins_('Daily Task sync failed for ' + oldRec.id + ': ' + e.message, oldRec.id); } catch (ignored2) { /* never mask the sync error */ }
    throw new Error('The Daily Task sheet could not be updated, so the change was rolled back: ' + e.message);
  }
}

/** Write a normalised App_Tasks record back over its row (rollback). */
function restoreAppTaskRow_(book, rec) {
  var sheet = getSheetOrThrow_(book, 'App_Tasks');
  var updates = {};
  appTaskColumns_().forEach(function (col) {
    updates[col] = snapshotValueForColumn_(rec, col);
  });
  applyUpdates_(sheet, rec._row, updates, appTaskColumns_());
}

function snapshotValueForColumn_(rec, col) {
  if (col === 'TaskID') return rec.id;
  if (col === 'ScheduledDate') return rec.scheduledDate;
  if (col === 'SlotID') return rec.slotId;
  var key = col.charAt(0).toLowerCase() + col.slice(1);
  var v = rec[key];
  return v === undefined || v === null ? '' : v;
}

/** True when the designer already has a DIFFERENT task In Progress. */
function designerHasInProgress_(book, designerEmail, exceptId) {
  if (!designerEmail) return false;
  var rows = readTab_(book, 'App_Tasks');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].Designer || '') === String(designerEmail) &&
        String(rows[i].TaskID || '') !== String(exceptId || '') &&
        String(rows[i].Status || '') === 'In Progress') return true;
  }
  return false;
}

/** One App_Slots row by SlotID, or null. */
function findAppSlot_(book, slotId) {
  var rows = readTab_(book, 'App_Slots');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].SlotID || '') === String(slotId)) return rows[i];
  }
  return null;
}

/** Admin repair: re-mirror one task's Daily Task row from App_Tasks
 * (used after a failed sync, or for a pre-v2 task with no Daily row).
 * Never rewrites history rows in bulk — one task only. */
function repairDailySync(taskId) {
  var user = requirePermission_('task.edit.all');
  if (!taskId) throw new Error('Task id is required.');
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    if (!hasWebsiteAccess_(user, rec.website, 'task.edit.all')) throw new Error('Access denied.');
    var row = syncTaskToDaily_(book, rec);
    logAudit_('Daily Task sync repaired', taskId, 'daily row=' + row);
    return { ok: true, dailyRow: row };
  });
}

// ---- helpers (shared with Slots.gs / Queue.gs) ----

/** Record-level history (Task H): 'Field: "old" -> "new"' for each field
 * that actually changed; unchanged fields are omitted, and a field with
 * no change at all yields '(no change)'. The result goes in the audit
 * Detail column so a bad edit can be reversed from Activity_Log. */
function changeDetail_(changes) {
  var parts = [];
  changes.forEach(function (c) {
    var oldV = c[1] === null || c[1] === undefined ? '' : String(c[1]);
    var newV = c[2] === null || c[2] === undefined ? '' : String(c[2]);
    if (oldV !== newV) parts.push(c[0] + ': "' + oldV + '" -> "' + newV + '"');
  });
  return parts.length ? parts.join('; ') : '(no change)';
}

// Exact 23 App_Tasks Sheet headings (Task C) — code must match the Sheet,
// never the other way round. (Renamed 1 Dec 2026: TaskId->TaskID,
// Date->ScheduledDate, SlotId->SlotID; Owner now sits after Designer,
// and OriginalStatus/OpenDate/CloseDate/DesignerComment/SourceRow/
// CreatedAt are preserved, not dropped.)
function appTaskColumns_() {
  return ['TaskID', 'Title', 'Instructions', 'Website', 'Category', 'SlotID',
    'ScheduledDate', 'Priority', 'Designer', 'Owner', 'Status', 'OriginalStatus',
    'OpenDate', 'CloseDate', 'DesignerComment', 'ActualStart', 'CompletedAt',
    'ElapsedMinutes', 'Version', 'SourceRow', 'CreatedAt', 'UpdatedAt', 'UpdatedBy'];
}

function findAppTask_(book, id) {
  var rows = readTab_(book, 'App_Tasks');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].TaskID || '').trim() === String(id).trim()) return normaliseTask_(rows[i]);
  }
  return null;
}

// Normalised task. 'date' is kept as an alias of ScheduledDate because the
// client and Queue.gs sort on it; 'scheduledDate' is the canonical name.
// All 23 Sheet fields are carried so nothing (OriginalStatus, OpenDate,
// CloseDate, DesignerComment, SourceRow, CreatedAt) is silently lost.
function normaliseTask_(r) {
  return {
    id: r.TaskID, title: r.Title, instructions: r.Instructions, owner: r.Owner,
    // Display/filter value is the canonical code, so historical rows
    // stored with a legacy grid alias ('YB') filter under 'YSB' like
    // new rows do. Server permission checks use the stored value
    // (Auth.gs canonicalises it the same way).
    website: canonicalCode_(r.Website), category: r.Category, scheduledDate: r.ScheduledDate,
    date: r.ScheduledDate, priority: r.Priority,
    designer: r.Designer, status: r.Status,
    originalStatus: r.OriginalStatus, openDate: r.OpenDate, closeDate: r.CloseDate,
    designerComment: r.DesignerComment, actualStart: r.ActualStart,
    completedAt: r.CompletedAt, slotId: r.SlotID,
    elapsedMinutes: Number(r.ElapsedMinutes || 0),
    version: Number(r.Version || 1), sourceRow: r.SourceRow,
    createdAt: r.CreatedAt, updatedAt: r.UpdatedAt, updatedBy: r.UpdatedBy,
    queueOrder: Number(r.QueueOrder || 0),
    _row: r._row
  };
}

function checkVersion_(rec, expectedVersion) {
  if (expectedVersion !== undefined && expectedVersion !== null &&
      Number(expectedVersion) !== Number(rec.version)) {
    throw new Error('Record changed by another user. Please reload.');
  }
}

function bumpVersion_(sheet, row, version) {
  setCell_(sheet, row, 'Version', Number(version || 1) + 1);
  setCell_(sheet, row, 'UpdatedAt', nowPk_());
}

function setCell_(sheet, row, heading, value) {
  var headings = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  var col = headings.indexOf(heading) + 1;
  if (col < 1) throw new Error('Column not found: ' + heading);
  sheet.getRange(row, col).setValue(value);
}

function applyUpdates_(sheet, row, updates, columns) {
  Object.keys(updates).forEach(function (key) {
    if (updates[key] !== undefined) setCell_(sheet, row, key, updates[key]);
  });
}

/** Accumulate elapsed working minutes from ActualStart to now, then clear it. */
function stopElapsed_(sheet, rec) {
  if (!rec.actualStart) return;
  var started = new Date(rec.actualStart.replace(' ', 'T') + '+05:00');
  var minutes = Math.max(0, Math.round((Date.now() - started.getTime()) / 60000));
  setCell_(sheet, rec._row, 'ElapsedMinutes', rec.elapsedMinutes + minutes);
  setCell_(sheet, rec._row, 'ActualStart', '');
}

function nextId_(book, tab, prefix) {
  var rows = readTab_(book, tab);
  var max = 0;
  rows.forEach(function (r) {
    var id = String(r.TaskID || r.SlotID || '');
    var n = parseInt(id.replace(/[^0-9]/g, ''), 10);
    if (!isNaN(n) && n > max) max = n;
  });
  return prefix + String(max + 1).padStart(3, '0');
}

function getCallerRecordByEmail_(email) {
  var users = readUsersTab_();
  for (var i = 0; i < users.length; i++) {
    if (String(users[i].email || '').toLowerCase() === String(email || '').toLowerCase()) return users[i];
  }
  return null;
}

function logTime_(event, taskId, actor) {
  try {
    var book = openBook_();
    appendRow_(book, 'Time_Log', [taskId, event, actor, nowPk_(), '']);
  } catch (e) { /* Time_Log is created in Task C; log failure must not break the task action. */ }
}

function logActivity_(action, recordId, actor) {
  try {
    var book = openBook_();
    appendRow_(book, 'Activity_Log', [nowPk_(), actor, action, recordId, '']);
  } catch (e) { /* Activity_Log is created in Task C. */ }
}
