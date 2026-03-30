const SERVER = process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:4000";

export function getToken() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("sc_token");
}

export function getStoredUser() {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("sc_user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveSession(token, user) {
  localStorage.setItem("sc_token", token);
  localStorage.setItem("sc_user", JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem("sc_token");
  localStorage.removeItem("sc_user");
}

async function apiPost(path, body) {
  const res = await fetch(`${SERVER}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

export async function apiRegister(username, password) {
  return apiPost("/api/auth/register", { username, password });
}

export async function apiLogin(username, password) {
  return apiPost("/api/auth/login", { username, password });
}

export async function fetchGlobalHistory(token) {
  const res = await fetch(`${SERVER}/api/messages/global`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  return res.json();
}

export async function fetchDMHistory(token, otherUserId) {
  const res = await fetch(`${SERVER}/api/messages/dm/${otherUserId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  return res.json();
}
