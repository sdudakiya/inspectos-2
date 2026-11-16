# ClaritAuto

ClaritAuto helps repair shops document every detail and share every step with their customers.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm install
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
2. Set Node.js version to 20+.
3. Upload or pull this repository in the app directory.
4. Install dependencies.
5. Build with Node preset.
6. Start the Nitro server entry.

Recommended commands:

- Install: npm install
- Build: npm run build:node
- Start: npm run start:node

Required environment variables in Hostinger:

- SUPABASE_URL
- VITE_SUPABASE_URL
- VITE_SUPABASE_PUBLISHABLE_KEY

Authentication is provided directly by Supabase. Enable the email provider and, if you offer it,
the Google provider in Supabase Auth. Add your production domain to the Supabase Auth redirect
URLs so Google sign-in can return to `https://your-domain/board`.

If you run server-admin paths (staff invite, service-role operations), also set one of:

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
the approval URL. Creating a new approval link replaces the previous token, so share
the latest link. Links are kept only in the current page session; they are not saved
in message history.

History labels link clicks **Opened in WhatsApp**. It cannot confirm sending,
delivery, or reading. Internally these entries use the existing `simulated` status
with `template_vars.whatsapp_action = whatsapp_link_opened`, keeping old simulated
messages distinct without a database migration. History recording uses the existing
server-side Supabase service-role configuration. If recording fails, the WhatsApp
link still opens and the app shows a warning.

Check-in, status transitions, and inspection sharing no longer send automatic Meta
API notifications. No Meta credentials or template approval are required for this
flow; existing API/webhook code is retained but is not called by these actions.
