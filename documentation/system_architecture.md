# System architecture

## Components

- `frontend/`: React SPA for public information, account access, dashboard, assessment, history, PDF download, and administrator metadata.
- `backend/app/`: FastAPI REST API, Pydantic schemas, cookie authentication, SQLAlchemy persistence, ownership checks, model loading, and PDF generation.
- `backend/migrations/`: Alembic database schema history.
- `machine_learning/`: local-dataset validation, train/validation/test evaluation, model serialization, and documentation.
- PostgreSQL: account, role, consent, optional assessment/result, model-version metadata, and audit-action tables.
- Redis: short-lived, HMAC-keyed shared login counters; it stores neither email addresses nor client IPs.
- Production edge: Caddy terminates HTTPS and serves the React static app through an unprivileged Nginx container. The API, PostgreSQL, and Redis have no published host ports.

The API's model path is read-only at inference. Model training is a separate offline command; prediction returns HTTP 503 if the artifact is missing, incompatible, or disabled. Assessment measurement/result persistence requires the user's explicit opt-in. The dashboard aggregates only the signed-in user's saved assessment history. Administrator endpoints return account metadata and aggregate counts, never submitted measurement values. Administrators can disable/enable user accounts and registered model versions.

## Data flow

1. A user registers after accepting the prototype privacy notice. Passwords are Argon2 hashes.
2. The browser receives a short-lived HttpOnly JWT cookie; mutating browser requests are checked against configured origins.
3. The user submits bounded numeric measurements to the API. The API validates the shape and calls the previously trained model.
4. If the user opted into history, the inputs and result are persisted under that user's ID; otherwise the result exists only in the response.
5. Saved records can be listed, opened, deleted, and exported as a PDF after an ownership check.

## Operational boundaries

The bundled configuration is a development starting point, not a medical production system. Use HTTPS, secure cookies, a secret manager, a real shared rate limiter, reviewed backups/retention, dependency scanning, monitoring, and an independent privacy/security review before deployment with sensitive data. No Kenyan regulatory compliance is claimed.

The separate Docker Compose VM profile applies HTTPS, host allowlisting, strict mutation-origin checks, bounded container logs, health checks, read-only application containers, and Redis-backed login limits. It still requires operator-managed secrets, encrypted off-host backups, infrastructure monitoring/patching, and a reviewed model artifact. See [production deployment](production_deployment.md). The software and model remain research-only and are not for clinical use.
