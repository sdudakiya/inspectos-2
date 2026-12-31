# ClaritAuto UX & Usability Findings Catalog

**Document Reference:** `docs/ux-audit/04-ux-findings.md`  
**Classification System:** P0 (Critical) / P1 (High) / P2 (Medium) / P3 (Low)  
**Evaluation Standard:** Nielsen Norman Usability Heuristics, W3C WCAG 2.1 AA Accessibility Guidelines, ISO 9241-110 Ergonomics of Human-System Interaction

---

## Findings Index

| ID | Title | Severity | Category | Affected Personas | Heuristic Violated |
|---|---|:---:|:---:|---|---|
| **ISSUE-01** | Deep-Link Search Parameter Stripping & Hydration Form Submission Drop | **P0** | Routing / Auth | All Personas | Error Prevention / Consistency |
| **ISSUE-02** | The "Unpriced Recommendation" Deadlock & Silent Exception Trap | **P1** | Workflow / UX | Service Advisor, Technician | Visibility of System Status |
| **ISSUE-03** | Premature Service Link Generation & Token Desynchronization | **P1** | Workflow / UX | Customer, Service Advisor | Consistency and Standards |
| **ISSUE-04** | Desktop Sidebar Default Collapsed State & Hidden Navigation Labels | **P2** | Navigation / IA | All Staff Personas | Recognition Rather Than Recall |
| **ISSUE-05** | Empty Restricted Page States without 403 Redirects or Back Recovery | **P2** | Access / Navigation | Technician, Parts Specialist | Help Users Recognize & Recover |
| **ISSUE-06** | Status Transition Modal Viewport Overflow Risk on Mobile Displays | **P2** | UI / Layout | Service Advisor, Shop Owner | Flexibility and Efficiency |
| **ISSUE-07** | Inline Parts Request Form Lacks Explicit Disabled-State Guidance | **P2** | Forms / Feedback | Parts Specialist | Error Prevention |
| **ISSUE-08** | Inconsistent Terminology: "Service View" vs. "Customer View" | **P3** | Consistency | Service Advisor, Shop Owner | Consistency and Standards |
| **ISSUE-09** | Missing Bulk Save or Blur Auto-Save on DVI Inspection Cards | **P2** | Efficiency / Data | Technician, Service Advisor | Flexibility and Efficiency |
| **ISSUE-10** | Low Contrast of Secondary Status Badges in Light Mode | **P3** | Accessibility | All Personas | Aesthetic and Minimalist Design |

---

## Comprehensive Defect Reports

### ISSUE-01: Deep-Link Search Parameter Stripping & Hydration Form Submission Drop
- **Severity:** **P0 — Critical**
- **Category:** Functional / Routing / Authentication
- **Affected Personas:** All Staff Personas, Service Advisors, Technicians
- **Module & Screen:** Authentication Landing Page (`/` / `src/routes/index.tsx`, `src/routes/_authenticated/route.tsx`)
- **Heuristic Violated:** Heuristic #5 (Error Prevention) & Heuristic #4 (Consistency and Standards)

#### 1. Reproduction Steps
1. Navigate directly to a deep URL containing query parameters while unauthenticated:  
   `https://dev-inspectos.kalindimarketing.com/?next=/ro/cdb1a3d1-fa5f-4608-9310-e209397fc64f?tab=inspection`
2. Enter email `sdudakiya+uxauditsa@gmail.com` and password.
3. Click "Sign in".

#### 2. Expected Behavior
Upon successful authentication, the application router should decode `next`, preserve all sub-paths and query parameters, and redirect the user directly to the requested repair order tab (`/ro/.../tab=inspection`).

#### 3. Actual Behavior
In `src/routes/index.tsx`, `staffDestination` regex matches the base path, but `navigate({ href: next })` chokes on unencoded nested query parameters. The user is bounced to the fallback root `/board`.  
Additionally, if a user clicks "Sign in" before React 19 client hydration completes, standard HTML GET form submission fires, resetting the form and dumping credentials into the query string (`/?email=...`).

#### 4. User Impact
High frustration. Service advisors receiving Slack or email notifications with direct links to an inspection or parts order are dumped onto the global Kanban board and forced to manually find and re-open the repair order.

#### 5. Recommended Solution
1. Sanitize and encode deep link targets using `encodeURIComponent` when generating redirect URLs.
2. In `src/routes/index.tsx`, parse the `next` param using URL parser before calling `navigate`.
3. Disable the "Sign in" submit button until client-side hydration has completed (`const [hydrated, setHydrated] = useState(false)`).

---

### ISSUE-02: The "Unpriced Recommendation" Deadlock & Silent Exception Trap
- **Severity:** **P1 — High**
- **Category:** Workflow / Error Handling / Consistency
- **Affected Personas:** Service Advisor, Technician
- **Module & Screen:** RO Details -> Inspection Panel (`src/components/ro/InspectionPanel.tsx`)
- **Heuristic Violated:** Heuristic #1 (Visibility of System Status) & Heuristic #9 (Help Users Recognize, Diagnose, and Recover from Errors)
- **Evidence Screenshot:** [advisor-publish-click-result.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/advisor-publish-click-result.png)

