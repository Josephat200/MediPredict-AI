import pandas as pd
import pytest

from machine_learning.train import FEATURES, LABEL, load_dataset


def test_dataset_cleanup_preserves_zero_pregnancy_and_marks_measurement_zero_missing(tmp_path):
    rows = []
    for index in range(40):
        rows.append(
            {
                "Pregnancies": 0 if index == 0 else index % 4,
                "Glucose": 0 if index == 1 else 90 + index,
                "BloodPressure": 70,
                "SkinThickness": 20,
                "Insulin": 80,
                "BMI": 24,
                "DiabetesPedigreeFunction": 0.4,
                "Age": 25 + index % 40,
                "Outcome": index % 2,
            }
        )
    path = tmp_path / "dataset.csv"
    pd.DataFrame(rows).to_csv(path, index=False)
    frame, report = load_dataset(path)
    assert list(frame.columns) == FEATURES + [LABEL]
    assert frame.loc[0, "pregnancies"] == 0
    assert pd.isna(frame.loc[1, "glucose"])
    assert report["rows_used"] == 40


def test_dataset_rejects_missing_columns(tmp_path):
    path = tmp_path / "bad.csv"
    pd.DataFrame({"Age": [30], "Outcome": [0]}).to_csv(path, index=False)
    with pytest.raises(ValueError, match="missing required columns"):
        load_dataset(path)
