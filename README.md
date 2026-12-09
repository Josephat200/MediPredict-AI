# MediPredict AI

MediPredict AI is an educational, research-only prototype demonstrating how a web application could connect a user assessment, a saved machine-learning pipeline, account authentication, optional private history, and a PDF report. It is **not a clinically validated medical device**. It cannot diagnose or rule out diabetes, recommend treatment, or replace a qualified healthcare professional.

> **Predictions are disabled by default.** No dataset or trained artifact is included. The local Python backend requires an authorized, trained model artifact; the hosted Netlify API also needs a separately reviewed inference implementation before it can use a model. The application does not fabricate records or fall back to demo predictions.

## Problem statement and objectives

The project explores an end-to-end educational example for diabetes-risk estimation: gather the measurements used by a documented dataset, execute a versioned classifier, explain the limits of its output, and demonstrate responsible handling of user accounts and optional health-data retention. The objectives are transparent model setup, functional authenticated workflows, strict per-user record ownership, and an API/UI that refuses predictions until a real tested model and compatible inference implementation are present.

## Features

- Public overview, responsible-use FAQ, and privacy notice.
- Account creation and login with Argon2 password hashes in the Python backend; the separate Netlify API uses scrypt hashes and HttpOnly JWT cookies.
- Session logout, password changes via API, user deletion, and administrator role separation.
- FastAPI request validation and OpenAPI docs at `/docs`.
- PostgreSQL/SQLAlchemy data layer and Alembic migration.
- Opt-in assessment persistence, owner-scoped history, reference search, record deletion, and PDF export.
- Prediction endpoint backed only by a saved, calibrated scikit-learn pipeline.
- No model artifact shipped; clear setup state and HTTP 503 when unavailable.
- Dataset cleaning and model comparison workflow for logistic regression, random forest, and XGBoost.
- Validation-selected classification threshold and final held-out metrics.
- Administrator aggregate dashboard and account metadata view (no raw assessment values).
- Docker Compose PostgreSQL/API setup and frontend production build.

## Technology

- **Frontend:** React, JavaScript, Vite, Tailwind CSS, Recharts, Lucide React.
- **Local/reference backend:** Python, FastAPI, Pydantic, SQLAlchemy, Alembic, PostgreSQL.
- **Netlify deployment API:** TypeScript Netlify Functions, PostgreSQL through Supabase's transaction pooler.
- **ML:** pandas, NumPy, scikit-learn, XGBoost, joblib.
- **Reports/tests:** ReportLab, pytest, Vitest.

## Architecture

```text
Local/Docker: React browser -> Python FastAPI -> PostgreSQL
Hosted:       React browser -> Netlify frontend -> Netlify TypeScript API -> Supabase PostgreSQL
```

The hosted TypeScript API is a separate implementation of the existing API contract; it does not run the Python ML model. Hosted predictions stay disabled until a reviewed inference implementation and authorized model are supplied. See [documentation/system_architecture.md](documentation/system_architecture.md), [documentation/database_design.md](documentation/database_design.md), and [documentation/api_documentation.md](documentation/api_documentation.md).

## Database design

Alembic creates `roles`, `users`, `consent_records`, `assessments`, `prediction_results`, `model_versions`, and `audit_logs`. Assessment measurements/results are persisted only after the user opts into history. Data access filters by authenticated user ID. Administrators can access account metadata and aggregates but not raw health inputs. Account deletion cascades to associated assessments and consent records; audit records retain only action names and user references.

## Machine-learning methodology and dataset

The trainer expects the historic Pima Indians Diabetes Database schema documented in [machine_learning/README.md](machine_learning/README.md). Obtain a copy only from a source whose license/terms you have checked; preserve source and version details. Do not imply it represents Kenya or all populations. Its small, historic, narrow cohort is not suitable evidence for clinical use.

Training normalizes accepted column names, reports/removes duplicates and invalid rows, handles missing targets, and treats zeros as missing only in the historic dataset's glucose, blood-pressure, skin-thickness, insulin, and BMI columns. Zero pregnancies remains a valid value. Data is separated stratified into training, validation, and test before fitted preprocessing. Imputation/scaling are inside model pipelines. Three sigmoid-calibrated candidates are compared; validation ROC-AUC selects the model and validation F1 selects its threshold. The test data is held out for final reporting only. Metrics include accuracy, precision, sensitivity/recall, specificity, F1, ROC-AUC, PR-AUC, Brier score, and confusion matrix.

Probabilities are model estimates, not clinical probabilities. The threshold is an educational development choice. The inference service loads the saved pipeline; it never trains at request time. The UI can display a one-feature-at-a-time median replacement comparison if the artifact contains the training medians. This is a perturbation comparison, not additive SHAP attribution or a causal explanation.

No measured evaluation metrics are reported until you train using an authorized dataset. The prediction engine is therefore **not operational in a fresh checkout**.

## Local development

### Prerequisites

- Python 3.11+ (tested with 3.13)
- Node.js 20+
- PostgreSQL 16+ or Docker Compose

### Configure and start PostgreSQL/API

From the project root:

```powershell
Copy-Item .env.example .env
```

Replace `SECRET_KEY`, `POSTGRES_PASSWORD`, and the matching password inside `DATABASE_URL` with unique random values before use. Use URL-safe alphanumeric passwords (or percent-encode special characters in `DATABASE_URL`). `docker-compose.yml` runs PostgreSQL and the API; set `POSTGRES_PASSWORD` in the shell/environment before starting it:

```powershell
$env:POSTGRES_PASSWORD = "replace-with-a-unique-local-password"
docker compose up --build -d db
```

