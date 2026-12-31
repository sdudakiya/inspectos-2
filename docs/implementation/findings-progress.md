# Findings implementation and evidence

All 12 review findings are implemented in this source release. The user requested a tested release to deploy; hosted acceptance is the deployment operator’s remaining step, detailed in [DEPLOYMENT.md](DEPLOYMENT.md). Historical review artifacts describe the original revision.

| Finding                     | Implementation                                                                                                        | Local evidence                                                |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| F01 Approval boundary       | Service-only approval/rate-limit RPCs; exact decisions, consent, signature and replay checks                          | SQL attack/tenant tests; server request tests                 |
| F02 Evidence preservation   | Published metadata and storage locks; originals preserved                                                             | SQL deletion, replacement and price-lock tests                |
| F03 Release consistency     | 16-entry migration journal, catalog-generated types/function hashes, CI and read-only deployment audit                | Fresh bootstrap and contract comparison; typecheck/build      |
| F04 Customer photos         | Token-scoped short-lived signed media; original and enlarged views, healthy evidence                                  | Server signing tests; mobile/desktop component browser checks |
| F05 Estimate versions       | Immutable publication, supplements, difference summary, historical receipts, separate actual totals                   | SQL snapshot/version tests; concurrency and receipt tests     |
| F06 Service journey         | Status, ETA, advisor, safe timeline, delays, completed/handover updates, periodic refresh                             | SQL payload privacy checks; customer component tests          |
| F07 Documents/PDF           | Private validated documents, purpose/version/author, revocation, printable reports                                    | Document validation and SQL access tests; sample PDF          |
| F08 Sharing lifecycle       | Stable expiring service links, reissue/revoke, distinct publication/share/view/authorization                          | SQL lifecycle and transition-guard tests                      |
| F09 Decisions/receipt/inbox | Undecided choices, typed signature, consent, durable decisions, advisor acknowledgment/inbox                          | Customer interaction tests; concurrent authorization tests    |
| F10 Search/history          | Indexed server paging/search, archive and vehicle/customer history                                                    | SQL search beyond first page and tenant tests                 |
| F11 Reliability             | Explicit saves, conflicts, dirty navigation guard, upload retry/reconciliation, media renewal, realtime subscriptions | Save-conflict interaction test; database concurrency tests    |
| F12 Shop defaults/setup     | Explicit market selection, E.164 input, currency/locale/timezone/units, checklist/mobile sign-in                      | SQL new-shop defaults; typecheck and component/browser checks |

Validation: the historical review baseline above records 53 tests across 11 files and a 16-migration disposable PostgreSQL bootstrap. The current migration journal has 42 entries (0000–0042); see the current CI run and deployment audit before release. The Node production build used public placeholders and must be rebuilt with actual deployment values.

Offline queues now cover inspection findings/photos, appointment bookings, vehicle check-ins, order transitions, repair task changes and labor clock start/stop while the app is open. Hosted grants beyond the catalog checks noted in [DEPLOYMENT.md](DEPLOYMENT.md), Storage/PostgREST/Realtime, proxy trust, backups, monitoring and authenticated hosted journeys remain unverified. Payments are manual ledger records; the product does not process payments. WhatsApp Web links are staff-sent, and the product does not claim delivery. Video capture and business-specific retention policy are not included.
