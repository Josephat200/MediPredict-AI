# Netlify + Supabase deployment

This repository deploys the frontend and API as **two separate Netlify sites**, with Supabase PostgreSQL as the API's database. The Netlify API is a TypeScript rewrite of the existing Python/FastAPI backend. The Python backend remains available for local development and Docker; it is not the backend runtime used by this deployment.

```text
Browser -> Netlify frontend site -> Netlify API site -> Supabase PostgreSQL
```

No hosted service, database, domain, or secret is provisioned by this repository. Prediction requests deliberately return `503` until an authorized, tested model and a reviewed inference implementation are supplied. Do not use real patient information.

## 1. Push the repository changes

Review the changes, then push the branch you intend to deploy:

```powershell
git status
git add .
git commit -m "Prepare Netlify and Supabase deployment"
git push origin main
```

Never commit `.env` files, database URLs, signing secrets, datasets, or model artifacts.

## 2. Create and initialize Supabase

1. Create a Supabase project and review its region, backup, access, and pricing options.
2. In **SQL Editor**, open and run [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql) against the new project's empty database.
3. This creates the tables used by the TypeScript API, seeds the `user` and `admin` roles, enables row-level security, and grants database access only to the server-side database role. Do not expose a database credential or Supabase service-role key to the browser.
4. In Supabase **Connect**, choose the **Transaction pooler** connection string for serverless use. Use its TLS connection URL as Netlify's `DATABASE_URL`; keep the password URL-encoded if it contains reserved URL characters.

The migration is intended for a **fresh Supabase database**. The existing Python backend hashes passwords with Argon2, while this Netlify API uses scrypt. Do not copy existing user rows or password hashes into this schema; an existing account/data migration needs an explicit compatibility and password-reset plan before deployment.

## 3. Deploy the API as a separate Netlify site

1. In Netlify, create a new site from the same GitHub repository and select the `main` branch (or your deployment branch).
2. In the site's monorepo/build settings, set:
   - **Base directory:** repository root (`.`)
   - **Package directory:** `netlify-backend`
   - **Build command:** `npm ci --prefix netlify-backend && npm --prefix netlify-backend run build`
   - **Publish directory:** `netlify-backend/public`
3. Confirm Netlify uses Node.js 22 or newer (the package declares Node 22–24). The site config builds the TypeScript API and publishes a minimal placeholder; requests under `/api/v1/*` are handled by a Netlify Function.
4. Assign an API custom domain such as `api.example.org`. For reliable session cookies, use a frontend domain such as `app.example.org` under the same registrable domain. The default `*.netlify.app` domains are cross-site with each other and browser cookie restrictions may prevent sessions from working.
5. In **Site configuration → Environment variables**, add the backend values below. Keep all of them server-side; never prefix them with `VITE_`.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Supabase transaction-pooler PostgreSQL URL; secret |
| `JWT_SECRET` | Unique random value with at least 32 characters. Generate locally with `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"` |
| `FRONTEND_ORIGINS` | Exact HTTPS frontend origin, e.g. `https://app.example.org`, with no trailing slash |
| `ALLOWED_HOSTS` | Comma-separated API hostnames, e.g. `api.example.org,api-site-name.netlify.app`; no scheme or path |
| `ACCESS_TOKEN_MINUTES` | Optional; defaults to `20`, maximum `30` |
| `LOGIN_IP_ATTEMPT_LIMIT` | Optional; defaults to `30` |
| `LOGIN_EMAIL_ATTEMPT_LIMIT` | Optional; defaults to `8` |
| `LOGIN_WINDOW_SECONDS` | Optional; defaults to `300` |
| `COOKIE_SECURE` | Optional; production always uses Secure cookies |

Netlify sets `NETLIFY=true` at function runtime. Production configuration requires `ALLOWED_HOSTS`, an HTTPS frontend origin, and TLS to the database. Do not set `DATABASE_SSL=false`.

