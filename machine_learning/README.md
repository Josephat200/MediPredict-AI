# Training the educational classifier

No dataset or trained artifact is included. This is intentional: predictions remain unavailable until a developer supplies a legitimate dataset and successfully trains/evaluates the pipeline.

## Dataset requirements

The training script accepts a CSV with the Pima Indians Diabetes Database fields, under standard names or equivalent names. This project uses [OpenML dataset 37](https://www.openml.org/d/37), whose metadata identifies the data as the Pima Indians Diabetes Database and lists its license as `Public`; OpenML's [terms](https://www.openml.org/terms) state that its empirical data and metadata are available under CC BY. Attribute the OpenML record and original UCI source when reusing the dataset, and retain that provenance with the model. The UCI URL previously listed here pointed to a different dataset and must not be used for this schema. The project does not automatically download data.

`Pregnancies, Glucose, BloodPressure, SkinThickness, Insulin, BMI, DiabetesPedigreeFunction, Age, Outcome`

The target must be binary (`0` or `1`). Use a version you are authorized to use, retain its source/license documentation, and place the CSV at `machine_learning/datasets/pima_diabetes.csv`. The historic Pima dataset is small and represents a narrow population. It is not representative of Kenya, all demographic groups, or current clinical practice; its metrics are educational research results, not clinical evidence.

For the historic dataset format, zero is a valid pregnancy count but is conventionally treated as missing for glucose, blood pressure, skin thickness, insulin, and BMI. This preprocessing choice is explicit in the trainer. No other zeros are automatically changed.

## Train

From the repository root, create and activate a virtual environment using the backend requirements, then run:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend\requirements.txt
.\.venv\Scripts\python machine_learning\train.py --data machine_learning\datasets\pima_diabetes.csv --output machine_learning\saved_models\diabetes_pipeline.joblib --dataset-source "Source, license, dataset version"
```

The script de-duplicates and validates rows, performs stratified train/validation/test splits before fitting preprocessing, compares calibrated logistic regression, random forest, and XGBoost models, selects by validation ROC-AUC, chooses the threshold using validation F1, and reports a single final holdout evaluation. It saves the complete calibrated pipeline and a JSON metrics sidecar. The test set is not used for model selection.

The current threshold rule is a development choice, not a medical operating point. Model validation, calibration, fairness, and local clinical review would be necessary before any real-world use. Keep the saved model private if it was trained on restricted data.

## Explanation limits

The API attempts an optional SHAP tree explanation when SHAP is installed and the selected estimator supports it. If that path is unavailable, the response has no explanation rather than inventing one. SHAP feature contributions explain model behaviour, not biological causation.
