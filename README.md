# StudyRoom

StudyRoom is a web app for solo focus and private group study. The first
milestone provides a guest timer, local guest preferences, and account
preferences that sync across browsers.

## Repository layout

| Directory | Purpose |
| --- | --- |
| `backend/` | Express API using JavaScript and CommonJS |
| `frontend/` | React app built with Vite |
| `supabase/` | Local configuration, PostgreSQL migrations, and pgTAP tests |

The root package manages the Supabase CLI. The backend and frontend each have
their own package manifest and lockfile.

## Local setup

Use a Node.js version supported by the installed tools and start Docker Desktop.
From the repository root, install dependencies:

```powershell
npm.cmd ci
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
```

Start Supabase and run the database tests:

```powershell
npx.cmd supabase start
npx.cmd supabase test db
```

Copy `backend/.env.example` to `backend/.env.local` and
`frontend/.env.example` to `frontend/.env.local`. Fill in the local Supabase
project URL and publishable key from `npx.cmd supabase status`.

Run the backend and frontend in separate terminals from the repository root:

```powershell
npm.cmd --prefix backend start
```

```powershell
npm.cmd --prefix frontend run dev
```

Open the local URL printed by Vite. Vite proxies `/api` requests to Express on
port 3001. The Express health endpoint is `http://127.0.0.1:3001/api/health`.
Use local Supabase Studio to create a confirmed test account for signing in.

To verify the frontend production build:

```powershell
npm.cmd --prefix frontend run build
```

Each milestone goes through database, backend, Postman, and frontend checks in
that order. Add schema changes as new migrations after sharing a migration.
