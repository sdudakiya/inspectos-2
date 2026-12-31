# ClaritAuto technical and UX audit

> **Status:** **35 of 35 findings fixed and verified** at `7ea8df7` (migration `0022_audit_lifecycle.sql` + UI, portal, auth, and offline-sync fixes). See [audit-regressions.md](../../implementation/audit-regressions.md) and [index.html](index.html).

**35 findings** · 18 high and 17 medium. [Code and logic](#1-code--logic-bugs) · [UI and UX](#2-uiux-bugs) · [Lifecycle gaps](#3-missing-state-transitions--lifecycle-gaps) · [State matrix](#state-transition-matrix)

**Scope** · `dev` at `e1d237e3d4582a43007a7b0ea71b301d39f3e07c`. Paths start at the repository root. Line numbers refer to this revision. Proposed database fixes belong in new migrations, preserving the existing shop filters, permissions, row locks and RPC boundaries.

**Fix first** · Prevent hidden QC approval (01), approval after completion (02), accidental publication of the previous file (03), and double-booking a bay (04). These can leave a durable record that contradicts the action the user thought they took.

**Evidence** · The existing 66 application tests, five edge handler tests, TypeScript check and isolated database suite passed. The additional [React probes](components.test.tsx) use jsdom and mock external services and query results. The [SQL probes](database.sql) ran against all 22 migrations with the repository’s Supabase stubs. **React** and **SQL** in the locations identify the exact probe lines. **Trace** means a source-level reproduction path. The database suite verified cross-shop isolation of orders, photos and documents. No live shop, production storage or physical device was used. The review covered staff session restoration, permission-dependent views, order mutations and the customer service link. It does not establish the security of a deployed environment.

**Workflow map**

- A staff session resolves a shop and role. An appointment can become an arrival, close without service, or link to a customer, vehicle and repair order. Walk-ins skip the appointment.
- A repair order moves through the pipeline and carries a technician, bay, QC outcome and version. An inspection has versioned findings and photos. Submission and advisor review precede publication. Customer decisions create tasks. Acknowledgment enables work.
- A ready order supports collection. The service link also exposes chat, documents and billing. An issued invoice has payment and refund entries. Correcting a paid invoice requires refunding it, voiding it and issuing a replacement.

[Replay instructions](REPLAY.md) explain how to run the diagnostics separately from the normal suites.

## 1. Code & Logic Bugs

- **[Severity: High] 01. Changing the destination silently signs off quality control**
- **Location:** `src/components/board/TransitionDialog.tsx` `TransitionDialog` and `submit`, 66–77, 96–123, 164–172, 264–273. `src/api/shop.functions.ts` `transitionOrder`, 59–68. `drizzle/migrations/0021_ux_workflow_guards.sql` `transition_order`, 205–208, 242–245. React 291–323 and SQL 28–31.
- **What's Broken:** The checkbox disappears when the target changes, but its true value still reaches SQL. SQL sets `qc_status = 'passed'` on the unrelated move. A later move to Vehicle Ready can then skip the checkbox.
- **Trigger / Repro Path:** As an advisor with a fresh Checked In order and no tasks or clocks, select Vehicle Ready, tick QC, switch to Appointment Booked and confirm. Inspect the order’s QC status.
- **Fix:** Initialize `qc_` to false, reset it on target change and submit `qcSignoff: needsQc && qc_ ? true : undefined`. In `transition_order` reject a true signoff unless the destination is terminal and requires QC. Keep explicit QC assessment in the existing `qc` action.

- **[Severity: High] 02. Customer approval creates unfinished work on a completed order**
- **Location:** `src/components/portal/CustomerServicePage.tsx` `CustomerServicePage`, 204–208, 320–340. `drizzle/migrations/0010_service_journey_versions.sql` `portal_authorize`, 325–335, 409–419. `drizzle/migrations/0016_persona_workflows.sql` `sync_approved_work`, 100–110. `drizzle/migrations/0021_ux_workflow_guards.sql` `operations_action`, 264–269. React 324–341 and SQL 37–47.
- **What's Broken:** The portal reports completed work and still accepts decisions. The transaction creates pending work and resets QC while the order remains Vehicle Ready. Staff cannot start that work until an owner reopens it.
- **Trigger / Repro Path:** Publish a priced red finding while the order is Checked In. Before the customer responds, move it to Vehicle Ready with QC signed off. Approve the finding through the original link. Inspect the terminal status, pending task and pending QC.
- **Fix:** After locking the order, reject new authorization on terminal or archived orders before writing decisions. Preserve receipt reads. Hide the decision controls for closed records and show a request-to-reopen message. On a rejection refresh the portal record.

- **[Severity: High] 03. Invalid document replacement uploads the previous file**
- **Location:** `src/components/ro/DocumentsPanel.tsx` `DocumentsPanel`, file change and `upload`, 17–22, 36–62, 89–129. `src/api/documents.functions.ts` `uploadServiceDocument`, 36–48, 62–84. React 137–153.
- **What's Broken:** Rejection changes only the error. The previous file, document ID and title survive. Retry sends those bytes to the customer document endpoint even though the picker now shows the rejected file.
- **Trigger / Repro Path:** Select a valid A.pdf, replace it with B.pdf larger than 10 MiB and click Retry upload. The captured payload contains A’s title and base64.
- **Fix:** On invalid or cleared selection call `setFile(null)`, `setId("")`, `setTitle("")` and set `e.currentTarget.value = ""`. Distinguish selection errors from failed uploads. Show Retry only for an attempted upload whose valid selection is unchanged.

- **[Severity: High] 04. Reopening a repair order double-books its old bay**
- **Location:** `drizzle/migrations/0021_ux_workflow_guards.sql` `transition_order`, 179–182, 211–228, 242–245. `drizzle/migrations/0001_shopos_business_functions.sql` `assign_bay`, 218–227. `src/components/board/TransitionDialog.tsx` `submit`, 121–123. `src/routes/_authenticated/bays.tsx` `BayWatch`, 66–75. SQL 37–40, 48–55.
- **What's Broken:** Completion leaves `bay_id` on the order. Bay assignment excludes terminal occupants. Reopening without an explicit bay restores the old value without an occupancy check. BayWatch uses `find` and shows only one occupant.
- **Trigger / Repro Path:** Assign A to Bay 1, mark A ready, assign B to Bay 1 and reopen A to Checked In as owner after the cooldown. Both active rows point to Bay 1.
- **Fix:** Clear the bay on entry to a terminal status. When reopening legacy orders, initialize the bay to null. Apply any explicitly selected bay only after the existing locked availability check. Preserve the historic assignment in the audit event.

- **[Severity: High] 05. An invoice can be issued in a different currency from its preview**
- **Location:** `src/components/operations/BillingPanel.tsx` `BillingPanel`, 26–27, 135–140, 167–187. `src/routes/_authenticated/settings.tsx` `ShopTab`, 484–491, 505–515. `drizzle/migrations/0021_ux_workflow_guards.sql` `operations_action`, 409–411. SQL 60–65.
- **What's Broken:** The form formats draft lines and totals in the current shop currency. The database prefers the order currency, then the last published inspection currency. It reuses the numeric amounts without conversion.
- **Trigger / Repro Path:** Publish a USD estimate, change the shop to INR, reload Billing and enter a 100-unit line. The draft displays ₹100. The issued line is US$100.
- **Fix:** Resolve the draft currency using the same precedence as `src/components/ro/ServiceTotals.tsx` `ServiceTotals`, 18–41. Disable issue until it resolves. Send that currency as an expected value and reject a mismatch under the order lock so staff must review the corrected preview.

- **[Severity: High] 06. Clearing a time field crashes booking and rescheduling**
- **Location:** `src/routes/_authenticated/schedule.tsx` `Schedule`, 251–268, 473–510, 582–595, and `AppointmentCard`, 693–715, 844–905. React 93–109.
- **What's Broken:** Empty inputs produce `NaN`. JSX constructs the action payload before the disabled button renders. Calling `toISOString()` on the invalid date throws `RangeError: Invalid time value`.
- **Trigger / Repro Path:** Open Book Appointment and clear Promised pickup. Alternatively open Reschedule on a booked service and clear Arrival time. Both renders throw.
- **Fix:** In both forms use `const iso = (ms: number) => Number.isFinite(ms) && Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : null`. Use it for start, computed end and promise. Keep submit disabled while a required result is null and display an inline field error.

- **[Severity: High] 07. Retrying a failed inspection edit sends the old condition**
- **Location:** `src/components/ro/InspectionItem.tsx` `InspectionItem.save`, 126–150, 160–180, 279–299, 359–383. React 236–246.
- **What's Broken:** A condition click passes a one-call patch. Retry and Queue call `save({})`, which takes the previous persisted condition. The probe captured yellow on the first request and red on retry. A condition-only failure can even show Saved with Retry disabled because `dirty` remains false.
- **Trigger / Repro Path:** Edit a red finding’s notes, choose Soon and fail the RPC before commit. Restore the connection and click Retry save. The notes are submitted as red.
- **Fix:** Store condition, notes, cost and base timestamp together in the draft before starting the request. Keep that snapshot dirty on error. Retry and queue the same values. Clear it only after success, explicit discard or a confirmed local enqueue.

- **[Severity: High] 08. In-flight offline sync can delete a newer edit**
- **Location:** `src/components/ro/InspectionItem.tsx` `save`, 131–154. `src/lib/offline-inspections.ts` `queueInspection`, `discardInspection` and `syncInspections`, 47–59, 108–138. `src/components/operations/OfflineInspectionQueue.tsx` `OfflineInspectionQueue`, 56–75. Trace.
- **What's Broken:** A finding uses a stable IndexedDB key. Sync reads a snapshot, waits on a network request, then deletes by key on success or writes the old job back on error. Either action can erase a replacement queued during the wait.
- **Trigger / Repro Path:** Queue edit A offline. Reconnect, start sync and delay the response. Go offline again and queue B for the same item. Deliver A’s success or failure. B disappears or reverts to A.
- **Fix:** Add a new revision UUID to each put. After network I/O, read and compare the stored revision inside one IndexedDB read-write transaction. Delete or annotate only if it still matches the submitted job. Retain B for reconciliation against the new server timestamp.

- **[Severity: High] 09. Pickup confirmation can succeed without a reservation**
- **Location:** `src/components/portal/CustomerConversation.tsx` `CustomerBillingAndCollection`, 295–303, 445–465. `supabase/functions/_shared/customer-workflows.ts` `customerWorkflow`, 57–76. `drizzle/migrations/0016_persona_workflows.sql` `portal_collection`, 584–607. SQL 40–41, 54–57.
- **What's Broken:** A nonterminal order returns empty slots and a null booking even for a write. The wrapper reports success and the customer sees “Your collection time is booked!” No appointment was inserted.
- **Trigger / Repro Path:** Select a pickup window on a ready order. Have an owner reopen it in another session. Confirm before the customer page refreshes.
- **Fix:** For a nonterminal order, return empty availability only on reads. Raise a domain error when `p_start` is supplied. Confirm success only if the returned booking instant equals the submitted instant. On mismatch clear the selection, explain the status change and refetch the portal and collection.

- **[Severity: Medium] 10. The shop can publish more decisions than the portal accepts**
- **Location:** `src/components/ro/InspectionPanel.tsx` `InspectionPanel`, 398–426. `drizzle/migrations/0010_service_journey_versions.sql` `dvi_send`, 122–139 and `portal_authorize`, 366–379. `drizzle/migrations/0016_persona_workflows.sql` `dvi_send`, 547–555. `src/components/portal/CustomerServicePage.tsx` `submit`, 98–116. `src/api/portal.functions.ts` `authorizeInput` and `authorizePortal`, 122–150. SQL 91–98.
- **What's Broken:** Publication succeeds with 201 recommendations. The customer must decide all 201. The server validator caps the array at 200 and SQL rejects a partial decision set. The catch block suggests retrying the connection.
- **Trigger / Repro Path:** Add 201 distinct priced yellow findings, submit, review and publish. Complete all decisions and sign. Resubmitting the same version cannot succeed.
- **Fix:** Enforce the same 200-recommendation ceiling when adding or reclassifying findings and before publication under the inspection lock. Show the remaining allowance. Provide a way to split oversized existing drafts and revise already-published oversized versions without dropping any decisions.

## 2. UI/UX Bugs

- **[Severity: High] 11. A paid invoice shows its full balance while payments load**
- **Location:** `src/components/operations/BillingPanel.tsx` `BillingPanel`, 13–18, 36–59, and `Invoice`, 215–218, 239–241, 326–333. `drizzle/migrations/0021_ux_workflow_guards.sql` `operations_action`, 417–425. React 154–175.
- **What's Broken:** The invoice query and payment query resolve separately. Missing payment data becomes an empty array. A $100 invoice shows $0 collected, $100 due and enabled Void. SQL still checks the real balance, but staff may use this display to request payment outside the app.
- **Trigger / Repro Path:** Open Billing on a fully paid order with an empty query cache. Resolve invoices first and delay or fail `payment_records`. On failure, the alert and incorrect balance coexist.
- **Fix:** Keep invoice line items visible. Until payment data is available, replace net and balance with Loading payments or Balance unavailable and hide payment, refund and void actions. Mark cached data stale after a failed refresh and require a successful retry before mutation.

- **[Severity: High] 12. Approval choices and signature remain editable during submission**
- **Location:** `src/components/portal/CustomerServicePage.tsx` `CustomerServicePage.submit`, 98–119, 322–340, 370–405, and `FindingCard`, 546–569. React 259–290.
- **What's Broken:** Only Confirm is disabled. The displayed choice, estimated total, typed name and consent can diverge from the submitted snapshot. The customer can see Decline selected while the request carries Approve.
- **Trigger / Repro Path:** Approve Front brakes, decline Rear tire, sign and confirm. Delay the response and select Decline for Front brakes. Compare the checked state with the submitted decisions.
- **Fix:** Freeze the decision buttons, signature and consent while busy. Display the submitted choices until the matching receipt loads. On failure unlock the same draft. On success render the server’s recorded choices.

- **[Severity: Medium] 13. Inspection load failure looks like a brand-new inspection**
- **Location:** `src/lib/shop-data.ts` `must` and `dviQuery`, 99–105, 199–232. `src/components/ro/InspectionPanel.tsx` `InspectionPanel`, 43–45, 95, 115–157. React 176–191.
- **What's Broken:** A failed query has undefined data and a successful no-row result has null data. Both enter the same empty state. When templates are cached, Start inspection is enabled on a failed read. Template loading and failure can also display instructions to add a template.
- **Trigger / Repro Path:** With a template available, fail the initial inspection read until retries finish. The form says “No inspection started for this vehicle yet” without a retry control.
- **Fix:** Keep both query objects. Branch on pending, error with Retry, successful null and successful record in that order. Offer Start only after a successful latest-version lookup and template load. For a missing historical ID offer Return to latest.

- **[Severity: Medium] 14. Appointment failures silently remove arrivals from the board**
- **Location:** `src/routes/_authenticated/board.tsx` `Board`, 69–100, 137, 254–269, 280–305, 357–365, 390–394. `src/lib/operations.ts` `operationsQuery`, 37–55. Trace.
- **What's Broken:** The board substitutes an empty list for unavailable appointments. Its loading state, error banner and Retry all omit the appointment query. Counts and the empty column imply there are no arrivals.
- **Trigger / Repro Path:** Load a shop with a booked standalone visit. Allow orders, statuses and bays to resolve while the first appointments read fails. Compare the board with Schedule after restoring connectivity.
- **Fix:** Give the appointment column independent loading and error states. Include `appointmentsResult.refetch()` in Retry. Withhold its empty message and exact combined count until the first successful read. Label previous results as stale after a failed refresh.

- **[Severity: Medium] 15. A populated board column can claim it has no vehicles**
- **Location:** `src/lib/shop-data.ts` `fetchBoardPage`, 154–174. `drizzle/migrations/0014_shop_search_history.sql` `search_orders`, 18–30. `src/routes/_authenticated/board.tsx` `Board`, 71–85, 126–137, 301–306, 336–338, 390–412. Trace.
- **What's Broken:** The query paginates across all statuses. Each column counts only loaded rows, but its label and empty message imply a complete status count. The only page loader follows the last column.
- **Trigger / Repro Path:** Use 101 matching orders where the newest status update is the only order in Quality Control. Page one shows zero and “No vehicles” for QC. Load more and the order appears.
- **Fix:** Return counts grouped by status over the full filtered result alongside the page. For a nonzero count with no loaded rows, show a button that fetches that status. At minimum label counts as loaded and suppress definitive empty states while `hasNextPage` is true.

- **[Severity: Medium] 16. Mobile board sections cannot be reopened by keyboard**
- **Location:** `src/routes/_authenticated/board.tsx` `Board.toggleSwimlane` and column header, 139–144, 314–355. Trace.
- **What's Broken:** A click handler on a nonfocusable header controls visibility. It has no keyboard activation or expanded state. Below the `lg` breakpoint the collapsed cards leave the tab order.
- **Trigger / Repro Path:** At a narrow viewport collapse a column by touch or mouse. Use only Tab, Enter and Space to reopen it. Focus skips the toggle. The separate Book link only navigates.
- **Fix:** Put a native button inside the heading on mobile, keep Book as a sibling, and bind `aria-expanded={!isCollapsed}` and `aria-controls` to the card container’s unique ID. Use a static heading on desktop.

- **[Severity: Medium] 17. Keyboard users cannot attach an inspection photo**
- **Location:** `src/components/ro/InspectionItem.tsx` `InspectionItem`, 330–349. Trace.
- **What's Broken:** Photo is a label around a `display: none` file input. Neither is keyboard focusable. Pointer activation works, which masks the missing keyboard path.
- **Trigger / Repro Path:** On an editable saved finding, tab forward from Estimated price. Focus skips Photo.
- **Fix:** Replace `className="hidden"` on the native input with `className="sr-only"` and add `focus-within:ring-2 focus-within:ring-ring` to its label. Keep the native disabled state and accessible name.

- **[Severity: Medium] 18. Schedule claims a customer link that it never saves**
- **Location:** `src/routes/_authenticated/schedule.tsx` `Schedule`, 372–379, 421–429, 582–594. `drizzle/migrations/0021_ux_workflow_guards.sql` `operations_action`, 393–396. `src/lib/checkin-validation.ts` `appointmentCheckIn`, 62–79. `src/components/board/QuickAddDialog.tsx` `QuickAddDialog`, 174–192. Trace.
- **What's Broken:** Selecting a suggestion displays “Auto-linked” but only sends title and phone for a standalone appointment. Check-in splits the display title into first and last names and starts in New customer mode. A vehicle suffix becomes part of the surname.
- **Trigger / Repro Path:** Select an existing customer with a vehicle suffix, book a standalone visit, mark it arrived and open Check in. A title like `Sam Lee (2021 Honda Civic)` becomes surname `Lee (2021 Honda Civic)`.
- **Fix:** Persist the selected customer ID and optional vehicle ID on the appointment. Validate shop membership and ownership atomically. Hydrate those existing selections on check-in. Until then label the suggestion “Contact details copied” and store the vehicle description separately from the customer name.

- **[Severity: Medium] 19. A failed vehicle lookup leaves an enabled check-in button that does nothing**
- **Location:** `src/components/board/QuickAddDialog.tsx` `QuickAddDialog` and `submit`, 215–229, 341–353, 404–412, 543–555, 590–625, 800–822. Trace.
- **What's Broken:** A plate match selects a vehicle ID before the separate garage request resolves. Failure becomes `garage = []`. The summary stays on “Loading selected vehicle…” and submit returns silently. The vehicle switcher is also hidden.
- **Trigger / Repro Path:** Use a unique plate match for an available vehicle. Fail only the customer vehicle-list read. Complete the remaining fields and press Check in.
- **Fix:** Retain the garage query status. Disable submit while verifying the selection, show a scoped Retry on error, and give a successful missing-ID result an explicit Change vehicle action. Do not silently fall back to creating a vehicle.

- **[Severity: Medium] 20. Staff estimate includes prices for findings the customer cannot approve**
- **Location:** `src/components/ro/InspectionItem.tsx` `save`, 126–130, 161–169. `src/components/ro/InspectionPanel.tsx` `InspectionPanel`, 180, 235–241. `src/components/portal/CustomerServicePage.tsx` `CustomerServicePage`, 84–89, 330–340. React 342–352.
- **What's Broken:** Changing a priced finding to Good retains its cost. Staff totals sum every finding. The portal excludes green findings from all decisions and the approval total.
- **Trigger / Repro Path:** Change a $50 recommendation to Good. The staff estimate still includes $50. With a separate $100 recommendation, approving every available repair yields only $100 against a $150 staff estimate.
- **Fix:** Sum only non-green items in the staff recommendation total. When changing a priced item to Good, explicitly clear its actionable price or show it separately as informational. Apply that rule to the published view and printed report.

- **[Severity: Medium] 21. The labor dialog marks a free bay occupied**
- **Location:** `src/components/board/TransitionDialog.tsx` `TransitionDialog`, 93–95, 246–258. `src/lib/shop-data.ts` `boardQuery`, 162–187. `drizzle/migrations/0014_shop_search_history.sql` `search_orders`, 18–21. `src/routes/_authenticated/bays.tsx` `BayWatch`, 66–73. Trace with the terminal bay state from SQL 37–39.
- **What's Broken:** The labor picker treats every unarchived order as occupying a bay. BayWatch and SQL exclude terminal orders. The two screens disagree about availability.
- **Trigger / Repro Path:** Mark A ready in Bay 1 without archiving it. Verify BayWatch shows Bay 1 free. Open Move to In Progress on B and inspect the bay menu.
- **Fix:** Share the nonterminal occupancy calculation between both components. Exclude the moving order, terminal orders and archived orders. Keep the transaction’s locked availability check for competing assignments.

## 3. Missing State Transitions & Lifecycle Gaps

- **[Severity: High] 22. A default shop needs approval before entering Digital Inspection**
- **Location:** `drizzle/migrations/0016_persona_workflows.sql` `handle_new_user` and shop defaults, 441–451, 559. `drizzle/migrations/0021_ux_workflow_guards.sql` `quick_add_order`, 81–101, `transition_order`, 195–204, and `seed_shop`, 502–509. `src/components/board/TransitionDialog.tsx` `TransitionDialog`, 66–70, 139–143. SQL 17–27.
- **What's Broken:** The default shop enables `require_dvi`. The only seeded stage requiring completed approval is Digital Inspection itself. Fresh orders start with `in_progress`, so the next suggested move fails with `DVI_REQUIRED` before opening the inspection.
- **Trigger / Repro Path:** Create a shop with default flags, check in a vehicle, wait more than 15 seconds and accept the suggested Digital Inspection move. Manually opening the order’s Inspection tab while still Checked In is a workaround.
- **Fix:** Set `requires_dvi_complete=false` for the seeded `DVI_INSPECTION` entry stage. Correct existing shops that retain that default configuration. Preserve the share check on leaving inspection and the separate authorization check on entering labor.

- **[Severity: High] 23. An all-green revision leaves unfinishable tasks blocking QC**
- **Location:** `drizzle/migrations/0010_service_journey_versions.sql` `dvi_revise`, 94–103, and `portal_authorize`, 366–379. `drizzle/migrations/0016_persona_workflows.sql` `sync_approved_work`, 100–110, `guard_work_completion`, 129–134, and `schedule_estimate_followup`, 404–411. `drizzle/migrations/0021_ux_workflow_guards.sql` `operations_action`, 286–292. `src/components/portal/CustomerServicePage.tsx` `CustomerServicePage`, 340. SQL 73–81, 91, 99–104.
- **What's Broken:** Approval supersedes earlier unfinished tasks. An all-green version cannot receive approval. Its predecessor’s tasks remain active, yet their finding IDs cannot pass the latest-version check. Marking a task done raises `WORK_NOT_AUTHORIZED` and passing QC raises `WORK_INCOMPLETE`.
- **Trigger / Repro Path:** Approve and acknowledge one red item on v1. Leave the task pending. Revise it to Good, submit, review and publish v2. Attempt to complete the old task or move to Vehicle Ready.
- **Fix:** At publication of a reviewed version with zero recommendations, record “No repairs required”, supersede older unfinished tasks, retain completed history and close obsolete approval reminders in the same transaction. Do not synthesize customer consent. Keep the running-clock guard.

- **[Severity: High] 24. Reassignment leaves the previous technician’s labor clock running**
- **Location:** `src/routes/_authenticated/ro.$orderId.tsx` `OrderPage`, 444–462. `src/components/operations/RepairWorkPanel.tsx` `RepairWorkPanel`, 18–20, 76–91. `drizzle/migrations/0001_shopos_business_functions.sql` `assign_technician`, 242–251. `drizzle/migrations/0021_ux_workflow_guards.sql` `operations_action`, 296–304. `drizzle/migrations/0016_persona_workflows.sql` `labor_one_running` and `guard_work_completion`, 17, 120–134. SQL 77–90.
- **What's Broken:** Removing the assignment hides Stop and makes the original technician’s `clock_stop` return `FORBIDDEN`. Another user can only stop their own clock. The outstanding entry blocks another clock, QC and archive.
- **Trigger / Repro Path:** Assign a technician, approve and acknowledge work, and have that technician start labor. As advisor select Unassigned. Refresh the technician’s work panel and attempt to stop the clock.
- **Fix:** Require current assignment for `clock_start`. Permit the same-shop owner of an open labor entry to stop it after reassignment. Render Stop whenever the signed-in user has a running entry. Check that the stop updated a row before reporting success.

- **[Severity: High] 25. An archived order accepts an invoice that staff cannot void**
- **Location:** `src/routes/_authenticated/history.tsx` `History`, 170–177. `src/routes/_authenticated/ro.$orderId.tsx` `OrderPage`, 311–320, 536–548, 602–605. `src/components/operations/BillingPanel.tsx` `BillingPanel` and `Invoice`, 62–68, 174–189, 326–333. `drizzle/migrations/0021_ux_workflow_guards.sql` `operations_action`, 264–267, 398–421. SQL 66–71.
- **What's Broken:** The archive guard permits issuing invoices, payments and refunds but rejects `invoice_void`. Even an unpaid invoice cannot be corrected, and the existing issued invoice blocks a replacement.
- **Trigger / Repro Path:** Archive an order. Open History → View Details → Billing. Issue an invoice and click Void invoice with net collected zero. The RPC returns `ORDER_ARCHIVED`.
- **Fix:** Add `invoice_void` to the permitted archived billing actions. Retain `reports.shop`, the locked same-order invoice lookup and zero-net guard. Require an issued invoice and update the order totals atomically.

- **[Severity: High] 26. The next appointment inherits the previous visit’s instructions and order**
- **Location:** `src/routes/_authenticated/schedule.tsx` `Schedule`, 84–96, 204–212, 449–466, 541–548, 574–601. `drizzle/migrations/0021_ux_workflow_guards.sql` `operations_action`, 393–395. React 110–121 for the retained note. Trace for the other fields.
- **What's Broken:** Success clears only title and phone. Cancel merely hides the form. Visit type, linked order, note, selected customer, bay and times survive. A second booking can carry another customer’s instructions or link to the wrong repair order.
- **Trigger / Repro Path:** Book a visit with a note and linked order. Reopen Book Appointment, enter another name and phone and inspect the retained fields before confirming. Cancel and reopen also restores the discarded values.
- **Fix:** Use one reset on successful submission and explicit Cancel. Clear customer, title, phone, bay, order, note, start and end, and restore service type. Initialize fresh times from the selected day when reopened. Reserve draft preservation for Hide Booking Form.

- **[Severity: High] 27. A Schedule refresh erases an open check-in draft**
- **Location:** `src/routes/_authenticated/schedule.tsx` `Schedule`, 78–82, 642–647. `src/lib/checkin-validation.ts` `appointmentCheckIn`, 62–80. `src/components/board/QuickAddDialog.tsx` `QuickAddDialog` initialization effect, 174–192. `src/lib/operations.ts` `operationsQuery`, 37–40. React 122–136.
- **What's Broken:** Every parent render allocates a new `initialData` object. The effect treats a change in object identity as a fresh visit and clears all entered fields. A poll with changed appointment data is sufficient.
- **Trigger / Repro Path:** On Schedule, check in an arrived appointment and type a make. Have a coworker change another appointment. When the schedule rerenders with the changed list, the make disappears. The probe forced that parent rerender.
- **Fix:** Compute `const initialCheckIn = useMemo(() => checkIn ? appointmentCheckIn(checkIn) : null, [checkIn])` at the top of Schedule and pass it to the dialog. Initialize the draft only on open or appointment ID change. Surface changes to the selected appointment without resetting dirty input.

- **[Severity: High] 28. A delayed response marks the next estimate as signed**
- **Location:** `src/routes/portal.$token.tsx` `Portal`, 42–54, 145–152. `src/components/portal/CustomerServicePage.tsx` `CustomerServicePage`, 69–82, 98–119, 268–278, 330–340. React 376 onward.
- **What's Broken:** A new inspection ID resets local state, but the previous submit callback still calls `setSubmitted(true)` on the same component. The new unsigned estimate shows “Your decisions are recorded” and its form disappears. The database has no new signature.
- **Trigger / Repro Path:** Let v1 authorization commit but delay its response. Publish v2 and refresh the customer page data in place before v1’s response resolves. Deliver v1 success. The false receipt remains across same-ID refreshes.
- **Fix:** Key the approval state by token and inspection ID. For example, add `key={JSON.stringify([token, data.inspectionId])}` to `CustomerServicePage`. Scope any pending receipt to the submitted ID and ignore callbacks that belong to a previous version.

- **[Severity: Medium] 29. Loading the saved finding leaves the conflict timestamp stale**
- **Location:** `src/components/ro/InspectionItem.tsx` `InspectionItem`, 67–82, 161–175, 384–408. `drizzle/migrations/0011_reliable_findings.sql` `save_dvi_item`, 18–25. React 213–235.
- **What's Broken:** The sync effect skips a remote update during local edits. Load saved version copies notes and price but leaves `editVersion.current` unchanged. Clearing dirty does not rerun the effect when the row props have already settled.
- **Trigger / Repro Path:** Edit at timestamp A. Have a second technician save B and let the first screen receive B. Save, get a conflict, choose Load saved version, edit again and save. The request still sends A.
- **Fix:** Inside Load saved version set `editVersion.current = item.updated_at` and `dirtyRef.current = false` before resetting the form state. Use the timestamp from the same snapshot as the restored values.

- **[Severity: Medium] 30. Board status retries reuse an obsolete order version**
- **Location:** `src/routes/_authenticated/board.tsx` `Board`, 89, 369–375, 419. `src/components/board/OrderCard.tsx` `OrderCard`, 150–159. `src/components/board/TransitionDialog.tsx` `submit`, 112–130. `drizzle/migrations/0021_ux_workflow_guards.sql` `transition_order`, 174–177. Trace.
- **What's Broken:** The dialog receives the entire order object captured at click time. Invalidating the board replaces query rows but never replaces that snapshot. Every in-dialog retry submits the old `expectedVersion`.
- **Trigger / Repro Path:** Open Move from the board. In another session change the bay. Submit, wait for the board refresh and submit again. Both attempts fail with `STALE_VERSION` until the dialog is reopened.
- **Fix:** On conflict enter a review state, disable submission, refetch the specific order, show the changed status and assignment and require Reload before retry. Replace the captured snapshot and recompute valid targets only after acknowledgment.

- **[Severity: Medium] 31. Cancel cannot stop a pending check-in and its callback navigates away**
- **Location:** `src/components/board/QuickAddDialog.tsx` `submit` and dialog controls, 404–415, 451–472, 813–823. `src/routes/_authenticated/schedule.tsx` `Schedule`, 642–647. React 353–375.
- **What's Broken:** The request outlives the dialog. Cancel, Escape and outside dismissal remain available. The success handler later resets, closes and navigates even if the user has started a different task.
- **Trigger / Repro Path:** Submit a complete appointment check-in on a delayed connection, click Cancel and wait for a successful result. The application opens the created order.
- **Fix:** Guard `submit` against reentry. While busy disable Cancel and editing, and ignore dismissal requests. If background completion is desired, offer Close while saving, suppress automatic navigation after dismissal and show a result with an explicit Open order action.

- **[Severity: Medium] 32. Checking chat or billing discards unsent approval decisions**
- **Location:** `src/routes/portal.$token.tsx` `Portal`, 40, 145–167. `src/components/portal/CustomerServicePage.tsx` `CustomerServicePage`, 69–82. Trace.
- **What's Broken:** Changing tabs unmounts the approval component. Decisions, typed name and consent exist only in that component. Returning to the same inspection resets all of them.
- **Trigger / Repro Path:** Make several choices, type a name, open Chat to ask the advisor about a repair and return to Inspection. All choices are gone.
- **Fix:** Keep the current inspection panel mounted inside a hidden inactive tab or lift the draft into `Portal`. Scope it to token and inspection ID, clear it on version change or confirmed success and never persist the typed signature across sessions.

- **[Severity: Medium] 33. Sending one chat message erases the next draft**
- **Location:** `src/components/portal/CustomerConversation.tsx` `CustomerConversation.send`, 34–46, 131–137, 155–161, 174–177. React 247–258.
- **What's Broken:** The composer stays editable while the request runs. Success resets the current body and rating unconditionally, even if the customer has replaced them since submission.
- **Trigger / Repro Path:** Send A over a delayed connection. Replace the input with B before A succeeds. A’s response clears B.
- **Fix:** Disable the textarea and rating controls while busy, or track draft revisions and clear only the submitted revision on success. Restore that draft on failure if no newer draft exists.

- **[Severity: Medium] 34. Chat polling exhausts the budget for pickup and messaging**
- **Location:** `src/components/portal/CustomerConversation.tsx` `CustomerConversation`, 23–46. `src/api/customer-workflows.functions.ts` `customerOperation`, 25–35. `supabase/functions/customer-portal/index.ts` customer workflow handler, 74–85. `supabase/functions/_shared/customer-workflows.ts` `customerWorkflow`, 47–76. `drizzle/migrations/0016_persona_workflows.sql` `portal_conversation`, 381–385 and `consume_api_rate_limit`, 498–525. Trace.
- **What's Broken:** Chat reads, sends, billing and collection use one 60-request fixed hourly quota per token. Chat polls once a minute. A successful send also refetches the thread even though the mutation already returned it.
- **Trigger / Repro Path:** Within one fixed hour, leave Chat visible until 50 reads including its initial request have completed. Send five messages with their five follow-up reads during that window. With no other calls those 60 requests exhaust the quota. The next message or pickup lookup is limited.
- **Fix:** Update the conversation cache from the returned thread. Split background reads and customer writes into separate bounded quotas in both handlers and the SQL bucket allowlist. Back off polling when limited and display the retry time.

- **[Severity: Medium] 35. A staff profile read failure routes the user to the customer area**
- **Location:** `src/lib/auth.tsx` `loadMe` and `AuthProvider.applySession`, 8–37, 66–83. `src/routes/index.tsx` `SignIn`, 78–82. `src/routes/customer.tsx` `Customer`, 32–48, 211–235. Trace.
- **What's Broken:** Profile and shop selects drop the returned Supabase error. A failed lookup becomes `shop: null` with loading complete. Sign-in interprets this as a customer account. A failed role lookup similarly removes all permission-dependent controls.
- **Trigger / Repro Path:** Sign in at the staff root with a valid staff account. Let authentication succeed but fail the profile or shop reads during session hydration. The router sends the staff member to `/customer`.
- **Fix:** Check every lookup’s error. Model session restoration as loading, confirmed staff, confirmed customer or failed. On failure keep the session, show a Retry that reloads membership and suspend redirects. Route to the customer area only after a successful membership lookup.

## Needs Additional Context

No critical source file was missing for the paths above. Actual production migration state, deployed provider configuration and device-specific rendering were outside the local replay. No conclusion about an active data breach or production incident follows from these results.

## State Transition Matrix

| Current State | Event/Action | Expected Next State | Current Actual Behavior | Status (OK / Missing / Broken) |
|---|---|---|---|---|
| Booking draft | Clear required time | Editable invalid draft | Render throws (06) | Broken |
| Arrived appointment | Valid check-in | Linked, completed appointment and one order | Atomic link and duplicate protection | OK |
| Check-in draft | Schedule data changes | Preserve unsaved fields | Parent rerender resets fields (27) | Broken |
| Checked In | Enter Digital Inspection after cooldown | Inspection stage | Default shop demands prior approval (22) | Broken |
| Reviewed inspection | Edit a finding | Needs submission and review again | Trigger clears both timestamps | OK |
| Finding conflict | Load server copy and edit | Save against new timestamp | Old timestamp sent again (29) | Broken |
| Published recommendations | Authorize once | Receipt and approved tasks | One receipt under simultaneous submissions | OK |
| All-green revision | Publish with older work pending | Retire obsolete tasks | No transition retires them (23) | Missing |
| Running clock | Technician reassigned | Original technician can stop | Stop hidden and RPC rejects (24) | Broken |
| Vehicle Ready | Reopen after bay reuse | Unassigned or verified free bay | Two active orders in one bay (04) | Broken |
| Vehicle Ready | Approve outstanding estimate | Explicit reopen required | New tasks with pending QC (02) | Broken |
| Selected pickup | Order reopened before confirmation | Reject and refresh availability | Success without a booking (09) | Broken |
| Invoice loaded | Payments pending | Balance unavailable | Displays full debt (11) | Broken |
| Archived, unpaid invoice | Void for correction | Voided, replacement allowed | Archive guard rejects (25) | Missing |
