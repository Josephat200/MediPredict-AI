"""Train and evaluate the diabetes classifier from a licensed local CSV."""

import argparse
import json
import platform
import re
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
import xgboost
from sklearn.calibration import CalibratedClassifierCV
from sklearn.calibration import calibration_curve
from sklearn.ensemble import RandomForestClassifier
from sklearn.dummy import DummyClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

SEED = 42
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
LABEL = "outcome"
ZERO_IS_MISSING = ["glucose", "blood_pressure", "skin_thickness", "insulin", "bmi"]


def canonicalize(name: str) -> str:
    key = re.sub(r"[^a-z0-9]", "", name.lower())
    aliases = {
        "pregnancies": "pregnancies",
        "pregnancy": "pregnancies",
        "glucose": "glucose",
        "bloodpressure": "blood_pressure",
        "skinthickness": "skin_thickness",
        "insulin": "insulin",
        "bmi": "bmi",
        "diabetespedigreefunction": "diabetes_pedigree",
        "diabetespedigree": "diabetes_pedigree",
        "age": "age",
        "outcome": "outcome",
        "class": "outcome",
        "diabetes": "outcome",
    }
    return aliases.get(key, name.strip().lower())


def load_dataset(path: Path) -> tuple[pd.DataFrame, dict[str, object]]:
    source = pd.read_csv(path)
    source.columns = [canonicalize(str(column)) for column in source.columns]
    required = set(FEATURES + [LABEL])
    missing_columns = required - set(source.columns)
    if missing_columns:
        raise ValueError(f"Dataset is missing required columns: {', '.join(sorted(missing_columns))}")
    frame = source[FEATURES + [LABEL]].apply(pd.to_numeric, errors="coerce")
    initial_rows = len(frame)
    duplicates = int(frame.duplicated().sum())
    frame = frame.drop_duplicates()
    invalid_target = frame[LABEL].isna() | ~frame[LABEL].isin([0, 1])
    missing_target = int(invalid_target.sum())
    frame = frame.loc[~invalid_target].copy()
    bounds = {
        "pregnancies": (0, 25),
        "glucose": (0, 600),
        "blood_pressure": (0, 250),
        "skin_thickness": (0, 150),
        "insulin": (0, 3000),
        "bmi": (0, 80),
        "diabetes_pedigree": (0, 5),
        "age": (18, 120),
    }
    invalid_features = pd.Series(False, index=frame.index)
    for column, (low, high) in bounds.items():
        invalid_features |= frame[column].notna() & ~frame[column].between(low, high)
    invalid_feature_count = int(invalid_features.sum())
    frame = frame.loc[~invalid_features].copy()
    missing_before = {column: int(frame[column].isna().sum()) for column in FEATURES}
    zero_as_missing = {column: int((frame[column] == 0).sum()) for column in ZERO_IS_MISSING}
    frame[ZERO_IS_MISSING] = frame[ZERO_IS_MISSING].replace(0, np.nan)
    if frame[LABEL].nunique() != 2 or len(frame) < 30:
        raise ValueError("At least 30 valid rows with both outcome classes are required.")
    report = {
        "source_rows": initial_rows,
        "duplicates_removed": duplicates,
        "rows_without_valid_target": missing_target,
        "rows_with_invalid_measurements": invalid_feature_count,
        "rows_used": len(frame),
        "missing_values_before_zero_handling": missing_before,
        "zero_values_treated_as_missing": zero_as_missing,
    }
    return frame, report


def build_pipeline(model):
    return Pipeline(
        [
            ("imputer", SimpleImputer(strategy="median", add_indicator=True)),
            ("scaler", StandardScaler()),
            ("model", model),
        ]
    )