## 4. Deploy the frontend as a second Netlify site

1. Create another Netlify site from the same repository and deployment branch.
2. Set:
   - **Base directory:** repository root (`.`)
   - **Package directory:** `frontend`
   - **Build command:** `npm ci --prefix frontend && npm --prefix frontend run build`
   - **Publish directory:** `frontend/dist`
3. Assign the frontend custom domain, e.g. `app.example.org`, under the same registrable domain as the API.
4. Add this frontend build variable and redeploy:

   | Variable | Value |
   | --- | --- |
   | `VITE_API_BASE_URL` | `https://api.example.org` |

The frontend build rejects a missing or non-HTTPS production API URL. It is a public endpoint, not a secret. The frontend Netlify config supplies the SPA fallback and security headers.

Each package has its own `netlify.toml`. The **package directory** setting tells Netlify which site-specific configuration to use. Keep the repository root as the base directory so the commands and publish paths in those configs remain valid. Frontend and API sites can build independently from the same branch.

## 5. Create the first administrator

1. Register an account through the deployed frontend.
2. In Supabase SQL Editor, first look up and confirm the account:

   ```sql
   SELECT id, email, role_id
   FROM public.users
   WHERE lower(email) = lower('admin@example.org');
   ```

3. Only after confirming the returned account is yours, promote its exact UUID:

   ```sql
   UPDATE public.users
   SET role_id = 'admin'
   WHERE id = 'replace-with-the-confirmed-user-uuid'
     AND email = 'admin@example.org'
     AND role_id = 'user';
   ```

The update should affect exactly one row. Do not enable public registration as an administrator or use a shared/default admin password.

## 6. Verify the deployment

After both sites finish deploying and the environment variables are set:

1. Check the API database connection:

   ```powershell
   Invoke-RestMethod https://api.example.org/api/v1/health
   ```

   Expect `status=ok`, `database=ok`, and `rate_limiter=ok`.
2. Check model availability:

   ```powershell
   Invoke-RestMethod https://api.example.org/api/v1/model-info
   ```

   It should report `"available": false`. This is expected.
3. Open the frontend and verify registration, login, `/api/v1/auth/me`, and logout. In browser developer tools, confirm requests include credentials and the API sets an HttpOnly, Secure cookie. Use the paired custom domains when validating cookies.
4. Confirm predictions return `503` while no approved model is installed. Do not claim prediction functionality is ready until a lawful model artifact, compatible implementation, validation, and deployment process have been reviewed and tested.

## Local checks

From PowerShell:

```powershell
Set-Location netlify-backend
npm ci
npm run build
npm test

Set-Location ..\frontend
npm ci
npm test
npm run build
```

These checks do not require a live Supabase project. The health endpoint, authentication against a real account, database migrations, and cookie behavior on your custom domains require operator-provisioned resources and must be verified after deployment.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| API returns `503` with “API is not configured” | Set `DATABASE_URL`, a 32+ character `JWT_SECRET`, exact HTTPS `FRONTEND_ORIGINS`, and `ALLOWED_HOSTS` in the API site's runtime environment; redeploy. |
| `Invalid host header` | Add the actual API request hostname (without scheme) to `ALLOWED_HOSTS`. |
| CORS or `403` in the browser | `FRONTEND_ORIGINS` must exactly match the frontend origin, including scheme and hostname, with no trailing slash. |
| Health check returns `503` | Check Supabase availability, the transaction-pooler URL/password/TLS, and that the SQL migration completed. Review the API site's function logs. |
| Login works but later requests appear anonymous | Use paired custom domains under the same registrable domain, keep `credentials: "include"`, and confirm Secure/HttpOnly cookies are not blocked by the browser. |
| Vite build fails about `VITE_API_BASE_URL` | Set the HTTPS API URL on the frontend site and redeploy it. |
| Predictions return `503` | Expected until an authorized model and a reviewed TypeScript inference implementation are provided. |
