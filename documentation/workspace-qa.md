# DCC Workspace — regression QA

The workspace suite runs on request, QA, release and main development lines. The suite uses only synthetic data, disposable local PostgreSQL databases, or mocked network/authentication. It does not write to the live Supabase project, publish the site, or merge another branch.

## Coverage

| Area | Tests |
| --- | --- |
| Auth & onboarding | Both login options, approved Google identity without username, invitation setup, username collision, validation, sign-out, denied member, minimal username-login session, login throttling and no public account enumeration |
| Document Register | Required document number, case/space-insensitive uniqueness in PostgreSQL, search/filter, calendar dates, register/edit/delete, safe text rendering, history and CSV |
| Activity Log | Date filters, non-negative quantities and minutes, ongoing vs done, counts |
| Collaboration | Real database optimistic-update collision using two overlapping transactions, audit actor/version stamps, client-side conflict handling, presence policy and mocked realtime refresh |
| Reports & exports | Weekly/monthly/yearly totals, week crossing New Year, ongoing work included, empty reports, pagination, CSV/JSON backup, import duplicate handling; actual XLSX/PPTX file generation with pinned website library versions |
| Access control | Anonymous/uninvited accounts, RLS, audit immutability, private presence permissions, late response after sign-out |
| Letter Number Request | The separate request backend, API, and browser regression suite runs with the same candidate snapshot |

## Regression defects identified during test development

- **Late async refresh after sign-out:** earlier client behavior could repopulate its private record cache from a stale network response and publish a ready status after sign-out. The failing test prompted a generation/account guard around asynchronous record loads and the connection flow in `collab.js`.
- **PowerPoint detail truncation:** earlier export code showed only the first 11 document records and first 11 activity records without continuation slides. The regression test uses 24 records in each category; `exports.js` now paginates every detail row without duplicating totals, and returns its asynchronous write promise.
- **Invalid ISO dates:** the earlier date parser accepted syntactically formatted but non-existent ISO dates (e.g. 2026-02-31). The parser in `account-app.js` now validates the calendar for both supported date formats; the browser regression checks this.

The request snapshot includes the QA fixes. Current staging test findings do not authorize production deployment.

## Running the tests

- Node 24: `node --test tests/workspace/js/*.test.cjs`.
- Database: the runner `tests/workspace/sql/run.sh` requires an empty disposable PostgreSQL 15+ instance, local URL through `DCC_QA_DATABASE_URL`, and `DCC_DISPOSABLE_TEST_DATABASE=yes`. It will refuse a non-local URL. The fixture simulates Supabase auth roles, auth UID and realtime policy context; the actual repository migrations and real PostgreSQL constraints/triggers are executed.
- Browser: install Playwright 1.62.1 in an isolated directory, install Chromium, and run `node tests/workspace/js/browser.cjs` with Playwright available on the Node module path.
- Export files: install the website's exact `pptxgenjs@3.12.0` and `xlsx@0.20.3` release from SheetJS, and run `node tests/workspace/js/export-files.cjs` with these modules available. The script generates and reopens temporary synthetic XLSX/PPTX files and verifies their content and page count.
- GitHub Actions runs the above with isolated services; see `.github/workflows/workspace-qa.yml`.

## Still requires live test-project validation

The mocked login tests do not prove that the real Google OAuth redirect, real credentials, invitation delivery, or real Supabase HTTP/Realtime channel is correctly configured. The PostgreSQL fixture exercises authorization and data behavior but cannot emulate every hosted platform setting. The browser and export tests verify functionality and content, not full visual fidelity or exhaustive security penetration testing. Real Supabase end-to-end testing remains a separate staged task.


## Production release check

The production config guard rejects staging URLs, demo modes, mismatched API projects, and a missing production Turnstile site key on main-targeted PRs and main pushes. The workspace SQL suite runs the read-only production preflight against a disposable schema. Refer to [production readiness](production-readiness.md) before any real migration.