def metric_report(y_true, probabilities, threshold):
    predictions = (probabilities >= threshold).astype(int)
    matrix = confusion_matrix(y_true, predictions, labels=[0, 1])
    tn, fp, fn, tp = matrix.ravel()
    return {
        "accuracy": float(accuracy_score(y_true, predictions)),
        "precision": float(precision_score(y_true, predictions, zero_division=0)),
        "recall_sensitivity": float(recall_score(y_true, predictions, zero_division=0)),
        "specificity": float(tn / (tn + fp)) if tn + fp else 0.0,
        "f1": float(f1_score(y_true, predictions, zero_division=0)),
        "roc_auc": float(roc_auc_score(y_true, probabilities)),
        "pr_auc": float(average_precision_score(y_true, probabilities)),
        "brier_score": float(brier_score_loss(y_true, probabilities)),
        "threshold": float(threshold),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
    }


def choose_threshold(y_true, probabilities):
    candidates = np.linspace(0.1, 0.9, 81)
    scores = [metric_report(y_true, probabilities, value)["f1"] for value in candidates]
    return float(candidates[int(np.argmax(scores))])


def calibration_summary(y_true, probabilities):
    observed, predicted = calibration_curve(y_true, probabilities, n_bins=5, strategy="quantile")
    return [
        {"mean_predicted": float(pred), "fraction_positive": float(actual)}
        for actual, pred in zip(observed, predicted)
    ]


def bootstrap_intervals(y_true, probabilities, threshold, repeats=1000):
    labels = np.asarray(y_true)
    probabilities = np.asarray(probabilities)
    class_indices = [np.flatnonzero(labels == label) for label in (0, 1)]
    rng = np.random.default_rng(SEED)
    samples = {"roc_auc": [], "recall_sensitivity": [], "f1": []}
    for _ in range(repeats):
        indices = np.concatenate(
            [rng.choice(class_rows, size=len(class_rows), replace=True) for class_rows in class_indices]
        )
        report = metric_report(labels[indices], probabilities[indices], threshold)
        for metric in samples:
            samples[metric].append(report[metric])
    return {
        metric: [float(np.percentile(values, 2.5)), float(np.percentile(values, 97.5))]
        for metric, values in samples.items()
    }


def age_slice_metrics(X_test, y_test, probabilities, threshold):
    results = {}
    for label, low, high in (("18-34", 18, 34), ("35-49", 35, 49), ("50+", 50, 120)):
        mask = X_test["age"].between(low, high)
        if not mask.any():
            continue
        actual = np.asarray(y_test)[mask.to_numpy()]
        scores = np.asarray(probabilities)[mask.to_numpy()]
        predictions = (scores >= threshold).astype(int)
        matrix = confusion_matrix(actual, predictions, labels=[0, 1])
        tn, fp, fn, tp = matrix.ravel()
        results[label] = {
            "n": int(len(actual)),
            "accuracy": float(accuracy_score(actual, predictions)),
            "sensitivity": float(tp / (tp + fn)) if tp + fn else None,
            "specificity": float(tn / (tn + fp)) if tn + fp else None,
        }
    return results


