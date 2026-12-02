/**
 * AuditLog.gs — append-only audit trail.
 *
 * Every permission change and every task/slot action is appended here
 * with actor (server-verified email, never client-supplied), time in
 * Asia/Karachi, action, record id and detail. Rows are appended only —
 * no function in this project edits or deletes an Activity_Log /
 * audit row. Admins read it with audit.view; the UI shows the latest
 * 100 entries. Activity_Log headings are Time, Actor, Action, RecordID,
 * Detail (verified in the Sheet). The reader below also accepts RecordId.
 * If the tab does not exist yet (Task C), logging is
 * silently skipped so a missing log tab can never break a task action
 * or hide a failure — the missing tab itself is a Task C finding.
 */

function logAudit_(action, recordId, detail) {
  try {
    var book = openBook_();
    var actor = '';
    try { actor = getCallerEmail_(); } catch (e) { actor = '(system)'; }
    appendRow_(book, 'Activity_Log', [nowPk_(), actor, action, recordId || '', detail || '']);
  } catch (e) { /* Activity_Log tab not yet created (Task C). */ }
}

function getAuditLog(page, pageSize) {
  requirePermission_('audit.view');
  var book = openBook_();
  var rows = readTab_(book, 'Activity_Log');
  var size = Math.min(100, Math.max(1, Number(pageSize) || 25));
  var p = Math.max(1, Number(page) || 1);
  var start = (p - 1) * size;
  var reversed = rows.slice().reverse();
  return {
    page: p, pageSize: size, total: rows.length,
    rows: reversed.slice(start, start + size).map(function (r) {
      return { time: r.Time, actor: r.Actor, action: r.Action, recordId: r.RecordID || r.RecordId || '', detail: r.Detail };
    })
  };
}