For a local Python backend (recommended for development), create an isolated environment, install dependencies, and run migrations:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend\requirements.txt
Set-Location backend
..\.venv\Scripts\python -m alembic upgrade head
..\.venv\Scripts\python -m uvicorn app.main:app --reload
```

The commands above assume the repository root `.env` is configured and PostgreSQL is available. The backend has a SQLite fallback for lightweight local tests when `DATABASE_URL` is unset, but PostgreSQL is the intended deployment database.

### Frontend

In another terminal:

```powershell
Set-Location frontend
npm install
npm run dev
```

Open the URL Vite prints (default `http://localhost:5173`). For a different API address, set `VITE_API_BASE_URL` before starting/building the frontend. The backend's `FRONTEND_ORIGINS` must exactly include the frontend origin.

### Create an administrator

After migrations, from `backend`:

```powershell
..\.venv\Scripts\python -m app.create_admin
```

The command prompts for name, email, and a 12+ character password. There is no default administrator credential.

### Train a model

Follow the dataset/license instructions in [machine_learning/README.md](machine_learning/README.md). With an authorized CSV at `machine_learning/datasets/pima_diabetes.csv`:

```powershell
.\.venv\Scripts\python machine_learning\train.py --data machine_learning\datasets\pima_diabetes.csv --output machine_learning\saved_models\diabetes_pipeline.joblib --dataset-source "Source, license, dataset version"
```

The artifact is trusted executable serialization. Do not load models from untrusted sources. After training, restart the API so it loads the saved artifact. Review the generated JSON metrics and limitations before enabling access.

## API reference

- `POST /api/v1/auth/register`, `/login`, `/logout`
- `GET /api/v1/auth/me`, `PATCH /api/v1/auth/password`, `DELETE /api/v1/auth/me`
- `GET /api/v1/dashboard`
- `POST /api/v1/predictions`
- `GET /api/v1/assessments`, `GET /api/v1/assessments/{id}`, `DELETE /api/v1/assessments/{id}`
- `GET /api/v1/reports/{id}/pdf`
- `GET /api/v1/model-info`
- `GET /api/v1/admin/dashboard`, `/admin/users`, `/admin/model-versions`
- `PATCH /api/v1/admin/users/{id}/status`, `/api/v1/admin/model-versions/{version}/status`
- `GET /api/v1/health`

Interactive docs for the local Python backend: `http://localhost:8000/docs`. All account-specific endpoints use the HttpOnly session cookie; cross-origin requests are restricted to configured trusted origins. The Netlify API does not expose FastAPI's OpenAPI docs. See [documentation/api_documentation.md](documentation/api_documentation.md).

## Tests and builds

```powershell
$env:PYTHONPATH = "$PWD\backend"
.\.venv\Scripts\python -m pytest backend\tests
Set-Location frontend
npm test
npm run build
```

Tests use local temporary data only; no real patient data is required. The model tests explicitly verify that an absent artifact disables predictions.

## Docker and deployment

The root `docker-compose.yml` is for local development only: it publishes the API and PostgreSQL ports and is not appropriate for deployment or sensitive data. Copy `.env.example` to `.env`, set local-only secrets, then start:

```powershell
$env:POSTGRES_PASSWORD = "use-a-unique-secret"
docker compose up --build
```

Apply the local migration after the database is ready with `docker compose run --rm api alembic upgrade head`. Do not expose this development Compose profile to the public internet.

For the research-only Docker-on-VM deployment profile—with HTTPS termination, internal-only API/database/Redis, container health checks, mounted secrets, and shared login throttling—see [documentation/production_deployment.md](documentation/production_deployment.md). It hardens deployment but does not make the model clinically validated or appropriate for care.

For independent Netlify frontend and Netlify TypeScript API sites backed by Supabase, including schema setup and production environment variables, see [PRODUCTION_DEPLOYMENT.md](PRODUCTION_DEPLOYMENT.md). This deployment uses a fresh Supabase schema; existing Python-backend Argon2 password hashes are not compatible with the Netlify API's scrypt hashes.

## Privacy, security, and limitations

The Python prototype uses Argon2 hashing; the Netlify API uses scrypt. Both use short-lived signed cookies, exact-origin checks for browser mutations, request validation, per-user ownership filtering, explicit opt-in persistence, and metadata-only admin views. The production Netlify API stores login-attempt counters in PostgreSQL and requires HTTPS.

Use synthetic or de-identified development data. Before any real personal health information is processed, obtain suitable security, legal, privacy, and ethics review, including review of applicable Kenyan data-protection and health-data requirements. This code makes no regulatory-compliance claim. Read the in-app [privacy notice](frontend/src/pages/Privacy.jsx).

Known limitations: no clinical validation, no population representativeness, no email-based password recovery, no external identity provider, no automatic dataset acquisition, no model artifact by default, and no automated backup/retention. The production Compose profile is a single-VM research deployment baseline, not a highly available or regulated system. Administrator tools can disable accounts and model versions but do not expose raw health data or implement full user/profile editing.

## Development report

- Implemented: frontend, FastAPI API, PostgreSQL/SQLite-compatible SQLAlchemy layer, migrations, password authentication, role-protected admin views, optional history, PDF export, ML training/evaluation pipeline, docs, Docker configuration, and tests.
- Models trained: none in a fresh project (dataset not present).
- Evaluation metrics: not available until an authorized dataset is supplied and training completes.
- Prediction engine: intentionally disabled until a valid saved artifact is created.
- External setup required: database, secret values, authorized dataset/license, and optional administrator account.
- Verification results: recorded after running the project tests/build; see task delivery summary.
