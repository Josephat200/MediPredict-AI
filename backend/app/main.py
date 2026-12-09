import json
import logging
from datetime import date, datetime, timedelta, timezone
from io import BytesIO
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import StreamingResponse
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.ml_service import FEATURES, model_info, predict
from app.models import Assessment, AuditLog, ConsentRecord, ModelVersion, PredictionResult, User
from app.rate_limit import (
    check_login_rate_limit,
    check_rate_limiter_health,
    clear_email_login_failures,
    record_failed_login,
)
from app.schemas import (
    AssessmentDetail,
    AssessmentRequest,
    AssessmentSummary,
    LoginRequest,
    ModelInfo,
    ModelStatusUpdate,
    PasswordChange,
    PredictionResponse,
    RegisterRequest,
    UserResponse,
    UserStatusUpdate,
)
from app.security import (
    COOKIE_NAME,
    create_access_token,
    hash_password,
    user_id_from_request,
    verify_password,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("medipredict")
is_production = settings.app_env == "production"
app = FastAPI(
    title="MediPredict AI API",
    version="1.0.0",
    docs_url=None if is_production else "/docs",
    redoc_url=None if is_production else "/redoc",
    openapi_url=None if is_production else "/openapi.json",
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.trusted_hosts)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.trusted_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "PATCH"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def apply_security_headers_and_protect_mutations(request: Request, call_next):
    if request.method in {"POST", "PATCH", "DELETE"}:
        origin = request.headers.get("origin")
        if origin and origin not in settings.trusted_origins:
            response = Response(status_code=403, content="Untrusted request origin.")
        elif is_production and request.url.path.startswith("/api/") and origin not in settings.trusted_origins:
            response = Response(status_code=403, content="A trusted request origin is required.")
        else:
            response = await call_next(request)
    else:
        response = await call_next(request)

    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if is_production:
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "private, no-store"
    return response


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    user_id = user_id_from_request(request)
    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="Please sign in.")
    return user


