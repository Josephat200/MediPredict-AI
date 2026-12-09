# Netlify + Vercel Deployment

This guide prepares the existing React/Vite frontend and FastAPI backend for independent deployment from this one GitHub repository. The backend keeps its existing SQLAlchemy models, Alembic migrations, authentication, rate limiting, and ML inference code. No database or paid service is provisioned by this repository.

## Architecture and readiness

```text
Browser -> Netlify React/Vite static site -> Vercel FastAPI function
                                             |-> Vercel Marketplace PostgreSQL
                                             |-> Marketplace Redis (shared login limits)
                                             `-> bundled reviewed model artifact (optional)
```

- The frontend is React 18/Vite; `npm run build` produces `frontend/dist`.
- The API is FastAPI, exported at the repository-root `main.py` entrypoint for Vercel's Python runtime. The wrapper adds `backend/` to Python's import path, so the existing `app.*` imports and API routes stay intact.
- Data is PostgreSQL through SQLAlchemy/Psycopg. Alembic owns schema creation and upgrades; deployments must not run a schema reset.
- The backend requires a shared Redis-compatible service in production because login throttling is deliberately fail-closed and process-local limits are not adequate across serverless instances.
- The current repository includes neither an authorized training dataset nor a trained model artifact. Registration, login, health, and non-prediction API behavior can run without a model; predictions correctly return `503` until an approved artifact is supplied. Do not describe the prediction workflow as production-ready until that artifact is delivered and tested.
- Vercel's Python function bundles have a 500 MB uncompressed limit by default. The root runtime manifest excludes model-training and inference packages because this repository has no model artifact; model dependencies must be reviewed and measured before enabling predictions. Large or slow models may need a separate inference service.
- The production Compose, Dockerfile, and Caddy deployment remain separate options and are not used by Netlify or Vercel.

**Cookie/domain requirement:** Authentication uses an HttpOnly, `SameSite=Lax`, `Secure` cookie in production. Assign the frontend and API hostnames under the same registrable domain, for example `app.example.org` (Netlify) and `api.example.org` (Vercel). This keeps credentialed requests same-site. The default `*.netlify.app` and `*.vercel.app` domains are cross-site; browser third-party-cookie restrictions can prevent sign-in from working even if CORS is configured. Do not weaken cookie or origin protections to work around that. For preview testing, use a matching non-production frontend/API domain pair and separate non-production database/Redis credentials.

## 1. Prepare and push the monorepo

Keep all project directories in this repository. From the repository root, review and push the changes to the branch you want to deploy:

```powershell
git status
git add .
git commit -m "Prepare Netlify and Vercel deployment"
git push origin main
```

Do not add `.env`, secrets, a restricted dataset, or an unreviewed serialized model. The checked-in `.env.example` and `.env.production.example` contain placeholders only.

## 2. Create the production database through Vercel Marketplace

1. In Vercel, open **Marketplace** and select the Neon Postgres integration. This is compatible with the existing PostgreSQL/SQLAlchemy data layer and requires no schema rewrite.
2. Select a plan only after reviewing its current pricing and limits; no resource is created by these code changes.
3. Connect the integration to the backend Vercel project and choose its production environment.
4. Use the provider's pooled connection string for `DATABASE_URL`. This app accepts `postgresql://` and `postgres://` provider URLs and normalizes them to the installed `psycopg` driver. Prefer the pooler hostname and TLS (`sslmode=require`) as provided by Neon.
5. Keep the unpooled URL only for administrative operations if your provider recommends it. Never add either database URL to Netlify or frontend code.

The existing migration creates `roles`, `users`, `consent_records`, `assessments`, `prediction_results`, `model_versions`, and `audit_logs`. It does not erase existing data. The API does not create schema on startup.

## 3. Add a shared production rate-limit service

In the Marketplace, provision a Redis-compatible service (for example Upstash Redis) only after reviewing its plan and pricing. Put its TLS-enabled connection URL in Vercel as `REDIS_URL`. Do not use a process-local fallback for production: the backend startup settings require Redis and login requests fail closed if Redis becomes unavailable.

## 4. Import and configure the backend in Vercel

