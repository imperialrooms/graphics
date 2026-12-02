/**
 * Database.gs — the Google Sheet is the authoritative data source (Task C).
 *
 * The spreadsheet is opened ONLY by the GRAPHICS_SHEET_ID script property.
 * No spreadsheet ID, URL, email or token is hardcoded anywhere in this
 * project. If the property is missing, every function fails closed with
 * 'Setup required.' — it never falls back to a default sheet.
 *
 * Tabs (created in Task C; see docs/DATABASE.md):
 *   Original, preserved untouched: Daily Task, Slot
 *   Application tabs: App_Tasks, App_Slots, Users, Roles, Permissions,
 *   Websites, Categories, Notifications, Activity_Log, Time_Log,
 *   Holidays, Recycle_Bin, Settings, Backup_Log
 *
 * Status mapping (original -> application):
 *   COMPLETE   -> Completed     IN PROCESS -> In Progress
 *   SKIPPED    -> Skipped       blank      -> '' (review, NOT auto-activated)
 * Original values are never overwritten by the mapping; App_Tasks stores
 * the mapped status and the original status side by side for audit.
 *
 * One authoritative record per task: App_Tasks.TaskID is unique.
 * App_Tasks headings are the exact 23 Sheet headings (Task C):
 * TaskID, Title, Instructions, Website, Category, SlotID, ScheduledDate,
 * Priority, Designer, Owner, Status, OriginalStatus, OpenDate, CloseDate,
 * DesignerComment, ActualStart, CompletedAt, ElapsedMinutes, Version,
 * SourceRow, CreatedAt, UpdatedAt, UpdatedBy. Code must use those exact
 * strings — readTab_() keys rows by the exact heading, it never renames. The
 * original Daily Task tab is the historical source of truth and is never
 * deleted, replaced or overwritten. A controlled sync (Task C) mirrors
 * approved changes between Daily Task and App_Tasks; direct edits to
 * App_Tasks do not rewrite history rows.
 *
 * Concurrency: every write goes through withSheetLock_() (LockService
 * SCRIPT lock, 30 s — a standalone Apps Script project has no document,
 * so getDocumentLock() returns null and every write failed with
 * 'Cannot read properties of null (reading tryLock)' until this fix)
 * and stamps a monotonically increasing version
 * number on the record. Writers pass the version they read; a mismatch
 * throws 'Record changed by another user. Please reload.' — simultaneous
 * users cannot silently overwrite each other (see Tasks.gs).
 */

var DAILY_TASK_HEADINGS = ['T', 'TASK', 'INSTRUCTION', 'ASSIGN BY', 'DEPARTMENT',
  'PRIORITY', 'DESIGNER', 'STATUS', 'OPEN DATE', 'CLOSE DATE', 'DESIGNER COMMENT'];
var STATUS_MAP = { 'COMPLETE': 'Completed', 'IN PROCESS': 'In Progress', 'SKIPPED': 'Skipped' };

function openBook_() {
  var id = PropertiesService.getScriptProperties().getProperty('GRAPHICS_SHEET_ID');
  if (!id) throw new Error('Setup required.');
  return SpreadsheetApp.openById(id);
}

function getSheetOrThrow_(book, name) {
  var sheet = book.getSheetByName(name);
  if (!sheet) throw new Error('Expected tab missing: ' + name);
  return sheet;
}

/** Read a tab as an array of row objects keyed by heading (row 1). */
function readTab_(book, name) {
  var sheet = getSheetOrThrow_(book, name);
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2) return [];
  var values = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  var headings = values[0].map(function (h) { return String(h).trim(); });
  return values.slice(1).map(function (row, i) {
    var obj = { _row: i + 2 };
    headings.forEach(function (h, j) { obj[h] = row[j] === undefined ? '' : row[j]; });
    return obj;
  });
}

function readUsersTab_() {
  try {
    var book = openBook_();
    var rows = readTab_(book, 'Users');
    return rows.map(function (r) {
      return {
        email: r.Email || '',
        name: r.Name || '',
        role: r.Role || '',
        active: String(r.Active || '').toLowerCase() === 'true' ||
                String(r.Active || '').toLowerCase() === 'yes',
        status: r.Status || (String(r.Active || '').toLowerCase() === 'true' ? 'Active' : 'Disabled'),
        websites: splitList_(r.Websites),
        websitesView: splitList_(r.WebsitesView || r.Websites),
        websitesEdit: splitList_(r.WebsitesEdit || ''),
        overridesGranted: splitList_(r.OverridesGranted),
        overridesDenied: splitList_(r.OverridesDenied),
        _row: r._row
      };
    });
  } catch (e) {
    // Users tab does not exist yet (Task C not run) — fail closed: nobody
    // is authorised until the administrator creates the tab and the
    // initial Super Admin. Never fall back to an open default.
    return [];
  }
}

function splitList_(value) {
  if (!value) return [];
  return String(value).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
}

/** Map an original Daily Task STATUS value; blank stays blank for review. */
function mapStatus_(original) {
  var key = String(original || '').trim().toUpperCase();
  if (!key) return ''; // blank = review, never auto-activated
  return STATUS_MAP[key] || String(original).trim();
}

/** Append a row to a tab, creating the tab's headings on first use. */
function appendRow_(book, name, values) {
  var sheet = getSheetOrThrow_(book, name);
  sheet.appendRow(values);
  return sheet.getLastRow();
}

/** Script lock for all writes; throws if the lock cannot be obtained.
 * FIX 1 Dec 2026: getDocumentLock() returns null in a standalone
 * (non-container-bound) Apps Script project, so every write failed
 * with 'Cannot read properties of null (reading tryLock)'. getScriptLock()
 * is the correct lock for a standalone web app; it serialises writes
 * across all users of this script. */
function withSheetLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('The system is busy. Please try again.');
  try { return fn(); }
  finally { lock.releaseLock(); }
}

/** Asia/Karachi timestamp used everywhere (audit, activity, time log). */
function nowPk_() {
  return Utilities.formatDate(new Date(), 'Asia/Karachi', 'yyyy-MM-dd HH:mm:ss');
}
function todayPk_() {
  return Utilities.formatDate(new Date(), 'Asia/Karachi', 'yyyy-MM-dd');
}
