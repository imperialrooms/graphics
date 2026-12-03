/**
 * Slots.gs — month calendar grid, Super Admin month creation, member
 * booking, slot approval, slot-to-task linking (Task F, Workflow v2).
 *
 * THE GRID (live Slot tab, verified 2 Dec 2026): a MONTH CALENDAR.
 * Rows are dates 1..N with weekday names (Sundays are holidays);
 * columns are categories with website sub-columns:
 *   Sale Banners     -> All Websites            (1 column)
 *   Email campaign   -> YB, OXF  |  (IR, MB)    (2 columns)
 *   Blog Posts       -> YB, OXF, IR, MB, RP     (5 columns)
 *   Listing Images   -> YB, OXF, IR, MB, RP     (5 columns)
 * Those header labels are the Sheet's own words and are mirrored
 * exactly — they are NOT the stored website codes. Canonical codes
 * (user decision 2 Dec 2026, FIX_NOTES_WF2.md §15) are IMP, OXF,
 * YSB, MLB, RP; grid labels map to them at this file's boundary
 * (Database.gs GRID_ALIAS_: YB->YSB, IR->IMP, MB->MLB), so a booked
 * cell's stored Website is always canonical ('MLB', never 'MB').
 * Two header rows sit above each month's dates: category names, then
 * website labels. A cell holds a count ('2') or a booking note
 * ('Holiday sale banners - IR'); an empty cell is bookable. Footer
 * rows ('Skipped', 'Extra', 'web not assigned to anyone') are never
 * touched. The structure is mirrored, never redesigned.
 *
 * Rules (Workflow v2):
 * - Only the Super Admin creates slots: single App_Slots rows
 *   (createSlot, kept) and whole months (createSlotMonth, bulk).
 * - Members BOOK cells in the grid (slot.book): a filled cell is
 *   refused, never overwritten; booking writes the title into the
 *   cell AND creates an App_Slots row (Status 'Booked'). A booked
 *   cell needs no approval.
 * - approveSlot is kept for App_Slots rows created the old way
 *   (Pending -> Approved creates its task). A booked cell's task is
 *   created from the task form instead (the task links to the slot).
 * - Slot delete (Super Admin/Admin) clears the grid cell AND
 *   soft-deletes the App_Slots row (RecycleBin.gs).
 * - A slot id (S-001…) and its task id (TK-…) are different unique
 *   ids, linked by App_Tasks.SlotID / App_Slots.TaskID.
 */

var MONTH_ABBRS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Category -> website sub-columns, in Sheet order. The two header
 * rows of a new month are built from this; when an existing month's
 * headers are readable they are copied instead (see createSlotMonth). */
var SLOT_CATEGORIES_ = [
  { name: 'Sale Banners', sites: ['All Websites'] },
  { name: 'Email campaign', sites: ['YB, OXF', '(IR, MB)'] },
  { name: 'Blog Posts', sites: ['YB', 'OXF', 'IR', 'MB', 'RP'] },
  { name: 'Listing Images', sites: ['YB', 'OXF', 'IR', 'MB', 'RP'] }
];

/** Flat column list for one month block: [{col (1-based), category, site}].
 * Columns 1-2 are Date / weekday. */
function slotGridColumns_(categories) {
  var cols = [];
  var col = 3;
  (categories || SLOT_CATEGORIES_).forEach(function (c) {
    c.sites.forEach(function (site) {
      cols.push({ col: col++, category: c.name, site: site });
    });
  });
  return cols;
}

function monthAbbr_(month1to12) { return MONTH_ABBRS[month1to12 - 1]; }
function daysInMonth_(year, month1to12) { return new Date(year, month1to12, 0).getDate(); }
function weekdayName_(year, month1to12, day) { return WEEKDAYS[new Date(year, month1to12 - 1, day).getDay()]; }

/**
 * Read the whole Slot tab into blocks. A block starts at a header row
 * whose column A is 'Date' (category names in the row above) and runs
 * through the following date rows ('1 Dec' style in column A).
 * Footer rows and blank rows end a block and are never treated as dates.
 * Returns {headers: {catRow, siteRow} (first block's, or null),
 * blocks: [{monthAbbr, headerRow, firstDateRow, lastDateRow,
 * rows: [{row, dateText, weekday, cells: {col: value}}]}]}.
 * The Sheet stores no year in its date cells, so a block is identified
 * by its month abbreviation; the requested year is carried alongside
 * for display and for new months.
 */