1. Import the same GitHub repository as a new Vercel project. For CLI-based migration commands later, link this checkout to that backend project from the repository root with `npx vercel link`.
2. Set **Root Directory** to the repository root (`.`). Do not set it to `backend`: the function entrypoint and model path are configured from the monorepo root.
3. Leave the framework preset on automatic/Python detection. The root `requirements.txt` lists only the API runtime dependencies, `.python-version` selects Python 3.13, and `main.py` exports the existing FastAPI `app`.
4. Leave the Build Command and Output Directory unset unless Vercel requests values. Do not run Alembic migrations from a build hook.
5. Assign the Vercel API custom domain, for example `api.example.org`. Add that hostname and the project's `*.vercel.app` production hostname to `ALLOWED_HOSTS`.
6. Configure these variables in the Vercel project's **Production** environment. Keep secrets server-side and use separate credentials for Preview:

| Variable | Production value / purpose |
| --- | --- |
| `APP_ENV` | `production` |
| `SECRET_KEY` | Unique random value with at least 32 characters. Generate with `python -c "import secrets; print(secrets.token_urlsafe(48))"`. |
| `DATABASE_URL` | Neon pooled PostgreSQL URL; server-side secret. |
| `REDIS_URL` | TLS Redis connection URL from the chosen Marketplace service; server-side secret. |
| `FRONTEND_ORIGINS` | Exact comma-separated browser origins, e.g. `https://app.example.org` (no trailing slash). |
| `ALLOWED_HOSTS` | Comma-separated backend hostnames only, no scheme or path, e.g. `api.example.org,project-name.vercel.app`. |
| `COOKIE_SECURE` | `true` |
| `ACCESS_TOKEN_MINUTES` | `20` (production validation permits at most 30). |
| `LOGIN_IP_ATTEMPT_LIMIT` | `30` |
| `LOGIN_EMAIL_ATTEMPT_LIMIT` | `8` |
| `LOGIN_WINDOW_SECONDS` | `300` |
| `MODEL_PATH` | `machine_learning/saved_models/diabetes_pipeline.joblib` |

`model_path` is optional for API startup, but predictions remain unavailable until the file exists. Do not expose any of the backend variables as `VITE_*` values.

The function configuration includes only the saved-model directory and excludes frontend, training data, tests, and documentation from its bundle. Vercel's `ignoreCommand` filters backend deployments to relevant backend/runtime/model files. Confirm the deployment build log reports a Python function and review its final uncompressed size.

## 5. Configure the Netlify frontend

1. Add a new Netlify site from the same GitHub repository.
2. Use the repository root as the repository/package context. `netlify.toml` sets the base directory to `frontend`, where Netlify installs the frontend lockfile and runs its build.
3. Confirm the build settings are:
   - Base directory: `frontend`
   - Build command: `npm ci && npm run build`
   - Publish directory: `dist` (relative to `frontend`)
4. Assign the frontend custom domain, e.g. `app.example.org`, under the same registrable domain as the API.
5. Add this frontend-only environment variable to Netlify's Production environment and redeploy after setting it:

   | Variable | Value |
   | --- | --- |
   | `VITE_API_BASE_URL` | `https://api.example.org` |

The Vite build fails if `VITE_API_BASE_URL` is absent or not HTTPS in a production build. It is intentionally a public URL, not a secret. The `frontend/public/_redirects` file provides the SPA fallback so direct navigation to React Router paths serves `index.html`. The `frontend/public/_headers` file sets HSTS, anti-framing, content-type, referrer, and permissions headers. API responses add HSTS in production alongside the existing security headers. Netlify's ignore command checks changes in the frontend base directory to avoid rebuilding for backend-only changes.

## 6. Run database migrations

Install the project's Python dependencies in a local virtual environment if you have not already done so. From `backend`, run the migration with the linked Vercel project's production environment variables:

```powershell
Set-Location backend
$env:PYTHONPATH = (Get-Location).Path
npx vercel env run -e production -- python -m alembic upgrade head
```

Run this only after checking that the linked Vercel project is the intended production backend and reviewing the migration. `upgrade head` applies the repository's Alembic migrations; do not use `downgrade`, database reset, or ad-hoc schema initialization against production.

For CI or controlled releases, run the migration once as a release step before routing production traffic to the new deployment. Do not make every serverless cold start run migrations.

## 7. Deploy, verify, and enable GitHub deployments

1. Deploy the backend to Vercel and the frontend to Netlify from the intended GitHub branch.
2. Confirm Vercel's production API deployment uses `api.example.org` and Netlify uses `app.example.org`.
3. Verify the API health check:

   ```powershell
   Invoke-RestMethod https://api.example.org/api/v1/health
   ```

   It should return `status=ok`, `database=ok`, and `rate_limiter=ok`.
