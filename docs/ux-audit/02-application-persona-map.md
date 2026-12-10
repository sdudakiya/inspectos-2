# ClaritAuto Application Architecture & Persona Map

**Document Reference:** `docs/ux-audit/02-application-persona-map.md`  
**Application:** ClaritAuto / ShopOS  
**Framework:** TanStack Start (Fullstack React 19 SSR, TanStack Router, TanStack Query), Tailwind CSS, Supabase PostgreSQL with Row Level Security (RLS)

---

## 1. High-Level Architecture & Business Objectives

ClaritAuto is an automotive service workflow management platform that streamlines communication between shop staff and car owners. It replaces fragmented paper work orders and legacy software with an integrated digital workflow.

### Core Business Objectives:
1. **Accelerate Vehicle Intake:** Rapid check-in with license plate, VIN, and customer contact capture in under 60 seconds.
2. **Increase Average Repair Order (ARO) Value:** Visual digital inspections (DVI) featuring color-coded severity (Green, Yellow, Red), technician photos, and transparent estimates increase customer trust and approval rates.
3. **Eliminate Approval Friction:** Instant multi-channel customer authorization portals accessible on any mobile browser without requiring app downloads or logins.
4. **Streamline Shop Operations:** Real-time visual Kanban dispatch, bay scheduling, parts procurement tracking, technician labor timers, and itemized invoicing.
5. **Multi-Location Governance:** Multi-Shop Owner (MSO) oversight across geographic branch networks with consolidated reporting and performance analytics.

```mermaid
graph TD
    Customer["Vehicle Owner (Customer)"]
    SA["Service Advisor"]
    Tech["Technician"]
    Parts["Parts Specialist"]
    SO["Shop Owner / Manager"]
    MSO["MSO Enterprise Owner"]

    subgraph Floor Operations
        CheckIn["1. Vehicle Intake & Check-in (/board)"]
        Assign["2. Assign Bay & Technician"]
        DVI["3. Digital Vehicle Inspection (/ro/:id)"]
        Estimate["4. Cost Estimation & Advisor Review"]
    end

    subgraph Customer Approval
        Portal["5. Tokenized Customer Portal (/portal/:token)"]
        Auth["6. Digital Authorization & E-Signature"]
    end

    subgraph Fulfillment & Delivery
        PartsOrder["7. Parts Sourcing & PO (/work)"]
        Labor["8. Active Repair Labor & QC (/work)"]
        Invoice["9. Invoicing & Collection (/ro/:id)"]
        Pickup["10. Customer Vehicle Pickup"]
    end

    SA --> CheckIn --> Assign
    Tech --> DVI --> Estimate
    SA --> Estimate --> Portal
    Customer --> Portal --> Auth
    Auth --> SA
    Parts --> PartsOrder
    Tech --> Labor --> Invoice
    SO --> Invoice --> Pickup
    MSO --> BranchReports["Cross-Branch Analytics (/reports, /branches)"]
```

---

## 2. Persona Definitions & Access Boundaries

The application enforces strict role-based access control (RBAC) via PostgreSQL Row Level Security (RLS) functions (`current_shop_id()`, `has_permission()`) and mirrors them in the client application (`src/lib/permissions.ts`).

### Persona 1: MSO Enterprise Owner (`sdudakiya+uxauditowner@gmail.com`)
- **Business Role:** Multi-shop enterprise executive overseeing operations, compliance, revenue, and staff across multiple repair locations.
- **Access Level:** Super-administrator across all branches in the enterprise organization.
- **Key Modules:** All standard shop operations, plus `/branches` (shop switcher, branch provisioning, location metadata) and `/reports` (cross-shop consolidated performance, ARO, revenue comparisons).
- **Core Mental Model:** High-level operational throughput, branch profitability, multi-location resource allocation.

### Persona 2: Shop Owner / General Manager (`sdudakiya+uxauditso@gmail.com`)
- **Business Role:** General manager running a single shop facility. Owns customer relations, operational profitability, technician productivity, and pricing policies.
- **Access Level:** Full administrator within the assigned `shop_id`.
- **Key Modules:** `/board`, `/work`, `/schedule`, `/bays`, `/history`, `/reports`, `/settings` (staff invites, DVI templates, bay configurations, operational preferences).
- **Core Mental Model:** Floor efficiency, billing accuracy, gross margin, customer satisfaction, workflow velocity.

