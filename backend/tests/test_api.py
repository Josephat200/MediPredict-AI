import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from uuid import uuid4

from app.config import Settings
from app.database import Base, get_db
from app.main import app
from app.models import Assessment, ConsentRecord, ModelVersion, PredictionResult, Role, User
from app.security import create_access_token


@pytest.fixture
def client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSession = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    Base.metadata.create_all(engine)
    with TestingSession() as db:
        db.add_all([Role(id="user", name="user"), Role(id="admin", name="admin")])
        db.commit()

    def override_get_db():
        with TestingSession() as db:
            yield db

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client, TestingSession
    app.dependency_overrides.clear()
    Base.metadata.drop_all(engine)
    engine.dispose()


def register(client: TestClient, email: str = "person@example.com"):
    return client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Example Person",
            "email": email,
            "password": "correct horse battery",
            "accept_privacy": True,
        },
    )


def test_registration_persists_consent_and_uses_secure_hash(client):
    test_client, testing_session = client
    response = register(test_client)
    assert response.status_code == 201
    assert response.json()["role"] == "user"
    assert "httponly" in response.headers["set-cookie"].lower()
    with testing_session() as db:
        user = db.scalar(select(User).where(User.email == "person@example.com"))
        consent = db.scalar(select(ConsentRecord).where(ConsentRecord.user_id == user.id))
        assert user.password_hash != "correct horse battery"
        assert consent.accepted is True


def test_duplicate_registration_is_rejected(client):
    test_client, _ = client
    assert register(test_client).status_code == 201
    assert register(test_client).status_code == 409


def test_successful_login_clears_email_failures_without_recording_another_failure(client, monkeypatch):
    test_client, _ = client
    assert register(test_client).status_code == 201
    cleared_emails = []
    failed_logins = []
    monkeypatch.setattr("app.main.check_login_rate_limit", lambda client_ip: None)
    monkeypatch.setattr("app.main.clear_email_login_failures", cleared_emails.append)
    monkeypatch.setattr("app.main.record_failed_login", lambda client_ip, email: failed_logins.append(email))

    response = test_client.post(
        "/api/v1/auth/login",
        json={"email": "person@example.com", "password": "correct horse battery"},
    )

    assert response.status_code == 200
    assert cleared_emails == ["person@example.com"]
    assert failed_logins == []


def test_prediction_is_disabled_when_artifact_is_missing(client, monkeypatch):
    test_client, _ = client
    assert register(test_client).status_code == 201
    monkeypatch.setattr("app.ml_service.load_artifact", lambda: None)
    response = test_client.post(
        "/api/v1/predictions",
        json={
            "age": 34,
            "bmi": 26.4,
            "glucose": 110,
            "blood_pressure": 76,
            "insulin": 80,
            "skin_thickness": 20,
            "diabetes_pedigree": 0.4,
            "pregnancies": 0,
            "store_history": False,
        },
    )
    assert response.status_code == 503
    assert "until an authorized developer" in response.json()["detail"].lower()


def test_assessment_access_is_scoped_to_authenticated_account(client):
    test_client, testing_session = client
    assert register(test_client).status_code == 201
    owner_id = str(uuid4())
    other_user_id = str(uuid4())
    assessment_id = str(uuid4())
    with testing_session() as db:
        db.add_all(
            [
                User(id=owner_id, full_name="Owner", email="owner@example.com", password_hash="hash", role_id="user"),
                User(id=other_user_id, full_name="Other", email="other@example.com", password_hash="hash", role_id="user"),
                ModelVersion(version="test-v1", selected_model="test", metrics_json="{}", active=True),
            ]
        )
        db.flush()
        db.add(
            Assessment(
                id=assessment_id,
                user_id=owner_id,
                inputs_json="{}",
                model_version="test-v1",
                result=PredictionResult(probability=0.4, threshold=0.5, category="lower"),
            )
        )
        db.commit()
    test_client.cookies.set("medipredict_session", create_access_token(other_user_id))
    response = test_client.get(f"/api/v1/assessments/{assessment_id}")
    assert response.status_code == 404


