/**
 * Notifications.gs — in-app notifications only (no external email yet).
 *
 * Notifications are rows in the Notifications tab (headings Time,
 * Recipient, Text, TaskID, Read per docs/DATABASE.md; the reader below
 * also accepts the TaskId / RecipientEmail spellings, so a tab created
 * with either spelling still reads), shown in the app's
 * notification centre and marked read there. No email is sent by this
 * file: sending mail as the owner / from a shared mailbox needs a
 * separate, tested decision in Task D (sender identity, quota, and
 * unsubscribe handling). The special recipient '__managers__' fans out
 * to every active Manager / Admin in the Users tab.
 * Callers: Slots.gs (approval requested), Tasks.gs (completion, next
 * task ready), Queue.gs (urgent, paused).
 */

function notifyUser_(recipient, text, recordId) {
  try {
    var book = openBook_();
    var recipients = [];
    if (recipient === '__managers__') {
      readUsersTab_().forEach(function (u) {
        if (u.active && (u.role === 'Manager' || u.role === 'Admin' || u.role === 'Super Admin')) {
          recipients.push(u.email);
        }
      });
    } else if (recipient) {
      recipients.push(recipient);
    }
    recipients.forEach(function (email) {
      appendRow_(book, 'Notifications', [nowPk_(), email, text, recordId || '', 'false']);
    });
  } catch (e) { /* Notifications tab is created in Task C; never break the action. */ }
}

/** The signed-in user's notifications, newest first. */
function getNotifications() {
  var user = requireAuthorisedUser_();
  var book = openBook_();
  var rows = readTab_(book, 'Notifications');
  return rows
    .filter(function (r) { return String(r.Recipient || r.RecipientEmail || '').toLowerCase() === user.email; })
    .map(function (r) {
      return { time: r.Time, text: r.Text, taskId: r.TaskID || r.TaskId || '', read: String(r.Read).toLowerCase() === 'true', _row: r._row };
    })
    .reverse();
}

function markNotificationsRead() {
  var user = requireAuthorisedUser_();
  return withSheetLock_(function () {
    var book = openBook_();
    var sheet = getSheetOrThrow_(book, 'Notifications');
    var rows = readTab_(book, 'Notifications');
    rows.forEach(function (r) {
      if (String(r.Recipient || r.RecipientEmail || '').toLowerCase() === user.email && String(r.Read).toLowerCase() !== 'true') {
        setCell_(sheet, r._row, 'Read', 'true');
      }
    });
    return { ok: true };
  });
}
