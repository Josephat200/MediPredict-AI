# Railway production deployment

This deployment uses four Railway services:

```text
Browser -> Railway frontend (Nginx/Vite) -> Railway FastAPI API
                                             |-> Railway PostgreSQL
                                             `-> Railway Redis
```

The Python FastAPI backend is the production API. It supports the existing authentication, account, history, PDF, and admin workflows. The checkout does **not** contain a trained model artifact, so prediction requests will return HTTP 503 until an authorized, compatible model is supplied. This is an educational research prototype, not a clinically validated medical device; do not use real patient information.

## Important: the existing Supabase project is not used

You confirmed that you already ran the earlier Supabase SQL script. That script created a schema for the retired Netlify TypeScript API; it is **not** the schema used by this Python/FastAPI application. Railway PostgreSQL will be a separate, empty database, and the API's Alembic migration will create its tables during deployment. Do not copy the Supabase connection string or run the old SQL script on Railway.

This setup does not copy data from Supabase. If you have registered accounts or other data in Supabase, pause before switching: the schemas and password-hash formats differ, and a reviewed migration plan is needed. Your existing Supabase project is not changed by these steps.

## 1. Create a Railway project and data services

1. In Railway, create a **blank project**; do not deploy the repository as a single service.
2. Add a **PostgreSQL** database service and a **Redis** service. Name them `Postgres` and `Redis` so the reference-variable examples below match.
3. Keep the data services private. Review Railway's current plan, region, storage, and backup options before using production data.

Railway's [monorepo guide](https://docs.railway.com/deployments/monorepo) recommends configuring each service's root directory before its first deployment.

## 2. Add and configure the API service

1. Add a service from the GitHub repository and connect it to the deployment branch.
2. Name the service `api`.
3. Set **Root Directory** to `/` (the repository root) and select the `Dockerfile` at the repository root.
4. In the API service's deployment settings, set:
   - **Pre-deploy command:** `python -m alembic upgrade head`
   - **Healthcheck path:** `/api/v1/health`
   - **Healthcheck timeout:** `300` seconds
5. Generate a public domain for the API, or attach a custom API domain. Record its hostname; you will use it in the API allowlist and frontend URL.
6. Add the API variables in the next section before deploying.

The pre-deploy command runs the existing Alembic migration against Railway PostgreSQL before the application starts. It must succeed for a deployment to proceed. Railway documents this feature in [Pre-deploy Command](https://docs.railway.com/deployments/pre-deploy-command).

## 3. Add and configure the frontend service

1. Add a second service from the same GitHub repository and deployment branch.
2. Name the service `frontend`.
3. Set **Root Directory** to `/frontend` and use the `Dockerfile` in that directory.
4. Set the **Healthcheck Path** to `/` and the timeout to `300` seconds.
5. Add the frontend variable:

   | Variable | Value |
   | --- | --- |
   | `VITE_API_BASE_URL` | `https://${{api.RAILWAY_PUBLIC_DOMAIN}}` |

   If you use a custom API domain, set this to its full HTTPS URL instead. This is a public build-time URL, not a secret.
6. Generate a public domain for the frontend or attach a custom domain. The Nginx container listens on port `8080`; set the Railway domain's target port to `8080`.

The frontend Dockerfile declares `VITE_API_BASE_URL` as a build argument, so Railway can provide the service variable while building the Vite bundle. Rebuild the frontend after changing that URL. Railway's [Dockerfile guide](https://docs.railway.com/builds/dockerfiles) explains passing variables into Docker builds.

## 4. Set API production variables

In the `api` service's **Variables** settings, add:

| Variable | Value |
| --- | --- |
| `APP_ENV` | `production` |
| `SECRET_KEY` | Generate a unique value locally with `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `REDIS_URL` | `${{Redis.REDIS_URL}}` |
| `FRONTEND_ORIGINS` | `https://${{frontend.RAILWAY_PUBLIC_DOMAIN}}` |
| `ALLOWED_HOSTS` | Copy the API domain hostname, e.g. `your-api.up.railway.app` (no `https://`) |
| `COOKIE_SECURE` | `true` |
| `ACCESS_TOKEN_MINUTES` | `20` |
| `LOGIN_IP_ATTEMPT_LIMIT` | `30` |
| `LOGIN_EMAIL_ATTEMPT_LIMIT` | `8` |
| `LOGIN_WINDOW_SECONDS` | `300` |

Railway reference variables connect the API to the internal PostgreSQL and Redis services. If you use custom domains, replace the generated domains in `FRONTEND_ORIGINS` and `ALLOWED_HOSTS` with the exact frontend origin and API hostname. `FRONTEND_ORIGINS` includes `https://`; `ALLOWED_HOSTS` must contain hostnames only, without scheme or path. Do not use `*`.

Railway supplies the API's `PORT` at runtime; the Docker command listens on it. The API requires PostgreSQL, Redis, a unique secret of at least 32 characters, HTTPS origins, and explicit allowed hosts in production. Do not put these secrets in the frontend service, a committed `.env` file, or GitHub.

## 5. Deploy and verify

Deploy the API and frontend after the database, Redis, service variables, and domains are configured. Check Railway's build, pre-deploy migration, health-check, and runtime logs for both services.

From PowerShell, verify the API:

```powershell
Invoke-RestMethod https://YOUR-API-DOMAIN/api/v1/health
Invoke-RestMethod https://YOUR-API-DOMAIN/api/v1/model-info
```

The health endpoint should report `status=ok`, `database=ok`, and `rate_limiter=ok`. Model info should report `available=false` until a model artifact is installed. Then open the frontend and test registration, login, `/api/v1/auth/me`, logout, and account workflows using synthetic test data. Confirm browser requests include credentials and that the API sets an HttpOnly, Secure cookie.

The first admin account can be created from the deployed API container. Install/link the [Railway CLI](https://docs.railway.com/cli/ssh), select the `api` service, open `railway ssh`, then run:

```sh
cd /app/backend
python -m app.create_admin
```

The command prompts for the admin's name, email, and password. Use a unique password of at least 12 characters; there is no default admin account.

## Database and model notes

- Railway's pre-deploy Alembic migration creates the Python application's `roles`, `users`, `consent_records`, `model_versions`, `assessments`, `prediction_results`, and `audit_logs` tables. Do not run the old Supabase SQL on this database.
- The Railway database is not populated from Supabase. If Supabase contains data you need, stop and plan/export the migration before switching production traffic.
- No trained model is present in `machine_learning/saved_models`. The Python API responds with HTTP 503 for predictions until a compatible, authorized artifact is installed. The Docker context now includes saved-model files if they are explicitly added to Git; `.gitignore` still prevents accidentally committing them. Review provenance, license, privacy, compatibility, and size before adding any artifact. Never add a dataset or sensitive artifact.
- Keep backups enabled and test restore procedures before storing production data. Do not claim regulatory or clinical suitability based on deployment readiness.

## Local checks

From the repository root in PowerShell:

```powershell
$env:PYTHONPATH = "$PWD\backend"
.\.venv\Scripts\python.exe -m pytest backend\tests

Set-Location frontend
npm ci
npm test
$env:VITE_API_BASE_URL = "https://api.example.org"
npm run build
```

These checks do not create Railway resources or verify access to a live PostgreSQL or Redis service. Those checks require your Railway project and service variables.
