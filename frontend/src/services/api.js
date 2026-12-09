const configuredApiBase = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, "");

if (import.meta.env.PROD && (!configuredApiBase || !configuredApiBase.startsWith("https://"))) {
  throw new Error("Set VITE_API_BASE_URL to the HTTPS backend URL before building for production.");
}

const API_BASE = configuredApiBase || (import.meta.env.DEV ? "http://localhost:8000" : "");

export async function api(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  if (response.status === 204) return null;
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : await response.blob();
  if (!response.ok) {
    const message = payload?.detail || "The request could not be completed.";
    throw new Error(Array.isArray(message) ? message.map((entry) => entry.msg).join(", ") : message);
  }
  return payload;
}

export function downloadReport(id) {
  return fetch(`${API_BASE}/api/v1/reports/${id}/pdf`, { credentials: "include" }).then(async (response) => {
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.detail || "Could not download report.");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `medipredict-${id}.pdf`;
    anchor.click();
    URL.revokeObjectURL(url);
  });
}

export const apiBase = API_BASE;
