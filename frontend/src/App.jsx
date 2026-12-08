import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import Shell from "./components/Shell.jsx";
import ProtectedRoute from "./components/ProtectedRoute.jsx";

const Home = lazy(() => import("./pages/Home.jsx"));
const Auth = lazy(() => import("./pages/Auth.jsx"));
const Dashboard = lazy(() => import("./pages/Dashboard.jsx"));
const Assessment = lazy(() => import("./pages/Assessment.jsx"));
const History = lazy(() => import("./pages/History.jsx"));
const Admin = lazy(() => import("./pages/Admin.jsx"));
const Privacy = lazy(() => import("./pages/Privacy.jsx"));

export default function App() {
  return <Shell><Suspense fallback={<div className="page-loading">Loading page…</div>}><Routes>
    <Route path="/" element={<Home />} />
    <Route path="/login" element={<Auth mode="login" />} />
    <Route path="/register" element={<Auth mode="register" />} />
    <Route path="/privacy" element={<Privacy />} />
    <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
    <Route path="/assess" element={<ProtectedRoute><Assessment /></ProtectedRoute>} />
    <Route path="/history" element={<ProtectedRoute><History /></ProtectedRoute>} />
    <Route path="/history/:id" element={<ProtectedRoute><History /></ProtectedRoute>} />
    <Route path="/admin" element={<ProtectedRoute admin><Admin /></ProtectedRoute>} />
    <Route path="*" element={<Home />} />
  </Routes></Suspense></Shell>;
}