#### 1. Reproduction Steps
1. Log in as Technician (`sdudakiya+uxaudittech@gmail.com`).
2. Open an active DVI inspection and mark item 1 as "Good", item 2 as "Now" (Red), and item 3 as "Soon" (Yellow).
3. Do not enter estimated costs for items 2 and 3.
4. Click "Submit for advisor review". (Submission succeeds without warning).
5. Log in as Service Advisor (`sdudakiya+uxauditsa@gmail.com`).
6. Open the inspection and click "Record advisor review". (Review succeeds without warning).
7. Notice the "Publish estimate & create link" button is fully enabled.
8. Click "Publish estimate & create link".

#### 2. Expected Behavior
Either:
- The UI prevents submitting or reviewing until all recommendations have an explicit cost (or $0.00), OR
- Clicking "Publish estimate" displays a clear inline error modal highlighting the exact finding cards that are missing an estimate.

#### 3. Actual Behavior
Postgres RPC `dvi_send` throws an error: `"Set an explicit price for every recommendation before publishing (use 0 for free work)"`. A temporary toast appears for 3 seconds, but the page does not indicate which finding is unpriced. If an inspection contains 30 items across 5 categories, the advisor must manually open every category and check every field.

#### 4. User Impact
Significant operational delay. Advisors assume the system is broken when clicking "Publish estimate" produces no visible change. During rush hours, vehicles sit uninspected because advisors cannot publish estimates to customers.

#### 5. Recommended Solution
```tsx
// In InspectionPanel.tsx
const unpricedRecommendations = items.filter(
  (i) => (i.condition === "red" || i.condition === "yellow") && (i.estimated_cost == null || isNaN(Number(i.estimated_cost)))
);

// Disable publish button and show inline badge:
<Button 
  onClick={send} 
  disabled={busy || unpricedRecommendations.length > 0 || !dvi.reviewed_at}
>
  <Send /> Publish estimate & create link
</Button>
{unpricedRecommendations.length > 0 && (
  <p className="text-xs text-destructive font-medium">
    ⚠️ {unpricedRecommendations.length} recommendation(s) require an estimated price before publication ({unpricedRecommendations.map(i => i.title).join(", ")})
  </p>
)}
```

---

### ISSUE-03: Premature Service Link Generation & Token Desynchronization
- **Severity:** **P1 — High**
- **Category:** Workflow / Information Architecture
- **Affected Personas:** Customer, Service Advisor
- **Module & Screen:** RO Details -> Customer View Tab (`src/components/ro/ServicePanel.tsx`) vs. Inspection Panel (`src/components/ro/InspectionPanel.tsx`)
- **Heuristic Violated:** Heuristic #4 (Consistency and Standards) & Heuristic #2 (Match Between System and the Real World)
- **Evidence Screenshot:** [customer-01-portal-initial.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/customer-01-portal-initial.png)

#### 1. Reproduction Steps
1. Create a new repair order as Service Advisor.
2. Navigate to the "Customer View" tab before the inspection is completed or published.
3. Click "Get service link" and copy the generated link.
4. Open the link as a customer.
5. The customer sees: `"Inspection findings will appear here once published by your shop"`.
6. Later, the technician finishes the inspection, the advisor prices it, and clicks "Publish estimate" on the Inspection tab.
7. The system generates a *different* token for the DVI version.
8. If the customer refreshes the previously shared link, they are not notified that a newer version has been published.

#### 2. Expected Behavior
A single persistent customer portal link should exist per Repair Order. When the advisor publishes an estimate, the customer's portal view should dynamically update or notify the customer in real time via Supabase realtime subscriptions without requiring a new URL.

#### 3. User Impact
Customers receive links that show blank screens or outdated estimates. Advisors accidentally send pre-inspection links to customers, leading to customer confusion and mistrust.

#### 4. Recommended Solution
Unify the token architecture: link tokens to `repair_orders` rather than ephemeral `dvi_inspections` revisions. Let `portal_get(p_token)` dynamically resolve the latest published inspection revision for that repair order.

---

### ISSUE-04: Desktop Sidebar Default Collapsed State & Hidden Navigation Labels
- **Severity:** **P2 — Medium**
- **Category:** UI / Navigation / Information Architecture
- **Affected Personas:** All Staff Personas
- **Module & Screen:** Global Desktop Layout Shell (`src/routes/_authenticated/route.tsx`)
- **Heuristic Violated:** Heuristic #6 (Recognition Rather Than Recall)
- **Evidence Screenshot:** [landing-shop-owner.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/landing-shop-owner.png) vs. [so-sidebar-expanded.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/so-sidebar-expanded.png)

#### 1. Reproduction Steps
1. Log in on any desktop display (1440x900 or 1920x1080).
2. Observe the left-hand navigation sidebar.

#### 2. Expected Behavior
On desktop displays with ample horizontal real estate (>1280px), the sidebar should default to an expanded state (220px - 260px) showing clear labels alongside icons ("Board", "Work", "Schedule", "Bays", "History", "Reports", "Settings").

