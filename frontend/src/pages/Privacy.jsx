import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

export default function Privacy() {
  return <div className="content-wrap narrow-content privacy-page"><Link to="/" className="back-link"><ArrowLeft size={16} /> Home</Link><span className="eyebrow">DATA & RESPONSIBLE USE</span><h1>Privacy notice</h1><p className="lead">MediPredict AI is an educational research prototype. Do not enter information you do not want processed by this application.</p>
    <section><h2>What is collected</h2><p>Account registration collects your name, email address, and a one-way password hash. Assessment measurements are sent to the backend only when you request an estimate. They are stored only if you explicitly select “Save my measurements and result to my account history.”</p></section>
    <section><h2>Purpose and access</h2><p>Account information is used to authenticate you. Saved assessment data is used to provide history and PDF export. Database access is restricted by account ownership. Administrator views expose account metadata and aggregate counts, not raw measurement values.</p></section>
    <section><h2>Retention and deletion</h2><p>Saved information remains until you delete individual assessments or delete your account. Account deletion removes associated assessment records. This prototype does not configure a separate retention schedule or encrypted backup system.</p></section>
    <section><h2>Security and sensitive information</h2><p>Use only synthetic or appropriately de-identified data during development and testing. Before processing real personal health information, obtain legal, security, and ethics review, including review of applicable Kenyan data-protection and health-data requirements. This project makes no compliance claim.</p></section>
    <section><h2>Model limitations</h2><p>The historical dataset is not representative of the Kenyan population or all demographic groups. Predictions are experimental, unvalidated, and not a diagnosis or treatment recommendation. Consult a qualified healthcare professional about health decisions.</p></section>
  </div>;
}