def administrator(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Administrator access required.")
    return user


def record_audit(db: Session, user_id: str | None, action: str) -> None:
    db.add(AuditLog(user_id=user_id, action=action))
    db.commit()


def current_model_status(db: Session) -> dict:
    details = model_info()
    if not details["available"]:
        return details
    version = details["version"]
    record = db.get(ModelVersion, version)
    if record is None:
        db.add(
            ModelVersion(
                version=version,
                selected_model=details.get("selected_model", "unknown"),
                metrics_json=json.dumps(details.get("metrics") or {}),
                active=True,
            )
        )
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            record = db.get(ModelVersion, version)
            if record is None:
                raise
        else:
            return details
    if not record.active:
        return {
            **details,
            "available": False,
            "message": "This model version has been disabled by an administrator.",
        }
    return details


def assessment_output(item: Assessment) -> dict:
    result = item.result
    return {
        "id": item.id,
        "created_at": item.created_at,
        "category": result.category,
        "probability": result.probability,
        "threshold": result.threshold,
        "model_version": item.model_version,
    }


@app.get("/api/v1/health")
def health(db: Session = Depends(get_db)) -> dict[str, str]:
    try:
        db.execute(select(1))
    except SQLAlchemyError as exc:
        logger.exception("Database health check failed")
        raise HTTPException(status_code=503, detail="Service is temporarily unavailable.") from exc
    if not check_rate_limiter_health():
        raise HTTPException(status_code=503, detail="Service is temporarily unavailable.")
    return {
        "status": "ok",
        "database": "ok",
        "rate_limiter": "ok" if settings.redis_url else "process-local",
    }


@app.post("/api/v1/auth/register", response_model=UserResponse, status_code=201)
def register(payload: RegisterRequest, response: Response, db: Session = Depends(get_db)):
    user_id = str(uuid4())
    user = User(
        id=user_id,
        full_name=payload.full_name.strip(),
        email=str(payload.email).lower(),
        password_hash=hash_password(payload.password),
        role_id="user",
    )
    db.add(user)
    db.add(ConsentRecord(user_id=user_id, policy_version="prototype-v1", accepted=True))
    db.add(AuditLog(user_id=user_id, action="account_registered"))
    try:
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    response.set_cookie(
        COOKIE_NAME,
        create_access_token(user.id),
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.access_token_minutes * 60,
        path="/",
    )
    return user


@app.post("/api/v1/auth/login", response_model=UserResponse)
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    client = request.client.host if request.client else "unknown"
    email = str(payload.email).lower()
    check_login_rate_limit(client)
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not user.is_active or not verify_password(payload.password, user.password_hash):
        record_failed_login(client, email)
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    clear_email_login_failures(email)
    response.set_cookie(
        COOKIE_NAME,
        create_access_token(user.id),
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.access_token_minutes * 60,
        path="/",
    )
    record_audit(db, user.id, "login")
    return user


@app.post("/api/v1/auth/logout", status_code=204)
def logout(response: Response, user: User = Depends(current_user), db: Session = Depends(get_db)):
    response.delete_cookie(COOKIE_NAME, path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")
    record_audit(db, user.id, "logout")


@app.get("/api/v1/auth/me", response_model=UserResponse)
def me(user: User = Depends(current_user)):
    return user


@app.patch("/api/v1/auth/password", status_code=204)
def change_password(
    payload: PasswordChange,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect.")
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    record_audit(db, user.id, "password_changed")


@app.delete("/api/v1/auth/me", status_code=204)
def delete_account(
    response: Response,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    db.add(AuditLog(user_id=user.id, action="account_deleted"))
    db.delete(user)
    db.commit()
    response.delete_cookie(COOKIE_NAME, path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")


@app.get("/api/v1/dashboard")
def dashboard(user: User = Depends(current_user), db: Session = Depends(get_db)):
    total = db.scalar(select(func.count()).select_from(Assessment).where(Assessment.user_id == user.id)) or 0
    recent = db.scalars(
        select(Assessment).where(Assessment.user_id == user.id).order_by(Assessment.created_at.desc()).limit(5)
    ).all()
    return {
        "assessment_count": total,
        "recent_assessments": [assessment_output(item) for item in recent],
        "model": current_model_status(db),
    }


@app.post("/api/v1/predictions", response_model=PredictionResponse)
def create_prediction(
    payload: AssessmentRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    data = payload.model_dump(exclude={"store_history"})
    model_status = current_model_status(db)
    if not model_status["available"]:
        raise HTTPException(status_code=503, detail=model_status["message"])
    output = predict(data)
    assessment_id = str(uuid4())
    created_at = datetime.now(timezone.utc)
    if payload.store_history:
        model_version = db.get(ModelVersion, output["version"])
        if model_version is None:
            db.add(
                ModelVersion(
                    version=output["version"],
                    selected_model=output["selected_model"],
                    metrics_json=json.dumps(output["metrics"]),
                    active=True,
                )
            )
        item = Assessment(
            id=assessment_id,
            user_id=user.id,
            inputs_json=json.dumps({key: data[key] for key in FEATURES}),
            model_version=output["version"],
            result=PredictionResult(
                probability=output["probability"],
                threshold=output["threshold"],
                category=output["category"],
            ),
        )
        db.add(item)
        db.commit()
        created_at = item.created_at
        record_audit(db, user.id, "assessment_stored")
    else:
        record_audit(db, user.id, "prediction_not_stored")
    return {
        "assessment_id": assessment_id,
        "created_at": created_at,
        "category": output["category"],
        "probability": output["probability"],
        "threshold": output["threshold"],
        "model_version": output["version"],
        "stored": payload.store_history,
        "explanation": output["explanation"],
        "disclaimer": "This experimental machine-learning estimate is not a diagnosis and does not replace professional medical advice.",
    }


@app.get("/api/v1/assessments", response_model=list[AssessmentSummary])
def list_assessments(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    search: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    limit: int = 100,
):
    query = select(Assessment).where(Assessment.user_id == user.id).order_by(Assessment.created_at.desc())
    if start_date and end_date and end_date < start_date:
        raise HTTPException(status_code=422, detail="End date must be on or after start date.")
    if search:
        query = query.where(Assessment.id.contains(search.strip()))
    if start_date:
        query = query.where(Assessment.created_at >= datetime.combine(start_date, datetime.min.time(), timezone.utc))
    if end_date:
        query = query.where(
            Assessment.created_at
            < datetime.combine(end_date + timedelta(days=1), datetime.min.time(), timezone.utc)
        )
    items = db.scalars(query.limit(max(1, min(limit, 100)))).all()
    return [assessment_output(item) for item in items]


@app.get("/api/v1/assessments/{assessment_id}", response_model=AssessmentDetail)
def get_assessment(
    assessment_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    item = db.scalar(select(Assessment).where(Assessment.id == assessment_id, Assessment.user_id == user.id))
    if item is None:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    return {**assessment_output(item), "inputs": json.loads(item.inputs_json)}


@app.delete("/api/v1/assessments/{assessment_id}", status_code=204)
def delete_assessment(
    assessment_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    item = db.scalar(select(Assessment).where(Assessment.id == assessment_id, Assessment.user_id == user.id))
    if item is None:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    db.delete(item)
    db.commit()
    record_audit(db, user.id, "assessment_deleted")


@app.get("/api/v1/reports/{assessment_id}/pdf")
def assessment_pdf(
    assessment_id: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    item = db.scalar(select(Assessment).where(Assessment.id == assessment_id, Assessment.user_id == user.id))
    if item is None:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    buffer = BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=letter)
    pdf.setTitle("MediPredict AI experimental assessment")
    pdf.setFont("Helvetica-Bold", 18)
    pdf.drawString(54, 744, "MediPredict AI")
    pdf.setFont("Helvetica", 10)
    pdf.drawString(54, 724, "Educational machine-learning estimate — not a medical diagnosis")
    pdf.drawString(54, 694, f"Reference: {item.id}")
    pdf.drawString(54, 678, f"Assessment date (UTC): {item.created_at.isoformat()}")
    pdf.drawString(54, 650, f"Model version: {item.model_version}")
    pdf.drawString(54, 632, f"Model-estimated probability: {item.result.probability:.1%}")
    pdf.drawString(54, 614, f"Model category: {item.result.category}")
    y = 580
    pdf.setFont("Helvetica-Bold", 12)
    pdf.drawString(54, y, "Submitted measurements")
    pdf.setFont("Helvetica", 10)
    for name, value in json.loads(item.inputs_json).items():
        y -= 18
        pdf.drawString(64, y, f"{name.replace('_', ' ').title()}: {value:g}")
    y -= 30
    pdf.drawString(54, y, "Feature perturbation comparisons describe model behaviour—not medical causes.")
    y -= 30
    pdf.drawString(54, y, "Discuss health concerns with a qualified healthcare professional.")
    pdf.drawString(54, 36, f"Generated: {datetime.now(timezone.utc).isoformat()}")
    pdf.save()
    buffer.seek(0)
    return StreamingResponse(
        buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="medipredict-{item.id}.pdf"'},
    )


@app.get("/api/v1/model-info", response_model=ModelInfo)
def get_model_info(db: Session = Depends(get_db)):
    return current_model_status(db)


@app.get("/api/v1/admin/dashboard")
def admin_dashboard(user: User = Depends(administrator), db: Session = Depends(get_db)):
    return {
        "user_count": db.scalar(select(func.count()).select_from(User)) or 0,
        "assessment_count": db.scalar(select(func.count()).select_from(Assessment)) or 0,
        "model": current_model_status(db),
        "health": "ok",
    }


@app.get("/api/v1/admin/users")
def admin_users(user: User = Depends(administrator), db: Session = Depends(get_db)):
    users = db.scalars(select(User).order_by(User.created_at.desc()).limit(100)).all()
    return [
        {"id": item.id, "full_name": item.full_name, "email": item.email, "role": item.role, "is_active": item.is_active, "created_at": item.created_at}
        for item in users
    ]


@app.get("/api/v1/admin/model-versions")
def admin_model_versions(user: User = Depends(administrator), db: Session = Depends(get_db)):
    return {
        "current_model": current_model_status(db),
        "versions": [
            {"version": item.version, "selected_model": item.selected_model, "active": item.active}
            for item in db.scalars(select(ModelVersion).order_by(ModelVersion.created_at.desc())).all()
        ],
    }


@app.get("/api/v1/admin/activity")
def admin_activity(user: User = Depends(administrator), db: Session = Depends(get_db)):
    entries = db.scalars(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(100)).all()
    return [
        {"user_id": item.user_id, "action": item.action, "created_at": item.created_at}
        for item in entries
    ]


@app.patch("/api/v1/admin/users/{user_id}/status", status_code=204)
def set_user_status(
    user_id: str,
    payload: UserStatusUpdate,
    admin: User = Depends(administrator),
    db: Session = Depends(get_db),
):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="You cannot change your own account status.")
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Account not found.")
    target.is_active = payload.is_active
    db.commit()
    record_audit(db, admin.id, "account_status_changed")


@app.patch("/api/v1/admin/model-versions/{version}/status")
def set_model_status(
    version: str,
    payload: ModelStatusUpdate,
    admin: User = Depends(administrator),
    db: Session = Depends(get_db),
):
    record = db.get(ModelVersion, version)
    if record is None:
        details = model_info()
        if not details["available"] or details["version"] != version:
            raise HTTPException(status_code=404, detail="Model version not found.")
        record = ModelVersion(
            version=version,
            selected_model=details.get("selected_model", "unknown"),
            metrics_json=json.dumps(details.get("metrics") or {}),
            active=payload.active,
        )
        db.add(record)
    else:
        record.active = payload.active
    db.commit()
    record_audit(db, admin.id, "model_version_status_changed")
    return {"version": version, "active": record.active}