def test_non_admin_cannot_access_admin_api(client):
    test_client, _ = client
    assert register(test_client).status_code == 201
    response = test_client.get("/api/v1/admin/dashboard")
    assert response.status_code == 403


def test_health_endpoint_checks_database_connection(client):
    test_client, _ = client
    response = test_client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok", "rate_limiter": "process-local"}
    assert response.headers["cache-control"] == "private, no-store"
    assert response.headers["x-content-type-options"] == "nosniff"


def test_production_responses_include_hsts(client, monkeypatch):
    test_client, _ = client
    monkeypatch.setattr("app.main.is_production", True)

    response = test_client.get("/api/v1/health")

    assert response.headers["strict-transport-security"] == "max-age=31536000"


def test_standard_postgres_url_uses_installed_psycopg_driver():
    settings = Settings(database_url="postgresql://user:password@db.example.com:5432/medipredict")
    assert settings.database_url == "postgresql+psycopg://user:password@db.example.com:5432/medipredict"


@pytest.mark.parametrize("vercel_env", ["production", "preview"])
def test_vercel_deployments_require_production_settings(monkeypatch, vercel_env):
    monkeypatch.setenv("VERCEL_ENV", vercel_env)

    with pytest.raises(ValidationError, match="Vercel production and preview deployments require APP_ENV=production"):
        Settings(app_env="development")


def test_saved_assessment_can_be_exported_and_deleted(client):
    test_client, testing_session = client
    assert register(test_client).status_code == 201
    with testing_session() as db:
        user = db.scalar(select(User).where(User.email == "person@example.com"))
        version = ModelVersion(version="report-test-v1", selected_model="test", metrics_json="{}", active=True)
        item = Assessment(
            id="saved-assessment-id",
            user_id=user.id,
            inputs_json='{"age": 34}',
            model_version=version.version,
            result=PredictionResult(probability=0.4, threshold=0.5, category="lower"),
        )
        db.add_all([version, item])
        db.commit()
    pdf = test_client.get("/api/v1/reports/saved-assessment-id/pdf")
    assert pdf.status_code == 200
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content.startswith(b"%PDF")
    deleted = test_client.delete("/api/v1/assessments/saved-assessment-id")
    assert deleted.status_code == 204
    assert test_client.get("/api/v1/assessments/saved-assessment-id").status_code == 404


def test_admin_can_disable_account_and_model(client):
    test_client, testing_session = client
    admin_id = str(uuid4())
    target_id = str(uuid4())
    with testing_session() as db:
        db.add_all(
            [
                User(id=admin_id, full_name="Admin", email="admin@example.com", password_hash="hash", role_id="admin"),
                User(id=target_id, full_name="Target", email="target@example.com", password_hash="hash", role_id="user"),
                ModelVersion(version="managed-v1", selected_model="test", metrics_json="{}", active=True),
            ]
        )
        db.commit()
    test_client.cookies.set("medipredict_session", create_access_token(admin_id))
    disabled_account = test_client.patch(
        f"/api/v1/admin/users/{target_id}/status", json={"is_active": False}
    )
    assert disabled_account.status_code == 204
    disabled_model = test_client.patch(
        "/api/v1/admin/model-versions/managed-v1/status", json={"active": False}
    )
    assert disabled_model.status_code == 200
    assert disabled_model.json()["active"] is False
    test_client.cookies.set("medipredict_session", create_access_token(target_id))
    assert test_client.get("/api/v1/auth/me").status_code == 401


def test_unsafe_request_from_untrusted_origin_is_rejected(client):
    test_client, _ = client
    response = test_client.post(
        "/api/v1/auth/register",
        headers={"Origin": "https://untrusted.example"},
        json={
            "full_name": "Example Person",
            "email": "person@example.com",
            "password": "correct horse battery",
            "accept_privacy": True,
        },
    )
    assert response.status_code == 403


def test_production_rejects_mutations_without_a_trusted_origin(client, monkeypatch):
    test_client, _ = client
    monkeypatch.setattr("app.main.is_production", True)

    response = test_client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Example Person",
            "email": "person@example.com",
            "password": "correct horse battery",
            "accept_privacy": True,
        },
    )

    assert response.status_code == 403
