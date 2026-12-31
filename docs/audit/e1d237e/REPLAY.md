# Replaying the audit at e1d237e

These diagnostics assert the **observed defects**. A pass means that the named behavior occurred. A failing diagnostic after a fix can be the desired change. They are outside the application’s default test discovery paths.

Run from the repository root with the project dependencies installed. The component cases require the local Vitest setup. The database cases use PostgreSQL server binaries, the repository’s Supabase stubs and a fresh cluster created by `scripts/test-database.sh`. Use that harness only. The SQL assumes synthetic users in a disposable database.

## Component cases

```bash
(
  set -eu
  probe=$(mktemp --suffix=.test.tsx src/test/audit-e1d237e.XXXXXX)
  trap 'rm -f -- "$probe"' EXIT
  cp docs/audit/e1d237e/components.test.tsx "$probe"
  ./node_modules/.bin/vitest run "$probe" --reporter=verbose
)
```

The 16 cases mount the real React components in jsdom. The harness substitutes controlled query results, RPC responses, navigation and uploads. The payload assertions end at the mocked boundary. Delayed promises reproduce event ordering without depending on a network connection. The rerender probe supplies the parent rerender directly.

## Database cases

```bash
(
  set -eu
  probe=$(mktemp --suffix=.test.sql tests/database/audit-e1d237e.XXXXXX)
  trap 'rm -f -- "$probe"' EXIT
  cp docs/audit/e1d237e/database.sql "$probe"
  npm run test:db
)
```

The 11 additional lines containing `PASS: AUDIT` correspond to the following findings. Database setup reuses the synthetic owner and shop pattern from `tests/database/persona-workflows.test.sql`. The clock case switches between owner and technician. Customer operations run as the service role. Backdating the status timestamp simulates waiting for the cooldown. Savepoints isolate alternative outcomes. The outer transaction rolls back.

| Finding | Observed database outcome |
|---|---|
| 22 | Default entry to inspection raised `DVI_REQUIRED`. |
| 01 | Moving to Appointment Booked set QC to passed. |
| 02 | A ready order acquired a pending task and pending QC. |
| 04 | Two nonterminal repair orders occupied the same bay. |
| 09 | A pickup write returned normally with a null booking. |
| 05 | An invoice issued in USD after the shop switched to INR. |
| 25 | Voiding an archived order’s unpaid invoice raised `ORDER_ARCHIVED`. |
| 24 | The unassigned technician’s stop request raised `FORBIDDEN`. |
| 10 | Publication succeeded with 201 recommendations. |
| 23 | Editing the old task raised `WORK_NOT_AUTHORIZED`. |
| 23 | The same task prevented QC with `WORK_INCOMPLETE`. |

## Baseline

At the audited revision, `npm test` passed 66 tests across 13 files and `npm run test:edge` passed five tests. The TypeScript check and the original database suite passed. Existing coverage included cross-shop isolation of orders, photos and documents, denial of anonymous approval, simultaneous approvals, competing appointment reservations, competing check-ins and payment serialization. The review used no real customer records.
