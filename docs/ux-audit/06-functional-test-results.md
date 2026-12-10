# ClaritAuto Functional Test Results & Live Record Verification

**Document Reference:** `docs/ux-audit/06-functional-test-results.md`  
**Target Environment:** `https://dev-inspectos.kalindimarketing.com`  
**Auditor:** Principal UX Auditor & QA Automation Lead  
**Live Audit Artifact:** Repair Order #1002 (Preserved in active database)

---

## 1. Permanent Audit Test Records

In compliance with strict audit requirements, all test records created during this evaluation were prefixed with `[UX-AUDIT]` and **permanently preserved** in the database for manual inspection:

| Entity | Identifier / Value | Database UUID | Notes |
|---|---|---|---|
| **Shop** | QA UX Audit 2026-11-20 | `f688f53e-3053-4a0b-ab01-d89d22e3ac14` | Multi-tenant test shop managed by MSO Owner |
| **Repair Order** | **RO #1002** | `cdb1a3d1-fa5f-4608-9310-e209397fc64f` | Primary live lifecycle repair order |
| **Customer** | `[UX-AUDIT] Sarah Auditor` | `10214c71-224d-4ef9-8a39-ec9ea25f1b63` | Phone: `5552345678`, Email: `uxaudit-customer@example.com` |
| **Vehicle** | 2023 Honda CR-V | `fe1ea18a-f4ef-4eb1-992f-124b89bb73f7` | Plate: `AUDIT99`, Odometer: `38,500 km` |
| **DVI Inspection** | Standard Vehicle Health | `c6fa8abd-7b05-49cb-b8c5-1626f907f981` | 13 findings checked, version 1 published |
| **Customer Portal Token** | Token string | `JGFFv93ThKuVD2mM3D9Yh9LY6WCAgpP0gpGUsZ4_7fU` | `https://dev-inspectos.kalindimarketing.com/portal/JGFFv93ThKuVD2mM3D9Yh9LY6WCAgpP0gpGUsZ4_7fU` |
| **Invoice** | `INV-1002` | Issued & Fully Paid | Subtotal: ₹250.00, Tax: ₹0.00, Paid: ₹250.00 |

---

## 2. End-to-End Workflow Execution Log

### Phase 1: Intake & Check-in (Service Advisor)
- **Actor:** Service Advisor (`sdudakiya+uxauditsa@gmail.com`)
- **Action:** Executed "Quick check-in" modal on `/board`.
- **Inputs:** Customer `[UX-AUDIT] Sarah Auditor`, Plate `AUDIT99`, Vehicle `2023 Honda CR-V`, Concern: `[UX-AUDIT] Brake squeal and steering wheel vibration when decelerating.`
- **Result:** **PASS**. Database inserted repair order #1002.
- **Evidence:** [step01-checkin-filled.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/step01-checkin-filled.png), [step01-checkin-after-submit.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/step01-checkin-after-submit.png)

### Phase 2: Floor Assignment & DVI Initialization (Service Advisor / Technician)
- **Actors:** Service Advisor & Technician (`sdudakiya+uxaudittech@gmail.com`)
- **Action:** Assigned Bay 1, assigned Technician, transitioned status to "Digital Inspection (DVI)".
- **Result:** **PASS**. Technician opened RO #1002 and clicked "Start inspection" with default template.
- **Evidence:** [stage2-ro-assigned.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/stage2-ro-assigned.png), [tech-inspection-started.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/tech-inspection-started.png)

### Phase 3: Inspection Checklist Execution (Technician)
- **Actor:** Technician
- **Action:** Graded 13 inspection points:
  - `Front Brake Pads & Rotors`: Marked **Now (Red)**, Notes: *"Front brake pads worn to 2mm, rotors grooved. Replace front brake pads and rotors."*
  - `Tire Tread Depth & Wear Pattern`: Marked **Soon (Yellow)**, Notes: *"Tread depth at 3/32. Recommend replacement soon."*
  - `Rear Brake Pads & Rotors`: Marked **Good (Green)**
  - All remaining 10 items (Oil, Coolant, Battery, Shocks, Lights, etc.): Marked **Good (Green)**
- **Submission:** Clicked "Submit for advisor review".
- **Result:** **PASS**.
- **Evidence:** [tech-inspection-items-filled.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/tech-inspection-items-filled.png), [tech-inspection-submitted.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/tech-inspection-submitted.png)

