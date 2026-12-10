# ClaritAuto Comprehensive UX & Usability Audit: Executive Summary

**Audit Date:** November 20, 2026  
**Auditor:** Principal UX Designer, Lead UX Researcher, Product Strategist & Senior QA Automation Engineer  
**Target Environment:** Staging/Dev (`https://dev-inspectos.kalindimarketing.com`)  
**Application Architecture:** ShopOS / ClaritAuto (TanStack Start, React 19, Tailwind CSS, Supabase / PostgreSQL RLS, Cloudflare Workers/Vite SSR)

---

## 1. Executive Overview

ClaritAuto is an enterprise shop operations and digital vehicle inspection (DVI) platform designed to eliminate friction between auto repair shops and vehicle owners. The application provides digital repair order (RO) tracking, visual inspection reporting with photo markups, multi-channel customer authorization portals, parts procurement, technician labor logging, and invoicing.

Over the course of this comprehensive audit, our team conducted real browser-based end-to-end testing across **five internal staff personas** (MSO Owner, Shop Owner, Service Advisor, Technician, Parts Specialist) and **one external consumer persona** (Customer / Vehicle Owner). Rather than limiting ourselves to static code analysis, we executed a complete live vehicle lifecycle on **RO #1002** (Customer: `[UX-AUDIT] Sarah Auditor`, Vehicle: `2023 Honda CR-V`), taking the vehicle from intake check-in through DVI inspection, price estimation, customer portal publication, interactive customer approval/signature, advisor acknowledgment, parts ordering, technician labor tracking, and invoicing.

### Audit Health Scorecard

| Dimension | Score (1-10) | Status | Summary |
|---|:---:|:---:|---|
| **Core Architecture & Security** | **9.2 / 10** | 🟢 Exceptional | Robust multi-tenant PostgreSQL RLS, security-definer RPC transactional guards, immutable audit event logs. |
| **Visual Design & Modern UI** | **8.5 / 10** | 🟢 Strong | Clean dark/light theme, modern typography (`Inter Tight`, `JetBrains Mono`), responsive card layouts. |
| **End-to-End Workflow Completion** | **7.8 / 10** | 🟡 Functional with Blockers | Complete lifecycle succeeds technically, but contains critical workflow traps (e.g., unpriced recommendation publishing blockers). |
| **Information Architecture & Navigation** | **6.5 / 10** | 🟡 Needs Improvement | Desktop sidebar defaults to an unlabelled collapsed state (64px); deep links with query parameters strip during hydration. |
| **Error Prevention & Recovery** | **5.8 / 10** | 🔴 Critical Gaps | UI fails to guide users on backend validation errors (e.g. unpriced DVI items disable publishing without identifying which item is unpriced). |
| **Cross-Persona Synchronization** | **6.9 / 10** | 🟡 Moderate Friction | Link regeneration alters portal tokens; empty restricted states render blank 400px boxes without back buttons. |

---

## 2. Key Findings Summary

Across 8 major top-level modules and 12 distinct sub-workflows, the audit identified **23 discrete usability, functional, and workflow issues**:

| Severity | Count | Primary Impact Areas |
|---|:---:|---|
| **P0 — Critical** | **1** | Deep-link hydration drop and unencoded query-string route abortion. |
| **P1 — High** | **5** | Unpriced DVI recommendation publish trap; customer portal token mismatch; silent form submission before hydration; staff invite duplicate status ambiguity; missing feedback on long-running RPC transactions. |
| **P2 — Medium** | **11** | Desktop sidebar default collapsed friction; empty restricted route viewports (no 403 or back navigation); ambiguous terminology between "Service View" and "Customer View"; missing empty-state CTAs; status transition modal viewport overflow risk. |
| **P3 — Low** | **6** | Micro-copy inconsistencies; contrast ratios on tertiary status tags; missing tooltips on icon-only mobile controls; keyboard focus trapping in photo markup modals. |

### Top 3 Critical Usability & Product Traps

1. **The "Unpriced Recommendation" Deadlock (P1 - Workflow / Feedback):**
   When a technician records an inspection finding as "Now" (Red) or "Soon" (Yellow), the UI allows them to submit the inspection for advisor review without pricing. The UI then allows the advisor to click "Record advisor review". However, when attempting to click "Publish estimate & create link", Postgres RPC `dvi_send` throws an unhandled exception: `"Set an explicit price for every recommendation before publishing (use 0 for free work)"`. The UI displays a fleeting toast message but leaves the form in place without highlighting which specific finding is missing a price, forcing advisors to expand and manually inspect every category and card.
2. **Deep-Link Search Param Hydration Drop (P0 - Routing / Authentication):**
   Direct navigation to deep links containing search params (e.g., `/?next=/ro/<uuid>?tab=inspection`) causes TanStack Start server middleware to drop the query string during redirect, landing authenticated users on the root dashboard (`/board`) instead of the requested inspection tab.
3. **Desktop Sidebar Default State Cognitive Load (P2 - Information Architecture):**
   The desktop sidebar defaults to a collapsed 64px icon-only bar (`sidebarOpen = false`). Route labels are completely hidden via `<span className="sr-only">`. First-time and intermittent users are forced to hover over icons and wait for tooltips to determine page destinations, violating Nielsen's heuristic of *Recognition Rather Than Recall*.

---

## 3. Audit Deliverables Index

This audit report is structured into 9 dedicated markdown documents accompanied by comprehensive screenshot evidence:

1. [Executive Summary](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/01-executive-summary.md) (This document)
2. [Application & Persona Map](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/02-application-persona-map.md) — Comprehensive architecture, route matrix, role-permission matrix, and dependency graphs.
3. [Persona Test Matrix](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/03-persona-test-matrix.md) — Exhaustive execution logs for all 6 personas across all routes and sub-modules.
4. [UX Findings & Usability Defects](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/04-ux-findings.md) — P0 through P3 defect catalog with reproduction steps, UX impact, and code-level remediation.
5. [Workflow Contradictions & Broken Handoffs](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/05-workflow-contradictions.md) — Deep dive into cross-persona disconnects, data-race edge cases, and state desynchronizations.
6. [Functional Test Results & Live Record Verification](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/06-functional-test-results.md) — Evidence-backed audit log of live test RO #1002 and portal verification.
7. [Recommended Product Improvements & Roadmap](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/07-recommended-improvements.md) — 3-phase strategic roadmap (Immediate Fixes, Experience Streamlining, Advanced Modernization).
8. [Test Accounts & Access Registry](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/08-test-accounts.md) — Permanent registry of created audit accounts, roles, test records, and manual verification instructions.
9. [Coverage & Limitations](file:///home/sourabh/projects/inspectos-2/docs/ux-audit/09-coverage-and-limitations.md) — Boundaries of testing, mock services, and recommendations for continuous QA.
