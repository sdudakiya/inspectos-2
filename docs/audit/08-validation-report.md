# 08 — Validation report

## Current local validation

Validated in the `dev` worktree on 31 Dec 2026 after the offline outbox and PWA icon changes, and after removing the unused Meta sender/webhook paths.

| Check                         | Result         | Evidence and limits                                                                                                                                                                                                                      |
| ----------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript                    | **PASS**       | `npm run typecheck` completed with exit 0.                                                                                                                                                                                               |
| ESLint                        | **PASS**       | `npm run lint -- --max-warnings=0` completed with exit 0. Four tracked gallery-capture scripts were formatted because the repository lint command includes them.                                                                         |
| Unit/component tests          | **PASS**       | `npm test`: 162 tests across 24 files.                                                                                                                                                                                                   |
| Managed backend tests         | **PASS**       | `npm run test:edge`: 6 tests in 1 file.                                                                                                                                                                                                  |
| Migration journal             | **PASS**       | `npm run check:migrations`: 37 SQL migrations are present in the journal, ordered, and non-empty. This checks repository structure, not a hosted schema.                                                                                 |
| Production build              | **PASS**       | `npm run build` with public placeholder values from `.env.example`; no production credentials were used.                                                                                                                                 |
| PWA assets and service worker | **PASS**       | Manifest references existing 192×192 and 512×512 PNGs; Apple touch icon is 180×180. Focused tests verify the 128-asset cache limit, offline use of cached chunks, and that private navigation/API data are not cached.                   |
| Browser workflow tests        | **CI PASS**    | The `test:browser` step passed in the [`dev` workflow](https://github.com/sdudakiya/inspectos-2/actions/runs/53010187866). CI installed Chromium, ran the repository's browser workflows, then continued into SQL and concurrency tests. |
| Disposable PostgreSQL suite   | **CI PASS**    | The same run rebuilt PostgreSQL, verified security invariants and generated types, and built the Node production bundle. Hosted Supabase state is still outside this test.                                                               |
| Hosted acceptance/security    | **UNVERIFIED** | No hosted Supabase connection, staging users, or deployment credentials were used. RLS, storage, proxy headers, migrations, and runtime behavior need staging verification.                                                              |

The GitHub workflow at [verify.yml](../../.github/workflows/verify.yml) runs lint, unit/edge tests, Chromium browser workflows, disposable PostgreSQL integrity/concurrency checks, and a Node build on pull requests and pushes to both `main` and `dev`. The current `dev` run for commit [`9861663`](https://github.com/sdudakiya/inspectos-2/commit/986166301827e8d53749ff7829916bef51112acc) passed the full gate in [GitHub Actions](https://github.com/sdudakiya/inspectos-2/actions/runs/53010187866). This CI does not verify hosted Supabase state or production deployment.

## Runtime and deployment boundaries

- The project uses React 19, TanStack Start, Supabase Auth/Postgres/Storage/Realtime, and SQL migrations. It is not the Vue/Nest architecture named in the master objective. Existing code has extensive tenant and transaction behavior, so a framework/backend rewrite remains a significant unresolved architecture decision.
- Offline local persistence currently covers DVI finding/photo edits for an already-open inspection. It does not make the full application available after a cold offline launch, and it does not queue appointments, order transitions, inventory, or billing.
- Customer WhatsApp links are opened in WhatsApp Web for staff review and manual sending. Opening events are recorded as history without claiming message delivery. Meta Cloud API sender and inbound webhook source were removed to match the communication requirement; historical database columns/tables remain for compatibility and were not dropped.
- The PWA manifest has standard raster icons and a public offline recovery page. The service worker caches up to 128 visited fingerprinted app chunks, but not private app routes, authenticated data, or API responses. A cold offline launch still cannot bootstrap the app shell.
- Production database migration state, staging/prod isolation, backups/restore drills, monitoring, provider settings, and privacy retention workflows remain unverified or incomplete. See the [production readiness runbook](../operations/production-readiness.md).

## Previous audit records

Earlier sections and generated files under `docs/ux-audit/` describe prior revisions and must not be used as current evidence where they conflict with this report. The source and command results above are the current local evidence.
