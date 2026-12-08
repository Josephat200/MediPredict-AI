# Database design

| Table | Purpose | Sensitive fields |
|---|---|---|
| `roles` | Controlled role names (`user`, `admin`) | None |
| `users` | Account identity, unique email, Argon2 hash, role reference | Email, password hash |
| `consent_records` | Accepted notice version and timestamp | User reference |
| `assessments` | Opt-in submitted measurement JSON, owner, timestamp, model version | Measurements |
| `prediction_results` | One result per assessment, threshold/category/probability | Model output |
| `model_versions` | Version, selected estimator, test metrics JSON, active flag | None |
| `audit_logs` | Action name, actor reference, timestamp; never measurements or credentials | User reference |

Foreign keys enforce ownership relationships; assessment lookup is indexed by user and time. Deleting a user cascades to their consent and assessment records. Deleting an assessment cascades to its prediction result. Audit actor references become null when a user is removed.

The migration is `backend/migrations/versions/0001_initial.py`. Apply it with `alembic upgrade head`. Health data is not stored unless the authenticated user explicitly selects history persistence. A production system still needs a reviewed retention schedule and backup deletion policy.
