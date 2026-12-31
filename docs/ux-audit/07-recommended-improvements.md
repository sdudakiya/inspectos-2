# ClaritAuto Strategic UX & Product Improvements Roadmap

**Document Reference:** `docs/ux-audit/07-recommended-improvements.md`  
**Target Architecture:** ClaritAuto / ShopOS  
**Strategy Focus:** High-Impact, Low-Risk Evolutionary Refinements Across 3 Phases

---

## 1. Improvement Methodology & Prioritization

To maximize business value and operational throughput without disrupting ongoing shop activities, recommendations are grouped into a **Three-Phase Roadmap**:
1. **Phase 1: Critical Fixes & Blocker Elimination (Sprint 1-2):** Resolve data-loss risks, unhandled RPC errors, and deep-link routing failures.
2. **Phase 2: Experience Streamlining & Error Prevention (Sprint 3-5):** Remove cognitive friction, streamline advisor pricing workflows, modernize default layouts, and improve mobile responsive constraints.
3. **Phase 3: Modernization & Workflow Automation (Quarter 2):** Introduce automated customer status updates, intelligent bulk estimation, and proactive DVI camera guides.

```mermaid
graph LR
    subgraph Phase 1: Critical Stabilization
        P1A["Fix Deep-Link Param Dropping"]
        P1B["Fix Unpriced DVI Publish Trap"]
        P1C["Hydration Submit Lock"]
    end

    subgraph Phase 2: Flow Streamlining
        P2A["Expand Desktop Sidebar by Default"]
        P2B["Consolidated Advisor Pricing Table"]
        P2C["Standardized 403 / Access Denied Views"]
        P2D["Auto-Save DVI Card Changes"]
    end

    subgraph Phase 3: Workflow Automation
        P3A["Unified RO Customer Tokens"]
        P3B["Auto-Acknowledge Customer Approvals"]
        P3C["Real-time WebSocket Floor Sync"]
    end

    P1A --> P2A
    P1B --> P2B
    P1C --> P2C
    P2B --> P3A
    P2D --> P3B
```

---

## 2. Phase 1: Critical Fixes & Blocker Elimination (Immediate Priority)

### 1.1 Resolve the Unpriced DVI Recommendation Trap
- **The Problem:** Technicians and advisors can submit and record reviews without pricing. The final "Publish estimate" button fails with a toast error without highlighting which card is missing a price.
- **Actionable Remediation:**
  1. Add an inline validation banner to `InspectionPanel.tsx` that calculates `unpricedRecommendations = items.filter(i => i.condition !== 'green' && !i.estimated_cost)`.
  2. Disable the "Publish estimate" button while `unpricedRecommendations.length > 0`.
  3. Render an amber warning banner: `"2 recommendations require pricing before publication"` with a direct click-to-scroll link to each unpriced item.
- **Estimated Effort:** Small (1-2 days).

### 1.2 Sanitize Deep-Link Query Parameters & Lock Pre-Hydration Submits
- **The Problem:** Navigating to deep URLs with query strings strips params during redirect; clicking "Sign in" before React 19 hydrates executes native form submission.
- **Actionable Remediation:**
  1. In `src/routes/index.tsx`, use `new URL(next, window.location.origin)` to reliably extract path and query params.
  2. Add client-side hydration detection: `const [hydrated, setHydrated] = useState(false); useEffect(() => setHydrated(true), []);`. Disable submit button until `hydrated === true`.
- **Estimated Effort:** Small (1 day).

### 1.3 Add Feedback Toasts on Long-Running Status Mutations
- **The Problem:** Status transitions execute SECURITY DEFINER PostgreSQL functions that verify lock versions and audit logs. On slow network connections, clicking "Move to..." exhibits no visual spinner on the button, leading to accidental double-clicks.
- **Actionable Remediation:**
  Ensure the `<Button>` component inside `TransitionDialog.tsx` displays a loading spinner and disables pointer events immediately upon click.
- **Estimated Effort:** Small (Half day).

---

## 3. Phase 2: Experience Streamlining & Error Prevention (Medium Priority)

### 2.1 Default Desktop Sidebar to Expanded State
- **The Problem:** The desktop navigation sidebar defaults to an unlabelled 64px collapsed icon strip, forcing users to hover and wait for tooltips.
- **Actionable Remediation:**
  1. Initialize `sidebarOpen = true` for viewports `>= 1280px`.
  2. Store the user's manual toggle preference in `localStorage.setItem('sidebar_expanded', state)`.
  3. Show clear text labels ("Board", "Work", "Schedule", "Bays", "History", "Reports", "Settings").
- **Estimated Effort:** Small (1 day).

### 2.2 Consolidated Advisor Pricing Drawer
- **The Problem:** To price 5 recommendations across 4 categories, an advisor must scroll through 30+ inspection cards and click individual "Save changes" buttons on each card.
- **Actionable Remediation:**
  Introduce an **"Estimate Pricing Summary"** drawer at the top of the Inspection tab when in Advisor mode:
  - Displays a clean table of all non-green items.
  - Columns: Finding Title, Condition (Now/Soon), Technician Notes, Estimated Price Input, Action.
  - A single "Save all prices & ready for review" button.
- **Estimated Effort:** Medium (3-4 days).

### 2.3 Implement Standardized Access Denied Fallbacks
- **The Problem:** Restricted routes (`/reports` for Technicians; `/branches` for Advisors) display a blank 400px container with an isolated 12px text string and no back button.
- **Actionable Remediation:**
  Create a shared `<RestrictedRoute backUrl="/board" />` component with an automotive shield icon, clear title ("Access Restricted"), friendly copy, and a primary "Return to Floor Board" button.
- **Estimated Effort:** Small (1 day).

---

## 4. Phase 3: Workflow Modernization & Automation (Strategic Horizon)

### 4.1 Order-Centric Token Architecture (Unified Customer Portal Links)
- **The Problem:** Tokens are currently re-generated across inspection versions, causing link fragmentation between pre-inspection service links and post-inspection estimate links.
- **Actionable Remediation:**
  Anchor customer portal tokens directly to `repair_orders.id`. Let the portal route dynamically resolve the latest published inspection version in real time using Supabase Realtime subscriptions.
- **Estimated Effort:** Medium (4-5 days).

### 4.2 Automated Customer Approval Handoffs
- **The Problem:** After a customer authorizes repairs on their phone, the technician remains blocked until an advisor manually opens the RO and clicks "Acknowledge customer decisions".
- **Actionable Remediation:**
  Provide an automated transition toggle in `/settings`: `"Auto-acknowledge authorized work"`. When enabled, the customer's signature immediately generates `work_tasks` and transitions the vehicle to "In Progress / Active Labor".
- **Estimated Effort:** Medium (2-3 days).

### 4.3 Intelligent Mobile Photo Capture Guidance
- **The Problem:** Technicians working under vehicle lifts frequently capture blurry, underexposed photos of brake pads or suspension components.
- **Actionable Remediation:**
  Implement a camera guidance overlay on the mobile DVI photo uploader (e.g., target framing box, flashlight auto-toggle reminder, minimum resolution check).
- **Estimated Effort:** Large (1-2 weeks).