function readSlotGrid_(book) {
  var sheet = getSheetOrThrow_(book, 'Slot');
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 3) return { headers: null, blocks: [] };
  var values = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  var blocks = [];
  var current = null;
  var headers = null;
  for (var r = 0; r < values.length; r++) {
    var row = values[r];
    var a = String(row[0] || '').trim();
    if (a === 'Date') {
      // Header row of a new month block; category names are one row up.
      if (current && current.rows.length) blocks.push(current);
      current = { monthAbbr: '', headerRow: r + 1, firstDateRow: 0, lastDateRow: 0, rows: [] };
      if (!headers) {
        headers = {
          catRow: r > 0 ? values[r - 1].slice() : [],
          siteRow: row.slice()
        };
      }
      continue;
    }
    var m = a.match(/^(\d{1,2})\s+([A-Za-z]{3})$/);
    if (m && current) {
      if (!current.firstDateRow) current.firstDateRow = r + 1;
      current.lastDateRow = r + 1;
      if (!current.monthAbbr) current.monthAbbr = m[2];
      var cells = {};
      for (var c = 2; c < row.length; c++) {
        if (String(row[c] || '').trim() !== '') cells[c + 1] = row[c];
      }
      current.rows.push({ row: r + 1, dateText: a, weekday: String(row[1] || '').trim(), cells: cells });
      continue;
    }
    // Any other row (blank, footer) ends the current block.
    if (current && current.rows.length) { blocks.push(current); current = null; }
    else if (current) { current = null; }
  }
  if (current && current.rows.length) blocks.push(current);
  return { headers: headers, blocks: blocks };
}

/** Column definition (category + site) for a sheet column in a block,
 * from the block's own header rows. Returns null for Date/weekday cols. */
function slotColumnDef_(grid, block, col) {
  if (col < 3) return null;
  var catRow = grid.headers ? grid.headers.catRow : null;
  var siteRow = grid.headers ? grid.headers.siteRow : null;
  // The first block's headers describe every block's layout (same columns).
  var category = '';
  var site = '';
  if (siteRow && siteRow[col - 1] !== undefined) site = String(siteRow[col - 1] || '').trim();
  if (catRow) {
    // Category headers are merged across their site columns: walk left
    // from this column until a non-empty category cell is found.
    for (var c = col - 1; c >= 2; c--) {
      var v = String(catRow[c] || '').trim();
      if (v) { category = v; break; }
    }
  }
  if (!category) {
    // Fall back to the canonical layout when headers are unreadable.
    var def = slotGridColumns_().filter(function (d) { return d.col === col; })[0];
    if (def) { category = def.category; site = site || def.site; }
  }
  if (!category) return null;
  return { col: col, category: category, site: site };
}

/** Website-scope check for one grid column. Group labels ('YB, OXF',
 * '(IR, MB)') pass when the user may view ANY of the group's codes;
 * 'All Websites' passes when the user may view any website at all.
 * Grid labels are mapped to canonical codes first (Database.gs
 * gridLabelToCodes_: 'YB, OXF' -> ['YSB', 'OXF']); the user's own
 * lists are canonicalised the same way (Auth.gs hasWebsiteAccess_).
 * Super Admin bypasses (requirePermission_ already passed for them). */
function slotCellAccess_(user, siteLabel) {
  if (!user) return false;
  if (isSuperAdmin_(user)) return true;
  var view = (user.websitesView || user.websites || []).map(function (c) { return canonicalCode_(c); });
  if (view.indexOf('*') !== -1) return true;
  var label = String(siteLabel || '').trim();
  if (label === 'All Websites') return view.length > 0;
  var codes = gridLabelToCodes_(label);
  for (var i = 0; i < codes.length; i++) {
    if (view.indexOf(codes[i]) !== -1) return true;
  }
  return false;
}

/**
 * The live Slot calendar for one month ('YYYY-MM'; default: current
 * PKT month). Lazy-loaded by the client only when the Slots page
 * opens — the dashboard never pays for it. Returns the month's grid
 * (dates down, categories/websites across, Sundays marked holiday)
 * with any booked cell's App_Slots SlotID attached, or found:false
 * when the Sheet has no grid for that month.
 */
