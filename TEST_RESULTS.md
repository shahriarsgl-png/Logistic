# Test results

## Backend (node:test, PostgreSQL 16)
```
ok 1 - Scenario 1: live tracking, dispatcher sync, notifications, no duplicates
ok 2 - Scenario 2: failed delivery, reason, proof photo, report, retry
ok 3 - Scenario 3: CSV manifest validation, duplicates, assignment, progression
ok 4 - Scenario 3b: XLSX manifest and file validation
ok 5 - Concurrency: simultaneous duplicate and competing updates never lose or double-apply
ok 6 - Security: authentication, authorization, rate limit, headers
ok 7 - Report: selectable date and sample/real separation
# tests 7
# pass 7
# fail 0
```

## Browser e2e (Playwright Chromium, strict CSP pass)
```
PASS  all pages run under the strict Content-Security-Policy (no violations)
PASS  home page shows demo parcel chips
PASS  security headers present
PASS  wrong admin password rejected
PASS  dashboard shows 7 KPI cards
PASS  sample data is labelled
PASS  error manifest: 1 imported, 1 duplicate, 3 rejected
PASS  row errors are understandable
PASS  Excel (.xlsx) manifest imports 5 parcels
PASS  re-uploading the same manifest imports nothing (duplicates)
PASS  single parcel created
PASS  imported parcels appear on dispatcher (5 PS-48xxx)
PASS  bulk auto-balance assigns selected parcels
PASS  manifest parcel starts as Assigned to Driver
PASS  customer opens link without login: tracking number + status
PASS  customer page hides address, phone, driver
PASS  customer page updates automatically (5.5s)
PASS  dispatcher sees Out for Delivery within 30s (0.6s)
PASS  notification history lists SMS + email for Out for Delivery
PASS  same event sent again is reported as duplicate and not applied
PASS  no extra notification after replay
PASS  customer sees Delivered with the driver's note
PASS  seeded parcel is Out for Delivery in driver app
PASS  failure reasons offered
PASS  dispatcher drawer shows failure reason, note, proof photo
PASS  customer sees Failed Delivery + reason + note
PASS  retry keeps history and moves parcel back to Assigned (attempt 2)
PASS  daily report includes failed delivery reason
PASS  status history in chronological order, nothing lost
PASS  offline: update kept locally and marked waiting (not claimed saved)
PASS  offline update delivered once signal returned, confirmed by server
RESULT: ALL PASS (31/31)
```
