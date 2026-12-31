# ShopOS rebuild roadmap

- [x] Keep move-dialog actions visible on compact screens
- [x] Show DVI status on every board card

- [x] Database schema, roles and shop isolation
- [x] Sign in / sign up (new shop) / staff invites / password reset
- [x] Live repair order board + status pipeline + timers + live updates
- [x] Check-in (quick add) and status change with guard rules
- [x] Bays (BayWatch) with conflict refusal
- [x] Digital inspection (findings, costs, photos)
- [x] Customer approval portal (token link, signature)
- [x] WhatsApp Web communication (templates, consent, prepared links, link-opening history; manual Send)
- [x] Settings (shop, pipeline, bays, vendors, staff)
- [x] Photo markup and account/shop-scoped offline inspection outbox — opened inspections queue edits/photos, with explicit sync and retained conflicts
- [x] WhatsApp click-to-chat — manual check-in, progress, inspection-link, and vehicle-ready messages; staff press Send in WhatsApp; link openings recorded without delivery claims
- [x] Remove Meta API sender and inbound webhook to keep WhatsApp Web as the sole outbound channel
- [x] Import existing data — user chose to enter customers, orders and staff themselves (4 Nov 2026)

- [x] Persona work queues, inspection submit/review, approved repair checklists and labor clocks
- [x] Parts requests, PO references, receiving/returns, stock ledger and supplier access
- [x] Appointment scheduling, capacity checks, rescheduling and customer collection booking
- [x] Customer questions/replies, replacement-link requests, feedback and follow-ups
- [x] Itemized invoices and manual payment/refund records
- [x] Owner performance reporting, staff role changes and invitation cancellation/resend
- [x] Branch creation/switching and authorized branch comparisons
- [x] Verified-email customer account and multi-vehicle service history

See [persona workflows release](docs/implementation/persona-workflows.md) for deployment order and operational boundaries.