function getSlotCalendar(month) {
  var user = requireAuthorisedUser_();
  var m = String(month || '').match(/^(\d{4})-(\d{2})$/);
  var now = new Date();
  var year = m ? Number(m[1]) : now.getFullYear();
  var mon = m ? Number(m[2]) : now.getMonth() + 1;
  var abbr = monthAbbr_(mon);
  var book = openBook_();
  var grid = readSlotGrid_(book);
  var block = null;
  grid.blocks.forEach(function (b) { if (b.monthAbbr === abbr) block = b; });
  if (!block) {
    return { ok: true, found: false, month: year + '-' + String(mon).padStart(2, '0'),
      label: abbr + ' ' + year, columns: slotGridColumns_(), days: [] };
  }
  // Booked cells -> their App_Slots row (for the delete button).
  var appSlots = [];
  try { appSlots = readTab_(book, 'App_Slots'); } catch (e) { /* App_Slots created in Task C. */ }
  var columns = slotGridColumns_();
  var days = block.rows.map(function (r) {
    var dayNum = parseInt(r.dateText.split(' ')[0], 10);
    var dateIso = year + '-' + String(mon).padStart(2, '0') + '-' + String(dayNum).padStart(2, '0');
    var cells = columns.map(function (def) {
      var value = r.cells[def.col] || '';
      var slotId = '', slotVersion = 1;
      if (value) {
        appSlots.forEach(function (s) {
          // Date match uses the same normaliser as findSlotGridCell_:
          // a stored Date may be ISO ('2026-12-03') or Sheet-style
          // ('3 Dec') — strict string equality silently dropped the
          // delete button (and the restore match) for the latter.
          var dp = slotGridDateParts_(s.Date);
          if (dp && dp.day === dayNum && dp.abbr === abbr && String(s.Title || '') === String(value) &&
              String(s.Category || '') === def.category && String(s.Status || '') !== 'Deleted') {
            slotId = s.SlotID || slotId;
            slotVersion = Number(s.Version || 1);
          }
        });
      }
      return { col: def.col, category: def.category, site: def.site, value: value, slotId: slotId, version: slotVersion };
    });
    return { date: dateIso, dateText: r.dateText, weekday: r.weekday,
      holiday: r.weekday === 'Sunday', cells: cells };
  });
  return { ok: true, found: true, month: year + '-' + String(mon).padStart(2, '0'),
    label: abbr + ' ' + year, columns: columns, days: days };
}

/**
 * Super Admin only: create a whole month's grid in the Slot tab.
 * input: {year, month (1-12), categories: [names]}. Appends the two
 * header rows + date rows 1..N AFTER the last existing date row (footer
 * rows shift down untouched in content; existing date rows are never
 * overwritten). Refuses when the month already exists. Sundays get the
 * same pink background as the existing Sunday rows.
 */
function createSlotMonth(input) {
  var user = requirePermission_('slot.create');
  if (!input || !input.year || !input.month) throw new Error('Year and month are required.');
  var year = Number(input.year), mon = Number(input.month);
  if (mon < 1 || mon > 12 || year < 2000 || year > 2100) throw new Error('Invalid year or month.');
  var wanted = (input.categories || []).map(function (c) { return String(c).trim(); }).filter(Boolean);
  var categories = SLOT_CATEGORIES_.filter(function (c) {
    return !wanted.length || wanted.indexOf(c.name) !== -1;
  });
  if (!categories.length) throw new Error('At least one category is required.');
  return withSheetLock_(function () {
    var book = openBook_();
    var grid = readSlotGrid_(book);
    var abbr = monthAbbr_(mon);
    var exists = grid.blocks.some(function (b) { return b.monthAbbr === abbr; });
    if (exists) throw new Error('The ' + abbr + ' grid already exists in the Slot calendar.');
    var sheet = getSheetOrThrow_(book, 'Slot');
    var lastDateRow = 0;
    grid.blocks.forEach(function (b) { lastDateRow = Math.max(lastDateRow, b.lastDateRow); });
    if (!lastDateRow) {
      // No grid at all yet: start below the existing header rows.
      lastDateRow = grid.headers ? 2 : 0;
    }
    var days = daysInMonth_(year, mon);
    var cols = slotGridColumns_(categories);
    // Header rows: copy the existing headers when readable, else build
    // them from the canonical category layout.
    var catHeader = [' ', ''];
    var siteHeader = ['Date', ''];
    if (grid.headers && grid.headers.catRow.length) {
      catHeader = grid.headers.catRow.slice();
      siteHeader = grid.headers.siteRow.slice();
    } else {
      // Build from the canonical layout: column A of the category row
      // is a blank (a 'Date' there would look like a second header row
      // to readSlotGrid_); the site row carries 'Date' in column A.
      var totalCols = 2 + cols.length;
      catHeader = []; siteHeader = [];
      for (var i = 0; i < totalCols; i++) { catHeader.push(''); siteHeader.push(''); }
      catHeader[0] = ' '; siteHeader[0] = 'Date';
      cols.forEach(function (d, j) {
        catHeader[d.col - 1] = (j === 0 || cols[j - 1].category !== d.category) ? d.category : '';
        siteHeader[d.col - 1] = d.site;
      });
    }
    var insertAt = lastDateRow + 1;
    sheet.insertRowsAfter(lastDateRow, 2 + days);
    sheet.getRange(insertAt, 1, 1, catHeader.length).setValues([catHeader]);
    sheet.getRange(insertAt + 1, 1, 1, siteHeader.length).setValues([siteHeader]);
    // Sunday background: reuse the existing Sunday rows' colour.
    var sundayBg = '#f4cccc';
    try {
      var bg = sheet.getRange(1, 1, lastDateRow, 1).getBackgrounds();
      for (var r = 0; r < bg.length; r++) {
        var wd = sheet.getRange(r + 1, 2).getDisplayValue();
        if (String(wd).trim() === 'Sunday' && bg[r][0]) { sundayBg = bg[r][0]; break; }
      }
    } catch (e) { /* fall back to the default pink */ }
    for (var d = 1; d <= days; d++) {
      var row = insertAt + 1 + d;
      var wd = weekdayName_(year, mon, d);
      sheet.getRange(row, 1).setValue(d + ' ' + abbr);
      sheet.getRange(row, 2).setValue(wd);
      if (wd === 'Sunday') sheet.getRange(row, 1, 1, Math.max(15, sheet.getLastColumn())).setBackground(sundayBg);
    }
    logAudit_('Slot month created', abbr + ' ' + year, 'categories=' + categories.map(function (c) { return c.name; }).join(', '));
    logActivity_('Slot month created', abbr + ' ' + year, user.email);
    return { ok: true, month: year + '-' + String(mon).padStart(2, '0'), days: days };
  });
}

