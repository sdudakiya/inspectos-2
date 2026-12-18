# ShopOS regression coverage

The [original audit](../audit/e1d237e/index.html) describes the defects on e1d237e. Its diagnostic fixtures preserve the original failures. Run the regression suites below against the corrected code.

- **UI** — [Workflow components and helpers](../../src/test/audit-workflows.test.tsx)
- **Chromium + DB** — [Playwright actions with persisted PostgreSQL assertions](../../tests/browser/workshop.test.tsx)
- **DB** — [Transactional PostgreSQL scenarios](../../tests/database/audit-workflows.test.sql)
- **Queue** — [Offline edit race](../../src/test/offline-sync.test.ts)
- **Portal** — [Customer workflow boundary](../../src/test/customer-workflows.test.ts)
- **Auth** — [Membership recovery](../../src/test/auth-recovery.test.tsx)

Install Chromium with `npx playwright install chromium`. Run `npm run test:browser` with PostgreSQL server tools available to a non-root user. This starts a fresh local database, applies the migrations and runs the UI, Queue, Portal, Auth and Chromium + DB suites at 390 × 844 with app styles. The browser uses native IndexedDB. The workshop fixture connects UI actions to SQL functions through a Vitest command. Other cases isolate timing and error conditions with controlled query, authentication, transport and navigation results. These runs do not exercise hosted Supabase or external messaging.

Run `npm test`, `npm run test:edge` and `npm run test:db`. The database suite uses a disposable cluster. UI tests use simulated services. Deploy migration 0022 before updating the edge functions and app so the new quota bucket and appointment fields are available.

| ID  | Severity | Original failure                                                            | Regression suites |
| --- | -------- | --------------------------------------------------------------------------- | ----------------- |
| 01  | High     | Changing the destination silently signs off quality control                 | UI, DB            |
| 02  | High     | Customer approval creates unfinished work on a completed order              | UI, DB            |
| 03  | High     | Invalid document replacement uploads the previous file                      | UI                |
| 04  | High     | Reopening a repair order double-books its old bay                           | DB, Chromium + DB |
| 05  | High     | An invoice can be issued in a different currency from its preview           | UI, DB            |
| 06  | High     | Clearing a time field crashes booking and rescheduling                      | UI                |
| 07  | High     | Retrying a failed inspection edit sends the old condition                   | UI                |
| 08  | High     | In-flight offline sync can delete a newer edit                              | Queue             |
| 09  | High     | Pickup confirmation can succeed without a reservation                       | UI, DB, Portal    |
| 10  | Medium   | The shop can publish more decisions than the portal accepts                 | DB, Chromium + DB |
| 11  | High     | A paid invoice shows its full balance while payments load                   | UI                |
| 12  | High     | Approval choices and signature remain editable during submission            | UI                |
| 13  | Medium   | Inspection load failure looks like a brand-new inspection                   | UI                |
| 14  | Medium   | Appointment failures silently remove arrivals from the board                | UI                |
| 15  | Medium   | A populated board column can claim it has no vehicles                       | UI                |
| 16  | Medium   | Mobile board sections cannot be reopened by keyboard                        | UI                |
| 17  | Medium   | Keyboard users cannot attach an inspection photo                            | UI                |
| 18  | Medium   | Schedule claims a customer link that it never saves                         | UI, DB            |
| 19  | Medium   | A failed vehicle lookup leaves an enabled check-in button that does nothing | UI                |
| 20  | Medium   | Staff estimate includes prices for findings the customer cannot approve     | UI                |
| 21  | Medium   | The labor dialog marks a free bay occupied                                  | UI                |
| 22  | High     | A default shop needs approval before entering Digital Inspection            | DB, Chromium + DB |
| 23  | High     | An all-green revision leaves unfinishable tasks blocking QC                 | DB, Chromium + DB |
| 24  | High     | Reassignment leaves the previous technician’s labor clock running           | UI, DB            |
| 25  | High     | An archived order accepts an invoice that staff cannot void                 | DB, Chromium + DB |
| 26  | High     | The next appointment inherits the previous visit’s instructions and order   | UI                |
| 27  | High     | A Schedule refresh erases an open check-in draft                            | UI                |
| 28  | High     | A delayed response marks the next estimate as signed                        | UI                |
| 29  | Medium   | Loading the saved finding leaves the conflict timestamp stale               | UI                |
| 30  | Medium   | Board status retries reuse an obsolete order version                        | UI                |
| 31  | Medium   | Cancel cannot stop a pending check-in and its callback navigates away       | UI                |
| 32  | Medium   | Checking chat or billing discards unsent approval decisions                 | UI                |
| 33  | Medium   | Sending one chat message erases the next draft                              | UI                |
| 34  | Medium   | Chat polling exhausts the budget for pickup and messaging                   | UI, Portal        |
| 35  | Medium   | A staff profile read failure routes the user to the customer area           | Auth              |
