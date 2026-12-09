import builtins

from app import ml_service


def test_missing_artifact_disables_predictions(monkeypatch, tmp_path):
    monkeypatch.setattr(ml_service.settings, "model_path", str(tmp_path / "missing.joblib"))
    imported_model_dependencies = []
    original_import = builtins.__import__

    def track_model_dependency_import(name, *args, **kwargs):
        if name in {"joblib", "pandas"}:
            imported_model_dependencies.append(name)
        return original_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", track_model_dependency_import)
    ml_service.load_artifact.cache_clear()
    try:
        info = ml_service.model_info()
        assert info["available"] is False
        assert "no trained model" in info["message"].lower() or "until" in info["message"].lower()
        assert imported_model_dependencies == []
    finally:
        ml_service.load_artifact.cache_clear()