4. Open the Netlify app and verify registration, login, `GET /api/v1/auth/me`, logout, and any non-prediction user workflows. Browser requests must include credentials; the frontend API helper already sets `credentials: "include"`.
5. Confirm the browser receives an HttpOnly, Secure session cookie and that no CORS, host-validation, or third-party-cookie errors appear.
6. `GET /api/v1/model-info` should clearly report that the model is unavailable in this checkout. `POST /api/v1/predictions` should return `503`; that is expected until the authorized model release is installed. Do not test with real patient information.
7. Git-connected Netlify and Vercel projects deploy from their configured branch. Review their ignore/build filters when changing shared deployment files. The Netlify site builds on frontend changes; Vercel builds on backend, runtime, configuration, or saved-model changes.

## 8. Machine-learning artifact release gate

The API currently loads a local joblib artifact synchronously and caches it for the life of a warm function instance. No model or dataset is in the repository. Train only with an authorized dataset, preserve its license/provenance, review validation metrics and intended limitations, and verify model inference locally before release. See [machine_learning/README.md](machine_learning/README.md).

`vercel.json` includes `machine_learning/saved_models/**` in the API function, but `.gitignore` deliberately excludes saved artifacts. For a reviewed, small, non-restricted artifact that fits Vercel's bundle limit, an authorized release may explicitly add that one artifact to Git (`git add -f machine_learning/saved_models/diabetes_pipeline.joblib`) after policy and size review. Add only its required runtime dependencies to the root `requirements.txt`, then verify the completed function bundle remains within Vercel's limit. Do not force-add a dataset or sensitive model.

If the artifact is large/restricted, or the Vercel bundle/cold-start/runtime is unsuitable, stop before enabling predictions. Choose and approve a private object-storage download flow or a separate inference service, then implement and test the corresponding authenticated artifact-delivery/inference adapter. This repository does not yet configure that external storage/service; configuring it without a selected provider, credentials, and artifact would be speculative.

## Environment variable placement

- **Netlify only:** `VITE_API_BASE_URL` (public HTTPS API base URL). Never set database URLs, Redis URLs, or signing secrets in Netlify.
- **Vercel only:** backend, database, Redis, host/origin, cookie, login-limit, and model-path variables listed above.
- **Local Docker Compose:** use `.env.example`. The Docker production Compose profile also uses `SITE_ADDRESS`, `ACME_EMAIL`, and secret files under `secrets/`; those settings are not needed by the hosted Netlify/Vercel architecture.
- **Production template:** `.env.production.example` is a placeholder reference only. Enter real production values in the provider dashboards or a secure environment manager, not in a committed file.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Vite build fails with `VITE_API_BASE_URL` error | Set the HTTPS API URL in the Netlify environment and trigger a new deploy. |
| `502` / function import error | Confirm Vercel Root Directory is repository root, Python is 3.13, root `requirements.txt` was installed, and Vercel logs identify a Python FastAPI function. If logs instead select `backend/requirements.txt` or Python 3.12, correct the Vercel Root Directory to the repository root. |
| `Invalid host header` / `400` | Add the actual API request hostname (without scheme) to Vercel `ALLOWED_HOSTS`, then redeploy. |
| CORS or `403` on mutation | Set `FRONTEND_ORIGINS` to the exact HTTPS Netlify custom origin, without a trailing slash; redeploy. |
| Sign-in succeeds but later requests appear anonymous | Use frontend/API custom domains under the same registrable domain, ensure fetch uses credentials, and check Secure/HttpOnly cookie settings. Default Netlify/Vercel domains are cross-site. |
| Health check returns `503` | Check `DATABASE_URL`, TLS/pooled database availability, applied Alembic migrations, `REDIS_URL`, and Vercel logs. Login rate limiting deliberately fails closed without Redis. |
| Predictions return `503` | Expected until `MODEL_PATH` names an included, compatible, trusted trained artifact. Verify its provenance, Python/dependency compatibility, bundle size, and inference before release. |
| Vercel bundle-size error or slow cold starts | Confirm the Vercel Root Directory is the repository root so the slim root runtime manifest is used. Review Vercel's function analysis output. Add model dependencies only with an approved artifact and verified bundle size; otherwise use an approved separate inference service. |
| A schema change is missing after deployment | Run the reviewed Alembic upgrade once against the correct production database using the Vercel production environment. |

## Tests and items still requiring operator setup

Repository tests and a local production build can be run without external resources. A live database/Redis health check, deployed build, account-cookie behavior on the configured domains, and actual inference require the operator's Marketplace resources, custom domains, environment variables, authorized dataset, and trained artifact. Do not report those checks as complete until actually executed.
