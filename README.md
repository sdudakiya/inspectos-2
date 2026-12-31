> Deployment release: see [deployment instructions](docs/implementation/DEPLOYMENT.md) and [findings/evidence](docs/implementation/findings-progress.md). Use Node 22 and Bun 1.3.11 with the frozen lockfile. Server-only Supabase credentials are required for customer portal and documents. New service links are stable for 90 days unless revoked.

# ClaritAuto

ClaritAuto helps repair shops document every detail and share every step with their customers.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
bun install --frozen-lockfile --ignore-scripts
npm run dev
```

## Built with

- TanStack Start
- TypeScript
- React
- Tailwind CSS

## Deploy to Hostinger Node.js

Use this project as a Node.js application (not static hosting).

1. In Hostinger hPanel, create or open your Node.js app.
2. Set Node.js version to 22.
3. Upload or pull this repository in the app directory.
4. Install dependencies.
5. Build with Node preset.
6. Start the Nitro server entry.

Recommended commands:

- Install: bun install --frozen-lockfile --ignore-scripts
- Build: npm run build:node
- Start: npm run start:node

Required environment variables in Hostinger:

- SUPABASE_URL
- VITE_SUPABASE_URL
- VITE_SUPABASE_PUBLISHABLE_KEY

Authentication is provided directly by Supabase. Enable the email provider and, if you offer it,
the Google provider in Supabase Auth. Add your production domain to the Supabase Auth redirect
URLs so Google sign-in can return to `https://your-domain/board`.

Customer portal, document upload and staff-admin paths require one of these server-only credentials:

- SUPABASE_SERVICE_ROLE_KEY
- SUPABASE_SECRET_KEY

Notes:

- The Node server entry is .output/server/index.mjs.
- If your app is behind Hostinger proxy, keep X-Forwarded-For headers enabled.

## WhatsApp click-to-chat

Open a repair order's Messages tab, confirm the customer's WhatsApp consent, choose
Checked in, Status update, or Vehicle ready, and select **Open in WhatsApp**. Customer
numbers must include their country code. The link opens the active WhatsApp/Web
account with a prefilled message; staff must review it and press Send there.

For inspections, select **Create approval link**, then **Open in WhatsApp** to include
the service URL. New service links last 90 days and preserve previously issued links
until expiry or explicit revocation. Reissue a link from the Service panel if needed.
Raw tokens are not saved in message history. Published estimates are immutable;
use a new version for additional work.

History labels link clicks **Opened in WhatsApp**. It cannot confirm sending,
delivery, or reading. Internally these entries use the existing `simulated` status
with `template_vars.whatsapp_action = whatsapp_link_opened`, keeping old simulated
messages distinct without a database migration. History recording uses the existing
server-side Supabase service-role configuration. If recording fails, the WhatsApp
link still opens and the app shows a warning.

Check-in, status transitions, and inspection sharing no longer send automatic Meta
API notifications. No Meta credentials or template approval are required for this
flow; existing API/webhook code is retained but is not called by these actions.

## Persona workflows

Advisors inspect vehicles, publish estimates and acknowledge customer decisions. Technicians perform approved repairs and rework. Quality analysts verify the result. Try Demo on the homepage shows all six roles in one visit or separate rehearsals. Each repair order includes approved repair tasks, labor clocks, parts requests, customer questions, itemized invoices and manual payment/refund records. Schedule manages appointments and collection; Reports covers shop and branch performance; Branches creates and switches explicitly authorized shops.

Customers can ask questions, see invoices, book collection and leave feedback through their service link. The `/customer` page provides verified-email vehicle/service history without creating staff access. Open inspections can queue edits/photos on the device for later conflict-safe sync.

This release requires the database through **0033** (commit **0029** before **0030**), the updated frontend/Node server and, for managed Cloud deployments, the updated `customer-portal` function. See [workflow release and deployment instructions](docs/implementation/persona-workflows.md). Payments remain manual records; WhatsApp remains click-to-chat.
