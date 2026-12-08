import { useEffect, useState } from "react";
import { Activity, ArrowLeft, Download, Search, Trash2 } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { api, downloadReport } from "../services/api.js";

export default function History() {
  const { id } = useParams();
  const [items, setItems] = useState([]);
  const [detail, setDetail] = useState(null);
  const [query, setQuery] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [error, setError] = useState("");
  async function load(search = "", from = "", to = "") {
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (from) params.set("start_date", from);
      if (to) params.set("end_date", to);
      const path = `/api/v1/assessments${params.size ? `?${params}` : ""}`;
      setItems(await api(path));
    } catch (e) { setError(e.message); }
  }
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (id) api(`/api/v1/assessments/${id}`).then(setDetail).catch((e) => setError(e.message));
  }, [id]);
  async function remove(itemId) {
    if (!window.confirm("Delete this saved assessment permanently?")) return;
    try { await api(`/api/v1/assessments/${itemId}`, { method: "DELETE" }); setItems((current) => current.filter((entry) => entry.id !== itemId)); setDetail(null); }
    catch (e) { setError(e.message); }
  }
  async function report(itemId) {
    try { await downloadReport(itemId); } catch (e) { setError(e.message); }
  }
  return <div className="content-wrap">
    {detail ? <>
      <Link to="/history" className="back-link"><ArrowLeft size={16} /> Assessment history</Link>
      <section className="panel detail-panel"><span className="eyebrow">SAVED ASSESSMENT</span><h1>Assessment details</h1><p className="detail-reference">{detail.id}</p><div className="detail-summary"><div><span>Date</span><b>{new Date(detail.created_at).toLocaleString()}</b></div><div><span>Model estimate</span><b>{detail.category} · {(detail.probability * 100).toFixed(1)}%</b></div><div><span>Threshold</span><b>{(detail.threshold * 100).toFixed(1)}%</b></div><div><span>Model version</span><b>{detail.model_version}</b></div></div><h2>Submitted measurements</h2><div className="measurement-list">{Object.entries(detail.inputs).map(([name, value]) => <div key={name}><span>{name.replaceAll("_", " ")}</span><b>{value}</b></div>)}</div><div className="warning-box"><Activity size={18} /><p>This historic experimental estimate is not a medical diagnosis. Discuss health concerns with a qualified professional.</p></div><div className="form-actions"><button className="button button-secondary" onClick={() => report(detail.id)}><Download size={16} /> Download PDF</button><button className="button button-danger" onClick={() => remove(detail.id)}><Trash2 size={16} /> Delete record</button></div></section>
    </> : <>
      <div className="page-heading"><div><span className="eyebrow">YOUR PRIVATE RECORDS</span><h1>Assessment history</h1><p>Only records you explicitly chose to save are listed here.</p></div></div>
      {error && <div className="error-box">{error}</div>}
      <form className="history-filters" onSubmit={(event) => { event.preventDefault(); load(query, startDate, endDate); }}><label><Search size={16} /><input placeholder="Assessment reference" value={query} onChange={(event) => setQuery(event.target.value)} /></label><label>From<input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label><label>To<input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label><button className="button button-small">Filter</button></form>
      <section className="panel history-panel">{items.length ? items.map((item) => <div className="assessment-row history-row" key={item.id}><Link to={`/history/${item.id}`} className="record-icon"><Activity size={17} /></Link><Link to={`/history/${item.id}`} className="record-main"><b>{item.category === "elevated" ? "Higher model estimate" : "Lower model estimate"}</b><small>{new Date(item.created_at).toLocaleString()} · Ref {item.id.slice(0, 8)}</small></Link><strong>{(item.probability * 100).toFixed(1)}%</strong><button className="icon-button" aria-label="Download PDF" onClick={() => report(item.id)}><Download size={17} /></button><button className="icon-button danger-icon" aria-label="Delete assessment" onClick={() => remove(item.id)}><Trash2 size={17} /></button></div>) : <div className="empty-state"><p>No saved assessments found.</p><Link to="/assess" className="text-link">Start a new assessment</Link></div>}</section>
    </>}
  </div>;
}
