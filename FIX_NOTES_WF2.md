# FIX NOTES — Workflow v2 (Version 12, 2 Dec 2026)

Rebuild of the production app around the team's REAL Slot / Daily Task
flow, as verified live on 2 Dec 2026 (screenshots + direct Sheet reads).
LOCAL FILES ONLY — nothing here has been pushed, deployed, or written
to the Sheet. Version 12 deploy + live test is the next step (push
approval needed first).

## 1. Login decision — GOOGLE STAYS

The user delegated the choice ('whichever is best, no issues,
perfect'). **Google login is the choice**, for these reasons:

- Real per-user identity: every server function reads
  `Session.getEffectiveUser().getEmail()` and gates on the Users tab,
  so the app always knows WHO acted. No manual email entry, no
  localStorage identity, no hidden buttons — all of which the original
  brief forbids.
- Roles enforced server-side, not in the UI. A hidden button is never
  the enforcement; `requireAuthorisedUser_()` /
  `requirePermission_()` run on every function.
- No passwords to store, manage, or reset; no anonymous deployment
  change (the deployment stays "Anyone with a Google Account",
  execute as "User accessing the web app").
- One-click AccountChooser links per user: `accounts.google.com/
  AccountChooser?continue=<exec URL>?view=app&Email=<user>` — verified
  live 2 Dec 2026 for the owner; it opens the app as that account
  even when other accounts are also signed in. (The multi-account
  Drive error — 'Sorry, unable to open the file at this time' — is
  bypassed by this link, because the request arrives as the right
  account. Ahmad's link was given to the user for his own browser
  test.)

**NOT implemented — shared password (e.g. 12345 for everyone).**
Anyone knowing it could act as anyone, including Super Admin, and
the app would lose all per-user identity, auditing, and role
enforcement. The code contains no shared password, no password field,
no `12345`.

## 2. Approval — assigning a designer STARTS the task immediately

This is a documented deviation from the original Task F brief (which
required a separate manager approval for slot confirmation). In the
team's real flow, the control point is slot planning: the Super Admin
creates the month grid, a member books a slot, and when the task is
created with a designer it starts right away — Status 'In Progress'
+ Open Date auto-set — exactly as the old Sheet flow. There is no
separate approval gate on tasks. `approveSlot()` remains only for
App_Slots rows created the old (single-slot) way; a booked grid cell
needs no approval.

## 3. Permission table (v2)

| Permission | Super Admin | Admin | Manager | Task Owner | Designer |
|---|---|---|---|---|---|
| task.create / task.edit.own / task.edit.all | ✓ | ✓ | ✓ | ✓ | ✓ (create, edit.own) |
| task.start / task.complete | ✓ | ✓ | ✓ | ✓ | ✓ |
| task.priority | ✓ | ✓ | ✓ | ✓ | ✓ |
| task.urgent | ✓ | ✓ | ✓ | — | — |
| task.delete | ✓ | ✓ | — | — | — |
| slot.view / slot.book | ✓ | ✓ | ✓ | ✓ | ✓ |
| slot.create (single + bulk month) | ✓ only | — | — | — | — |
| slot.approve / slot.delete | ✓ | ✓ | ✓ (approve) | — | — |
| trash.restore | ✓ | ✓ | — | — | — |
| users.manage / roles.manage / settings.manage / backup.export | ✓ | — | — | — | — |

Rules (Permissions.gs + Auth.gs):
- `slot.create` removed from Admin and Manager role lists — Super
  Admin only.
- `slot.book` is new, granted to every authorised role; booking is
  gated on it (`requirePermission_('slot.book', site)`).
- `slot.book` is an edit-scope permission (Auth.gs), so it requires
  the user's WebsitesEdit scope.
- All authorised roles get FULL daily-task add/edit/complete,
  Dashboard, My Tasks, Slots view + booking, notifications, reports.
  (Designer gained task.create / task.edit.own / task.priority;
  Task Owner gained task.priority / task.start / task.complete;
  Manager gained task.start / task.complete.)
- `task.delete` / `slot.delete` / `trash.restore` remain Admin-only.

## 4. App_Tasks ↔ Daily Task field map (dual-write)

Daily Task tab, 11 columns: T, TASK, INSTRUCTION, ASSIGN BY,
DEPARTMENT, PRIORITY, DESIGNER, STATUS, OPEN DATE, CLOSE DATE,
DESIGNER COMMENT.

| Daily Task column | Source (App_Tasks / Users) |
|---|---|
| T | TaskID — the same TK number (see §5) |
| TASK | Title |
| INSTRUCTION | Instructions |
| ASSIGN BY | Owner's NAME (Users.Name of the signed-in user; defaults to the signed-in user, options = active users' names) |
| DEPARTMENT | Department name — App_Tasks.Website code mapped back: YB→Yorkshire, OXF→Oxford, IR→Imperial, MB→Moonlight, RP→Rugs Pile; **Inspire has no code** — stored as Website '' and Department 'Inspire' (see §6) |
| PRIORITY | Priority (P1–P5) |
| DESIGNER | Designer's NAME (Users.Name), never the email |
| STATUS | Status map below |
| OPEN DATE | OpenDate text, Sheet format 'Weekday, Mon D' (e.g. 'Tuesday, Dec 2') |
| CLOSE DATE | CloseDate text, same format |
| DESIGNER COMMENT | DesignerComment |

### Status map (App_Tasks → Daily Task)

| App_Tasks Status | Daily Task STATUS |
|---|---|
| In Progress | IN PROCESS |
| Completed | COMPLETE |
| Queued | (blank) — not started yet |
| Ready to Start | (blank) — not started yet |
| Paused | IN PROCESS (the work did start) |
| Skipped | SKIPPED |

Original mapping the other way (Daily → App, Task C) is unchanged
(COMPLETE→Completed, IN PROCESS→In Progress, SKIPPED→Skipped,
blank→review, never auto-activated).

## 5. ID rule

- New tasks take the **NEXT TK number in the Daily Task sequence**,
  read live at runtime: `nextDailyTaskId_()` scans column A for
  `TK-####`, takes the max, +1. After TK-2229 comes TK-2230 — the
  Sheet is the authority; nothing is hardcoded.
- App_Tasks.TaskID uses the **SAME TK number**. New tasks stop using
  the T- prefix (the soft-deleted T-1360…T-1364 test tasks stay as
  they are — they are test records in the Recycle Bin).
- The 873 ID-only stubs hold TK numbers and count toward the max, so
  skipping them would collide. The 2 blank-ID rows are never given an
  ID by the app; they need an architect/user decision.
- App_Tasks.SourceRow records the Daily Task row number on create;
  updates write ONLY that row (after verifying the row still holds
  the same T value). A pre-v2 task with no Daily row gets one appended
  and SourceRow recorded; `repairDailySync()` (admin, task.edit.all)
  rebuilds missing mirrors for any task.

## 6. Open gaps (do NOT invent)

- **Inspire has no website code.** The department is stored as the
  literal 'Inspire' (Website '' in App_Tasks). An Inspire task passes
  website-scope checks by its literal value; it is not filed under
  any of IMP/OXF/YSB/MLB/RP. The architect must confirm a code (or
  confirm 'Inspire' stays codeless) before any code is invented.
- Department → website mapping (canonical, user decision 2 Dec 2026,
  see §15): IMP=Imperial, OXF=Oxford, YSB=Yorkshire, MLB=Moonlight,
  RP=Rugs Pile. The Sheet X-list legacy values (MOON, ASP, SUP, BL,
  HAFA) are NOT used.
- Historical Designer values are NAMES (Ahmad/Adil/Hasnain), not
  emails. The app's designer fields use Users-tab emails internally
  and write names to Daily Task; historical rows are untouched.
- Historical dates are year-less text ('Thursday, Jul 17'); the app
  writes the same text format and never normalises old values.

## 7. Slot grid model + booking rules

The Slot tab is a MONTH CALENDAR GRID, not a task list. The app
mirrors its structure (never redesigns it):

- Rows = dates 1..N with weekday names; **Sundays are holidays**
  (pink in the Sheet; the app renders them holiday-red).