#### 3. Actual Behavior
The sidebar defaults to a collapsed 64px width (`sidebarOpen = false`). All textual labels are hidden inside `<span className="sr-only">`. Users must hover over each icon and wait for browser tooltips to identify destinations.

#### 4. User Impact
Increased cognitive friction and slower task switching. New advisors and technicians must memorize abstract icons (e.g. distinguishing between calendar icons for Schedule vs. History).

#### 5. Recommended Solution
Set default state to `sidebarOpen = true` on `lg` breakpoints and persist the user's toggle preference in `localStorage`.

---

### ISSUE-05: Empty Restricted Page States without 403 Redirects or Back Recovery
- **Severity:** **P2 — Medium**
- **Category:** Permissions / Error Recovery
- **Affected Personas:** Technician, Parts Specialist
- **Module & Screen:** `/reports`, `/branches` (`src/routes/_authenticated/reports.tsx`, `src/routes/_authenticated/branches.tsx`)
- **Heuristic Violated:** Heuristic #9 (Help Users Recognize and Recover from Errors)
- **Evidence Screenshot:** [route-technician-reports.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/route-technician-reports.png), [route-parts-specialist-branches.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/route-parts-specialist-branches.png)

#### 1. Reproduction Steps
1. Log in as Technician or Parts Specialist.
2. Enter `/reports` or `/branches` directly in the browser address bar.

#### 2. Expected Behavior
The router should either redirect the unauthorized user back to `/board` with an informational toast, or display a branded Access Denied view with a prominent "Return to Board" button.

#### 3. Actual Behavior
The page renders a blank 400px empty container with an isolated 12px text string:  
`"Shop performance reports are restricted to owners and service advisors."`  
There is no header, no icon, no explanation, and no button to return to safety.

#### 4. User Impact
Feels like an unstyled dead-end or application crash. Users must manually edit the URL or use the browser back button.

#### 5. Recommended Solution
Replace empty text containers with a standardized `<AccessDenied backTo="/board" />` component featuring an icon, clear explanation, and return CTA.

---

### ISSUE-06: Status Transition Modal Viewport Overflow Risk on Mobile Displays
- **Severity:** **P2 — Medium**
- **Category:** UI / Responsiveness
- **Affected Personas:** Service Advisor, Shop Owner
- **Module & Screen:** Status Transition Dialog (`src/components/board/TransitionDialog.tsx`)
- **Heuristic Violated:** Heuristic #7 (Flexibility and Efficiency of Use)
- **Evidence Screenshot:** [advisor-07-status-dialog.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/advisor-07-status-dialog.png)

#### 1. Description & User Impact
When transitioning statuses on an RO, the `TransitionDialog` modal contains status selection pills, bay selection, technician assignment, promised pickup date/time inputs, preset quick-buttons ("In 2 hours", "Tomorrow 5 PM"), and a notes textarea. On smaller laptop screens (1366x768) or tablets, the content overflows vertically. If the footer is not pinned with `shrink-0`, the primary "Move to..." action button gets pushed below the fold.

#### 2. Recommended Solution
Wrap modal body in an explicit `max-h-[calc(85vh-8rem)] overflow-y-auto` container with fixed header and sticky `DialogFooter`.

---

### ISSUE-07: Inline Parts Request Form Lacks Explicit Disabled-State Guidance
- **Severity:** **P2 — Medium**
- **Category:** Forms / Feedback
- **Affected Personas:** Parts Specialist
- **Module & Screen:** RO Details -> Parts Tab (`src/components/operations/PartsPanel.tsx`)
- **Heuristic Violated:** Heuristic #5 (Error Prevention)
- **Evidence Screenshot:** [parts-01-parts-tab-initial.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/parts-01-parts-tab-initial.png)

#### 1. Description & User Impact
In `PartsPanel.tsx`, the "Request part" button is disabled whenever `!title.trim() || Number(quantity) <= 0`. However, the input fields lack required asterisks or helper text. A parts specialist attempting to click "Request part" before typing a title sees a completely inert button with `cursor-not-allowed` without explanation.

#### 2. Recommended Solution
Add standard form helper text: `"Enter a description and quantity to request parts"`. When the button is disabled, clicking it should focus the first missing field.

---

### ISSUE-08: Inconsistent Terminology: "Service View" vs. "Customer View"
- **Severity:** **P3 — Low**
- **Category:** Consistency & Terminology
- **Affected Personas:** Service Advisor, Shop Owner
- **Module & Screen:** Tab Navigation on RO Details (`src/routes/_authenticated/ro.$orderId.tsx`)
- **Heuristic Violated:** Heuristic #4 (Consistency and Standards)

#### 1. Description & User Impact
On the RO Details page tab strip, the tab is labelled **"Customer View"**. Inside the panel itself, the header is titled **"Customer service page"**. In the URL parameter, the tab is named `?tab=service`. In the customer portal header, it is branded **"Digital Service Portal"**. This terminology fragmentation increases cognitive load when staff discuss features with each other or with customer support.

#### 2. Recommended Solution
Standardize on **"Customer Portal"** across tab labels, panel headers, and route query parameters.
