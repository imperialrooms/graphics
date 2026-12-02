/**
 * Slots.gs — slot requests, manager approval, slot-to-task linking (Task F).
 *
 * Rules: manager approval is required for slot confirmation; there is no
 * fixed slot capacity; the manager manually assigns the designer.
 * A slot id (S-001…) and its task id (T-001…) are different unique ids,
 * linked by App_Tasks.SlotID. Approving a slot creates exactly one task
 * (duplicate activation is prevented by checking for an existing task
 * with that SlotID before creating).
 */

function createSlot(input) {
  var user = requirePermission_('slot.create', input && input.website);
  if (!input || !input.title || !input.website || !input.date) {
    throw new Error('Title, website and slot date are required.');
  }
  if (WEBSITES.indexOf(input.website) === -1) throw new Error('Unknown website.');
  return withSheetLock_(function () {
    var book = openBook_();
    var id = nextId_(book, 'App_Slots', 'S-');
    appendRow_(book, 'App_Slots', [id, input.title, input.instructions || '',
      user.email, input.website, input.category || '', input.date,
      input.priority || 'P3', input.designer || '', 'Pending', '', 1, nowPk_(), user.email]);
    logAudit_('Slot requested', id, 'website=' + input.website);
    notifyUser_('__managers__', 'Slot approval requested: ' + input.title, id);
    return { ok: true, id: id };
  });
}

/** Manager-only: approve (or reject) a pending slot. Approval creates its task. */
function approveSlot(slotId, approve, expectedVersion) {
  var user = requirePermission_('slot.approve');
  return withSheetLock_(function () {
    var book = openBook_();
    var rows = readTab_(book, 'App_Slots');
    var rec = null;
    rows.forEach(function (r) { if (String(r.SlotID) === String(slotId)) rec = r; });
    if (!rec) throw new Error('Slot not found.');
    if (rec.Status !== 'Pending') throw new Error('Only a Pending slot can be decided.');
    if (!hasWebsiteAccess_(user, rec.Website, 'slot.approve')) throw new Error('Access denied.');
    checkVersion_({ version: rec.Version }, expectedVersion);
    var sheet = getSheetOrThrow_(book, 'App_Slots');
    var status = approve ? 'Approved' : 'Rejected';
    setCell_(sheet, rec._row, 'Status', status);
    bumpVersion_(sheet, rec._row, rec.Version);
    logAudit_('Slot ' + status.toLowerCase(), slotId, changeDetail_([['Status', rec.Status, status]]));
    notifyUser_(rec.Owner, status + ': ' + rec.Title, slotId);
    if (!approve) return { ok: true, status: status };
    // Duplicate-activation guard: one task per slot, ever.
    var existing = readTab_(book, 'App_Tasks').filter(function (t) {
      return String(t.SlotID || '') === String(slotId);
    });
    if (existing.length) throw new Error('A task already exists for this slot.');
    var taskId = nextId_(book, 'App_Tasks', 'T-');
    // 23-col App_Tasks layout (Task C): SlotID is this slot, ScheduledDate
    // is the slot Date, historical fields stay blank for a new task.
    appendRow_(book, 'App_Tasks', [taskId, rec.Title, rec.Instructions,
      rec.Website, rec.Category, slotId, rec.Date, rec.Priority,
      rec.Designer || '', rec.Owner, 'Queued',
      '', '', '', '', '', '', 0, 1, '', nowPk_(), nowPk_(), user.email]);
    // Link the slot back to the task it created (App_Slots.TaskID).
    setCell_(sheet, rec._row, 'TaskID', taskId);
    logAudit_('Task created from slot', taskId, 'slot=' + slotId);
    selectNextTaskForDesigner_(rec.Designer);
    return { ok: true, status: status, taskId: taskId };
  });
}

/** Paginated slot list, server-filtered by the caller's website scope. */
function getSlots(page, pageSize, filters) {
  var user = requirePermission_('slot.view');
  var book = openBook_();
  var rows = readTab_(book, 'App_Slots');
  var visible = rows.filter(function (r) {
    return r.Status !== 'Deleted' && hasWebsiteAccess_(user, r.Website, 'slot.view');
  });
  return paginate_(visible, page, pageSize);
}

function paginate_(rows, page, pageSize) {
  var size = Math.min(100, Math.max(1, Number(pageSize) || 25));
  var p = Math.max(1, Number(page) || 1);
  var start = (p - 1) * size;
  return { page: p, pageSize: size, total: rows.length, rows: rows.slice(start, start + size) };
}