- Columns = categories with website sub-columns:
  - Sale Banners — All Websites (1 column)
  - Email campaign — YB, OXF | IR, MB (2 columns)
  - Blog Posts — YB, OXF, IR, MB, RP (5 columns)
  - Listing Images — YB, OXF, IR, MB, RP (5 columns)
- Two header rows sit above each month's dates (categories, then
  websites); a month is a block of 2 header rows + date rows.
  Footer rows 'Skipped', 'Extra', 'web not assigned to anyone' sit
  below the last month and are NEVER touched.
- A cell holds a count ('2') or a booking note; an empty cell is
  bookable.

### Server (Slots.gs)

- `getSlotCalendar(month)` — reads the grid for 'YYYY-MM' (default:
  the Sheet's current month; never assumes Dec 2026). Returns
  { found, month, monthName, columns, rows: [{ date, dateIso, day,
  isSunday, cells: [{ col, category, site, value, slotId, version }] }] }.
  A cell that matches an App_Slots row (same Date + Title + Category)
  carries its SlotID + Version for the delete button. `found:false`
  when the month has no date rows.
- `createSlotMonth(year, month, categories)` — Super Admin only
  (`slot.create`). Refuses with a clear message when the month already
  exists. Appends the two header rows + date rows 1..N AFTER the last
  existing date row (footer rows shift down untouched in content),
  reusing the Sheet's own headers when readable, weekday names from
  `Utilities.formatDate`, Sunday background reused from an existing
  Sunday row (fallback #f4cccc).
- `bookSlotCell(month, date, col, title)` — gated on `slot.book` and
  on the cell's website scope. **Refuses a filled cell and Sundays
  with a clear message — never overwrites.** Writes the title into
  the grid cell AND creates an App_Slots row (SlotID = next S- number,
  Title, Date, Category, Website, Owner = signed-in user, Status
  'Booked'). No approval needed.
- `createSlot()` (old single-slot path) unchanged; `approveSlot()`
  now creates the task through the v2 creator (TK ID + dual-write;
  assigning a designer starts it immediately).
- Slot delete (Super Admin/Admin): clears the grid cell AND
  soft-deletes the App_Slots row (RecycleBin.gs, best effort with an
  audit note if the cell clear fails). Restore re-fills the cell
  only when it is still empty — it never overwrites a cell that now
  holds something else.
- `getSlots()` / `paginate_()` unchanged for the App_Slots list view.

### Client (Scripts.html + Index.html + Styles.html)

- Slots page renders the live grid (two grouped header rows, date
  rows, booked cells, empty cells clickable, Sundays marked holiday).
  The grid loads ONLY when the Slots page opens (lazy).
- Click an empty cell → booking dialog (`#bookDialog`, title input)
  → `doBook()` → `bookSlotCell()`. Filled cells show the title (+ ×
  delete when the user holds `slot.delete`).
- Super Admin only: 'New slot' (old single form) and 'Create month'
  (year/month/category checkboxes). Other roles never see them.
- Task form (`openForm('task')`) builds fields dynamically: Title,
  Instructions, Assign By (defaults to signed-in user's name),
  Department, Priority P1–P5, Designer (active Designers by name,
  'Unassigned' allowed), optional booked-slot link, Designer Comment.
- Lists show Assign By as NAMES (`listMembers()` / `nameOf()`), not
  owner emails. Status filter gained 'Skipped'.

## 8. Task flow v2 (Tasks.gs)

- **Create WITH a designer:** Status 'In Progress', OpenDate = now
  in PKT in the Sheet text format ('Weekday, Mon D'), ActualStart =
  now. One In Progress task per designer is enforced (a second create
  with the same designer is refused — the old Sheet flow had the
  designer start immediately, so they can only be on one task).
- **Create WITHOUT a designer:** Status 'Queued', no Open Date.
- **Assign designer to a task:** Queued/Ready → In Progress +
  OpenDate/ActualStart set (when blank); In Progress keeps its
  original Open Date; Paused stays Paused; finished tasks refuse.
- **Re-assign of an In Progress task** keeps the original Open Date
  (never overwritten). Pause and resume also keep it.
- **Complete:** Status 'Completed', CloseDate/CompletedAt = now
  (CloseDate in Sheet text format).
- **Urgent (Queue.gs `markUrgent`):** pauses the designer's current
  task, sets the urgent one P1 + Ready to Start, and mirrors the
  urgent task to Daily Task.
- All of start / pause / resume / complete / update / assign /
  priority mirror to Daily Task (see §9).

## 9. Dual-write failure behaviour (the safe choice)

**App_Tasks is written FIRST, Daily Task second.** The alternative
(Daily first) would leave orphan rows in the original tab with no
matching app record — worse, because the original tab is the
user-visible Sheet of record.

- **On create:** if the Daily append fails, the just-appended
  App_Tasks row is DELETED (rollback), a FAILED audit row is logged,
  and the error is thrown. No half-created task survives.
- **On update / assign / priority / start / pause / resume /
  complete / urgent:** if the Daily write fails, the App_Tasks row is
  restored from a pre-change snapshot (best effort, all 23 columns),
  a FAILED audit row is logged ('Daily Task sync failed'),
  Super Admins are notified in-app, and the error is thrown. The
  App and the Sheet never silently diverge.
- **Side-effect ordering:** the Daily sync now runs BEFORE the
  audit/time-log rows and notifications for the change, so a
  rolled-back change never leaves a 'Task started/completed' audit
  row or a 'New task' notification behind. (The sync-failed audit row
  is the exception — it is the record of the failure itself.)
- **Soft delete:** does NOT alter the Daily Task row. The old Sheet
  has no deleted marker; the app's Recycle Bin is the record. Restore
  re-syncs the Daily row from the restored record (failure is
  audit-logged + alerted, restore still succeeds).
- **SourceRow trust:** `syncTaskToDaily_()` trusts SourceRow only
  after verifying that row still holds the same T value; otherwise it
  searches by T, and appends + records SourceRow when no Daily row
  exists.

## 10. Speed notes

- Calendar grid reads ONLY when the Slots page opens (lazy);
  dashboard unchanged; pagination stays 25 rows.
- NO new polling and NO new load-time server calls were added.
  The Slots page already called `getSlots()` on open; it now calls
  `getSlotCalendar()` instead of `getSlots()` for the grid, and the
  'All Slots' list is a second lazy section (loaded on 'Show all
  slots' click).
- The night trigger backups (Task H) run server-side on time-driven
  triggers and never touch page load. Nothing in this change makes
  the app open slower.

## 11. Files changed

| File | Lines | Change |
|---|---|---|
| apps-script/Tasks.gs | 738 | v2 task flow, dual-write helpers, TK IDs, rollback |
| apps-script/Slots.gs | 481 | Grid read, bulk month create, cell booking |
| apps-script/Permissions.gs | 110 | `slot.book`, slot.create Super Admin only |
| apps-script/Auth.gs | 132 | `slot.book` is edit-scope |
| apps-script/Database.gs | 172 | Dept↔code maps, `todayTextPk_()` |
| apps-script/Queue.gs | 158 | P5; urgent mirrors to Daily Task |
| apps-script/RecycleBin.gs | 288 | Grid-cell clear on delete; re-sync on restore |
| apps-script/Settings.gs | 272 | `listMembers()` |
| apps-script/Scripts.html | 589 | v2 form, calendar grid, booking dialog, names |
| apps-script/Index.html | 50 | JS-built form; booking dialog |
| apps-script/Styles.html | 14 | Grid calendar styles |
| docs/DATABASE.md | 233 | Dual-write mapping, status map, ID rule, grid, permissions v2 |
| docs/DEPLOYMENT.md | 243 | §8 Workflow v2 deploy + checklist |
| FIX_NOTES_WF2.md | — | This file |

Unchanged: Code.gs, AuditLog.gs, Backup.gs, Notifications.gs,
appsscript.json, tests/, docs/AUTH.md, docs/DEPLOYMENT.md §§1–7,
FIX_NOTES.md, FIX_NOTES_G.md, FIX_NOTES_H2.md.

## 12. Verification (local, 2 Dec 2026)

- `node --check` passes on every changed .gs file and on the
  extracted Scripts.html script block (43,051 bytes).
- Greps clean: no `getDocumentLock()` calls (only the pre-existing
  comment in Database.gs noting the Version 7 fix), no hardcoded
  Sheet/deployment/script IDs or emails, no native `confirm()` /
  `alert()` / `prompt()` calls (only comments and the in-app dialog
  names), no '12345', no Teams / MailApp / sendEmail.
- No dangling references: the static form fields were removed from
  Index.html; `designerSelect` no longer appears anywhere.
- RecycleBin.gs and Settings.gs were re-checked after their edits.
- Two review fixes applied before sign-off: (1) audit/time-log/
  notification side effects now run AFTER the Daily sync in all
  lifecycle functions, so a rolled-back change leaves no false audit
  trail; (2) `updateTask`'s change log only lists fields actually
  being changed; (3) `markUrgent` now mirrors the urgent task to
  Daily Task.

## 13. Live-test checklist — Version 12 (NOT yet run; needs deploy)

Prerequisites: push this branch (approval needed), deploy as
Version 12 from the Apps Script editor, confirm the deploy number.
Test as the Super Admin (imperialrooms2@gmail.com) in a clean
single-account browser profile, then — only when the user says so —
with Designer Ahmad in his own session.

1. **App loads, no regression:** Dashboard counts unchanged
   (1,344 baseline), no new load-time calls, load time not worse
   than Version 11.
2. **Create task WITH a designer:** App_Tasks row + Daily Task row
   appear with the SAME next TK number (TK-2230 or the next unused),
   status IN PROCESS, Open Date set to today in Sheet text format,
   Assign By = signed-in user's name, Designer = designer's name.
3. **Create task WITHOUT a designer:** Status Queued, Daily Task
   status blank, no Open Date.
4. **Complete the task:** Daily Task CLOSE DATE + COMPLETE; App_Tasks
   CloseDate/CompletedAt set.
5. **Re-assign an In Progress task:** Open Date does NOT change.
6. **Slot Calendar:** opens the live Dec 2026 grid (dates, categories,
   Sundays holiday). Book an empty cell → title appears in the cell
   AND an App_Slots row exists (Status 'Booked'). Book a FILLED cell
   → refused with a clear message, cell unchanged.
7. **Permissions:** a member (non-Super Admin) sees NO slot-create
   controls; Super Admin sees 'Create month' + 'New slot'.
8. **Bulk month create:** create a test month (e.g. Jan 2027) →
   new date rows appear AFTER the last existing date row, no existing
   row touched, footer rows intact; creating the same month again is
   refused. (Delete the test month's rows only with user approval —
   they are real Sheet rows.)
9. **Delete + restore:** soft-delete a test task → Daily Task row
   UNCHANGED, Recycle Bin holds it; restore → Daily row re-synced.
   Slot delete clears the grid cell; restore re-fills it.
10. **No historical row touched:** re-verify Daily Task counts
    (1,344 live rows) and Slot grid values after all tests; the only
    Daily Task changes are the test tasks' own rows.

## 14. Known limits / follow-ups for the architect

- The calendar reads the whole Slot tab grid in one call
  (getValues on the date rows) — fine for a month grid; if the tab
  grows to many months, `getSlotCalendar` should read only the
  requested month's block.
- `getSlotCalendar` matches grid cells to App_Slots rows by
  Date+Title+Category; two cells with the same title on the same date
  in the same category would both claim the same SlotID. Booking
  titles are free text — a future tightening could store the SlotID
  in a hidden cell note.
- One-In-Progress-per-designer is enforced on create/assign; the
  queue's auto-promotion (`selectNextTaskForDesigner_`) respects it.
- The old 'Approve slot' path still exists for App_Slots rows made
  the old way; booked grid cells skip approval by design.
- App_Slots header-like rows and the 873 ID-only stubs still need
  the architect's review (unchanged from Task C).

## 15. Canonical SHOP codes + Assign By live list (2 Dec 2026, follow-up)

The user confirmed the canonical SHOP list: **IMP, OXF, YSB, MLB, RP**
— exactly 5 codes for the 5 departments: Imperial→IMP, Oxford→OXF,
Yorkshire→YSB, Moonlight→MLB, Rugs Pile→RP. This OVERRIDES the
Sheet X-list legacy values (MOON, ASP, SUP, BL, HAFA are not used).

### Why the code changed

The WF2 build used the Slot calendar's header abbreviations
(YB/OXF/IR/MB/RP) as the stored website codes. The user then
confirmed the canonical list, which differs in three places
(YB→YSB, IR→IMP, MB→MLB). The stored code set is now IMP/OXF/YSB/
MLB/RP everywhere a code is stored or checked (Database.gs maps,
Permissions.gs `WEBSITES`, task/slot forms and filters, docs).

### Grid aliases (the only place the old codes survive)

The Slot tab's headers still read YB, OXF, IR, MB, RP — the Sheet is
mirrored as-is, never relabelled. Aliases live ONLY at the grid
boundary (Database.gs `GRID_ALIAS_` + `gridLabelToCodes_()` /
`canonicalWebsiteForGridSite_()` / `canonicalSiteKey_()`):

| Grid header label | Canonical code |
|---|---|
| YB | YSB |
| IR | IMP |
| MB | MLB |
| OXF | OXF |
| RP | RP |
| 'YB, OXF' (group column) | 'YSB, OXF' (stored group value) |
| '(IR, MB)' (group column) | 'IMP, MLB' (stored group value) |
| All Websites | '*' (stored value) |

- `bookSlotCell()` stores the canonical code for the booked column
  (a Blog Posts MB cell books as Website 'MLB'); the grid label
  itself is kept only in the audit text.
- `findSlotGridCell_()` / `clearSlotGridCell_()` /
  `restoreSlotGridCell_()` compare by canonical site key, so a slot
  stored as 'MLB' still finds its 'MB' grid cell (and vice versa).
- `slotCellAccess_()` and `hasWebsiteAccess_()` canonicalise both
  the record's website and the user's lists before comparing, so a
  group value passes when the user may view ANY of its codes, and
  historical rows stored with a legacy code ('YB') still resolve to
  their department and stay visible under the canonical code
  (`deptForWebsite_()` canonicalises on read; `normaliseTask_()`
  returns the canonical code for display/filtering).
- No code WRITES a legacy code as a stored Website value anywhere.

### Assign By — live SALE PERSON list (Daily Task V column)

The task form's Assign By dropdown is now the 9 SALE PERSON names
from the Daily Task tab's protected V-column list, verified live
2 Dec 2026 (identical in Graphics Automation and in the user's
reference copy 'Copy of Graphics - WWW 2026'): Miss Annie, Rizwana
Nasir, Maham Khalid, Abubakar, Zeeshan, Arslan, Muzamil, Sharjeel,
Usman. (Maham Khalid, Zeeshan and Usman were not in the earlier
Assign By values — they come from this list.)

- Server: `listSalePersons()` (Settings.gs) reads
  `'Daily Task'!V2:V20` at runtime, in order, non-empty values; it
  falls back to the 9 names above only if the read fails or the
  column is empty. The team maintains the list in the Sheet — no
  code change needed to add a name.
- Client: the dropdown starts blank ('Select your name'); the
  last-chosen name is remembered in localStorage
  (`graphics-assignBy` — a display preference only, same pattern as
  dark mode, never auth). The Users.Name default from WF2 is replaced
  by this: Users names ('Imperial Rooms', 'Ahmad') are not sale
  persons. `listMembers()` stays for name display elsewhere.
- Server (Tasks.gs `createTask`): the chosen name is written to the
  Daily Task ASSIGN BY column unchanged; it resolves to an owner
  email only when it matches a Users member — a sale person with no
  Users account keeps the signed-in user as owner.
- Re-sync preservation: App_Tasks stores only the owner email, so
  `syncTaskToDaily_()` now preserves the ASSIGN BY name already in
  the Daily row instead of re-deriving it from the owner (which
  would have overwritten e.g. 'Maham Khalid' with the owner's Users
  name on the first update/assign/complete).

### Department dropdown (unchanged shape)

The 5 WEBSITE names (Imperial, Oxford, Yorkshire, Moonlight, Rugs
Pile) plus Inspire (kept as a department with no code, as in WF2).
Designer dropdown unchanged (Ahmad, Hasnain, Adil — from Users
Designers, names match the Y list).

### Verification (local, 2 Dec 2026)

- `node --check` passes on every changed .gs file and on the
  extracted Scripts.html script block.
- Greps clean: no 'YB'/'IR'/'MB' as stored website codes outside the
  grid-alias map and comments; no hardcoded Sheet/deployment/script
  IDs or emails; no '12345'; no native `confirm()`/`alert()`/
  `prompt()` calls; no `getDocumentLock()` calls.

### Updated live-test checklist items (Version 12)

- Create a task with Department Moonlight → App_Tasks Website
  'MLB' and Daily Task DEPARTMENT 'Moonlight'.
- Create a task with Assign By 'Maham Khalid' → Daily Task ASSIGN
  BY 'Maham Khalid'; then change its priority → Daily Task ASSIGN BY
  still 'Maham Khalid' (not overwritten with the owner's name).
- Assign By dropdown shows all 9 sale person names; the last-chosen
  name is pre-selected on the next new-task form.
- Book a Blog Posts MB cell → App_Slots Website 'MLB' and the grid
  cell still shows the title under the 'MB' header; delete the slot
  → the 'MB' cell clears.
- Website filter 'YSB' shows historical Yorkshire tasks stored as
  'YB' alongside new ones stored as 'YSB'.

## 16. Tomorrow's slot reminder — ~17:30 PKT (2 Dec 2026, follow-up)

The user: the person whose slot is tomorrow must add the task TODAY,
and at 5:30 PM Pakistan time today they must be shown a notification
so that while working they immediately know "I have to add this task
now".

### Design (implemented)

- New GLOBAL server function `runTomorrowSlotReminder()` in
  Notifications.gs — global so it can run from the editor for
  testing and be the trigger's function. It never throws uncaught:
  any failure is logged to Activity_Log and the function returns
  `{ok: false, …, error}`.
- **Dates in Asia/Karachi:** today = `todayPk_()` ('yyyy-MM-dd');
  tomorrow = today + 1 calendar day, built at noon so a
  script-timezone offset can never shift the date when it is
  formatted back to Asia/Karachi. Both are formatted with
  `Utilities.formatDate(…, 'Asia/Karachi', …)`.
- **Sunday rule:** if tomorrow is a Sunday, the function logs
  'tomorrow is Sunday — no slots' and returns with no notifications
  (`{ok: true, notified: 0, …, note: 'tomorrow is Sunday'}`).
  Sundays are holidays; booking refuses them.
- **Who is reminded:** App_Slots rows with Date == tomorrow (ISO
  yyyy-MM-dd, as stored by `bookSlotCell`) and Status 'Booked'. The
  recipient is the slot's Owner (the booker) only — NOT the designer
  (the designer is notified when the task is created, the existing
  flow). The notification goes through the existing `notifyUser_()`
  path, so it lands in the Notifications tab in the exact live
  6-column order (NotificationID, RecipientEmail, Text, TaskID,
  Time, Read) and appears in the centre with bell + sound.
- **Text:** `Reminder: tomorrow (Wednesday, Dec 3) your slot "Blog
  Posts — MLB" is due: "Holiday sale banners - IR". Add the task
  today so the designer can start it tomorrow. [S-1234]` — the slot's
  Title, Category, canonical Website, weekday + date, and the
  SlotID marker `[S-…]` (the marker is what dedupe matches on).
- **Skip if the task is already added:** a non-deleted App_Tasks row
  with SlotID == the slot's SlotID means the task exists — no
  reminder.
- **Dedupe:** one reminder per slot per day. Before notifying, the
  function reads the Notifications tab and skips the slot when a row
  already exists today for the same recipient whose Text contains
  the same `[S-…]` marker (Time starts with today's PKT date).
- **Legacy grid cells:** tomorrow's grid row is read with
  `readSlotGrid_()`; every non-empty cell with NO matching
  App_Slots row (matched the same way `getSlotCalendar()` does:
  Date + Title + Category, non-deleted) is collected. If any exist,
  ONE summary notification goes to all Super Admins via the existing
  `notifySuperAdmins_()` helper (Backup.gs), listing the date and
  each cell as `category / site — cell text`. If none, no admin
  message is sent.
- **Lock:** the whole read + notify sequence runs inside
  `withSheetLock_()` (script lock — never `getDocumentLock()`).
  The function returns `{ok, notified, skipped, adminNotified}` and
  writes an Activity_Log row (`Tomorrow-slot reminder sent`,
  `notified=… skipped=… adminNotified=… legacyCells=…`).
- **Trigger (NOT created by this change):** function
  `runTomorrowSlotReminder`, time-driven, daily, Day timer
  17:00–18:00, timezone Asia/Karachi, installed under the owner's
  account — same as the backup triggers (docs/DEPLOYMENT.md §9).
  **An exact 17:30 is NOT possible:** Apps Script day timers fire
  sometime inside the chosen hour, so the reminder lands between
  17:00 and 18:00 PKT. Say "around 5:30 PM", never "at 17:30 sharp".

### Delivery limits (honest)

The in-app notification centre is the delivery channel: bell + sound
when the app is open; a desktop alert only if the tab is open and
the browser permission allows it. **A closed browser gets nothing**
— there is no push service, no email, no Teams, and none is added
here. The reminder stays in the centre (and in Activity_Log) and is
visible the next time the user opens the app.

### Permission gate (a correction to the first design)

The brief said the function is trigger/editor-only and must not be
callable from the client, "so do not expose it in Scripts.html".
That alone is NOT a gate: `google.script.run` can call any global
function in the project, whether or not the HTML mentions it — the
codebase's own invariant is that every public server function gates
itself (Auth.gs). So `runTomorrowSlotReminder()` ALSO calls
`requirePermission_('notification.remind')`, a new permission in
Permissions.gs (`ALL_PERMISSIONS` + Admin role; Super Admin gets it
via `ALL_PERMISSIONS`). The gate passes for the trigger owner and
for a manual editor run by an admin, and fails closed for anyone
else. The live Permissions tab (75 rows, Task C) does not drive the
gate — code resolves built-in roles from `ROLE_PERMISSIONS` — so no
Sheet change is needed for the gate to work; the admin may add a
`notification.remind` row to the tab when it is next edited, for the
record. It is still NOT listed in Scripts.html.

### Files changed (follow-up)

| File | Lines | Change |
|---|---|---|
| apps-script/Notifications.gs | 87 → 224 | `runTomorrowSlotReminder()` + `tomorrowSlotReminder_()` + `tomorrowLegacyCells_()` |
| apps-script/Permissions.gs | 110 → 117 | `notification.remind` permission (Super Admin + Admin) |
| docs/DEPLOYMENT.md | 243 → 320 | New §9: reminder trigger setup, exact-minute limitation, manual test |
| tests/manual-test-checklist.md | 65 → 75 | Reminder cases R1–R5 |
| FIX_NOTES_WF2.md | 490 → 616 | This §16 |

### Verification (local, 2 Dec 2026)

- `node --check` passes on every changed .gs file.
- Greps clean: no hardcoded Sheet/deployment/script IDs or emails;
  no '12345'; no native `confirm()` / `alert()` / `prompt()` calls;
  no `getDocumentLock()` calls; no `runTomorrowSlotReminder` in
  Scripts.html (no client exposure).

### Live-test checklist (Version 12+ — needs deploy, then a manual run)

a. **Book a test slot for tomorrow**, run
   `runTomorrowSlotReminder()` manually from the editor, verify the
   booker gets the notification with the right date/title/SlotID.
b. **Run it again**, verify NO duplicate notification.
c. **Create the task for that slot**, run it again, verify NO
   reminder.
d. **Verify a legacy grid cell for tomorrow** (if any) produces the
   Super Admin summary only.
e. **Sunday check (when tomorrow is a Sunday):** run it, verify the
   log says 'tomorrow is Sunday' and nothing is sent.
Then soft-delete the test task + test slot via the app and verify
the Dashboard is back to the 1,344 baseline. The daily trigger
itself is created by the deploy task (docs/DEPLOYMENT.md §9) — it
was NOT created by this change.

### Reminder time made selectable in Settings (2 Dec 2026 17:46 PKT — supersedes the day-timer plan above)

The user: the reminder time must NOT be fixed anywhere — the team
must be able to select the time themselves in the app's Settings.
Nothing about the time is hardcoded. This subsection changes the
design above; the rest of §16 (who is reminded, skip rules, dedupe,
legacy cells, delivery limits, permission gate) is unchanged.

- **Settings key `ReminderTime`**, value `HH:MM` in 24-hour
  Asia/Karachi time, in the Settings tab (Key, Value, Notes — the
  live 3-column layout) like the other Settings keys. Default
  `17:30` when the key is missing or unreadable. The default is the
  ONLY `17:30` literal in code (Settings.gs
  `REMINDER_TIME_DEFAULT_`); the time itself is never hardcoded
  anywhere else.
- **Server (Settings.gs):** `getReminderTime()` (returns the stored
  value or the default) and `setReminderTime(time)` — validates
  HH:MM (00:00–23:59) and writes via the existing `saveSetting()`.
  Both are gated on the existing `settings.edit` permission (Super
  Admin + Admin); no new permission was invented. The trigger path
  reads through the internal `reminderTimeValue_()` (same
  `getSettingValue_()` helper as the other Settings keys).
- **Client (Scripts.html, Settings page):** a "Slot reminders"
  section (shown only to `settings.edit` holders) with a time input
  (`<input type="time">`) that loads the current value when the
  Settings page opens, and a Save button (`saveReminderTime()`)
  that toasts success/failure. No native `confirm()` / `alert()` /
  `prompt()`.
- **Early exit in `runTomorrowSlotReminder()` (Notifications.gs):**
  at the START — after the `notification.remind` gate, before the
  sheet lock — it reads the configured time and the current PKT time
  as `HH:MM`. If now < configured time it returns `{ok: true, sent:
  false, reason: 'before configured reminder time'}` WITHOUT reading
  App_Slots / Notifications / the grid (no Sheet reads at all on the
  early path, apart from the one small Settings read; no lock, no
  audit row). At/after the configured time the existing logic runs
  unchanged. The existing once-per-day dedupe still guarantees at
  most one reminder per slot per day even if the time is changed
  later in the day.
- **Trigger design change (NOT created by this change):** the trigger
  is NO LONGER a daily 17:00–18:00 day timer (that was the plan in
  the §16 history above). It is a **15-minute interval trigger**
  (`everyMinutes(15)`) on `runTomorrowSlotReminder`, so the reminder
  lands within 15 minutes after whatever time the team chose. The
  15-minute cadence is cheap because of the early exit: most runs
  cost one small Settings read and nothing else. **Exact-minute
  honesty still applies:** the reminder lands within 15 minutes
  after the chosen time, never exactly on it — do not promise the
  chosen minute sharp.
- `runTomorrowSlotReminder()` stays gated on
  `notification.remind` and is NOT exposed in Scripts.html — only
  `getReminderTime()` / `setReminderTime()` are client-callable.

### Files changed (time-selectable reminder)

| File | Lines | Change |
|---|---|---|
| apps-script/Settings.gs | 294 → 330 | `REMINDER_TIME_DEFAULT_`, `isReminderTime_()`, `reminderTimeValue_()`, `getReminderTime()`, `setReminderTime()` |
| apps-script/Notifications.gs | 224 → 236 | Early exit in `runTomorrowSlotReminder()`; header comment rewritten (no fixed time) |
| apps-script/Permissions.gs | 117 → 117 | Comment only (no `~17:30` literal left) |
| apps-script/Scripts.html | 610 → 630 | "Slot reminders" Settings section + `saveReminderTime()` |
| docs/DEPLOYMENT.md | 320 → 346 | §9 rewritten: selectable time, 15-minute trigger, early exit, new test step 7 |
| tests/manual-test-checklist.md | 85 → 89 | Reminder cases R6–R9 |
| FIX_NOTES_WF2.md | 777 → 872 | This §16 subsection |

### Verification (local, 2 Dec 2026)

- `node --check` passes on every changed `.gs` file and on the
  extracted Scripts.html script block.
- Greps clean: no hardcoded Sheet/deployment/script IDs or emails;
  no `12345`; no native `confirm()` / `alert()` / `prompt()` calls;
  no `getDocumentLock()` calls; no `runTomorrowSlotReminder` in
  Scripts.html (no client exposure); no `17:00–18:00` day-timer
  reference left in the reminder docs/code except as history in §16
  above; exactly one `17:30` literal in code (the default fallback
  in Settings.gs).

### Live-test checklist (Version 13 — needs deploy, then a manual run)

f. **Change the time in Settings → Slot reminders to a time later
   than now**, run `runTomorrowSlotReminder()` from the editor:
   returns `{ok: true, sent: false, reason: 'before configured
   reminder time'}` and nothing is sent.
g. **Change it to a time earlier than now**, run it again: the
   reminder is sent (booker notified).
h. **After a send, change the time to a later time today**, run it
   again: still no second send (once per slot per day).
i. **Invalid time** (`25:00`, or empty): the save is refused with
   an error toast and the stored value is unchanged.
Then set the time back to the team's chosen time, soft-delete the
test task + test slot via the app, and verify the Dashboard is back
to the 1,344 baseline. The 15-minute trigger itself is created by
the deploy task (docs/DEPLOYMENT.md §9) — it was NOT created by
this change.

## 17. App ↔ Sheet sync coverage audit + task-delete marker (2 Dec 2026, follow-up)

User requirement (2 Dec 2026 17:27 PKT): anything added, edited or
deleted in the app (slots or tasks) must also be added, edited or
deleted in the Google Sheet behind, in the user's own format. This
section is the audit — every operation read in the code, not guessed
— plus the fixes it found.

### Coverage table — task operations (Daily Task tab)

| Operation (server function) | App effect | Sheet effect on the task's Daily Task row | Covered? |
|---|---|---|---|
| Create task (`createTask` / `createAppTaskRecord_`) | App_Tasks row appended (next TK number); SourceRow pinned | Daily Task row appended with the SAME TK number, same 11-col format | YES |
| Edit task (`updateTask`) | App_Tasks fields updated | Whole Daily row rewritten from the App record (only that row) | YES |
| Assign designer (`assignDesigner`) | Designer / Status / OpenDate / ActualStart updated | Daily row re-synced (DESIGNER name, STATUS, OPEN DATE) | YES |
| Change priority (`updatePriority`) | Priority updated | Daily PRIORITY re-synced | YES |
| Start (`startTask_`) | Status In Progress, ActualStart, OpenDate if blank | Daily STATUS 'IN PROCESS', OPEN DATE set | YES |
| Pause (`pauseTask_`) | Status Paused | Daily STATUS stays 'IN PROCESS' (Paused maps to it) | YES |
| Resume (`resumeTask`) | Status Ready to Start | Daily STATUS goes blank until Start | YES |
| Complete (`completeTask_`) | Status Completed, CompletedAt, CloseDate | Daily STATUS 'COMPLETE', CLOSE DATE set | YES |
| Mark urgent (`markUrgent`) — the urgent task | Priority P1, Status Ready to Start | Daily PRIORITY + STATUS re-synced (`syncTaskOrRollback_`) | YES |
| Mark urgent — the designer's OTHER tasks paused as a side effect | Status In Progress/Ready → Paused | **WAS NOT mirrored.** A Ready → Paused task's Daily STATUS changes blank → 'IN PROCESS'; an In Progress → Paused task's does not (both map to 'IN PROCESS') | **FIXED in this change** — best-effort mirror (`syncTaskBestEffort_`) |
| Next-task promotion (`selectNextTaskForDesigner_`, called by complete / assign / approve) | Status Queued/Paused → Ready to Start | **WAS NOT mirrored.** A Paused → Ready task's Daily STATUS changes 'IN PROCESS' → blank; a Queued → Ready task's stays blank | **FIXED in this change** — best-effort mirror (`syncTaskBestEffort_`) |
| Delete task (`deleteTask`) | Status 'Deleted', snapshot → Recycle_Bin | **WAS NOT touched** — the Sheet kept showing the task as active | **FIXED in this change** — '[Deleted in app] ' marker (below) |
| Restore task (`restoreRecord` / `restoreTaskRow_`) | App row restored to its original Status, bin entry removed | Daily row re-synced (status, dates, comment) + marker stripped | YES (marker strip added in this change) |
| Reorder queue (`reorderQueue`) | QueueOrder in App_Tasks only | None — reordering changes no Daily-mapped field, and Daily Task has no queue column | N/A (no Daily field exists) |
| Skip | No server function or client button sets 'Skipped' | Historical Daily value only; the status map knows it | N/A (no app action exists) |

### Coverage table — slot operations (Slot tab grid + App_Slots)

| Operation (server function) | App effect | Sheet effect | Covered? |
|---|---|---|---|
| Create month (`createSlotMonth`, Super Admin) | — (no App_Slots rows: the month is grid-only by design) | Header rows + date rows 1..N appended to the Slot grid; footer rows untouched | YES (the grid IS the Sheet) |
| Book cell (`bookSlotCell`) | App_Slots row created, Status 'Booked', canonical Website | Title written into the grid cell | YES |
| Create slot, old style (`createSlot`, client modal) | App_Slots row created, Status 'Pending' | **NONE — the slot never occupies a grid cell** | **OPEN DECISION** (below) |
| Approve / reject slot (`approveSlot`) | Status Approved/Rejected; approval creates the task (dual-written to Daily Task, §4) | Grid cell NOT written (the slot was never in the grid) | **OPEN DECISION** (below) |
| Delete slot (`deleteSlot`) | Status 'Deleted', snapshot → Recycle_Bin | Grid cell cleared (best effort — a cell holding something else is left alone) | YES |
| Restore slot (`restoreRecord` / `restoreSlotRow_`) | App row restored to its original Status | Grid cell re-filled with the title when it is empty, never overwriting | YES |
| Edit slot | No `updateSlot` function exists | — | N/A (no such operation) |

### The delete-marker design (the fix for the task-delete gap)

- **On soft-delete** (`deleteTask`, RecycleBin.gs): after the App
  Status becomes 'Deleted', `markDailyTaskDeleted_()` (Tasks.gs)
  prepends `'[Deleted in app] '` to the task's Daily Task row
  DESIGNER COMMENT, preserving the existing comment text after the
  prefix. Every other Daily column is left untouched — especially
  STATUS (the original status survives, so restore can put it back)
  and the TK number. Marking is idempotent: an already-marked row is
  left alone, never double-prepended.
- **On restore** (`restoreTaskRow_`): `unmarkDailyTaskDeleted_()`
  strips exactly one `'[Deleted in app] '` prefix from DESIGNER
  COMMENT, then the existing re-sync rewrites the whole Daily row
  (status, dates, comment) from the restored App record. The re-sync
  alone would drop the prefix (the App record never held it); the
  explicit strip makes the restore correct even if the sync path
  changes.
- **Row resolution** is identical to the sync path:
  `findDailyRowForTask_()` trusts App_Tasks.SourceRow only after
  verifying that row still holds this task's T value, otherwise it
  scans Daily Task column A for the T value. (Extracted from
  `syncTaskToDaily_()` so delete/restore can never resolve a
  different row than the sync does.)
- **Missing Daily row:** the marker is skipped and the delete still
  completes — the audit detail records '; no Daily Task row to mark'.
  A delete must never fail because its mirror is missing.
- **Why no 'DELETED' in STATUS:** the Daily Task STATUS validation
  is strict ONE_OF_LIST `IN PROCESS / SKIPPED / PENDING / COMPLETE`
  (read live 2 Dec 2026). 'DELETED' is not an allowed value — the
  Sheet would reject the write. DESIGNER COMMENT is the only
  free-text column the Sheet's own format allows as a marker.
- **Why no hard-remove of the Daily row:** deleting a Daily Task row
  shifts every row below it up by one, which breaks SourceRow
  pinning for ALL of them (and destroys the historical record). The
  row stays; the marker is the deletion signal in the Sheet.

### Secondary mirrors (the other two gaps this audit found)

The primary record's mirror uses `syncTaskOrRollback_()` (a mirror
failure rolls the App change back and throws). A task changed only
as a SIDE EFFECT of another action cannot use that: the primary
action already succeeded, and failing it because a side-effect
mirror could not be written would report a success as a failure.
So `syncTaskBestEffort_()` (Tasks.gs) mirrors the side-effect record
and, on failure, audit-logs it (repairable with `repairDailySync()`)
and swallows it. Used in exactly two places:

- `selectNextTaskForDesigner_()` (Queue.gs) after promoting a task
  to Ready to Start.
- `markUrgent()` (Queue.gs) for each other task paused by the
  urgent override.

### Gaps / decisions left for the user (NOT implemented)

1. **Old-style slots never occupy a grid cell.** `createSlot` (the
   client modal) creates an App_Slots row only, and `approveSlot`
   does not write the grid either — so a slot created that way is
   invisible in the calendar until someone books its cell. Fixing it
   means deciding: should a legacy slot request claim its grid cell
   (date + category + website → cell) when created or approved, and
   what happens when that cell is already filled? NOT implemented —
   claiming a cell for a Pending request would block member bookings
   before approval, and the category is optional, so the cell cannot
   always be located. Needs the user's decision.
2. **No slot edit operation exists.** There is no `updateSlot`
   server function and no edit button in the client, so there is
   nothing to sync. Slot editing is a new feature, not a sync fix.
3. **`reorderQueue` has no Daily effect by design.** Daily Task has
   no queue column and reordering changes no Daily-mapped field.
   Adding one would be a Sheet-structure change — not done.
4. **'Skipped' has no app action.** No server function or client
   button sets it; it exists only as a historical Daily value and in
   the status map. A Skip action is a new feature.

### Files changed (follow-up)

| File | Lines | Change |
|---|---|---|
| apps-script/Tasks.gs | 760 → 841 | `DELETED_MARKER_`, `findDailyRowForTask_()` (extracted from `syncTaskToDaily_`), `markDailyTaskDeleted_()`, `unmarkDailyTaskDeleted_()`, `syncTaskBestEffort_()`; header comment corrected |
| apps-script/Queue.gs | 158 → 171 | Best-effort Daily mirror after next-task promotion and after each task paused by an urgent override; stale comment corrected |
| apps-script/RecycleBin.gs | 288 → 306 | `deleteTask` marks the Daily row (audit records whether it was marked); `restoreTaskRow_` strips the marker before re-sync in both branches; header comment corrected |
| apps-script/Database.gs | 215 → 216 | Header comment corrected (delete marks the Daily row) |
| docs/DATABASE.md | 244 → 249 | Daily Task table row + soft-delete bullet corrected to the marker design |
| tests/manual-test-checklist.md | 75 → 85 | Sync cases S1–S5 |
| FIX_NOTES_WF2.md | 616 → 777 | This §17 |

### Verification (local, 2 Dec 2026)

- `node --check` passes on every changed .gs file.
- Greps clean: no hardcoded Sheet/deployment/script IDs or emails;
  no '12345'; no native `confirm()` / `alert()` / `prompt()` calls;
  no `getDocumentLock()` calls.

### Live-test checklist (Version 13 — needs deploy)

a. **S1 — delete marks the Sheet:** create a test task with a
   Designer Comment (e.g. 'TEST — delete marker'), delete it via
   the app, read its Daily Task row: STATUS is unchanged (e.g. 'IN
   PROCESS'), DESIGNER COMMENT starts `'[Deleted in app] TEST —
   delete marker'`; App_Tasks Status is 'Deleted'; Recycle_Bin holds
   the snapshot with the ORIGINAL comment (no marker in the
   snapshot).
b. **S2 — restore strips it:** restore the task from the Recycle
   Bin, read the Daily row again: DESIGNER COMMENT is back to
   'TEST — delete marker' (no prefix), STATUS is back to the
   original, all values match the pre-delete state.
c. **S3 — paused promotion mirrors:** give a designer a Paused task
   (pause their In Progress task), then complete their other In
   Progress task (or assign a new one and complete it) so the Paused
   task is promoted to Ready to Start; read its Daily row: STATUS
   changed from 'IN PROCESS' to blank.
d. **S4 — urgent pause mirrors:** designer has a Ready to Start
   task; mark another of their Queued tasks urgent — the Ready task
   becomes Paused; read its Daily row: STATUS changed from blank to
   'IN PROCESS'.
e. **S5 — slot delete/restore still mirrors the grid:** book a test
   cell, delete the slot via the app (grid cell clears), restore it
   (cell re-fills with the title).
Then soft-delete the test task + test slot via the app and verify
the Dashboard is back to the 1,344 baseline.

## 18. Task completion + task-started notifications (2 Dec 2026, follow-up)

User requirement (2 Dec 2026 17:49 PKT):
1. When the designer completes a task, a notification must go to the
   person whose task it was (the person who had the task done).
2. When the next task comes in sequence (priority-wise) and the
   designer starts it, a notification must go to the person who added
   that task: the designer has now started their work.

### Audit first — which transitions already notified (read in the code)

| Transition | Already notified? | Who / text |
|---|---|---|
| Create task WITH designer (Tasks.gs `createTask` → `createAppTaskRecord_`) | DESIGNER only — owner NOT told | `notifyUser_(designer, 'New task: ' + title)` |
| Create task WITHOUT designer (Queued) | No (nothing started) | — |
| Assign designer, Queued/Ready → In Progress (`assignDesigner`) | DESIGNER only — owner NOT told | `notifyUser_(designer, 'New task: ' + title)` |
| Start button, Ready → In Progress (`startTask_`) | **NO notification at all** | — |
| Complete task (`completeTask_`) | **YES — owner already notified** | `notifyUser_(rec.owner, 'Completed: ' + rec.title)` — after the status change is persisted and Daily-synced |
| Next task promoted to Ready to Start (`selectNextTaskForDesigner_`, called by `completeTask_`) | **YES — owner + designer already notified** | `notifyUser_(next.owner, 'Next task ready: ' + next.title)` and `notifyUser_(next.designer, 'Next task ready: ' + next.title)` — sent from `completeTask_`, not from the promotion itself |
| Urgent override (`markUrgent`) | YES — urgent task's owner + designer, and each paused task's owner + designer | `'URGENT: ' + title`, `'Task paused: ' + title` |
| Delete / restore task (`RecycleBin.gs`) | YES — owner | `'Deleted: ' + title`, `'Restored: ' + title` |
| Slot approval requested / decided (`Slots.gs`) | YES — managers / slot owner | `'Slot approval requested: …'`, `'Approved: …'` / `'Rejected: …'` |
| Tomorrow-slot reminder (`runTomorrowSlotReminder`) | YES — booker (+ Super Admin summary for legacy cells) | See §16 |
| Pause / resume | No (status-only changes, no one to tell yet) | — |

### What changed

- **Completion notification — KEPT, not duplicated.** The audit
  found `completeTask_` already notifies the task's owner
  (`'Completed: ' + title`) after the Completed status is persisted
  and mirrored to Daily Task. Per the no-duplicate rule, no second
  completion notification was added: the owner was already told, and
  adding another would double-notify every completion. The existing
  text does not name the completing designer (it says
  `'Completed: Blog Images'`, not `'completed by Ahmad'`); the text
  was deliberately left unchanged so existing behaviour is not
  altered — naming the designer in it is a one-line follow-up if the
  user wants it.
- **Started notification — NEW, one helper, three call sites**
  (`notifyTaskStarted_`, Tasks.gs). Text:
  `Designer Ahmad has started your task 'Blog Images' (TK-1356).`
  It fires exactly ONCE per transition to In Progress:
  - `createAppTaskRecord_` — create (or slot approval) WITH a
    designer: the task starts immediately, so the owner is told.
    Fires only after the App row + Daily row + SourceRow are fully
    persisted, never on a rolled-back create.
  - `assignDesigner` — Queued/Ready + designer → In Progress, in the
    same block that already tells the designer (`'New task'`). A
    re-assign of an already In Progress task does NOT re-fire (no
    transition); Paused stays Paused (no fire); unassign (no
    designer) cannot start anything.
  - `startTask_` — the Start button on a Ready task, after the status
    change is persisted and Daily-synced.
  One call site per transition means one assign-and-start sends one
  notification, never two. The helper is the only place the text is
  built, so no caller can drift it.

### Recipient rule (important)

- The recipient is the task's **Owner email** (`rec.Owner` — the
  signed-in app user who created/owns the task).
- **Assign By is only a sale-person NAME** (e.g. 'Maham Khalid')
  with no email and no account, so it cannot receive an in-app
  notification — there is nowhere to send it. `createTask` resolves
  an Assign By name to an Owner email ONLY when that name matches a
  Users member; adding a sale person's Gmail to the Users tab is
  what makes them notifiable. Until then the caller stays the owner
  and the caller is the one notified.
- **No self-notification:** when the owner IS the designer (owner
  email equals designer email), the helper returns silently — a
  designer starting their own task is not told about it.
- **No owner, no notification:** an empty/unresolvable Owner is
  skipped silently (audit note only); a missing recipient never
  fails the task action.

### Ready is not Started

- Promotion to **Ready to Start** (`selectNextTaskForDesigner_`)
  sends NO started notification — Ready is not Started. The owner
  and designer already get `'Next task ready: …'` from
  `completeTask_` when the promotion happens after a completion, and
  that behaviour is left exactly as it is. The started notification
  fires only when the task actually transitions to In Progress
  (Start button, or an assign).
- **Urgent override** (`markUrgent`) sets the urgent task to Ready
  to Start, NOT In Progress — so it sends no started notification
  either (it already sends `'URGENT: …'` to owner + designer). When
  the designer later starts it, `startTask_` fires the started
  notification.
- **Restore** (`RecycleBin.gs`) is NOT a start: it returns the task
  to its pre-delete status, and the owner was already told when the
  task first started. Restoring an In Progress task therefore sends
  no started notification (it still sends the existing
  `'Restored: …'` notice).

### Delivery + failure behaviour

- All of these go through the existing `notifyUser_()` path (same
  live 6-column Notifications order), so they appear in the
  notification centre with bell + sound. No email
  (`MailApp`/`sendEmail` — none added), no Teams.
- A notification failure can never fail the task action:
  `notifyUser_()` never throws, and the started notification is
  sent AFTER the status change is persisted (and Daily-synced for
  the primary record), never before.

### Files changed (follow-up)

| File | Lines | Change |
|---|---|---|
| apps-script/Tasks.gs | 841 → 889 | `notifyTaskStarted_()` helper + 3 call sites (`createAppTaskRecord_`, `assignDesigner`, `startTask_`); completion notification verified already present, kept as-is |
| docs/DATABASE.md | 249 → 271 | New 'Task lifecycle notifications' subsection |
| tests/manual-test-checklist.md | 89 → 99 | Notification cases N1–N5 |
| FIX_NOTES_WF2.md | 872 → 1018 | This §18 |

### Verification (local, 2 Dec 2026)

- `node --check` passes on the changed .gs file.
- Greps clean: no hardcoded Sheet/deployment/script IDs or emails;
  no '12345'; no native `confirm()` / `alert()` / `prompt()` calls;
  no `getDocumentLock()` calls; no `MailApp` / `sendEmail`.

### Live-test checklist (Version 13 — needs deploy)

a. **N1 — complete notifies the owner:** designer completes an In
   Progress test task; the owner's centre shows `'Completed: <title>'`
   (the pre-existing notification — verify it is the ONLY completion
   notice, no duplicate).
b. **N2 — assign-with-designer notifies once:** create a Queued test
   task, assign a designer to it; the owner gets exactly ONE
   `'Designer <name> has started your task '<title>' (<id>).'`
   notification (and the designer gets their `'New task'` notice);
   no second started notice.
c. **N3 — Start button notifies:** a Ready to Start test task (e.g.
   resumed from Paused, or promoted after a completion); the
   designer presses Start; the owner gets the started notification.
d. **N4 — owner == designer → no notification:** a task whose Owner
   is the designer themself (needs a Designer-role sign-in; as Super
   Admin this is only verifiable by code inspection) — starting it
   sends no notification to that user.
e. **N5 — refused assign sends nothing:** assign a Queued task to a
   designer who already has a task In Progress; the assign is
   refused with the error toast and NO started notification is sent.
Then soft-delete the test task(s) via the app and verify the
Dashboard is back to the 1,344 baseline.

## 19. Slot-restore grid mirror — root cause was the client cache, not the code mapping (2 Dec 2026, Version 13 live test)

### The failure (live test, Version 13, 2 Dec 2026)
A booked slot S-1368 (3 Dec 2026, Blog Posts, Website 'YSB' canonical,
grid column label 'YB') was soft-deleted via the app: the grid cell
cleared correctly. It was then restored from the Recycle Bin: the
App_Slots row came back (Status 'Booked', visible in Approvals), but a
fresh calendar load still showed the 3 Dec row completely empty and the
bookable count unchanged — the grid cell was NOT re-filled with the
title. The slot was deleted again afterwards as cleanup (App_Slots
S-1368 now Status 'Deleted', Version 4).

### The prime suspect was WRONG — refuted by code + live data
The first hypothesis was that the stored canonical Website 'YSB' did
not map back to the grid label 'YB' in `restoreSlotGridCell_` /
`findSlotGridCell_` (GRID_ALIAS_ maps YB→YSB one way). That is
refuted:
- `findSlotGridCell_` (Slots.gs) compares by `canonicalSiteKey_()`,
  which canonicalises BOTH sides: `canonicalSiteKey_('YSB')` and
  `canonicalSiteKey_('YB')` are both `'YSB'`; `'MB'` and `'MLB'`
  are both `'MLB'`. There is no one-way mapping in the lookup.
- The live Recycle_Bin snapshot for S-1368 (read 2 Dec 2026) is
  exactly clean: `{"SlotID":"S-1368","Title":"TEST REMINDER — Muse",
  "Website":"YSB","Category":"Blog Posts","Date":"2026-12-03",...,
  "Status":"Booked"}` — ISO date, exact category, canonical website.
- A Node harness running the REAL `findSlotGridCell_` /
  `restoreSlotGridCell_` / `clearSlotGridCell_` code against a mock
  of the live Dec grid proves it: `findSlotGridCell_(book,
  '2026-12-03', 'Blog Posts', 'YSB')` returns `{row: 5, col: 6}`
  (the 3 Dec Blog Posts YB cell) and `restoreSlotGridCell_` writes
  the title into it (`true`). Delete-clear and restore both work
  with the exact live snapshot values.

### The actual root cause: the client never re-fetched the calendar after a restore
`Scripts.html` caches the calendar in `calendar` / `calendarLoaded`,
and the Slots page only re-fetches when `calendarLoaded` is false
(`render()`: `if (!calendarLoaded && !calendarLoading) loadCalendar();`).
Every grid-mutating action invalidates that cache — booking
(`doBook`), month creation, and slot delete (`doDeleteSlot`, fixed in
the Version 12 stale-grid fix: `if (calendarLoaded) {
calendarLoaded = false; loadCalendar(); }`) — EXCEPT restore:
`doRestore` (Scripts.html) called only `loadRecycleBin();
loadTasks(); loadSlots(); loadStats();` and never touched the
calendar. So after restoring a slot from the Recycle Bin page and
navigating back to Slots, the page re-rendered the STALE cached
calendar: the cell looked empty even though the server had re-filled
it. (The Version 12 finding was the same class of bug on delete; the
Version 13 fix only patched delete, not restore.)
Residual honesty note: the live Sheet evidence for the restore run
itself was destroyed by the cleanup delete that followed it, so the
server-side re-fill in that exact run cannot be re-proved from the
Sheet — but the harness proof above (same code, same live inputs)
plus the confirmed client cache bug fully explain the observation,
and both are fixed below.

### The fix (Version 14)
- **Client (Scripts.html `doRestore`):** same pattern as
  `doDeleteSlot` — `if (calendarLoaded) { calendarLoaded = false;
  loadCalendar(); }` in the restore success callback, so the grid
  re-fetches in-session after any restore. `doRestore` also serves
  task restores; reloading the calendar then is harmless (one extra
  fetch only when the grid was open).
- **Server hardening (Slots.gs `findSlotGridCell_`):** the lookup
  WAS brittle in ways the harness exposed, even though none of them
  was the S-1368 cause: the old date regex `^(\d{4})-(\d{2})-(\d{2})$`
  silently rejected any non-ISO date (e.g. the Task C migration rows
  store `'3 Dec'`) and any leading/trailing whitespace, and the
  category comparison did no trimming. New shared helper
  `slotGridDateParts_()` parses ISO `'2026-12-03'` AND Sheet-style
  `'3 Dec'` (trimmed; the grid carries no year, so the year is
  deliberately not part of the key) and `findSlotGridCell_` now
  trims the category before comparing. `getSlotCalendar`'s
  booked-cell match uses the same normaliser instead of strict
  `s.Date === dateIso` (same silent-drop sibling: a non-ISO stored
  Date lost the grid delete button). The never-overwrite guard is
  unchanged: a cell holding something else is left alone.
- **Auditability (RecycleBin.gs):** `restoreSlotRow_` now RETURNS
  whether the grid cell was re-filled, and `restoreRecord` writes
  it into the audit detail (`'; grid cell re-filled'` /
  `'; grid cell NOT re-filled (occupied or not found)'`). The old
  silent `return false` is why this failure was a mystery; the
  delete path already logged its equivalent (`cellCleared`). Both
  `restoreSlotRow_` call sites (existing row / re-append) return the
  result.

### Why delete worked and restore did not
- Server delete-clear and server restore-re-fill use the SAME
  `findSlotGridCell_` lookup with the same (Date, Category, Website)
  triple — both work (harness-proved). Delete LOOKED correct because
  `doDeleteSlot` already invalidated the client cache, so the grid
  re-fetched and showed the cleared cell. Restore LOOKED broken
  because `doRestore` did not invalidate the cache, so the grid kept
  showing the pre-restore (empty) cell. Same server, different
  client cache handling — that asymmetry was the whole bug.

### Files changed (follow-up)

| File | Lines | Change |
|---|---|---|
| apps-script/Scripts.html | 630 → 630 | `doRestore` reloads the calendar when loaded (same pattern as `doDeleteSlot`) |
| apps-script/Slots.gs | 498 → 517 | `slotGridDateParts_()`; `findSlotGridCell_` uses it + trims category; `getSlotCalendar` booked-cell match uses it |
| apps-script/RecycleBin.gs | 306 → 312 | `restoreSlotRow_` returns grid re-fill result; `restoreRecord` audits it |
| docs/DATABASE.md | 271 → 277 | Slot restore bullet: client cache invalidation + date-format note |
| tests/manual-test-checklist.md | 99 → 99 | S5 extended: restore must show the title WITHOUT a full page reload |
| FIX_NOTES_WF2.md | 1018 → 1160 | This §19 |

### Verification (local, 2 Dec 2026)

- `node --check` passes on every changed .gs file and on the
  extracted Scripts.html script block (45,714 bytes).
- Node harness (real code, mock of the live Dec grid): S-1368
  lookup `{row: 5, col: 6}`, restore writes the title, clear works,
  restore-after-clear works; padded ISO dates and padded category
  now resolve (previously null); `'3 Dec'` dates now resolve;
  `'12/3/2026'` / `'3 Dec 2026'` (with year) still return null by
  design (no such format exists in the Sheet); lowercase category
  still returns null (category names are controlled vocabulary).
- Greps clean: no hardcoded Sheet/deployment/script IDs or emails;
  no '12345'; no native `confirm()` / `alert()` / `prompt()` calls;
  no `getDocumentLock()` calls.

### Live-test checklist (Version 14 — needs deploy)

a. **S5 (extended) — restore shows WITHOUT a full reload:** book a
   test cell, delete the slot via the app, restore it from the
   Recycle Bin, then open the Slots page (navigate, do NOT reload
   the whole page): the title is back in the same cell and the
   bookable count is back down by one. Then do a full page reload
   and confirm the title is still there (proves the server re-fill,
   not just the client cache).
b. **Audit check:** read the Activity_Log row for the restore — it
   must say `'; grid cell re-filled'`.
c. **Guard check:** book a cell, delete it, book the SAME cell again
   with a different title, then restore the first slot from the
   Recycle Bin: the cell keeps the second title (never overwritten)
   and the audit says `'; grid cell NOT re-filled (occupied or not
   found)'`.
Then soft-delete the test slot(s) via the app and verify the
Dashboard is back to the 1,344 baseline. Old-style
`createSlot`/`approveSlot` behaviour is unchanged (open user
decision, §17).
