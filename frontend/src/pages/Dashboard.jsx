import { useEffect, useState } from "react";
import { Activity, ArrowRight, ClipboardList, Clock3, ShieldAlert, Trash2 } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../services/api.js";
import { useAuth } from "../context/AuthContext.jsx";

export default function Dashboard() {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  useEffect(() => { api("/api/v1/dashboard").then(setData).catch((e) => setError(e.message)); }, []);

  async function deleteAccount() {
    if (!window.confirm("Permanently delete your account and all saved assessments? This cannot be undone.")) return;
    try {
      await api("/api/v1/auth/me", { method: "DELETE" });
      await refresh();
      navigate("/");
    } catch (e) { setNotice(e.message); }
  }
  async function changePassword(event) {
    event.preventDefault();
    setPasswordMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const currentPassword = form.get("current_password");
    const newPassword = form.get("new_password");
    if (newPassword !== form.get("confirm_password")) {
      setPasswordMessage("New passwords do not match.");
      return;
    }
    try {
      await api("/api/v1/auth/password", {
        method: "PATCH",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      setPasswordMessage("Password updated.");
      formElement.reset();
    } catch (e) { setPasswordMessage(e.message); }
  }
  if (error) return <div className="content-wrap"><div className="error-box">{error}</div></div>;
  if (!data) return <div className="page-loading">Loading your dashboard…</div>;
  return <div className="content-wrap dashboard">
    <div className="page-heading"><div><span className="eyebrow">PERSONAL WORKSPACE</span><h1>Good to see you, {user.full_name.split(" ")[0]}.</h1><p>Your assessments and model availability at a glance.</p></div><Link to="/assess" className="button">New assessment <ArrowRight size={16} /></Link></div>
    <div className={`model-banner ${data.model.available ? "model-ready" : ""}`}><div className="banner-icon"><Activity size={20} /></div><div><b>{data.model.available ? `Model ready · ${data.model.version}` : "Predictions are not enabled yet"}</b><p>{data.model.message}</p></div><span className="banner-tag">{data.model.available ? "READY" : "SETUP REQUIRED"}</span></div>
    {notice && <div className="error-box">{notice}</div>}
    <div className="stat-grid"><div className="stat-card"><ClipboardList /><span>Saved assessments</span><b>{data.assessment_count}</b></div><div className="stat-card"><Clock3 /><span>Recent activity</span><b>{data.recent_assessments.length ? "Available" : "None yet"}</b></div><div className="stat-card"><ShieldAlert /><span>Prototype status</span><b>Research only</b></div></div>
    <section className="panel"><div className="panel-heading"><div><h2>Recent saved assessments</h2><p>Only assessments you chose to save appear here.</p></div><Link to="/history" className="text-link">View history <ArrowRight size={15} /></Link></div>
      {data.recent_assessments.length > 1 && <div className="chart-wrap" aria-label="Personal saved assessment probability trend"><ResponsiveContainer width="100%" height={190}><LineChart data={[...data.recent_assessments].reverse().map((item) => ({ date: new Date(item.created_at).toLocaleDateString(), estimate: Number((item.probability * 100).toFixed(1)) }))} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}><CartesianGrid stroke="#e9efec" strokeDasharray="3 3" /><XAxis dataKey="date" tick={{ fontSize: 10, fill: "#829088" }} /><YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: "#829088" }} /><Tooltip formatter={(value) => [`${value}%`, "Model estimate"]} /><Line type="monotone" dataKey="estimate" stroke="#37846b" strokeWidth={2} dot={{ r: 3 }} /></LineChart></ResponsiveContainer><small>Model-estimated probability over saved assessments (not a health trend or diagnosis).</small></div>}
      {data.recent_assessments.length ? <div className="assessment-list">{data.recent_assessments.map((item) => <Link className="assessment-row" to={`/history/${item.id}`} key={item.id}><span className="record-icon"><Activity size={17} /></span><span className="record-main"><b>Estimate · {item.category}</b><small>{new Date(item.created_at).toLocaleString()}</small></span><strong>{(item.probability * 100).toFixed(1)}%</strong><ArrowRight size={16} /></Link>)}</div> : <div className="empty-state"><p>No saved assessments. Saving is always optional.</p><Link to="/assess" className="text-link">Start an assessment <ArrowRight size={15} /></Link></div>}
    </section>
    <details className="settings-panel"><summary>Account & privacy settings</summary><div className="settings-body"><p>Signed in as <b>{user.email}</b>. Your password is stored as a secure hash.</p><form className="password-form" onSubmit={changePassword}><label>Current password<input name="current_password" type="password" autoComplete="current-password" required /></label><label>New password<input name="new_password" type="password" autoComplete="new-password" minLength="12" required /></label><label>Confirm new password<input name="confirm_password" type="password" autoComplete="new-password" minLength="12" required /></label><button className="button button-secondary">Change password</button>{passwordMessage && <span className="settings-message" role="status">{passwordMessage}</span>}</form><p>Delete your account to remove its saved assessments from this application.</p><button className="button button-danger" onClick={deleteAccount}><Trash2 size={16} /> Delete account and data</button></div></details>
  </div>;
}
