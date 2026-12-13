# Manual test checklist
Automated: `TEST_DATABASE_URL=postgres://... npm test` (wipes that DB's schema). Browser e2e ran 31/31 (see TEST_RESULTS.md).

## Scenario 1 - live tracking
- [ ] Open `/` , enter a tracking number + last 4 phone digits (or tap a demo chip) -> tracking page, no login
- [ ] Page shows no address, phone, email or driver; recipient shown as initials
- [ ] Driver marks Picked up -> Out for delivery; customer page updates within ~12 s, dispatcher within 30 s
- [ ] Notifications page: exactly one SMS/email per event and recipient
- [ ] Resend the same event (retry/offline) -> no second notification

## Scenario 2 - failed delivery
- [ ] Driver: Failed -> pick a reason, add note, attach photo -> server-confirmed "Saved"
- [ ] Dispatcher drawer shows reason, note, proof photo, history
- [ ] Customer sees Failed + reason, dispatcher can Retry/Reassign (attempt 2), history kept
- [ ] Daily report lists the failure reason

## Scenario 3 - manifest import
- [ ] Manifest Import -> upload `public/sample/manifest.csv` and `manifest.xlsx` -> parcels created as Manifest Imported / Assigned
- [ ] Upload `manifest-with-errors.csv` -> bad rows rejected with readable messages, valid rows imported
- [ ] Upload the same file again -> duplicates skipped, nothing doubled

## Cross-cutting
- [ ] Wrong admin password and wrong driver PIN are rejected
- [ ] Airplane mode on driver page: update shows "waiting to send", not "Saved"; back online -> delivered once
- [ ] Sample data labelled SAMPLE; scope filter Real / Sample / Both; remove sample data works
- [ ] Reports: change date, download CSV
- [ ] 7 pages reachable: Dashboard, Driver app, Customer tracking, Manifest Import, Parcels, Notifications, Daily Reports
