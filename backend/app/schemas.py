from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator


class RegisterRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)
    accept_privacy: bool

    @model_validator(mode="after")
    def privacy_accepted(self):
        if not self.accept_privacy:
            raise ValueError("You must accept the privacy notice and prototype limitations.")
        return self


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserResponse(BaseModel):
    id: str
    full_name: str
    email: EmailStr
    role: Literal["user", "admin"]
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)


class AssessmentRequest(BaseModel):
    age: float = Field(ge=18, le=120)
    bmi: float = Field(gt=10, le=80)
    glucose: float = Field(gt=20, le=600)
    blood_pressure: float = Field(ge=20, le=250)
    insulin: float = Field(ge=0, le=3000)
    skin_thickness: float = Field(ge=0, le=150)
    diabetes_pedigree: float = Field(ge=0, le=5)
    pregnancies: float = Field(ge=0, le=25)
    store_history: bool = False


class PredictionResponse(BaseModel):
    assessment_id: str
    created_at: datetime
    category: str
    probability: float
    threshold: float
    model_version: str
    stored: bool
    explanation: list[dict[str, float | str]]
    disclaimer: str


class AssessmentSummary(BaseModel):
    id: str
    created_at: datetime
    category: str
    probability: float
    threshold: float
    model_version: str


class AssessmentDetail(AssessmentSummary):
    inputs: dict[str, float]


class ModelInfo(BaseModel):
    available: bool
    version: str | None = None
    selected_model: str | None = None
    metrics: dict[str, Any] | None = None
    message: str


class UserStatusUpdate(BaseModel):
    is_active: bool


class ModelStatusUpdate(BaseModel):
    active: bool


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=12, max_length=128)