/**
 * Book one empty grid cell (slot.book, every authorised role). Writes
 * the title into the cell AND creates an App_Slots row (Status
 * 'Booked'). A filled cell is refused, never overwritten. No approval
 * is needed for a booking.
 */
function bookSlotCell(input) {
  var user = requirePermission_('slot.book');
  if (!input || !input.date || !input.column || !input.title) {
    throw new Error('Date, column and title are required.');
  }
  var dateIso = String(input.date);
  var m = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error('Invalid date.');
  var col = Number(input.column);
  if (col < 3) throw new Error('That column is not a bookable slot column.');
  return withSheetLock_(function () {
    var book = openBook_();
    var grid = readSlotGrid_(book);
    var abbr = monthAbbr_(Number(m[2]));
    var block = null;
    grid.blocks.forEach(function (b) { if (b.monthAbbr === abbr) block = b; });
    if (!block) throw new Error('No slot grid exists for ' + abbr + '.');
    var dayNum = Number(m[3]);
    var dayRow = null;
    block.rows.forEach(function (r) {
      if (parseInt(r.dateText.split(' ')[0], 10) === dayNum) dayRow = r;
    });
    if (!dayRow) throw new Error('That date is not in the ' + abbr + ' grid.');
    if (dayRow.weekday === 'Sunday') throw new Error('Sundays are holidays — no slots.');
    var def = slotColumnDef_(grid, block, col);
    if (!def) throw new Error('That column is not a slot column.');
    if (!slotCellAccess_(user, def.site)) throw new Error('Access denied.');
    var sheet = getSheetOrThrow_(book, 'Slot');
    var current = sheet.getRange(dayRow.row, col).getDisplayValue();
    if (String(current || '').trim() !== '') {
      throw new Error('That slot is already booked: ' + current);
    }
    sheet.getRange(dayRow.row, col).setValue(String(input.title).trim());
    var id = nextId_(book, 'App_Slots', 'S-');
    // Stored Website is the CANONICAL code for the booked column
    // ('MB' -> 'MLB', 'YB, OXF' -> 'YSB, OXF', 'All Websites' -> '*');
    // the grid label itself is kept only in the audit text below.
    var website = canonicalWebsiteForGridSite_(def.site);
    appendRow_(book, 'App_Slots', [id, String(input.title).trim(), '',
      user.email, website, def.category, dateIso, 'P3', '', 'Booked', '', 1, nowPk_(), user.email]);
    logAudit_('Slot booked', id, def.category + ' / ' + def.site + ' ' + dateIso);
    logActivity_('Slot booked', id, user.email);
    return { ok: true, id: id, date: dateIso, category: def.category, site: website };
  });
}

