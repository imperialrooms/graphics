# Tests

Manual tests only — there is no automated Apps Script test runner in this
branch, and no test may touch the live spreadsheet or the live deployment
without a separate, clearly labelled temporary record (see
`manual-test-checklist.md`). Run tests in a copy of the spreadsheet first
wherever possible.

## What is tested

- Authorised administrator login
- Authorised normal user login
- Unauthorised account rejection
- Disabled account rejection
- Restricted website access
- Restricted action rejection
- Direct backend request rejection when permissions are missing
- Temporary-task synchronisation, app → Sheet and Sheet → app
- Two separate authenticated user sessions (second Gmail account needed)

## How to run a test

1. Deploy the branch code to a test Apps Script project (see
   `../docs/DEPLOYMENT.md`), pointing `GRAPHICS_SHEET_ID` at a COPY of
   the spreadsheet, never the live one, for destructive tests.
2. Open `?view=app`, sign in, and work through
   `manual-test-checklist.md`, recording the actual result for each case.
3. Remove every temporary test record afterwards and verify the removal
   in the sheet.

## Notes

- Do not run tests against the live deployment while it is set to
  "Only myself" unless you are the deploying account.
- Do not use a second account you do not control; the second test
  account must be an authorised team member's own Gmail account.
