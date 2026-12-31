# Live dev QA report for RO #1027

[RO #1027](https://dev-inspectos.kalindimarketing.com/ro/c6c4d28d-98f3-4b67-a413-3f70969e7830) was a synthetic service visit used to verify the advisor offline workflow, technician labor controls, QC, customer collection, and archive behavior on live dev.

## Results

| Check | Observed result |
| --- | --- |
| Advisor offline finding | Queued one uniquely named finding in Chrome DevTools Offline mode. After restoring the connection, DevTools showed exactly one `create_dvi_finding` POST with `200 OK`. The outbox emptied and the draft showed one copy of the new finding. No manual sync was used in the passing run. |
| Customer approval and assignment | The synthetic customer approved the brake repair and declined the earlier sync-only finding. The Service Advisor acknowledged the decisions and assigned the order to Tech T. Work & QC showed one approved repair marked Ready. |
| Blocking | Tech T started the repair and labor clock. Marking the repair blocked displayed the Blocked badge and closed the running labor entry automatically with **Repair blocked** as the stop reason. |
| Resuming | Resuming cleared the Blocked badge and changed the repair to In progress. The labor clock stayed stopped and Start labor clock became available. |
| Completing | Tech T restarted the clock and completed the repair. The Completed badge appeared and the new labor entry closed automatically with **Repair completed** as the stop reason. |
| QC | **Sourabh Owner** recorded a simulated QC pass with both checklist items checked. The order showed **Passed**. The Service Advisor account lacked `qc.signoff`, and its inline QC checkbox in the Vehicle Ready transition was disabled. |
| Vehicle Ready and handoff | The advisor moved the order to Vehicle Ready, marked the synthetic customer Arrived on the existing pickup appointment, and confirmed key handover. Staff Schedule and the customer service record both showed **Vehicle Collected**. |
| Archive and active board | The Service Advisor archived the order. [Vehicle History](https://dev-inspectos.kalindimarketing.com/history?vehicleId=d0362b58-0bfe-4fbf-863d-b2ed69043468) listed it as **Archived**, and the details opened from History still showed **Vehicle Collected**. Searching the active board for `1027` across all stages returned zero results. |
| Customer link after archive | The original service link still opened RO #1027. Invoice & Pickup showed **Vehicle collected** and confirmed the handover was complete. The page offered no pickup booking controls. |

## Fixes deployed to live dev

- [`ffe4694`](https://github.com/sdudakiya/inspectos-2/commit/ffe469473b7267dc1ad14ac300040f3952bd2aac) fixes the outbox race where the browser reconnects before the queued finding finishes loading from IndexedDB. Automatic sync now starts when both connectivity and a pending save are available.
- [`c9e4114`](https://github.com/sdudakiya/inspectos-2/commit/c9e4114f1198a8947b6d0ced0ef7c78bb9fbe3bb) restores signed-in shop membership on reconnect. The first hosted retest exposed a membership lookup failure that hid the inspection and prevented the outbox from running. After deploying this fix, the original queued item recovered on reload. The passing run used a separate finding and synced automatically on reconnect.

All 156 tests passed after the fixes. No blockers remain for this synthetic flow. QC sign-off was verified under the Owner role.

## Production deployment and read-only smoke test

[PR #6](https://github.com/sdudakiya/inspectos-2/pull/6) promoted the tested `dev` tree to `main` in merge commit [`a9b1dc8608e4a5a3a34fd2154cd34334f741549a`](https://github.com/sdudakiya/inspectos-2/commit/a9b1dc8608e4a5a3a34fd2154cd34334f741549a). The [post-merge verification workflow](https://github.com/sdudakiya/inspectos-2/actions/runs/52929865169) passed.

- **Deployment confirmed.** Production and live dev served byte-identical staff bundles from the promoted build. The production bundles contained both the automatic outbox sync condition and the shop membership recovery listener. [Production staff Work route](https://inspectos.kalindimarketing.com/work)
- **Read-only smoke test passed.** The production homepage rendered, and opening the staff Work route while signed out redirected to the sign-in form with `/work` preserved as the return destination. [Production homepage](https://inspectos.kalindimarketing.com/)

No production customer records were changed. Exactly-once reconnect sync was exercised on live dev. Production verification covered the deployed code and read-only navigation.
