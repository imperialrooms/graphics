/**
 * Tasks.gs — create / update / start / pause / resume / complete (Task F).
 *
 * Rules (confirmed business rules, 1 Dec 2026):
 * - Actual start time is recorded ONLY when the designer clicks Start.
 * - Designers mark their own assigned tasks complete; nobody else may
 *   complete a task for them (except Admin / Manager with task.complete
 *   on that website — still audited with the real actor).
 * - Duplicate activation is prevented: a task can only move
 *   Queued/Paused -> Ready to Start once, and only one task per designer
 *   may be In Progress at a time. Queue.gs enforces this on selection.
 * - Every write is locked (LockService) and version-checked: the caller
 *   passes the version it read; a mismatch throws and the UI must reload.
 *   Nothing here trusts a client-supplied email or status.
 *
 * Statuses: Queued, Ready to Start, In Progress, Paused, Completed,
 * Skipped. Historical statuses map via Database.gs mapStatus_().
 * Completion also: saves completion time, updates the sheet, notifies the
 * task owner, and asks Queue.gs to ready the next eligible task
 * (see completeTask()).
 */

var TASK_STATUSES = ['Queued', 'Ready to Start', 'In Progress', 'Paused', 'Completed', 'Skipped'];

function createTask(input) {
  var user = requirePermission_('task.create', input && input.website);
  if (!input || !input.title || !input.website) throw new Error('Title and website are required.');
  if (WEBSITES.indexOf(input.website) === -1) throw new Error('Unknown website.');
  return withSheetLock_(function () {
    var book = openBook_();
    var id = nextId_(book, 'App_Tasks', 'T-');
    // Row order is the exact 23-col App_Tasks Sheet layout (Task C).
    // New tasks fill only the application fields; the historical fields
    // (OriginalStatus/OpenDate/CloseDate/DesignerComment/SourceRow) stay
    // blank, SlotID stays '' unless the task comes from a slot, and
    // ActualStart/CompletedAt stay '' until Start/Complete record them.
    var row = [id, input.title, input.instructions || '', input.website,
      input.category || '', '', input.date || todayPk_(),
      input.priority || 'P3', input.designer || '', user.email, 'Queued',
      '', '', '', '', '', '', 0, 1, '', nowPk_(), nowPk_(), user.email];
    appendRow_(book, 'App_Tasks', row);
    logAudit_('Task created', id, 'website=' + input.website);
    logActivity_('Task created', id, user.email);
    return { ok: true, id: id };
  });
}

function updateTask(id, patch, expectedVersion) {
  if (!id) throw new Error('Task id is required.');
  var user = requireAuthorisedUser_();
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
      Category: patch.category, ScheduledDate: patch.date };
    applyUpdates_(sheet, rec._row, updates, appTaskColumns_());
    bumpVersion_(sheet, rec._row, rec.version);
    // Record-level history (Task H): previous -> updated values in the
    // audit detail, so a bad edit can be reversed from Activity_Log.
    logAudit_('Task updated', id, changeDetail_([
      ['Title', rec.title, patch.title],
      ['Instructions', rec.instructions, patch.instructions],
      ['Category', rec.category, patch.category],
      ['ScheduledDate', rec.scheduledDate, patch.date]
    ]));
    return { ok: true, version: rec.version + 1 };
  });
}

function assignDesigner(taskId, designerEmail, expectedVersion) {
  var user = requirePermission_('task.assign');
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    if (!hasWebsiteAccess_(user, rec.website, 'task.assign')) throw new Error('Access denied.');
    // Empty designerEmail clears the assignment (the UI's 'Unassigned'
    // option). A non-empty assignee must be an active Designer in Users.
    var designer = null;
    if (designerEmail) {
      designer = getCallerRecordByEmail_(designerEmail);
      if (!designer || designer.role !== 'Designer' || !designer.active) {
        throw new Error('Assignee must be an active Designer.');
      }
    }
    checkVersion_(rec, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Tasks');
    var oldDesigner = rec.designer;
    setCell_(sheet, rec._row, 'Designer', designerEmail || '');
    if (rec.status === 'Ready to Start') setCell_(sheet, rec._row, 'Status', 'Queued');
    bumpVersion_(sheet, rec._row, rec.version);
    logAudit_(designerEmail ? 'Designer assigned' : 'Designer unassigned', taskId,
      changeDetail_([['Designer', oldDesigner, designerEmail || ''],
        ['Status', rec.status, rec.status === 'Ready to Start' ? 'Queued' : rec.status]]));
    selectNextTaskForDesigner_(oldDesigner);
    selectNextTaskForDesigner_(designerEmail);
    return { ok: true, version: rec.version + 1 };
  });
}

function updatePriority(taskId, priority, expectedVersion) {
  var user = requirePermission_('task.priority');
  if (['P1', 'P2', 'P3', 'P4'].indexOf(priority) === -1) throw new Error('Unknown priority.');
  return withSheetLock_(function () {
    var book = openBook_();
    var rec = findAppTask_(book, taskId);
    if (!rec) throw new Error('Task not found.');
    if (!hasWebsiteAccess_(user, rec.website, 'task.priority')) throw new Error('Access denied.');
    checkVersion_(rec, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Tasks');
    setCell_(sheet, rec._row, 'Priority', priority);
    bumpVersion_(sheet, rec._row, rec.version);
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
  checkVersion_(rec, expectedVersion);
  var sheet = getSheetOrThrow_(book, 'App_Tasks');
  setCell_(sheet, rec._row, 'Status', 'In Progress');
  setCell_(sheet, rec._row, 'ActualStart', nowPk_()); // real start time, only on Start
  bumpVersion_(sheet, rec._row, rec.version);
  logTime_('start', rec.id, user.email);
  logAudit_('Task started', rec.id, changeDetail_([['Status', rec.status, 'In Progress'],
    ['ActualStart', rec.actualStart, nowPk_()]]));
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
  bumpVersion_(sheet, rec._row, rec.version);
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
    website: r.Website, category: r.Category, scheduledDate: r.ScheduledDate,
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
