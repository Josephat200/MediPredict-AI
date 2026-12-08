# API notes

All routes are prefixed with `/api/v1`; FastAPI serves interactive OpenAPI docs at `/docs`.

## Authentication

Registration and login set an HttpOnly, SameSite=Lax cookie. Configure `COOKIE_SECURE=true` when serving over HTTPS. The browser client sends credentials. The API accepts only configured CORS origins and rejects unsafe browser mutations from an untrusted `Origin`.

In the production profile, all unsafe API requests must include the configured HTTPS `Origin`; requests without it are rejected. Login attempts use shared Redis counters (per client address and normalized account identifier); if Redis is unavailable, sign-in fails closed with `503`. API responses, including PDFs, are marked `Cache-Control: private, no-store`. Interactive API documentation is disabled in production.

## Health assessments

`POST /api/v1/predictions` requires all eight model input fields and an optional boolean `store_history`. A missing or administrator-disabled model returns `503`; no random/demo output is generated. A result is persisted only when `store_history=true`. History/read/delete/PDF routes scope records to the current account and return `404` for inaccessible records. `GET /api/v1/assessments` accepts `search`, `start_date`, and `end_date` filters.

## Administrator

Admin dashboard and user metadata routes require the `admin` database role. They expose counts and account metadata but do not return assessment inputs or result rows. Admins can disable or re-enable user accounts and installed model versions. Create the first admin interactively with `python -m app.create_admin`; there is no built-in password.

Admin status endpoints are `PATCH /api/v1/admin/users/{id}/status` (`{"is_active": false}`) and `PATCH /api/v1/admin/model-versions/{version}/status` (`{"active": false}`).

Additional administrator endpoints:

- `PATCH /api/v1/admin/users/{id}/status` with `{"is_active": false}` blocks the account; an administrator cannot disable their own account.
- `PATCH /api/v1/admin/model-versions/{version}/status` with `{"active": false}` blocks new predictions using the installed version.
- `GET /api/v1/admin/activity` shows recent action metadata without assessment measurements.
