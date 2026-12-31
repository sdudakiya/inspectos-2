# 05 — Key flows and state transitions

The sequences below reconstruct current source behavior, not a live-system trace. Remote credentials, actual database migration state, and network outcomes are **UNVERIFIED**. [Supabase config](../../supabase/config.toml#L1)

## 1. Sign up, invited staff, and sign in

```mermaid
sequenceDiagram
  actor User
  participant UI as Login route
  participant Auth as Supabase Auth
  participant Trigger as handle_new_user trigger
  participant DB as Postgres
  User->>UI: Email/password + names/shop, or OAuth
  UI->>Auth: signUp / signInWithPassword / OAuth
  Auth->>Trigger: insert auth.users
  alt matching staff_invites email
    Trigger->>DB: create profile + invited role; delete invite
  else new shop
    Trigger->>DB: create tenant, shop, profile, owner role
    Trigger->>DB: seed pipeline, bays, vendors, DVI template, and RO sequence
  end
  Auth-->>UI: session (after configured provider/confirmation behavior)
  UI->>DB: load profile, user_roles, shop
  UI-->>User: /board
```

Email/password sign-in, signup metadata, OAuth providers and reset email are wired in the login route. `handle_new_user` assigns invited role based on a matching email; otherwise it creates an owner and shop, then seeds the pipeline, bays, vendors, DVI template, and RO sequence without fabricated customer, vehicle, or order records. Provider enablement/email confirmation configuration is **UNVERIFIED**. [Login route](../../src/routes/index.tsx#L13-L81) · [signup trigger](../../drizzle/migrations/0006_signup_without_sample_orders.sql#L1-L31) · [profile load](../../src/lib/auth.tsx#L23-L47)

## 2. Vehicle check-in / repair order creation

```mermaid
sequenceDiagram
  actor Advisor
  participant UI as QuickAddDialog
  participant Fn as quickAddOrder server function
  participant Auth as JWT middleware
  participant DB as Postgres RPC: quick_add_order
  Advisor->>UI: Search/select or enter customer + vehicle + visit
  UI->>UI: validateCheckin + Zod payload
  UI->>Fn: POST authenticated request
  Fn->>Auth: requireSupabaseAuth
  Fn->>DB: quick_add_order(payload)
  DB->>DB: validate tenant ownership; assign CHECKED_IN; allocate RO number; audit
  DB-->>Fn: RO UUID
  Fn-->>UI: order ID
  UI-->>Advisor: success, navigate to /ro/:orderId
```

Client-side validation covers required customer/vehicle fields, phone, optional email/VIN/odometer/ETA; server input has Zod limits; SQL verifies reused customer/vehicle belong to the caller's shop and creates an audit event. [Validation](../../src/lib/checkin-validation.ts#L1-L26) · [dialog](../../src/components/board/QuickAddDialog.tsx#L108-L151) · [server function](../../src/api/shop.functions.ts#L68-L107) · [SQL RPC](../../drizzle/migrations/0001_shopos_business_functions.sql#L84-L143)

## 3. Repair-order status transition and optional WhatsApp milestone

```mermaid
sequenceDiagram
  actor Staff
  participant UI as TransitionDialog
  participant Fn as transitionOrder server function
  participant DB as transition_order RPC
  Staff->>UI: Choose target + optional vendor/QC/ETA/tech/bay/notes
  UI->>Fn: orderId + expectedVersion + fields
  Fn->>DB: authenticated RPC
  DB->>DB: lock RO; check shop, version, cooldown, DVI/QC, terminal reopen, technician/bay/vendor
  DB->>DB: update current_status_id/status timestamp/ETA/row_version; write audit event
  DB-->>Fn: version/status/terminal/customer
  Fn-->>UI: result; invalidate board/order; show toast
```

The seed pipeline labels/order are APPT → CHECKED_IN → DVI_INSPECTION → WAITING_PARTS → IN_LABOR → QUALITY_CONTROL → COMPLETED_READY. Forward moves must target the next configured pipeline status; the database rejects skips, and the dialog disables later forward statuses. Backward moves remain available for rework and still run the existing guards. [Seeded pipeline](../../drizzle/migrations/0001_shopos_business_functions.sql#L8-L17) · [sequence guard](../../drizzle/migrations/0046_enforce_transition_sequence.sql) · [dialog targets](../../src/components/board/TransitionDialog.tsx)

## 4. DVI send → customer portal approval

```mermaid
sequenceDiagram
  actor Technician
  actor Customer
  participant UI as InspectionPanel / Portal
  participant Fn as sendInspection + portal server functions
  participant DB as Postgres DVI RPCs
  participant Storage as dvi-media
  Technician->>UI: Edit findings, notes, costs, upload/mark up photo
  UI->>DB: dvi_items upsert; Storage upload + dvi_media row
  Technician->>Fn: sendInspection(dviId)
  Fn->>DB: dvi_send
  DB->>DB: require dvi.send; require finding; hash random token; expiry 7 days; set sent; audit
  DB-->>Fn: plaintext one-time token + RO/customer IDs
  Fn-->>UI: portal URL; staff may open WhatsApp Web with a prepared link
  Customer->>Fn: GET portal(token)
  Fn->>DB: portal_resolve(token hash + expiry)
  Fn->>Storage: sign finding-photo and service-document URLs for 15 minutes
  Fn-->>Customer: shop/vehicle/findings/photos
  Customer->>Fn: decisions + typed-name electronic signature + consent
  Fn->>DB: portal_authorize(token, decisions, signature, IP, UA, consent)
  DB->>DB: lock DVI; update supplied item decisions; authorize; mark RO DVI approved; audit
  Fn-->>Customer: approved total + declined count
```

The token is 32 random bytes, base64url-like encoded, SHA-256 hashed in storage, and expires after seven days. The portal UI records a typed-name electronic signature; the API also accepts a bounded PNG signature for compatibility and validates its magic bytes and size. Source validation rejects duplicate decision IDs and migration 0005 requires exactly one decision for every non-green finding. Since the hosted migration ledger is unreconciled, the exact live deployment status of these guards is not proven. [Token creation](../../drizzle/migrations/0001_shopos_business_functions.sql#L297-L318) · [portal reads](../../src/api/portal.functions.ts#L9-L55) · [signature/authorization handler](../../src/api/portal.functions.ts#L58-L120) · [DB decision guard](../../drizzle/migrations/0005_security_limits_and_staff_activation.sql#L66-L86)

The inspection panel is refreshed through shop-filtered Realtime subscriptions and React Query invalidation. When a per-request branch scope is active, the app falls back to 15-second polling because Realtime cannot carry that header. No email/push notification to the shop after authorization was found; an in-app update is the evidenced path. [Realtime and branch fallback](../../src/lib/shop-data.ts#L281-L350) · [publication](../../drizzle/migrations/0000_shopos_core_schema.sql#L377-L379)

## 5. WhatsApp Web link opening

```mermaid
sequenceDiagram
  actor Staff
  participant UI as WhatsAppLinkButton
  participant Fn as recordWhatsAppOpening
  participant DB as shop-scoped message history
  Staff->>UI: Open prepared WhatsApp Web link
  UI->>Fn: customer/order/template action
  Fn->>DB: check permission, shop, and customer consent; record opening
  UI-->>Staff: WhatsApp Web opens for review and manual send
```

The history event records that the link was opened. WhatsApp Web does not provide this app with send, delivery, or read receipts, and the app does not infer those states. [Link action](../../src/components/ro/WhatsAppLinkButton.tsx) · [server function](../../src/api/shop.functions.ts)

## State model and guardrails

| State/data                                        | Transition evidence                                                                   | Notes                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RO `current_status_id`                            | RPC sets target status and `status_updated_at`, increments `row_version`.             | No payment/shipping states or payment tables/flows in the supplied schema. [RO schema](../../drizzle/migrations/0000_shopos_core_schema.sql#L120-L145) · [transition](../../drizzle/migrations/0004_transition_guards_tech_bay_dvi.sql#L80-L98)                                           |
| DVI `not_started → in_progress → submitted → reviewed → sent → approved` | Quick add/start sets in progress; staff submits and reviews through the guarded `operations_action` RPC; send publishes a service link; customer authorization records decisions. | `submitted_at`, `reviewed_at`, and reviewer are recorded before publishing. Finding/photo edits clear review so changed estimates must be reviewed again. [UI actions](../../src/components/ro/InspectionPanel.tsx#L360-L385) · [guarded actions](../../drizzle/migrations/0036_repair_labor_and_blocked_queue.sql#L18-L31) |
| QC `pending → passed`                             | Optional authorized `p_qc_signoff` sets passed; terminal status may require QC.       | UI currently offers QC checkbox for terminal target requiring QC. [Guard](../../drizzle/migrations/0004_transition_guards_tech_bay_dvi.sql#L45-L49) · [UI](../../src/components/board/TransitionDialog.tsx#L64-L70)                                                                       |
| WhatsApp history event                            | Staff action records that a prepared WhatsApp Web link was opened.                    | This is not a send/delivery receipt. Historical delivery-status columns remain in the schema but current code does not update them from a provider. [Opening function](../../src/api/shop.functions.ts) · [history panel](../../src/components/ro/MessagesPanel.tsx)                      |

Itemized invoice and external payment/refund records are part of the current workflow. The app does not process funds or integrate accounting systems. [Billing panel](../../src/components/operations/BillingPanel.tsx) · [workflow guide](../implementation/persona-workflows.md#enforced-handoffs)
