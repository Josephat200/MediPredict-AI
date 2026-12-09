from __future__ import annotations

import logging
from functools import lru_cache
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, status

from app.config import settings

if TYPE_CHECKING:
    import pandas as pd

logger = logging.getLogger("medipredict.ml")
FEATURES = [
    "pregnancies",
    "glucose",
    "blood_pressure",
    "skin_thickness",
    "insulin",
    "bmi",
    "diabetes_pedigree",
    "age",
]


@lru_cache(maxsize=1)
def load_artifact() -> dict[str, Any] | None:
    path = settings.resolved_model_path
    if not path.is_file():
        return None
    import joblib

    artifact = joblib.load(path)
    if not isinstance(artifact, dict) or not {"pipeline", "features", "threshold", "version"} <= artifact.keys():
        raise RuntimeError("The configured model artifact has an invalid format.")
    if artifact["features"] != FEATURES:
        raise RuntimeError("The configured model artifact feature order is incompatible.")
    return artifact


def model_info() -> dict[str, Any]:
    try:
        artifact = load_artifact()
    except Exception:
        logger.exception("Configured model artifact could not be loaded")
        return {"available": False, "version": None, "metrics": None, "message": "The configured model could not be loaded. Contact the administrator."}
    if artifact is None:
        return {
            "available": False,
            "version": None,
            "metrics": None,
            "message": "Predictions are disabled until an authorized developer provides the documented dataset and trains a model.",
        }
    return {
        "available": True,
        "version": str(artifact["version"]),
        "selected_model": artifact.get("selected_model", "unknown"),
        "metrics": artifact.get("metrics", {}),
        "message": "Experimental model is ready.",
    }


def predict(values: dict[str, float]) -> dict[str, Any]:
    try:
        artifact = load_artifact()
    except Exception as exc:
        logger.exception("Configured model artifact could not be loaded for prediction")
        raise HTTPException(status_code=503, detail="The configured prediction model could not be loaded.") from exc
    if artifact is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Predictions are not available: no trained model is installed.",
        )
    import pandas as pd

    row = pd.DataFrame([{name: values[name] for name in FEATURES}], columns=FEATURES)
    pipeline = artifact["pipeline"]
    if not hasattr(pipeline, "predict_proba"):
        raise HTTPException(status_code=503, detail="The installed model does not provide calibrated probabilities.")
    probability = float(pipeline.predict_proba(row)[0, 1])
    threshold = float(artifact["threshold"])
    category = "elevated" if probability >= threshold else "lower"
    return {
        "probability": probability,
        "threshold": threshold,
        "category": category,
        "version": str(artifact["version"]),
        "selected_model": artifact.get("selected_model", "unknown"),
        "metrics": artifact.get("metrics", {}),
        "explanation": explain(artifact, row, probability),
    }


def explain(
    artifact: dict[str, Any], row: pd.DataFrame, probability: float
) -> list[dict[str, float | str]]:
    baseline_values = artifact.get("baseline_values")
    if not baseline_values:
        return []
    comparisons: list[dict[str, float | str]] = []
    for name in FEATURES:
        counterfactual = row.copy()
        counterfactual.loc[:, name] = baseline_values[name]
        changed_probability = float(artifact["pipeline"].predict_proba(counterfactual)[0, 1])
        comparisons.append({"feature": name, "contribution": probability - changed_probability})
    return sorted(comparisons, key=lambda item: abs(float(item["contribution"])), reverse=True)[:5]
