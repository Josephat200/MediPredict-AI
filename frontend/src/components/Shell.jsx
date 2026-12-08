import { Activity, ChevronDown, Menu, X } from "lucide-react";
import { useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";

export default function Shell({ children }) {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  async function signOut() {
    await logout();
    navigate("/");
  }
  return (
    <div className="app-shell">
      <header className="topbar">
        <Link to="/" className="brand"><span className="brand-mark"><Activity size={19} /></span><span>MediPredict <b>AI</b></span></Link>
        <button className="mobile-toggle" onClick={() => setOpen(!open)} aria-label="Toggle navigation">{open ? <X /> : <Menu />}</button>
        <nav className={open ? "nav-links nav-open" : "nav-links"}>
          {user ? <>
            <NavLink to="/dashboard">Overview</NavLink>
            <NavLink to="/assess">New assessment</NavLink>
            <NavLink to="/history">History</NavLink>
            {user.role === "admin" && <NavLink to="/admin">Admin</NavLink>}
            <button className="nav-user" onClick={signOut}><span>{user.full_name.split(" ")[0]}</span><ChevronDown size={15} /> <span className="sign-out-label">Sign out</span></button>
          </> : <>
            <a href="/#how-it-works">How it works</a>
            <a href="/#responsible-use">Responsible use</a>
            <Link to="/login" className="nav-login">Log in</Link>
            <Link to="/register" className="button button-small">Create account</Link>
          </>}
        </nav>
      </header>
      <main>{children}</main>
      <footer className="site-footer"><span>© {new Date().getFullYear()} MediPredict AI</span><span>Educational prototype · Not a medical device</span><Link to="/privacy">Privacy notice</Link></footer>
    </div>
  );
}
