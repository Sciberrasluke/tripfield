## What changed

<!-- One or two sentences. Link the issue if there is one. -->

## Why

<!-- User-visible reason, design reason or bug. -->

## Privacy and security

- [ ] No new network, storage, cookie or analytics behaviour enters `src/`.
- [ ] No real export, real share link, credential or personal data is included.
- [ ] Privacy claims and `PRIVACY_AUDIT.md` still match what ships.
- [ ] No new runtime dependency (or an ADR and approval exist).

## Checks

- [ ] `npm run check` (tsc, unit tests, build)
- [ ] `npm run e2e` (serial Playwright suite)
- [ ] `npm run size` (entry budget <= 200 KB gzip)
- [ ] Screenshots or visual notes attached for UI/art changes (synthetic data only)

## Notes for reviewers

<!-- Anything risky, unverified on physical devices, or intentionally deferred. -->
