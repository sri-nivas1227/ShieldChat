const SERVER = process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:4000";

// ── Session ───────────────────────────────────────────────────────────────────

export function getToken() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("sc_token");
}

export function getStoredUser() {
  if (typeof window === "undefined") return null;
  try { return JSON.parse(localStorage.getItem("sc_user") || "null"); }
  catch { return null; }
}

export function saveSession(token, user) {
  localStorage.setItem("sc_token", token);
  localStorage.setItem("sc_user", JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem("sc_token");
  localStorage.removeItem("sc_user");
}

// ── Fetch helpers ─────────────────────────────────────────────────────────────

async function apiPost(path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${SERVER}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

async function apiGet(path, token) {
  const res = await fetch(`${SERVER}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  return res.json();
}

// ── Auth ──────────────────────────────────────────────────────────────────────

export async function apiRegister(username, password, publicKey) {
  return apiPost("/api/auth/register", { username, password, publicKey });
}

export async function apiLogin(username, password, publicKey) {
  return apiPost("/api/auth/login", { username, password, publicKey });
}

// ── Message history ───────────────────────────────────────────────────────────

export async function fetchGlobalHistory(token) {
  const data = await apiGet("/api/messages/global", token);
  return data || [];
}

export async function fetchDMHistory(token, otherUserId) {
  const data = await apiGet(`/api/messages/dm/${otherUserId}`, token);
  return data || [];
}

// ── Public key lookup ─────────────────────────────────────────────────────────

// In-memory cache so we don't re-fetch on every message
const pubKeyCache = {};

export async function fetchPublicKey(token, userId) {
  if (pubKeyCache[userId]) return pubKeyCache[userId];
  const data = await apiGet(`/api/users/${userId}/pubkey`, token);
  if (!data?.publicKey) throw new Error(`No public key found for user ${userId}`);
  pubKeyCache[userId] = data.publicKey;
  return data.publicKey;
}

export function clearPubKeyCache() {
  Object.keys(pubKeyCache).forEach(k => delete pubKeyCache[k]);
}
