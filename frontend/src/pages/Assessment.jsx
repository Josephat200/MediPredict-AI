import { useState } from "react";
import { Activity, AlertTriangle, ArrowLeft, CheckCircle2 } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../services/api.js";

const fields = [
  ["age", "Age", "years", "Age in years, as recorded by the source dataset.", 18, 120, 1],
  ["bmi", "Body mass index (BMI)", "kg/m²", "Weight relative to height; use the BMI value recorded for this assessment.", 10.1, 80, 0.1],
  ["glucose", "Glucose", "mg/dL", "Glucose measurement in the unit used by the source dataset.", 20.1, 600, 0.1],
  ["blood_pressure", "Diastolic blood pressure", "mmHg", "Diastolic blood pressure measurement in millimetres of mercury.", 20, 250, 1],
  ["insulin", "Insulin", "µU/mL", "Insulin measurement in the dataset's units; do not guess a missing value.", 0, 3000, 0.1],
  ["skin_thickness", "Skin thickness", "mm", "Skinfold measurement in millimetres; do not guess a missing value.", 0, 150, 0.1],
  ["diabetes_pedigree", "Diabetes pedigree function", "dataset score", "A dataset-specific family-history score, not a medical test.", 0, 5, 0.001],
  ["pregnancies", "Pregnancies", "count", "Field from the historic source cohort. If it is not applicable, do not submit an estimate.", 0, 25, 1],
];

export default function Assessment() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  async function submit(event) {
    event.preventDefault();
    setError("");
    if (!window.confirm("Submit these measurements to the experimental model? This result is not a diagnosis.")) return;
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(fields.map(([key]) => [key, Number(form.get(key))]));
    payload.store_history = form.get("store_history") === "on";
    setBusy(true);
    try {
      setResult(await api("/api/v1/predictions", { method: "POST", body: JSON.stringify(payload) }));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <div className="content-wrap narrow-content">
    <Link to="/dashboard" className="back-link"><ArrowLeft size={16} /> Dashboard</Link>
    <div className="page-heading compact"><div><span className="eyebrow">EXPERIMENTAL ASSESSMENT</span><h1>Health measurements</h1><p>Enter values in the units shown. These fields match the historic educational dataset.</p></div></div>
    <div className="warning-box"><AlertTriangle size={18} /><p><b>Not medical advice.</b> Input ranges are technical validation limits, not clinical thresholds. This model is based on a narrow historic research cohort; the pregnancy-count field may not apply to everyone. Do not submit guessed or inapplicable values, and do not use this prototype to make healthcare decisions.</p></div>
    {result ? <section className="result-card">
      <div className="result-head"><span className="result-icon"><Activity /></span><span><small>EXPERIMENTAL MODEL ESTIMATE</small><h2>{result.category === "elevated" ? "Higher model estimate" : "Lower model estimate"}</h2></span></div>
      <div className="probability-row"><div><span>Model-estimated probability</span><b>{(result.probability * 100).toFixed(1)}%</b></div><div className="meter"><span style={{ width: `${Math.min(100, result.probability * 100)}%` }} /></div></div>
      <p className="result-note">The model category uses a validation-selected threshold ({(result.threshold * 100).toFixed(0)}%). A lower estimate does not rule out diabetes, and a higher estimate does not confirm it.</p>
      {result.explanation?.length > 0 && <div className="explanation"><h3>One-feature perturbation comparison</h3><p>Each value compares the estimate after replacing one input with its training-set median. This is not an additive attribution or medical cause.</p>{result.explanation.map((item) => <div className="contribution" key={item.feature}><span>{item.feature.replaceAll("_", " ")}</span><span className="contribution-track"><i style={{ width: `${Math.min(100, Math.abs(item.contribution) * 100)}%` }} /></span><b>{item.contribution > 0 ? "+" : ""}{item.contribution.toFixed(3)}</b></div>)}</div>}
      <div className="disclaimer"><CheckCircle2 size={17} /><span>{result.disclaimer} Reference: {result.assessment_id}{result.stored ? " · Saved to history." : " · Not saved."}</span></div>
      <div className="result-actions"><button className="button button-secondary" onClick={() => setResult(null)}>New assessment</button>{result.stored && <Link className="button" to="/history">View saved record</Link>}</div>
    </section> : <form className="panel assessment-form" onSubmit={submit}>
      <div className="form-grid">{fields.map(([name, label, unit, description, min, max, step]) => <label key={name}>{label}<span className="unit">{unit}</span><input name={name} type="number" min={min} max={max} step={step} required /><small className="field-help">{description}</small></label>)}</div>
      <label className="check-label history-consent"><input name="store_history" type="checkbox" /> Save my measurements and result to my account history. Leave unchecked to process without saving.</label>
      <p className="privacy-inline">Zero values can be valid or missing depending on the dataset. The configured model pipeline applies its documented preprocessing.</p>
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="form-actions"><button type="reset" className="button button-secondary">Reset</button><button type="submit" className="button" disabled={busy}>{busy ? "Running model…" : "Submit for estimate"}</button></div>
    </form>}
  </div>;
}