/** Parse a stored App_Slots Date into {day, abbr} for grid matching.
 * Accepts ISO '2026-12-03' (what bookSlotCell stores) AND Sheet-style
 * '3 Dec' (what the Task C migration rows store) — the grid itself
 * carries no year, so the year is deliberately not part of the key.
 * Returns null when unparseable. Trims stray whitespace, which the
 * old strict ISO regex silently rejected (a silent restore no-op). */
function slotGridDateParts_(stored) {
  var s = String(stored || '').trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return { day: Number(m[3]), abbr: monthAbbr_(Number(m[2])) };
  var d = s.match(/^(\d{1,2})\s+([A-Za-z]{3})$/);
  if (d) return { day: Number(d[1]), abbr: d[2].charAt(0).toUpperCase() + d[2].slice(1).toLowerCase() };
  return null;
}

/** Find a grid cell by (date, category, site): {row, col} or null. */
function findSlotGridCell_(book, dateIso, category, site) {
  var parts = slotGridDateParts_(dateIso);
  if (!parts) return null;
  var grid = readSlotGrid_(book);
  var block = null;
  grid.blocks.forEach(function (b) { if (b.monthAbbr === parts.abbr) block = b; });
  if (!block) return null;
  var dayRow = null;
  block.rows.forEach(function (r) {
    if (parseInt(r.dateText.split(' ')[0], 10) === parts.day) dayRow = r;
  });
  if (!dayRow) return null;
  var cols = slotGridColumns_();
  // Compare by canonical site key: the stored Website may be a
  // canonical code ('MLB', 'YSB, OXF') while the grid label reads
  // 'MB' / 'YB, OXF' — both keys are 'MLB' / 'YSB,OXF'.
  var wantKey = canonicalSiteKey_(site);
  var wantCat = String(category || '').trim();
  for (var i = 0; i < cols.length; i++) {
    if (cols[i].category === wantCat && canonicalSiteKey_(cols[i].site) === wantKey) {
      return { row: dayRow.row, col: cols[i].col };
    }
  }
  return null;
}

/** Clear a booked grid cell (slot delete). Best effort: returns false
 * when no matching cell holds the title — the App_Slots soft delete
 * still goes ahead (RecycleBin.gs). */
function clearSlotGridCell_(book, slotRec) {
  try {
    var cell = findSlotGridCell_(book, slotRec.Date, slotRec.Category, slotRec.Website);
    if (!cell) return false;
    var sheet = getSheetOrThrow_(book, 'Slot');
    var current = sheet.getRange(cell.row, cell.col).getDisplayValue();
    if (String(current || '').trim() !== String(slotRec.Title || '').trim()) return false;
    sheet.getRange(cell.row, cell.col).setValue('');
    return true;
  } catch (e) { return false; }
}

/** Re-write a restored slot's title into its grid cell when the cell
 * is empty. Never overwrites a cell that now holds something else. */
function restoreSlotGridCell_(book, snap) {
  try {
    var cell = findSlotGridCell_(book, snap.Date, snap.Category, snap.Website);
    if (!cell) return false;
    var sheet = getSheetOrThrow_(book, 'Slot');
    var current = sheet.getRange(cell.row, cell.col).getDisplayValue();
    if (String(current || '').trim() !== '') return false;
    sheet.getRange(cell.row, cell.col).setValue(String(snap.Title || ''));
    return true;
  } catch (e) { return false; }
}

/** Single App_Slots row (old way) — Super Admin only in Workflow v2
 * (slot.create was removed from Admin/Manager/Task Owner). */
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

/**
 * Approve (or reject) a pending slot. Approval creates its task via
 * the shared Workflow v2 creator (Tasks.gs): the task takes the next
 * TK number and is dual-written to Daily Task; with a designer it
 * starts immediately (In Progress + Open Date), without one it queues.
 */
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
    var designerEmail = '';
    if (rec.Designer) {
      var d = getCallerRecordByEmail_(rec.Designer);
      if (d && d.role === 'Designer' && d.active) designerEmail = d.email;
    }
    var created = createAppTaskRecord_(book, {
      title: rec.Title, instructions: rec.Instructions, website: rec.Website,
      department: deptForWebsite_(rec.Website), category: rec.Category,
      slotId: slotId, date: rec.Date, priority: rec.Priority,
      designerEmail: designerEmail, ownerEmail: rec.Owner,
      assignByName: userNameByEmail_(book, rec.Owner), designerComment: ''
    }, user);
    // Link the slot back to the task it created (App_Slots.TaskID).
    setCell_(sheet, rec._row, 'TaskID', created.id);
    logAudit_('Task created from slot', created.id, 'slot=' + slotId);
    selectNextTaskForDesigner_(rec.Designer);
    return { ok: true, status: status, taskId: created.id };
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
