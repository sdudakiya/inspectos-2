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
