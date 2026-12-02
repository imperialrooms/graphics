# Task G — Browser notification system — 2 Dec 2026 (local only, NOT pushed, NOT deployed)

Production code in `apps-script/` was changed in place. Nothing here was
pushed to GitHub, deployed to Apps Script, or written to the Sheet.
Version 9 is still the live deployment; these changes need a Version 10
deploy and a live test before they count as working.

## 1. What existed before (step-1 finding, 2 Dec 2026)

- In-app notification centre only: bell count, list, "Mark all read",
  60-second background refresh that also reloads notifications.
  Server rows in the Notifications tab work (real PKT timestamps after
  the Version 8 fix), and `notifyUser_()` is called on slot approval,
  task completion, next-task-ready, urgent and pause.
- Desktop notifications did NOT work as deployed: the app never used
  the browser Notification API at all — no `new Notification`, no
  `requestPermission`, no `Notification.permission` anywhere; Settings
  had only a Dark-mode checkbox; the centre had only "Mark all read" +
  the list. No desktop notification appeared during the read-only check.
- The narrower iframe question — whether the sandboxed cross-origin
  Apps Script iframe permits `Notification.requestPermission()` at all —
  could NOT be tested: the cloud browser's DevTools were unreachable.
  Parallel evidence: native `confirm()` never appears in this iframe
  either (which is why the app uses an in-app `<dialog>`), so the
  Notification API may also be blocked by the sandbox. The code below
  is built so the live test can settle this empirically, and degrades
  gracefully if desktop notifications are blocked.

## 2. What was added

### Server — `Notifications.gs` (82 → 87 lines)
- One field added to `getNotifications()`: it now returns the row's
  `NotificationID` as `id` (the client uses it as the desktop
  notification `tag` and for duplicate prevention). No new server
  function was needed — the rows, the centre, mark-read and polling
  already existed.

### Client — `Scripts.html` (267 → 432 lines)
- **Desktop Notification API** (`showDesktop` / `fireDesktop`):
  `new Notification('Graphics Workspace', { body: text, tag: id })`
  for a new unseen notification, only when desktop notifications are
  enabled AND `Notification.permission === 'granted'`. Clicking a
  desktop notification focuses the window and opens the Notification
  centre. Every desktop attempt is wrapped in try/catch: if the API is
  absent, denied or throws (sandbox), it silently skips desktop and
  records the outcome in `notifDesktopNote`, shown in the Settings
  status line. The in-app centre keeps working in all cases.
- **Duplicate prevention** (`notifSeen` Set, `notifKey`): the first
  `loadNotifications()` only seeds the Set with the ids already in the
  centre — pre-existing unread alerts do NOT all fire as desktop
  notifications on load. Later loads fire desktop + sound only for ids
  never seen before, and only for unread rows. `tag` = notification id,
  so the browser replaces rather than duplicates a notification.
  Key falls back to `'row-' + _row` when a row has no NotificationID
  (legacy rows carry a timestamp in NotificationID, which still works
  as a unique-ish key).
- **No auto-prompt on load**: `Notification.requestPermission()` runs
  only from the Enable button (a user gesture). Promise and legacy
  callback styles both handled.
