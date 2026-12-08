import { useEffect, useState } from "react";
import { ArrowRight, Activity, ShieldCheck, Database, HeartPulse, CircleHelp, ChartNoAxesCombined } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../services/api.js";

export default function Home() {
  const [model, setModel] = useState(null);
  const [modelError, setModelError] = useState("");

  useEffect(() => {
    let active = true;
    api("/api/v1/model-info")
      .then((status) => {
        if (active) setModel(status);
      })
      .catch((error) => {
        if (active) setModelError(error.message);
      });
    return () => { active = false; };
  }, []);

  const modelReady = model?.available === true;
  return <div className="landing">
    <section className="hero">
      <div className="hero-copy">
        <div className="eyebrow"><span className="eyebrow-dot" /> EDUCATIONAL HEALTH TECHNOLOGY</div>
        <h1>A clearer view of your health data.</h1>
        <p className="hero-lede">Explore how health measurements can be used in an experimental machine-learning estimate of type 2 diabetes risk.</p>
        <div className="hero-actions"><Link to="/register" className="button">Get started <ArrowRight size={17} /></Link><a className="text-link" href="#how-it-works">Learn how it works</a></div>
        <div className="hero-note"><ShieldCheck size={17} /> Your measurements are only saved if you choose assessment history.</div>
      </div>
      <div className="hero-visual">
        <div className="visual-top"><span><span className="status-dot" /> MODEL STATUS</span><b>{modelReady ? `Model ready · ${model.version}` : model ? "Dataset setup required" : modelError ? "Status unavailable" : "Checking model status…"}</b></div>
        <div className="visual-icon"><Activity size={26} /></div>
        <h3>{modelReady ? "Experimental model loaded" : "Evidence before estimates"}</h3>
        <p>{model?.message || modelError || "Checking whether an evaluated model is available."}</p>
        <div className="visual-rule"></div>
        <div className="visual-foot"><span>Privacy by choice</span><span>Research prototype</span></div>
      </div>
    </section>
    <section className="trust-strip"><span>BUILT AROUND RESPONSIBLE USE</span><div><ShieldCheck size={18} /> No fabricated predictions</div><div><Database size={18} /> Transparent model setup</div><div><HeartPulse size={18} /> Not a diagnostic tool</div></section>
    <section className="section-block" id="how-it-works">
      <div className="section-heading"><span className="eyebrow">HOW IT WORKS</span><h2>Measurements in.<br />An experimental estimate out.</h2><p>The workflow is designed to be understandable at every step—not to replace clinical care.</p></div>
      <div className="steps-grid">{[
        ["01", "Enter measurements", "Provide the health measurements required by the configured research dataset. Units and input bounds are shown."],
        ["02", "Model processes data", "A trained, saved pipeline handles preprocessing and inference. It never trains on your submitted assessment."],
        ["03", "Review limitations", "See the model output with context. A low estimate does not rule out diabetes; a high estimate is not a diagnosis."],
      ].map(([n, title, body]) => <article className="step-card" key={n}><span className="step-number">{n}</span><h3>{title}</h3><p>{body}</p></article>)}</div>
    </section>
    <section className="responsible-section" id="responsible-use">
      <div><span className="eyebrow">RESPONSIBLE USE</span><h2>Research support.<br />Never a diagnosis.</h2></div>
      <div className="responsible-copy"><p>MediPredict AI is an educational research prototype. It is not clinically validated and cannot diagnose, rule out, or treat diabetes. Model performance on historic data may not generalize to you or to Kenyan populations.</p><p>If you have concerns about diabetes or your health, speak with a qualified healthcare professional and follow appropriate testing advice.</p><Link to="/privacy" className="text-link">Read the privacy notice <ArrowRight size={16} /></Link></div>
    </section>
    <section className="faq-strip"><CircleHelp size={22} /><div><b>Is my health information saved?</b><p>No, not by default. You may explicitly choose to save an assessment to your private history before submitting.</p></div><ChartNoAxesCombined size={22} /><div><b>Can I use the estimate for medical decisions?</b><p>No. It is experimental and should not guide diagnosis or treatment.</p></div></section>
  </div>;
}
