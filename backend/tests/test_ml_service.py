from app import ml_service


def test_missing_artifact_disables_predictions(monkeypatch, tmp_path):
    monkeypatch.setattr(ml_service.settings, "model_path", str(tmp_path / "missing.joblib"))
    ml_service.load_artifact.cache_clear()
    try:
        info = ml_service.model_info()
        assert info["available"] is False
        assert "no trained model" in info["message"].lower() or "until" in info["message"].lower()
    finally:
        ml_service.load_artifact.cache_clear()
