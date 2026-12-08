import { useEffect, useState } from "react";
import { Activity, Users, ClipboardList, ShieldCheck } from "lucide-react";
import { api } from "../services/api.js";
import { useAuth } from "../context/AuthContext.jsx";

export default function Admin() {
  const { user: currentUser } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [users, setUsers] = useState([]);
  const [versions, setVersions] = useState([]);
  const [activity, setActivity] = useState([]);
  const [error, setError] = useState("");
  async function load() {
    try {
      const [stats, accounts, modelData, audit] = await Promise.all([
        api("/api/v1/admin/dashboard"),
        api("/api/v1/admin/users"),
        api("/api/v1/admin/model-versions"),
        api("/api/v1/admin/activity"),
      ]);
      setDashboard(stats);
      setUsers(accounts);
      setVersions(modelData.versions);
      setActivity(audit);
    } catch (e) { setError(e.message); }
  }
  useEffect(() => { load(); }, []);
  async function updateUserStatus(item) {
    if (item.is_active && !window.confirm(`Disable account for ${item.email}? They will be signed out on their next request.`)) return;
    try {
      await api(`/api/v1/admin/users/${item.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: !item.is_active }),
      });
      await load();
    } catch (e) { setError(e.message); }
  }
  async function updateModelStatus(version, active) {
    if (!active && !window.confirm("Disable this model version? New prediction requests will be blocked.")) return;
    try {
      await api(`/api/v1/admin/model-versions/${encodeURIComponent(version)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ active }),
      });
      await load();
    } catch (e) { setError(e.message); }
  }
  if (error) return <div className="content-wrap"><div className="error-box">{error}</div></div>;
  if (!dashboard) return <div className="page-loading">Loading administration…</div>;
  return <div className="content-wrap dashboard"><div className="page-heading"><div><span className="eyebrow">RESTRICTED ACCESS</span><h1>System administration</h1><p>Account metadata and model status. Health assessment values are not exposed here.</p></div></div>
    <div className="stat-grid"><div className="stat-card"><Users /><span>Accounts</span><b>{dashboard.user_count}</b></div><div className="stat-card"><ClipboardList /><span>Stored assessments</span><b>{dashboard.assessment_count}</b></div><div className="stat-card"><Activity /><span>API health</span><b>{dashboard.health}</b></div></div>
    <div className="model-banner"><div className="banner-icon"><ShieldCheck /></div><div><b>Model: {dashboard.model.available ? dashboard.model.version : "Not trained"}</b><p>{dashboard.model.message}</p>{dashboard.model.metrics && <pre className="metrics-output">{JSON.stringify(dashboard.model.metrics, null, 2)}</pre>}</div></div>
    <section className="panel"><div className="panel-heading"><div><h2>Account metadata</h2><p>Maximum 100 most recent accounts; no submitted health values.</p></div></div><div className="admin-table"><div className="admin-table-head"><span>Name</span><span>Email</span><span>Role</span><span>Status</span><span>Joined</span><span>Action</span></div>{users.map((item) => <div className="admin-table-row" key={item.id}><span>{item.full_name}</span><span>{item.email}</span><span>{item.role}</span><span>{item.is_active ? "Active" : "Disabled"}</span><span>{new Date(item.created_at).toLocaleDateString()}</span><span><button className="table-action" disabled={item.id === currentUser.id} onClick={() => updateUserStatus(item)}>{item.is_active ? "Disable" : "Enable"}</button></span></div>)}</div></section>
    <section className="panel model-version-panel"><div className="panel-heading"><div><h2>Model versions</h2><p>Disabling the installed version blocks new estimates.</p></div></div>{versions.length ? versions.map((item) => <div className="version-row" key={item.version}><div><b>{item.version}</b><small>{item.selected_model} · {item.active ? "Active" : "Disabled"}</small></div><button className={`table-action ${item.active ? "table-action-danger" : ""}`} onClick={() => updateModelStatus(item.version, !item.active)}>{item.active ? "Disable model" : "Enable model"}</button></div>) : <div className="empty-state"><p>No model versions have been installed.</p></div>}</section>
    <section className="panel activity-panel"><div className="panel-heading"><div><h2>Recent system activity</h2><p>Action metadata only; no passwords or health measurements are logged.</p></div></div>{activity.length ? activity.map((entry, index) => <div className="activity-row" key={`${entry.action}-${entry.created_at}-${index}`}><span>{entry.action.replaceAll("_", " ")}</span><small>{new Date(entry.created_at).toLocaleString()}</small></div>) : <div className="empty-state"><p>No activity recorded.</p></div>}</section>
  </div>;
}