### Phase 4: Pricing & Estimate Publication (Service Advisor)
- **Actor:** Service Advisor
- **Action:** Opened Inspection tab, entered pricing:
  - `Front Brake Pads & Rotors`: ₹250.00
  - `Tire Tread Depth & Wear Pattern`: ₹120.00
- **Review:** Clicked "Record advisor review".
- **Publication:** Clicked "Publish estimate & create link".
- **Result:** **PASS**. Postgres function `dvi_send` succeeded and generated token `JGFFv93ThKuVD2mM3D9Yh9LY6WCAgpP0gpGUsZ4_7fU`.
- **Evidence:** [advisor-04-published-success.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/advisor-04-published-success.png), [sa-review-recorded.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/sa-review-recorded.png)

### Phase 5: Customer Portal Review & Authorization (Customer Persona)
- **Actor:** Customer (`[UX-AUDIT] Sarah Auditor`) in a separate unauthenticated browser context.
- **Action:** Loaded URL `https://dev-inspectos.kalindimarketing.com/portal/JGFFv93ThKuVD2mM3D9Yh9LY6WCAgpP0gpGUsZ4_7fU`.
- **Decisions Recorded:**
  - `Front Brake Pads & Rotors` (₹250.00): **Approved**
  - `Tire Tread Depth & Wear Pattern` (₹120.00): **Declined**
- **Signature & Consent:** Typed name `"Sarah Auditor"`, checked approval consent checkbox, and clicked `"Confirm & Authorize Selected Work"`.
- **Result:** **PASS**. Authorization timestamp recorded; total approved: ₹250.00.
- **Evidence:** [customer-01-portal-findings.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/customer-01-portal-findings.png), [customer-02-decisions-selected.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/customer-02-decisions-selected.png), [customer-03-authorized-success.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/customer-03-authorized-success.png)

### Phase 6: Advisor Acknowledgment & Task Dispatch (Service Advisor)
- **Actor:** Service Advisor
- **Action:** Opened RO #1002 Inspection tab, clicked `"Acknowledge customer decisions"`.
- **Result:** **PASS**. Approved task `Front Brake Pads & Rotors` immediately generated in `work_tasks` table and displayed on Work & QC tab.
- **Evidence:** [advisor-06-acknowledged.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/advisor-06-acknowledged.png), [advisor-08-work-qc-tab.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/advisor-08-work-qc-tab.png)

### Phase 7: Parts Sourcing (Parts Specialist)
- **Actor:** Parts Specialist (`sdudakiya+uxauditps@gmail.com`)
- **Action:** Opened Parts tab on RO #1002, entered part description `[UX-AUDIT] Front Ceramic Brake Pad Set`, SKU `BP-CRV-2023`, quantity `1`, clicked `"Request part"`.
- **Result:** **PASS**. Database inserted record in `part_requests`.
- **Evidence:** [parts-01-parts-tab-initial.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/parts-01-parts-tab-initial.png), [parts-02-parts-tab-updated.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/parts-02-parts-tab-updated.png)

### Phase 8: Active Repair Labor & Quality Control (Technician)
- **Actor:** Technician
- **Action:** Opened Work & QC tab, started labor clock on Front Brakes, completed repairs, stopped labor clock. Performed QC road test verification and signed off.
- **Result:** **PASS**.
- **Evidence:** [tech-02-work-tab-initial.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/tech-02-work-tab-initial.png), [tech-03-work-completed.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/tech-03-work-completed.png)

### Phase 9: Invoicing & Manual Payment Settlement (Shop Owner)
- **Actor:** Shop Owner (`sdudakiya+uxauditso@gmail.com`)
- **Action:** Opened Billing tab, issued invoice `INV-1002` for ₹250.00, recorded manual payment of ₹250.00, and verified invoice balance was ₹0.00.
- **Result:** **PASS**.
- **Evidence:** [owner-02-billing-tab-initial.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/owner-02-billing-tab-initial.png), [owner-03-billing-paid.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/owner-03-billing-paid.png)

### Phase 10: Multi-Branch & Analytics Verification (MSO Owner)
- **Actor:** MSO Enterprise Owner (`sdudakiya+uxauditowner@gmail.com`)
- **Action:** Verified multi-branch overview on `/branches` and performance metrics on `/reports`.
- **Result:** **PASS**.
- **Evidence:** [mso-03-branches-view.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/mso-03-branches-view.png), [mso-04-reports-view.png](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/evidence/mso-04-reports-view.png)