### Persona 3: Service Advisor (`sdudakiya+uxauditsa@gmail.com`)
- **Business Role:** Front-of-house customer liaison and repair manager. Checks in vehicles, translates customer concerns into work orders, reviews technician inspections, creates pricing estimates, communicates with customers, and obtains approvals.
- **Access Level:** Operator access (`ro.create`, `ro.transition`, `dvi.send`, `messages.send`). Restricted from shop configuration settings and global financial reports.
- **Key Modules:** `/board`, `/schedule`, `/bays`, `/history`, `/ro/:id` (Inspection Panel, Customer View, Messages, Audit Trail).
- **Core Mental Model:** Customer trust, clear explanations, quick approvals, accurate promised pickup times, seamless handoffs to technicians.

### Persona 4: Technician (`sdudakiya+uxaudittech@gmail.com`)
- **Business Role:** Service technician and diagnostician. Inspects vehicles, documents mechanical conditions with photos and notes, clocks labor hours, executes authorized repairs, and conducts quality checks.
- **Access Level:** Floor operator (`dvi.edit`, `labor.clock`). Restricted from customer pricing, customer contact information, and billing functions.
- **Key Modules:** `/board` (filtered technician queue), `/work` (active tasks and labor clock), `/bays`, `/ro/:id` (DVI Inspection Panel, Work & QC Panel).
- **Core Mental Model:** Fast, mobile-first inspection checklist, clear repair instructions, frictionless photo uploads, accurate labor time tracking.

### Persona 5: Parts Specialist (`sdudakiya+uxauditps@gmail.com`)
- **Business Role:** Parts inventory and procurement manager. Sources required OEM/aftermarket components for authorized repairs, generates purchase orders, and logs receipt of parts.
- **Access Level:** Sourcing specialist (`parts.manage`, `ro.transition`). Restricted from customer communications, labor logging, and shop financial reports.
- **Key Modules:** `/board`, `/work` (Parts Queue), `/ro/:id` (Parts Panel).
- **Core Mental Model:** Fast part lookups, purchase order accuracy, reliable arrival ETAs, eliminating technician downtime due to missing parts.

### Persona 6: Customer / Vehicle Owner (Consumer Persona)
- **Business Role:** Vehicle owner receiving automotive service.
- **Access Level:** Zero-friction tokenized consumer portal (`/portal/$token`) or authenticated vehicle history portal (`/customer`).
- **Key Modules:** Vehicle progress tracker, interactive DVI inspection report (photos, severity, advisor notes), itemized recommendation approval/decline controls, digital signature canvas, invoice summary, and in-app chat.
- **Core Mental Model:** Transparency, cost clarity, vehicle safety, proof of recommended repairs, clear pickup timeline.

---

## 3. Navigation Hierarchy & Route Map

The application utilizes TanStack Router with code-split route files under `src/routes/`:

```
/ (Root Landing & Authentication)
│
├── _authenticated (Staff Shell Layout with Sidebar & Header)
│   ├── /board (Live Shop Floor Kanban Board)
│   ├── /work (Technician & Parts Unified Queue)
│   ├── /schedule (Bay Calendar & Pickup Timelines)
│   ├── /bays (Physical Bay Layout & Allocation)
│   ├── /history (Archived Repair Orders & Search)
│   ├── /reports (Shop Performance & Financial Analytics)
│   ├── /branches (Multi-Shop Branch Management - MSO Only)
│   ├── /settings (Shop Configuration, Staff, DVI Templates)
│   └── /ro/$orderId (Deep Repair Order Details Layout)
│       ├── Tab: Inspection (DVI Checklist, Photo Markup, Estimate)
│       ├── Tab: Work & QC (Approved Tasks, Labor Timer, QC Sign-off)
│       ├── Tab: Parts (Parts Requests, Vendors, Sourcing Status)
│       ├── Tab: Follow-ups (Post-Service Customer Reminders)
│       ├── Tab: Billing (Invoicing, Line Items, Manual Payments)
│       ├── Tab: Documents (Uploaded PDF/Scans, Waivers)
│       ├── Tab: Customer View (Service Link Generator, WhatsApp Share)
│       ├── Tab: Messages (WhatsApp Chat History & Templates)
│       └── Tab: Audit Trail (Immutable Event & Transition Log)
│
├── /portal/$token (Public Tokenized Customer Authorization Portal)
│   ├── View: Inspection (Findings, Condition Badges, Approvals, Signature)
│   ├── View: Invoice & Pickup (Completed Charges, Balance, Pickup Time)
│   └── View: Chat (Real-time Shop Conversation)
│
└── /customer (Authenticated Multi-Vehicle Customer Account Portal)
```

