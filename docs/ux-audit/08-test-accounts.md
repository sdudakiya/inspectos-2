# ClaritAuto Audit Test Accounts & Verification Registry

**Document Reference:** `docs/ux-audit/08-test-accounts.md`  
**Purpose:** Permanent registry of dedicated test accounts and test records created for the comprehensive UX and usability audit.  
**CRITICAL NOTICE:** In accordance with audit requirements, **NONE OF THESE ACCOUNTS OR RECORDS HAVE BEEN DELETED**. All records remain active in the database for manual inspection and verification by the product team.

---

## 1. Test Accounts Registry

All test accounts are associated with the dedicated audit shop **"QA UX Audit 2026-11-20"** (`f688f53e-3053-4a0b-ab01-d89d22e3ac14`) in the dev/staging environment.

| Role / Persona | Account Identifier (Email) | User UUID | Assigned Permissions & Capabilities | Manual Verification Focus |
|---|---|---|---|---|
| **MSO Enterprise Owner** | `sdudakiya+uxauditowner@gmail.com` | `e99f4cf0-f975-430c-99c5-ab2fae7a0eeb` | Super-admin across enterprise organization (`branches.manage`, `reports.shop`, `staff.manage`) | Test branch switcher on `/branches`; verify cross-branch analytics on `/reports` |
| **Shop Owner / GM** | `sdudakiya+uxauditso@gmail.com` | `1004be59-54bc-4ce0-8c20-72124976cfd3` | Full shop manager (`ro.create`, `ro.transition`, `dvi.send`, `reports.shop`, `staff.manage`) | Test shop configuration on `/settings`; issue invoices and record payments on `/ro/:id` |
| **Service Advisor** | `sdudakiya+uxauditsa@gmail.com` | `3d848bd1-cbf8-4c8a-b1fe-30fa525b7c6f` | Front-of-house operator (`ro.create`, `ro.transition`, `dvi.send`, `messages.send`) | Test vehicle intake on `/board`; review DVI and publish estimates on `/ro/:id` |
| **Technician** | `sdudakiya+uxaudittech@gmail.com` | `d55092a0-c3d6-413d-8f92-ecbc12e1a3bc` | Shop floor mechanic (`dvi.edit`, `labor.clock`) | Test DVI checklist grading and photos; test labor clock timer on `/work` |
| **Parts Specialist** | `sdudakiya+uxauditps@gmail.com` | `2e0dbb88-12e0-410c-905e-85a065842886` | Parts procurement (`parts.manage`, `ro.transition`) | Test parts request and PO tracking on `/work` and RO Parts tab |

---

## 2. Authentication & Access Instructions

### Login Procedure for Manual Verification:
1. Open a browser and navigate to:  
   `https://dev-inspectos.kalindimarketing.com/?next=/board`
2. Enter the email address of the persona you wish to inspect (from the table above).
3. Enter the test password provided for this audit session:
   - *Note:* The password was configured during test account provisioning and securely shared in the audit kick-off session. For security compliance, plain-text credentials are not stored in source control.
4. Click **"Sign in"**.
5. The application will authenticate via Supabase Auth and navigate to `/board`.

---

## 3. Preserved Audit Records for Inspection

The following live audit records were generated during end-to-end testing and remain available for manual review:

### Primary Lifecycle Order: Repair Order #1002
- **Direct Application URL:**  
  `https://dev-inspectos.kalindimarketing.com/ro/cdb1a3d1-fa5f-4608-9310-e209397fc64f`
- **Customer:** `[UX-AUDIT] Sarah Auditor` (Phone: `05552 345 678`, Email: `uxaudit-customer@example.com`)
- **Vehicle:** `2023 Honda CR-V` (License Plate: `AUDIT99`, Odometer: `38,500 km`)
- **Customer Concern:** `[UX-AUDIT] Brake squeal and steering wheel vibration when decelerating.`
- **Inspection Findings:**
  - `Front Brake Pads & Rotors`: Marked Red (Now), Priced at ₹250.00, Customer **Approved**, Work Task Completed, Labor Logged.
  - `Tire Tread Depth & Wear Pattern`: Marked Yellow (Soon), Priced at ₹120.00, Customer **Declined**.
  - `Rear Brake Pads & Rotors`: Marked Green (Good).
- **Invoice & Payments:**
  - Invoice `INV-1002`: Issued for ₹250.00.
  - Payment: Manual card payment of ₹250.00 recorded. Balance Due: ₹0.00.

### Customer Portal Live Link:
- **Direct Portal URL (No login required):**  
  `https://dev-inspectos.kalindimarketing.com/portal/JGFFv93ThKuVD2mM3D9Yh9LY6WCAgpP0gpGUsZ4_7fU`
- **Features to inspect on this live link:**
  - Interactive condition badges and inspection findings.
  - Approved total receipt banner: `₹250.00` with electronic signature `Sarah Auditor`.
  - "Invoice & Pickup" tab showing zero balance due.
  - "Chat" tab allowing live customer-to-shop messaging.
