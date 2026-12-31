# ClaritAuto Audit Coverage & Testing Limitations

**Document Reference:** `docs/ux-audit/09-coverage-and-limitations.md`  
**Audit Scope:** End-to-End Functional, Usability, Workflow, Accessibility, and Architecture Audit

---

## 1. Audit Scope & Coverage Matrix

This audit evaluated all user-facing interfaces, workflows, and role permissions of ClaritAuto running on `https://dev-inspectos.kalindimarketing.com`.

### Coverage Breakdown:

- **Routes & Pages Evaluated:** 100% of top-level application routes (`/board`, `/work`, `/schedule`, `/bays`, `/history`, `/reports`, `/branches`, `/settings`, `/ro/:id`, `/portal/:token`, `/customer`).
- **User Personas Tested:** 6 distinct roles (MSO Owner, Shop Owner, Service Advisor, Technician, Parts Specialist, Vehicle Owner).
- **Core Business Lifecycle:** 100% of the primary repair order lifecycle executed end-to-end with live persistent data (Check-in -> DVI -> Estimate -> Customer Portal -> Authorization -> Acknowledgment -> Parts -> Labor -> QC -> Invoicing -> Payment Settlement).
- **Browser Automation Suite:** Over 100 automated interaction runs using Playwright Chromium with real-time network interception, console error logging, and full-page screenshot capture.

---

## 2. Limitations & Environmental Constraints

This file records an earlier UX audit snapshot, not proof of production end-to-end coverage. Current local checks and hosted verification limits are in the [current validation report](../audit/08-validation-report.md).

### 1. WhatsApp Web messaging

- **Current behavior:** Staff opens a prepared WhatsApp Web link, reviews the message, and sends it manually.
- **History boundary:** The application records that the link was opened. It cannot verify sending, delivery, or reading.
- **Integration boundary:** No Meta API sender, SMS channel, inbound WhatsApp processing, or WhatsApp webhook is present in the current source.

### 2. Payment Gateway & Real-Time Card Processing

- **Operational Mode:** The application is architected around manual payment logging (cash, outside card terminal, bank transfer) rather than direct in-app Stripe / payment processor charging.
- **Testing Approach:** Invoicing, line-item tax calculations, manual payment recording, and balance reconciliation were tested to $0.00 balance due. Real credit card transactions through payment gateways were out of scope.

### 3. Native Mobile Device Hardware Features

- **Operational Mode:** Tested via Chromium mobile viewport emulation and desktop browsers.
- **Testing Approach:** Physical smartphone camera sensors, hardware gyroscopes, and biometric authentication (FaceID) could not be tested on physical iOS/Android hardware, though mobile touch targets (44px+) and viewport responsiveness were verified.

---

## 3. Recommendations for Continuous QA & Regression Automation

To maintain high usability and functional stability, we recommend implementing the following QA automation practices:

1. **Continuous Persona-Based E2E Smoke Tests:**
   Incorporate the Playwright scripts developed during this audit (`e2e-full-lifecycle.js`) into CI/CD pipelines (e.g. GitHub Actions). Run the full 6-persona lifecycle on every release to catch regressions before staging deployment.
2. **Postgres RPC Error Boundary Testing:**
   Write automated unit tests verifying that all PostgreSQL errors raised with `RAISE EXCEPTION` in SECURITY DEFINER functions are cleanly mapped to human-readable error messages via `src/lib/errors.ts`.
3. **Automated Accessibility (a11y) Auditing:**
   Integrate `@axe-core/playwright` to automatically scan all routes for WCAG 2.1 AA compliance (color contrast, ARIA landmarks, form labels, keyboard focus traps).
4. **Hydration Regression Gates:**
   Add tests verifying that all form buttons are protected against pre-hydration click drops.
