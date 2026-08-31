// Base URL for the LogTriage API (see ../api/server.js). Override with a
// VITE_API_BASE_URL env var (e.g. in a .env file at frontend/) if the API
// isn't running on the default localhost:4000.
const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:4000";

async function getJSON(path) {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `${path} failed with status ${res.status}`);
  }
  return res.json();
}

export function fetchByEndpoint() {
  return getJSON("/api/errors/by-endpoint");
}
export function fetchByHour() {
  return getJSON("/api/errors/by-hour");
}
export function fetchLatencyCorrelation() {
  return getJSON("/api/errors/latency-correlation");
}
export function fetchRepeatOffenders() {
  return getJSON("/api/errors/repeat-offenders");
}
export function fetchSpikes() {
  return getJSON("/api/errors/spikes");
}