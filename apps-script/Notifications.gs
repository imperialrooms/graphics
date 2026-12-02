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

/* ------------------------------------------------------------------ */
/* Tomorrow's slot reminder (Workflow v2 follow-up, 2 Dec 2026).      */
/*                                                                     */
/* The person whose slot is TOMORROW must add the task TODAY. A        */
/* 15-minute trigger runs runTomorrowSlotReminder(); it sends only     */
/* at/after the ReminderTime chosen in Settings (Settings key          */
/* ReminderTime, default 5:30 PM — see Settings.gs; the time is       */
/* never hardcoded). Before that time the function returns early       */
/* after one small Settings read. It notifies each tomorrow-slot       */
/* booker in-app, skips slots whose task is already added, dedupes    */
/* one reminder per slot per day, and sends ONE summary to Super      */
/* Admins for legacy grid cells with no booking on file. Sundays      */
/* have no slots, so no reminder is sent. See docs/DEPLOYMENT.md §9.  */
/*                                                                     */
/* Delivery is the in-app notification centre (bell + sound when the  */
/* app is open; a desktop alert only when the tab is open and the     */
/* browser allows it). A closed browser gets nothing — there is no    */
/* push service, email or Teams here, and none is added.              */
/*                                                                     */
/* Trigger/editor-only: the function is NOT listed in Scripts.html,   */
/* and it is ALSO gated on permission 'notification.remind' (Super    */
/* Admin + Admin) — hiding it from the client alone is not a gate,    */
/* because google.script.run can call any global function. The gate   */
/* passes for the trigger owner and for a manual editor run by an     */
/* admin, and fails closed for anyone else.                            */
/* ------------------------------------------------------------------ */

/** Trigger entry point: remind tomorrow's slot bookers to add the task today. Never throws. */
function runTomorrowSlotReminder() {
  try {
    requirePermission_('notification.remind');
    // User-chosen time (Settings key ReminderTime, default 5:30 PM):
    // before that time, do nothing — one small Settings read only, no
    // App_Slots / Notifications / grid reads, no lock, no audit row.
    // The 15-minute trigger keeps firing; this early exit is what makes
    // those runs cheap. 'HH:MM' strings compare correctly zero-padded.
    var when = reminderTimeValue_();
    var now = nowPk_().slice(11, 16); // 'HH:MM', Asia/Karachi
    if (now < when) {
      return { ok: true, sent: false, reason: 'before configured reminder time' };
    }
    return withSheetLock_(function () {
      return tomorrowSlotReminder_();
    });
  } catch (e) {
    var msg = String(e && e.message || e);
    try { logAudit_('Tomorrow-slot reminder failed', '', msg); } catch (e2) { /* never throw */ }
    return { ok: false, notified: 0, skipped: 0, adminNotified: false, error: msg };
  }
}

