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
 * deleted, replaced or overwritten. Workflow v2 (2 Dec 2026): every app
 * task create/update ALSO mirrors its row into Daily Task in the exact
 * 11-column format (dual-write, Tasks.gs syncTaskToDaily_()) — the
 * user's 'backup' is this live Sheet sync, so the Sheet stays usable
 * if the app goes off. Soft delete marks the Daily Task row
 * ('[Deleted in app] ' prepended to DESIGNER COMMENT, STATUS
 * preserved); restore strips the marker and re-syncs it. Historical
 * rows are only ever touched through their own task's sync, never in bulk.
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

/** Department names (Daily Task) <-> website codes (App_Tasks).
 * CANONICAL codes, decided by the user 2 Dec 2026 (overrides the
 * Sheet's X-list legacy values MOON, ASP, SUP, BL, HAFA, which are
 * NOT used): IMP=Imperial, OXF=Oxford, YSB=Yorkshire, MLB=Moonlight,
 * RP=Rugs Pile. Inspire has NO code — it is stored as the literal
 * value 'Inspire' in App_Tasks.Website (see FIX_NOTES_WF2.md §15);
 * do not invent a code for it. A blank Website means a blank
 * department (historical rows with no department). */
var DEPARTMENTS_ = ['Imperial', 'Yorkshire', 'Oxford', 'Moonlight', 'Rugs Pile', 'Inspire'];
var DEPT_TO_CODE_ = { 'Imperial': 'IMP', 'Yorkshire': 'YSB', 'Oxford': 'OXF',
  'Moonlight': 'MLB', 'Rugs Pile': 'RP', 'Inspire': 'Inspire' };
var CODE_TO_DEPT_ = { 'IMP': 'Imperial', 'YSB': 'Yorkshire', 'OXF': 'Oxford',
  'MLB': 'Moonlight', 'RP': 'Rugs Pile', 'Inspire': 'Inspire' };
/** Grid-header aliases (live Slot tab column labels) -> canonical
 * codes. The Slot calendar's headers still read YB, OXF, IR, MB, RP
 * — the Sheet is mirrored as-is, never relabelled. These aliases live
 * ONLY at the grid boundary (Slots.gs): a booked cell's stored Website
 * is always the canonical code, and historical rows holding a legacy
 * code still resolve on READ (deptForWebsite_ / hasWebsiteAccess_).
 * Never write a legacy code as a stored Website value. */
var GRID_ALIAS_ = { 'YB': 'YSB', 'IR': 'IMP', 'MB': 'MLB', 'OXF': 'OXF', 'RP': 'RP' };
/** One code (canonical or legacy grid alias) -> canonical code. */
function canonicalCode_(code) {
  if (!code) return '';
  var c = String(code).trim();
  if (GRID_ALIAS_.hasOwnProperty(c)) return GRID_ALIAS_[c];
  return c;
}
/** Canonical codes for one grid site label: a single column ('MB'),
 * a group column ('YB, OXF' / '(IR, MB)'), or 'All Websites' (['*']).
 * Canonical codes pass through unchanged. */
function gridLabelToCodes_(label) {
  var l = String(label || '').trim();
  if (!l) return [];
  if (l === 'All Websites') return ['*'];
  return l.replace(/[()]/g, '').split(',').map(function (s) {
    return canonicalCode_(s);
  }).filter(Boolean);
}
/** Canonical stored Website for a booked grid cell: single columns
 * keep their code ('MB' -> 'MLB'); group columns keep the canonical
 * group ('YB, OXF' -> 'YSB, OXF'); 'All Websites' -> '*'. */
function canonicalWebsiteForGridSite_(label) {
  var codes = gridLabelToCodes_(label);
  if (!codes.length) return '';
  if (codes[0] === '*') return '*';
  return codes.join(', ');
}
/** Comparison key for a site label (grid label or stored value):
 * canonical codes joined by ',' — 'YB, OXF' and 'YSB, OXF' are the
 * same column; 'MB' and 'MLB' are the same column. */
function canonicalSiteKey_(label) {
  return gridLabelToCodes_(label).join(',');
}
function deptForWebsite_(website) {
  if (!website) return '';
  return CODE_TO_DEPT_[canonicalCode_(website)] || '';
}
function codeForDepartment_(department) {
  if (!department) return undefined;
  var d = String(department).trim();
  return DEPT_TO_CODE_.hasOwnProperty(d) ? DEPT_TO_CODE_[d] : undefined;
}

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
/** Sheet-style date text for Daily Task OPEN DATE / CLOSE DATE, e.g.
 * 'Tuesday, Dec 2' — the same text format the historical rows use
 * ('Thursday, Jul 17', 'Saturday, Dec 30'). Workflow v2 writes this
 * when a designer is assigned (open) and when a task completes (close). */
function todayTextPk_() {
  return Utilities.formatDate(new Date(), 'Asia/Karachi', 'EEEE, MMM d');
}