---

## 4. Permission Matrix by Role

| Route / Capability | MSO Owner | Shop Owner | Service Advisor | Technician | Parts Specialist |
|---|:---:|:---:|:---:|:---:|:---:|
| **Board View (`/board`)** | Full | Full | Full | Filtered | Filtered |
| **Check-in RO (`QuickAddDialog`)** | Yes | Yes | Yes | No | No |
| **Move RO Status (`TransitionDialog`)** | Yes | Yes | Yes | Restricted | Yes (Parts) |
| **Start / Edit DVI (`dvi.edit`)** | Yes | Yes | Yes | Yes | No |
| **Record Advisor Review (`dvi.send`)** | Yes | Yes | Yes | No | No |
| **Publish Customer Estimate (`dvi.send`)** | Yes | Yes | Yes | No | No |
| **Manage Parts (`parts.manage`)** | Yes | Yes | Yes | No | Yes |
| **Labor Clock (`labor.clock`)** | Yes | Yes | Yes | Yes | No |
| **QC Sign-off (`qc.signoff`)** | Yes | Yes | Yes | Yes | No |
| **Billing & Payments (`reports.shop`)** | Yes | Yes | Yes | No | No |
| **Performance Reports (`/reports`)** | Full Multi-Shop | Full Shop | Full Shop | Hidden (Empty) | Hidden (Empty) |
| **Branch Management (`/branches`)** | Full Multi-Shop | Single Shop | Hidden (Empty) | Hidden (Empty) | Hidden (Empty) |
| **Shop Settings (`/settings`)** | Full | Full | Read-Only | Read-Only | Read-Only |

---

## 5. Primary Workflows & Cross-Module Dependencies

```mermaid
sequenceDiagram
    autonumber
    actor Customer as Customer
    actor SA as Service Advisor
    actor Tech as Technician
    actor Parts as Parts Specialist
    actor SO as Shop Owner

    Customer->>SA: Drop off vehicle with concern
    SA->>SA: Check-in vehicle on /board (Create RO #1002)
    SA->>SA: Assign Bay 1 & Technician on RO Header
    SA->>Tech: Transition status to Digital Inspection
    Tech->>Tech: Open RO #1002 on /work or /ro/:id
    Tech->>Tech: Start DVI, mark conditions (Red, Yellow, Green), upload photos
    Tech->>Tech: Submit DVI for Advisor Review
    SA->>SA: Open Inspection tab, add estimated prices ($250, $120)
    SA->>SA: Record Advisor Review & Click "Publish Estimate"
    SA->>Customer: System creates /portal/:token link (shared via WhatsApp/SMS)
    Customer->>Customer: Open /portal/:token, review inspection findings & photos
    Customer->>Customer: Approve Brake Pads ($250), Decline Tires ($120)
    Customer->>Customer: Type E-Signature "Sarah Auditor", check consent, submit
    Customer->>SA: Decisions recorded in database
    SA->>SA: Open RO #1002, click "Acknowledge customer decisions"
    SA->>Tech: Approved tasks populate in "Work & QC" tab
    SA->>Parts: Required parts flagged in "Parts" tab
    Parts->>Parts: Order Brake Pad Set BP-CRV-2023, update status to Received
    Tech->>Tech: Start labor timer, complete brake repair, stop timer
    Tech->>Tech: Perform QC road-test checklist & sign off
    SO->>SO: Open Billing tab, generate invoice INV-1002 for $250.00
    SO->>Customer: Collect payment outside app, record $250 card payment
    SO->>SO: Move RO status to "Vehicle Ready"
    Customer->>SO: Arrives at shop, picks up vehicle, service completed
```
