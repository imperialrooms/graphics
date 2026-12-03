# Manual test checklist — Graphics Management System (production branch)

Record the actual result (pass / fail, what you saw) for each case. Do not
mark a case passed from the code alone. Temporary records must be clearly
labelled `TEST — <date> — delete after verification` and removed afterwards.

## Setup

- [ ] Test project deployed from this branch, `GRAPHICS_SHEET_ID` set to a
      COPY of the spreadsheet for destructive tests (live sheet only for
      read-only checks).
- [ ] Users tab contains: one Super Admin (company-controlled), one Manager,
      one Task Owner, one Designer — all real, authorised Gmail accounts.
- [ ] Second Gmail account available for two-session tests: _______________

## Authentication (Task D)

| # | Case | Expected | Actual |
|---|------|----------|--------|
| A1 | Authorised administrator login (`?view=app`) | Dashboard loads, profile shows Admin/Super Admin, Users & Permissions visible | |
| A2 | Authorised normal user login (Designer) | Dashboard loads, only own queues / permitted menus visible | |
| A3 | Unauthorised account (Gmail not in Users tab) | "Access unavailable" / "Access denied", no data shown | |
| A4 | Disabled account (Active=false in Users) | Rejected on next request, no data shown | |
| A5 | Restricted website: user with YSB view-only opens an IMP task | Task hidden / action rejected | |
| A6 | Restricted action: Designer tries slot approval | Server rejects, no approval recorded, audit shows no change | |
| A7 | Direct backend request: call `getTasks` / `createTask` without permission (e.g. from Apps Script editor as an unauthorised user) | Rejected with "Access denied" | |
| A8 | Client-supplied email: edit the profile request in the browser to another email | Server still uses the signed-in identity; no data for the other user | |

## Task sync (Task E)

| # | Case | Expected | Actual |
|---|------|----------|--------|
| E1 | Create a temporary test task in the app | Appears in App_Tasks in Sheets with a unique T- id | |
| E2 | Edit that task in Google Sheets (authorised account) | App shows the updated record after refresh / background refresh | |
| E3 | Paginated list: page 2 of All Tasks | Different records, correct total count | |
| E4 | Search + status/website filter | Only matching records shown | |
| E5 | Failed save (e.g. submit while offline / with a stale version) | Failed-save warning shown, no partial record in Sheets | |
| E6 | Remove the temporary test task | No trace in App_Tasks / Daily Task; Recycle_Bin entry only if restored path used | |

## Engine (Task F)

| # | Case | Expected | Actual |
|---|------|----------|--------|
| F1 | Manager approves a slot | Exactly one task created, linked by SlotId | |
| F2 | Designer clicks Start | ActualStart recorded only at that moment | |
| F3 | Designer completes a task | Status + completion time saved, owner notified, next task becomes Ready to Start, its owner + designer notified | |
| F4 | Urgent task (authorised) | Current task Paused, urgent task Ready at P1 | |
| F5 | Urgent task completes | Previously paused task resumes (Ready to Start) in queue order | |
| F6 | Two users edit the same task at once (two sessions) | Second save rejected: "Record changed by another user. Please reload." | |
| F7 | Approve the same slot twice | Second approval rejected; no duplicate task | |

## Last Super Admin (Task D)

| # | Case | Expected | Actual |
|---|------|----------|--------|
| D1 | Disable the only Super Admin | Refused: "Cannot remove the last Super Admin." | |
| D2 | Remove / demote the only Super Admin | Refused, same message | |
| D3 | Add a second Super Admin, then disable the first | Allowed, and audited | |

## Tomorrow's slot reminder (time chosen in Settings)

| # | Case | Expected | Actual |
|---|------|----------|--------|
| R1 | Book a test slot for tomorrow; run `runTomorrowSlotReminder()` manually from the editor | Booker gets one notification with tomorrow's weekday + date, slot category/website/title, and the `[S-…]` marker; execution log `{ok: true, notified: 1, …}` | |
| R2 | Run the function again | `notified: 0`; no duplicate notification in the centre | |
| R3 | Create the task for that slot; run the function again | No reminder (task already added) | |
| R4 | Legacy grid cell for tomorrow (non-empty, no App_Slots row) | Super Admins get ONE summary listing date/category/site/cell text; no direct reminder to anyone | |
| R5 | Tomorrow is a Sunday | Log says 'tomorrow is Sunday'; no notification sent | |
| R6 | In Settings → Slot reminders, set the time to a time later than now; run `runTomorrowSlotReminder()` manually from the editor | Returns `{ok: true, sent: false, reason: 'before configured reminder time'}`; nothing sent, no audit row | |
| R7 | Set the time to a time earlier than now; run the function again | Reminder is sent (booker notified) | |
| R8 | After a send, change the time to a later time today; run the function again | Still no second send (once per slot per day) | |
| R9 | Try to save an invalid time (`25:00`, or empty) in Settings | Refused with an error toast; stored ReminderTime unchanged | |

## App ↔ Sheet sync coverage (FIX_NOTES_WF2.md §17)

| # | Case | Expected | Actual |
|---|------|----------|--------|
| S1 | Create a test task with Designer Comment 'TEST — delete marker'; delete it via the app; read its Daily Task row | STATUS unchanged (e.g. 'IN PROCESS'); DESIGNER COMMENT starts `'[Deleted in app] TEST — delete marker'`; App_Tasks Status 'Deleted'; Recycle_Bin snapshot holds the ORIGINAL comment (no marker) | |
| S2 | Restore the task from the Recycle Bin; read the Daily row again | DESIGNER COMMENT back to 'TEST — delete marker' (no prefix); STATUS back to the original; all values match pre-delete | |
| S3 | Designer has a Paused task; complete their other In Progress task so the Paused task is promoted to Ready to Start; read its Daily row | STATUS changed from 'IN PROCESS' to blank | |
| S4 | Designer has a Ready to Start task; mark another of their Queued tasks urgent (Ready task becomes Paused); read its Daily row | STATUS changed from blank to 'IN PROCESS' | |
| S5 | Book a test cell; delete the slot via the app; restore it | Grid cell clears on delete, re-fills with the title on restore — title visible when opening the Slots page WITHOUT a full page reload (client cache fix, §19), still there after a full reload; Activity_Log restore row says `'; grid cell re-filled'` | |

## Task completion + started notifications (FIX_NOTES_WF2.md §18)

| # | Case | Expected | Actual |
|---|------|----------|--------|
| N1 | Designer completes an In Progress test task | Owner's centre shows `'Completed: <title>'` — the pre-existing notification, exactly ONE completion notice, no duplicate | |
| N2 | Create a Queued test task, assign a designer to it | Owner gets exactly ONE `'Designer <name> has started your task '<title>' (<id>).'`; designer gets their `'New task'` notice; no second started notice | |
| N3 | A Ready to Start test task (resumed from Paused, or promoted after a completion); designer presses Start | Owner gets the started notification | |
| N4 | A task whose Owner is the designer themself (needs a Designer-role sign-in; as Super Admin verifiable by code inspection only) — designer starts it | No notification sent to that user (no self-notification) | |
| N5 | Assign a Queued task to a designer who already has a task In Progress | Assign refused with the error toast; NO started notification sent | |

## After testing

- [ ] All `TEST —` records removed from App_Tasks / App_Slots / Daily Task.
- [ ] Removal verified in the sheet (search for `TEST —` returns nothing).
- [ ] Audit log reviewed for the test actions.
- [ ] Results copied into the Task B/C/D/E/F report.
