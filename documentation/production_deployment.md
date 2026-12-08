# Research-only Docker VM deployment

This deployment profile adds HTTPS, same-origin API routing, private service networking, health checks, mounted secrets, read-only application containers, bounded container logs, and shared Redis-backed login throttling. It is an operations baseline for a **research-only prototype**, not a clinical or regulated deployment. Do not use it to diagnose, triage, recommend treatment, or support clinical decisions. Do not submit identifiable patient records.

The profile is not fully production-operable until an operator supplies a real domain, VM/network controls, secrets, tested backups, monitoring, and an approved model artifact. Predictions intentionally remain unavailable when no trusted trained artifact exists.

## VM and domain prerequisites

- A maintained Linux VM with Docker Engine and the Docker Compose plugin.
- A DNS `A`/`AAAA` record for the deployment hostname pointing to the VM.
- Inbound TCP ports 80 and 443 (and UDP 443 for HTTP/3) allowed to the VM. Restrict SSH to an administrative IP range; do not expose the Docker daemon.
- Persistent VM storage with encryption enabled, host security updates, and enough CPU/RAM/disk for the API, database, and selected model.
- An off-host backup destination, encryption key management, and an operator responsible for restore drills.

The production Compose file publishes only Caddy's web ports. PostgreSQL and Redis are on an internal data network shared only with the API; the API and frontend share a separate internal application network. None of PostgreSQL, Redis, the API, or the static frontend have host-published ports. The API trusts forwarded headers because it is not published and is reachable only from the frontend/reverse-proxy path; do not publish its port or attach untrusted containers to either private network.

## Create deployment configuration

From the project directory on the VM:

```sh
cp .env.production.example .env.production
mkdir -p secrets
umask 077
openssl rand -hex 32 > secrets/app_secret_key
openssl rand -hex 32 > secrets/postgres_password
chmod 600 secrets/app_secret_key secrets/postgres_password
```

Edit `.env.production`: set `SITE_ADDRESS` to the bare hostname (no scheme or path) and `ACME_EMAIL` to an address monitored by the operator. The two secret files are read-only Docker secrets and must never be committed, copied into an image, or sent to logs. Back them up through a separately protected secret-management process. Replacing the PostgreSQL password file alone does not rotate the password of an existing database; coordinate any password rotation with PostgreSQL.

Review the Compose configuration before use:

```sh
docker compose --env-file .env.production -f docker-compose.production.yml config
```

## Build, migrate, and start

```sh
docker compose --env-file .env.production -f docker-compose.production.yml build
docker compose --env-file .env.production -f docker-compose.production.yml run --rm api alembic upgrade head
docker compose --env-file .env.production -f docker-compose.production.yml up -d
docker compose --env-file .env.production -f docker-compose.production.yml run --rm -it api python -m app.create_admin
```

The migration command runs before the app is exposed. Keep the migration and image release associated with the same reviewed application version. Configure the VM to start Docker at boot. Caddy obtains and renews the HTTPS certificate; its certificate data is in the persistent `caddy_data` volume. Certificate issuance requires correct DNS and reachable ports 80/443.

Check service status and the public readiness endpoint:

```sh
docker compose --env-file .env.production -f docker-compose.production.yml ps
curl --fail https://YOUR_HOSTNAME/api/v1/health
```

Expect the production `/docs` and `/openapi.json` routes to be unavailable. A missing model is not a deployment failure: `GET /api/v1/model-info` reports unavailable and prediction requests return `503` until a reviewed, trusted model is mounted. Model files are executable serialized artifacts; accept only artifacts produced by a controlled training/review process.

## Operations that remain the operator's responsibility

- **Backups and restore:** PostgreSQL data is on a Docker volume, not automatically backed up. Schedule encrypted, off-VM backups and test restoration in an isolated environment. For example, on a Linux host with `age` configured:

  ```sh
  docker compose --env-file .env.production -f docker-compose.production.yml exec -T db pg_dump -U medipredict -d medipredict -Fc | age -r "$AGE_RECIPIENT" > /secure/backups/medipredict-$(date -u +%F).dump.age
  ```

- **Retention:** No automatic assessment-retention schedule is configured. Define and document a retention/deletion policy before collecting any research records. Account deletion cascades to associated assessments, but does not replace backups retention or legal review.
- **Monitoring and response:** Configure external uptime, disk/volume capacity, resource, certificate-renewal, database, Redis, and error alerts. Container logs are size-bounded, but the stack does not export, aggregate, or alert on them.
- **Patching and supply chain:** Review dependency and base-image updates, scan release images, and pin the exact tested image digests in the release process. The Compose tags are version-family tags, not immutable digests.
- **Capacity and availability:** Size and load-test the VM for the chosen model and expected concurrency. This single-VM Compose setup is not highly available; Redis counters reset when its container is replaced, and sign-in fails closed while Redis is unavailable.
- **Privacy and security review:** Check jurisdiction-specific obligations, data flows, user notices/consent, access controls, disk encryption, incident response, and backup handling before collecting even pseudonymous health-related research data.

This software has no clinical validation, population-representativeness evidence, approved clinical operating threshold, or regulatory-compliance assessment. A successful deployment does not change those limitations. Do not represent it as a medical device or use it to guide care.
