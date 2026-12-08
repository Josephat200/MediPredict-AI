import { useState } from "react";
import { ArrowLeft, LockKeyhole } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../services/api.js";
import { useAuth } from "../context/AuthContext.jsx";

export default function Auth({ mode }) {
  const register = mode === "register";
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    if (register && payload.password !== payload.confirm_password) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await api(register ? "/api/v1/auth/register" : "/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify(register ? {
          full_name: payload.full_name,
          email: payload.email,
          password: payload.password,
          accept_privacy: payload.accept_privacy === "on",
        } : { email: payload.email, password: payload.password }),
      });
      await refresh();
      navigate("/dashboard");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="auth-page"><div className="auth-card">
    <Link to="/" className="back-link"><ArrowLeft size={16} /> Back to home</Link>
    <div className="auth-icon"><LockKeyhole size={21} /></div>
    <h1>{register ? "Create your account" : "Welcome back"}</h1>
    <p>{register ? "Your private space for responsible exploration." : "Sign in to your MediPredict workspace."}</p>
    <form onSubmit={submit} className="form-stack">
      {register && <label>Full name<input name="full_name" autoComplete="name" required minLength="2" maxLength="120" /></label>}
      <label>Email address<input name="email" type="email" autoComplete="email" required /></label>
      <label>Password<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} required minLength={register ? 12 : 1} maxLength="128" />{register && <small>Use at least 12 characters.</small>}</label>
      {register && <>
        <label>Confirm password<input name="confirm_password" type="password" autoComplete="new-password" required /></label>
        <label className="check-label"><input name="accept_privacy" type="checkbox" required /> I have read the <Link to="/privacy">privacy notice</Link> and understand this is not a medical diagnosis.</label>
      </>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <button className="button button-wide" disabled={busy}>{busy ? "Please wait…" : register ? "Create account" : "Sign in"}</button>
    </form>
    <div className="auth-switch">{register ? "Already registered?" : "New to MediPredict?"} <Link to={register ? "/login" : "/register"}>{register ? "Sign in" : "Create account"}</Link></div>
  </div></div>;
}