- **Settings → new "Notifications" section**: (a) Enable/Disable
  desktop notifications button (`toggleDesktop` — asks permission when
  not granted; when granted it toggles the app-level setting, because a
  granted browser permission cannot be revoked from code; full revoke
  is in the browser's site settings); (b) permission status line showing
  the live `Notification.permission` value, or "not supported / blocked
  in this browser" when the API is unavailable or throws, plus the app
  toggles' state and the last desktop failure note; (c) Test button —
  fires a test desktop notification ("Test notification — Graphics
  Workspace") plus a sound; it is an explicit user gesture, so it
  bypasses the app-level ON/OFF toggle for the desktop notification
  itself (sound still respects its toggle) and always reports what
  happened via toast; (d) manual ON/OFF toggle for notifications
  (desktop + sound) and a separate sound ON/OFF toggle. Both toggles
  persist in localStorage (`graphics-notif`, `graphics-sound`, same
  display-preference pattern as dark mode — no tasks/users/auth in
  localStorage). Default: both ON (key absent means ON).
- **Sound alerts** (`playBeep`): short two-tone beep (880 Hz then
  1174 Hz) via Web Audio `AudioContext` oscillator — no external file.
  Browsers require a user gesture before audio, so the context is
  resumed on the first click anywhere (`document` click listener) and
  on every play attempt. Sound is best-effort and never breaks the app.
- **Polling**: a dedicated 30-second notification-only poll was added
  (`setInterval(loadNotifications, 30000)`, skipped while a modal or
  the confirmation dialog is open) so a new desktop alert / sound fires
  promptly. NOTE: before this, only the 60-second refresh loaded
  notifications — the step-1 finding's "30 s polling" was the 60 s
  timer, not a separate poll. The 60 s refresh still reloads stats,
  tasks and notifications.
- **Unread count + centre unchanged**: bell count, list and "Mark all
  read" work exactly as before; new arrivals update the count and the
  list on the next poll/refresh without a manual reload (verified by
  code inspection — `loadNotifications` sets `notifications` and calls
  `render()`; the 60 s refresh and the new 30 s poll both call it).
- **No Microsoft Teams integration anywhere. No external email
  sending.** No native `confirm()` / `alert()` / `prompt()` calls were
  added (the only matches are pre-existing comments about the in-app
  dialog); confirmations still use the existing `askConfirm()` dialog.

## 3. Graceful degradation (what happens when the API is blocked)

| Situation | Desktop | Sound | In-app centre |
|---|---|---|---|
| Permission granted, toggles ON | fires, tag = notification id | beeps | bell + list update |
| Permission 'default' (never asked) | nothing until Enable is clicked | beeps on new alerts | bell + list update |
| Permission 'denied' | nothing; status line says re-enable in browser site settings | beeps on new alerts | bell + list update |
| API absent / throws (sandboxed iframe) | nothing; status line says "not supported / blocked" | beeps on new alerts | bell + list update |
| Notifications toggle OFF | nothing | nothing (sound toggle is separate; Test still beeps only if sound is ON) | bell + list update (rows still arrive) |
| Sound toggle OFF | fires if enabled | silent | bell + list update |

If the live test shows the iframe blocks the Notification API entirely,
the correct next step is the one already in the Task G brief: propose a
top-level HTTPS frontend with secure backend authentication. Do NOT
work around the sandbox with an insecure trick.

## 4. Known minor behaviour (not a defect)

- Every poll uses the existing `call()` wrapper, so the "Loading…"
  indicator flashes briefly on each 30 s notification poll, exactly as
  it already did on the 60 s refresh. Cosmetic only.

## 5. Live-test checklist — Version 10

Deploy Version 10 from the branch tip first (verify Scripts.html is
432 lines and Notifications.gs is 87 lines in the editor — the Version 5
lesson: a partial copy is a failed sync). Then, as Super Admin in
`?view=app`:

1. Settings → Notifications shows the status line. What does it say
   (granted / default / denied / not supported / blocked)?
2. Click "Enable desktop notifications". Does the browser permission
   prompt appear? What is the result (granted / denied / nothing)?
3. Click "Test notification". Does a desktop notification appear
   outside the tab, and does the beep play?
4. Turn the sound toggle OFF, click Test again — desktop notification
   still appears, no beep? Turn it back ON.
5. Turn the notifications toggle OFF, trigger a real notification
   (approve a clearly labelled temporary slot) — no desktop
   notification and no beep, but the bell count still rises?
6. Turn notifications back ON, trigger another real notification —
   desktop notification + beep fire once, and do NOT re-fire on the
   next 30 s poll or after a page reload (duplicate prevention)?
7. Reload the page with unread alerts already in the centre — none of
   them fire as desktop notifications on load (seed-only behaviour)?
8. Click a desktop notification — does it open the Notification centre?

### The 7 conditions from the Task G brief

| # | Condition | What to check | Cloud-browser testability |
|---|---|---|---|
| 1 | Tab active | Desktop notification + beep on a new alert | Testable |
| 2 | Another tab active (same browser) | Desktop notification still appears | Testable (open a second tab, trigger an alert from the first) |
| 3 | Browser minimised | Desktop notification appears as an OS notification | Partially — the cloud browser is headless; OS-level display cannot be seen, only that the API call succeeded. Needs the owner's own browser to confirm visually. |
| 4 | Another desktop app active | Same as 3 — OS notification while the app is in the background | Same limitation as 3; needs the owner's own browser. |
| 5 | Manually disabled (app toggle OFF) | No desktop notification, no beep; bell still updates | Testable |
| 6 | Permission denied, then enabled | Denied: status line explains site-settings re-enable; after re-enabling in site settings + reload, Enable works | Partially — the cloud browser can deny, but re-enabling needs the browser's site-settings UI; testable if the browser agent can reach it, otherwise needs the owner. |
| 7 | Cross-user task completion | A second user (Designer) completes a task; the task owner gets a desktop notification + beep | NOT testable in the cloud browser alone — needs a second signed-in Gmail account (Designer) in a separate session. Same blocker as Task F steps 4–8. |

## 6. Files changed

- `apps-script/Scripts.html` — 432 lines (was 267): Task G block
  (toggles, permission handling, desktop fire, sound, dedupe), new
  `loadNotifications()`, Notifications section in Settings, 30 s poll.
- `apps-script/Notifications.gs` — 87 lines (was 82): `id` field in
  `getNotifications()` return + comment.
- `FIX_NOTES_G.md` — this file.
- Unchanged: Index.html (no new elements needed — the Settings section
  is rendered by Scripts.html), Styles.html (existing `.check` /
  `.toolbar` / `.muted` styles cover the new controls), all `.gs` files
  except Notifications.gs, docs, README.

## 7. Verification (local only)

- `node --check` on the extracted Scripts.html script block — passes.
- `node --check` on Notifications.gs — passes.
- Grep: no `confirm(` / `alert(` / `prompt(` calls added (only
  pre-existing comments mention them); `new Notification` and
  `requestPermission` exist exactly where intended (showDesktop /
  enableDesktop); no Teams / MailApp / GmailApp / sendEmail anywhere.