def train(data_path: Path, output_path: Path, dataset_source: str):
    frame, cleaning = load_dataset(data_path)
    X = frame[FEATURES]
    y = frame[LABEL].astype(int)
    X_train, X_holdout, y_train, y_holdout = train_test_split(
        X, y, test_size=0.30, random_state=SEED, stratify=y
    )
    X_validation, X_test, y_validation, y_test = train_test_split(
        X_holdout, y_holdout, test_size=0.50, random_state=SEED, stratify=y_holdout
    )
    candidates = {
        "logistic_regression": LogisticRegression(max_iter=2000, class_weight="balanced", random_state=SEED),
        "random_forest": RandomForestClassifier(
            n_estimators=300, min_samples_leaf=3, class_weight="balanced", random_state=SEED, n_jobs=1
        ),
        "xgboost": XGBClassifier(
            n_estimators=300,
            max_depth=3,
            learning_rate=0.04,
            subsample=0.85,
            colsample_bytree=0.85,
            eval_metric="logloss",
            random_state=SEED,
            n_jobs=1,
        ),
    }
    validation_results = {}
    pipelines = {}
    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)
    for name, estimator in candidates.items():
        calibrated = CalibratedClassifierCV(build_pipeline(estimator), method="sigmoid", cv=cv)
        calibrated.fit(X_train, y_train)
        probabilities = calibrated.predict_proba(X_validation)[:, 1]
        threshold = choose_threshold(y_validation, probabilities)
        validation_results[name] = {
            "metrics_at_0_5": metric_report(y_validation, probabilities, 0.5),
            "metrics_at_selected_threshold": metric_report(y_validation, probabilities, threshold),
            "threshold": threshold,
            "validation_roc_auc": float(roc_auc_score(y_validation, probabilities)),
            "training_cv_roc_auc_mean": float(
                cross_val_score(build_pipeline(estimator), X_train, y_train, cv=cv, scoring="roc_auc", n_jobs=1).mean()
            ),
        }
        pipelines[name] = calibrated
    baseline = DummyClassifier(strategy="prior")
    baseline.fit(X_train, y_train)
    baseline_validation_probabilities = baseline.predict_proba(X_validation)[:, 1]
    validation_results["majority_baseline"] = {
        "metrics_at_0_5": metric_report(y_validation, baseline_validation_probabilities, 0.5),
        "validation_roc_auc": float(roc_auc_score(y_validation, baseline_validation_probabilities)),
    }
    selected_name = max(candidates, key=lambda name: validation_results[name]["validation_roc_auc"])
    selected_pipeline = pipelines[selected_name]
    threshold = validation_results[selected_name]["threshold"]
    test_probabilities = selected_pipeline.predict_proba(X_test)[:, 1]
    final_metrics = metric_report(y_test, test_probabilities, threshold)
    final_metrics["calibration_bins"] = calibration_summary(y_test, test_probabilities)
    final_metrics["bootstrap_95_percent_intervals"] = bootstrap_intervals(
        y_test, test_probabilities, threshold
    )
    final_metrics["age_slice_metrics"] = age_slice_metrics(X_test, y_test, test_probabilities, threshold)
    baseline_test_probabilities = baseline.predict_proba(X_test)[:, 1]
    final_metrics["majority_baseline"] = metric_report(y_test, baseline_test_probabilities, 0.5)
    version = datetime.now(timezone.utc).strftime("pima-educational-%Y%m%d")
    artifact = {
        "pipeline": selected_pipeline,
        "features": FEATURES,
        "threshold": threshold,
        "version": version,
        "selected_model": selected_name,
        "metrics": final_metrics,
        "all_validation_results": validation_results,
        "training_metadata": {
            "dataset_source": dataset_source,
            "dataset_file": data_path.name,
            "cleaning": cleaning,
            "random_seed": SEED,
            "train_rows": len(X_train),
            "validation_rows": len(X_validation),
            "test_rows": len(X_test),
            "python_version": platform.python_version(),
            "numpy_version": np.__version__,
            "pandas_version": pd.__version__,
            "scikit_learn_version": sklearn.__version__,
            "xgboost_version": xgboost.__version__,
            "trained_at_utc": datetime.now(timezone.utc).isoformat(),
            "zero_treated_as_missing": ZERO_IS_MISSING,
        },
        "baseline_values": {name: float(value) for name, value in X_train.median().items()},
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, output_path)
    metrics_path = output_path.with_suffix(".metrics.json")
    metrics_path.write_text(json.dumps({key: value for key, value in artifact.items() if key != "pipeline"}, indent=2))
    return artifact


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("datasets/pima_diabetes.csv"))
    parser.add_argument("--output", type=Path, default=Path("saved_models/diabetes_pipeline.joblib"))
    parser.add_argument("--dataset-source", default="Pima Indians Diabetes Database; document the authorized source/version")
    args = parser.parse_args()
    if not args.data.is_file():
        raise SystemExit(
            f"Dataset not found at {args.data}. See machine_learning/README.md; no synthetic data will be generated."
        )
    artifact = train(args.data, args.output, args.dataset_source)
    print(json.dumps({key: value for key, value in artifact.items() if key != "pipeline"}, indent=2))
    print(f"\nSaved model: {args.output}")


if __name__ == "__main__":
    main()
