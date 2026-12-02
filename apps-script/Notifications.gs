/**
 * Notifications.gs — in-app notifications only (no external email yet).
 *
 * Notifications are rows in the Notifications tab. LIVE headings (read
 * 2 Dec 2026 — the docs used to say Time, Recipient, Text, TaskID, Read,
 * which is WRONG and caused the 'FALSE' time bug, see below):
 *   NotificationID, RecipientEmail, Text, TaskID, Time, Read
 * notifyUser_() appends in exactly that order. The reader accepts the
 * old Recipient spelling as a fallback, and getNotifications() repairs
 * the display of rows written before this fix: those rows have their
 * timestamp in NotificationID and a boolean FALSE in Time (the old
 * append wrote [time, email, text, id, 'false'] into the 6-col layout,
 * so 'false' landed in the Time column and Sheets stored it as boolean
 * FALSE — which is why the centre showed 'FALSE' as the time).
 * Shown in the app's notification centre and marked read there. No
 * email is sent by this file: sending mail as the owner / from a shared
 * mailbox needs a separate, tested decision in Task D (sender identity,
 * quota, and unsubscribe handling). The special recipient
 * '__managers__' fans out to every active Manager / Admin in the
 * Users tab.
 * Task G (2 Dec 2026): getNotifications() also returns the row's
 * NotificationID as `id` — the client uses it as the desktop
 * notification tag and for duplicate prevention. No new server
 * function was needed: the rows, the centre, mark-read and polling
 * already existed.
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
      // Live Notifications headings (2 Dec 2026): NotificationID,
      // RecipientEmail, Text, TaskID, Time, Read — in this exact order.
      // The old code appended [time, email, text, id, 'false'], which
      // put 'false' in the Time column (Sheets stores it as boolean
      // FALSE) and left Read empty — the 'FALSE' time bug.
      appendRow_(book, 'Notifications', ['N-' + Utilities.getUuid(), email, text, recordId || '', nowPk_(), 'false']);
    });
  } catch (e) { /* Notifications tab is created in Task C; never break the action. */ }
}

/** The signed-in user's notifications, newest first. */
function getNotifications() {
  var user = requireAuthorisedUser_();
  var book = openBook_();
  var rows = readTab_(book, 'Notifications');
  return rows
    .filter(function (r) { return String(r.RecipientEmail || r.Recipient || '').toLowerCase() === user.email; })
    .map(function (r) {
      // Legacy rows (written before the heading fix) have a boolean
      // FALSE in Time and their real timestamp in NotificationID —
      // show the timestamp, never 'FALSE'.
      var t = r.Time;
      if (!t || String(t).toUpperCase() === 'FALSE' || String(t).toUpperCase() === 'TRUE') {
        t = r.NotificationID || '';
      }
      return { id: r.NotificationID || '', time: t, text: r.Text, taskId: r.TaskID || r.TaskId || '', read: String(r.Read).toLowerCase() === 'true', _row: r._row };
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
      if (String(r.RecipientEmail || r.Recipient || '').toLowerCase() === user.email && String(r.Read).toLowerCase() !== 'true') {
        setCell_(sheet, r._row, 'Read', 'true');
      }
    });
    return { ok: true };
  });
}