/** Core reminder logic, run inside the sheet lock. Never throws for a single bad row. */
function tomorrowSlotReminder_() {
  var todayIso = todayPk_(); // 'yyyy-MM-dd', Asia/Karachi
  // Tomorrow, computed from the PKT date string (not the server clock,
  // which may be in another timezone): today + 1 calendar day. Built
  // at noon so a script-timezone offset of a few hours can never shift
  // the date when it is formatted back to Asia/Karachi.
  var parts = todayIso.split('-');
  var tomorrowDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) + 1, 12);
  var tomorrowIso = Utilities.formatDate(tomorrowDate, 'Asia/Karachi', 'yyyy-MM-dd');
  var tomorrowLabel = Utilities.formatDate(tomorrowDate, 'Asia/Karachi', 'EEEE, MMM d');
  if (Utilities.formatDate(tomorrowDate, 'Asia/Karachi', 'EEEE') === 'Sunday') {
    logAudit_('Tomorrow-slot reminder skipped', tomorrowIso, 'tomorrow is Sunday — no slots');
    return { ok: true, notified: 0, skipped: 0, adminNotified: false, note: 'tomorrow is Sunday' };
  }
  var book = openBook_();
  var tomorrowSlots = readTab_(book, 'App_Slots').filter(function (s) {
    return String(s.Date || '') === tomorrowIso && String(s.Status || '') === 'Booked';
  });
  var tasks = readTab_(book, 'App_Tasks');
  var notifications = readTab_(book, 'Notifications');
  var notified = 0, skipped = 0;
  tomorrowSlots.forEach(function (slot) {
    var slotId = String(slot.SlotID || '');
    var owner = String(slot.Owner || '').trim();
    if (!owner) { skipped++; return; }
    // Skip: the task is already added for this slot.
    var hasTask = tasks.some(function (t) {
      return String(t.SlotID || '') === slotId && String(t.Status || '') !== 'Deleted';
    });
    if (hasTask) { skipped++; return; }
    // Dedupe: a reminder for this slot was already sent today. The
    // SlotID marker '[S-…]' is a stable part of the reminder text and
    // Time is stamped 'yyyy-MM-dd HH:mm:ss' in Asia/Karachi, so the
    // check is (same recipient + same marker + Time starts with today).
    var already = notifications.some(function (n) {
      return String(n.RecipientEmail || '').toLowerCase() === owner.toLowerCase() &&
        String(n.Text || '').indexOf('[' + slotId + ']') !== -1 &&
        String(n.Time || '').indexOf(todayIso) === 0;
    });
    if (already) { skipped++; return; }
    var text = 'Reminder: tomorrow (' + tomorrowLabel + ') your slot "' +
      (slot.Category || 'Slot') + ' — ' + (slot.Website || '') + '" is due: "' +
      (slot.Title || '') + '". Add the task today so the designer can start it tomorrow. [' + slotId + ']';
    notifyUser_(owner, text, slotId);
    notified++;
  });
  // Legacy grid cells for tomorrow with no App_Slots row: no booker is
  // known, so one summary goes to all Super Admins instead.
  var legacy = tomorrowLegacyCells_(book, tomorrowIso);
  var adminNotified = false;
  if (legacy.length) {
    var summary = 'Tomorrow (' + tomorrowLabel + ') has ' + legacy.length +
      ' slot(s) in the calendar with no booking on file: ' +
      legacy.map(function (c) { return c.category + ' / ' + c.site + ' — ' + c.value; }).join('; ') +
      '. No booker is known, so no one was reminded directly.';
    notifySuperAdmins_(summary, '');
    adminNotified = true;
  }
  logAudit_('Tomorrow-slot reminder sent', tomorrowIso,
    'notified=' + notified + ' skipped=' + skipped + ' adminNotified=' + adminNotified +
    ' legacyCells=' + legacy.length);
  return { ok: true, notified: notified, skipped: skipped, adminNotified: adminNotified };
}

/** Non-empty grid cells for a date that have NO matching App_Slots row
 * (legacy cells — booked in the Sheet before the app, so no booker is
 * known). Matches cells the same way getSlotCalendar() does
 * (Date + Title + Category); a cell claimed by a non-deleted
 * App_Slots row is not legacy. Returns [{category, site, value}]. */
function tomorrowLegacyCells_(book, dateIso) {
  var m = String(dateIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return [];
  var grid = readSlotGrid_(book);
  var block = null;
  grid.blocks.forEach(function (b) { if (b.monthAbbr === monthAbbr_(Number(m[2]))) block = b; });
  if (!block) return [];
  var dayNum = Number(m[3]);
  var dayRow = null;
  block.rows.forEach(function (r) {
    if (parseInt(r.dateText.split(' ')[0], 10) === dayNum) dayRow = r;
  });
  if (!dayRow) return [];
  var appSlots = [];
  try { appSlots = readTab_(book, 'App_Slots'); } catch (e) { /* App_Slots created in Task C. */ }
  var legacy = [];
  slotGridColumns_().forEach(function (def) {
    var value = dayRow.cells[def.col] || '';
    if (!String(value).trim()) return;
    var matched = appSlots.some(function (s) {
      return String(s.Date || '') === dateIso && String(s.Title || '') === String(value) &&
        String(s.Category || '') === def.category && String(s.Status || '') !== 'Deleted';
    });
    if (!matched) legacy.push({ category: def.category, site: def.site, value: String(value) });
  });
  return legacy;
}
