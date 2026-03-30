"use client";

import { useState, useEffect, useRef } from "react";
import { getSocket, connectSocket, disconnectSocket } from "@/lib/socket";
import {
  getToken, getStoredUser, saveSession, clearSession,
  apiRegister, apiLogin, fetchGlobalHistory, fetchDMHistory, fetchPublicKey, clearPubKeyCache,
} from "@/lib/api";
import {
  generateKeyPair, saveKeyPair, loadPrivateKeyJwk, loadPublicKeyJwk,
  clearKeyPair, encryptMessage, decryptMessage,
} from "@/lib/crypto";

// ─── helpers ──────────────────────────────────────────────────────────────────
function ts(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
function dmKey(a, b) { return [a, b].sort().join("__"); }

// ─── Auth Screen ──────────────────────────────────────────────────────────────
function AuthScreen({ onAuth }) {
  const [mode, setMode]       = useState("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError]     = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus]   = useState(""); // shows "Generating keys…"

  async function handleSubmit(e) {
    e.preventDefault();
    setError(""); setStatus("");
    if (!username.trim() || !password) { setError("All fields required."); return; }
    setLoading(true);

    try {
      let publicKeyJwk;

      if (mode === "register") {
        // Generate RSA key pair client-side before hitting the server
        setStatus("Generating encryption keys…");
        const { publicKeyJwk: pub, privateKeyJwk: priv } = await generateKeyPair();
        saveKeyPair(pub, priv);
        publicKeyJwk = JSON.stringify(pub);
        setStatus("Creating account…");
        const { token, user } = await apiRegister(username.trim(), password, publicKeyJwk);
        saveSession(token, user);
        onAuth(token, user);
      } else {
        // On login, check if we have a local key pair; if not, regenerate and re-upload
        setStatus("Signing in…");
        let pubJwk = loadPublicKeyJwk();
        let pubKeyStr = pubJwk ? JSON.stringify(pubJwk) : null;

        if (!pubJwk) {
          setStatus("Regenerating encryption keys…");
          const { publicKeyJwk: pub, privateKeyJwk: priv } = await generateKeyPair();
          saveKeyPair(pub, priv);
          pubKeyStr = JSON.stringify(pub);
        }

        const { token, user } = await apiLogin(username.trim(), password, pubKeyStr);
        saveSession(token, user);
        onAuth(token, user);
      }
    } catch (err) {
      setError(err.message);
      setLoading(false);
      setStatus("");
    }
  }

  return (
    <div style={S.authWrap}>
      <div style={S.authBox}>
        <h1 style={S.authTitle}>🔒 ShieldChat</h1>
        <p style={S.authSub}>End-to-end encrypted messaging</p>

        <div style={S.tabRow}>
          <button style={{ ...S.tab, ...(mode === "login"    ? S.tabActive : {}) }} onClick={() => { setMode("login");    setError(""); setStatus(""); }}>Login</button>
          <button style={{ ...S.tab, ...(mode === "register" ? S.tabActive : {}) }} onClick={() => { setMode("register"); setError(""); setStatus(""); }}>Register</button>
        </div>

        <form onSubmit={handleSubmit} style={S.authForm}>
          <label style={S.label}>Username</label>
          <input value={username} onChange={e => setUsername(e.target.value)} placeholder="your_username" maxLength={30} style={S.input} disabled={loading} autoFocus />
          <label style={S.label}>Password</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" style={S.input} disabled={loading} />
          {status && <p style={S.statusText}>⏳ {status}</p>}
          {error  && <p style={S.errorText}>{error}</p>}
          <button type="submit" disabled={loading} style={S.authBtn}>
            {loading ? "…" : mode === "register" ? "Create Account" : "Sign In"}
          </button>
        </form>

        {mode === "register" && (
          <p style={S.cryptoNote}>
            🔐 An RSA-2048 key pair will be generated in your browser. Your private key never leaves this device.
          </p>
        )}
      </div>
    </div>
  );
}

// ─── Bubble ───────────────────────────────────────────────────────────────────
function Bubble({ msg, isMe }) {
  const isEncrypted = msg.decryptError || msg.text === null;
  const bubbleStyle = {
    ...S.bubble,
    ...(isMe ? S.bubbleMe : S.bubbleThem),
    ...(isEncrypted && msg.decryptError ? S.bubbleError : {}),
  };

  return (
    <div style={{ ...S.bubbleRow, justifyContent: isMe ? "flex-end" : "flex-start" }}>
      <div style={bubbleStyle}>
        {!isMe && <span style={S.bubbleSender}>{msg.senderName}</span>}
        <span style={S.bubbleText}>
          {msg.decryptError
            ? <span style={{ opacity: 0.7, fontStyle: "italic" }}>🔒 {msg.decryptError}</span>
            : msg.text}
        </span>
        <span style={S.bubbleTime}>{ts(msg.timestamp)}</span>
      </div>
    </div>
  );
}

// ─── Chat Panel ───────────────────────────────────────────────────────────────
function ChatPanel({ title, messages, myId, onSend, typing, loadingHistory, isEncrypted }) {
  const [text, setText] = useState("");
  const bottomRef = useRef(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, typing]);

  function handleSend(e) {
    e.preventDefault();
    if (!text.trim()) return;
    onSend(text.trim());
    setText("");
  }

  return (
    <div style={S.chatPanel}>
      <div style={S.chatHeader}>
        {title}
        {isEncrypted && <span style={S.encBadge}>🔒 E2E Encrypted</span>}
      </div>
      <div style={S.messageList}>
        {loadingHistory && <p style={S.hint}>Loading history…</p>}
        {!loadingHistory && messages.length === 0 && <p style={S.hint}>No messages yet. Say hello!</p>}
        {messages.map((m) => <Bubble key={m.id} msg={m} isMe={m.senderId === myId} />)}
        {typing && <p style={S.typingHint}>{typing} is typing…</p>}
        <div ref={bottomRef} />
      </div>
      <form onSubmit={handleSend} style={S.inputRow}>
        <input
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) handleSend(e); }}
          placeholder={isEncrypted ? "Type a message (end-to-end encrypted)…" : "Type a message…"}
          style={S.chatInput}
          autoFocus
        />
        <button type="submit" style={S.sendBtn}>Send</button>
      </form>
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
export default function Home() {
  const [token, setToken]               = useState(null);
  const [me, setMe]                     = useState(null);
  const [users, setUsers]               = useState([]);
  const [activeChat, setActiveChat]     = useState("global");
  const [globalMessages, setGlobalMessages] = useState([]);
  const [dmMessages, setDmMessages]     = useState({});
  const [typingGlobal, setTypingGlobal] = useState({});
  const [typingPrivate, setTypingPrivate] = useState({});
  const [notifications, setNotifications] = useState({});
  const [systemLog, setSystemLog]       = useState([]);
  const [historyLoaded, setHistoryLoaded] = useState({});
  const [loadingHistory, setLoadingHistory] = useState(false);
  const activeChatRef = useRef("global");
  const meRef = useRef(null); // stable ref for use inside socket callbacks

  // Restore session on mount
  useEffect(() => {
    const t = getToken();
    const u = getStoredUser();
    if (t && u) { setToken(t); setMe(u); meRef.current = u; }
  }, []);

  // ── Socket setup ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!token || !me) return;
    meRef.current = me;

    const socket = connectSocket(token);

    socket.on("connect_error", (err) => {
      if (err.message === "AUTH_REQUIRED" || err.message === "AUTH_INVALID") handleLogout();
    });

    socket.on("online_users", (list) => {
      setUsers(list.filter(u => u.id !== me.id));
    });

    socket.on("user_joined", ({ user, users: list }) => {
      setUsers(list.filter(u => u.id !== me.id));
      setSystemLog(p => [...p, `${user.username} joined`]);
    });

    socket.on("user_left", ({ userId, username, users: list }) => {
      setUsers(list.filter(u => u.id !== me.id));
      setSystemLog(p => [...p, `${username} left`]);
      setTypingGlobal(p => { const n = { ...p }; delete n[userId]; return n; });
      setTypingPrivate(p => { const n = { ...p }; Object.keys(n).forEach(k => { if (k.includes(userId)) delete n[k]; }); return n; });
    });

    socket.on("global_message", (msg) => {
      setGlobalMessages(p => [...p, msg]);
      if (activeChatRef.current !== "global")
        setNotifications(n => ({ ...n, global: (n.global || 0) + 1 }));
    });

    socket.on("private_message", async (msg) => {
      const currentMe = meRef.current;
      const decrypted = await tryDecrypt(msg, currentMe.id);
      const key = dmKey(msg.senderId, msg.recipientId);
      setDmMessages(p => ({ ...p, [key]: [...(p[key] || []), decrypted] }));
      const otherId = msg.senderId === currentMe.id ? msg.recipientId : msg.senderId;
      if (activeChatRef.current !== otherId)
        setNotifications(n => ({ ...n, [otherId]: (n[otherId] || 0) + 1 }));
      setTypingPrivate(p => { const n = { ...p }; delete n[key]; return n; });
    });

    socket.on("typing_global", ({ userId, username, isTyping }) => {
      setTypingGlobal(p => { const n = { ...p }; if (isTyping) n[userId] = username; else delete n[userId]; return n; });
    });

    socket.on("typing_private", ({ userId, username, isTyping }) => {
      const key = dmKey(userId, meRef.current?.id);
      setTypingPrivate(p => { const n = { ...p }; if (isTyping) n[key] = username; else delete n[key]; return n; });
    });

    socket.on("force_logout", () => handleLogout());

    // Load global history immediately
    loadGlobalHistory(token);

    return () => {
      ["connect_error","online_users","user_joined","user_left","global_message",
       "private_message","typing_global","typing_private","force_logout"].forEach(e => socket.off(e));
      disconnectSocket();
    };
  }, [token, me?.id]);

  // ── Decrypt helper ──────────────────────────────────────────────────────────
  async function tryDecrypt(msg, myId) {
    try {
      const privKeyJwk = loadPrivateKeyJwk();
      if (!privKeyJwk) return { ...msg, text: null, decryptError: "Encrypted (private key not found — re-login)" };
      const isSender = msg.senderId === myId;
      const plaintext = await decryptMessage(msg, privKeyJwk, isSender);
      return { ...msg, text: plaintext };
    } catch (e) {
      console.warn("Decryption failed:", e);
      return { ...msg, text: null, decryptError: "Decryption failed (message may be corrupted)" };
    }
  }

  // ── History loaders ─────────────────────────────────────────────────────────
  async function loadGlobalHistory(tok) {
    if (historyLoaded["global"]) return;
    setLoadingHistory(true);
    const msgs = await fetchGlobalHistory(tok);
    setGlobalMessages(msgs);
    setHistoryLoaded(p => ({ ...p, global: true }));
    setLoadingHistory(false);
  }

  async function loadDMHistory(otherUserId) {
    const key = dmKey(me.id, otherUserId);
    if (historyLoaded[key]) return;
    setLoadingHistory(true);
    const msgs = await fetchDMHistory(token, otherUserId);

    // Decrypt each historical message client-side
    const decrypted = await Promise.all(msgs.map(m => tryDecrypt(m, me.id)));
    setDmMessages(p => ({ ...p, [key]: decrypted }));
    setHistoryLoaded(p => ({ ...p, [key]: true }));
    setLoadingHistory(false);
  }

  // ── Auth handlers ───────────────────────────────────────────────────────────
  function handleAuth(tok, user) { setToken(tok); setMe(user); meRef.current = user; }

  function handleLogout() {
    clearSession();
    clearKeyPair();
    clearPubKeyCache();
    disconnectSocket();
    setToken(null); setMe(null); setUsers([]);
    setGlobalMessages([]); setDmMessages({});
    setActiveChat("global"); setNotifications({});
    setSystemLog([]); setHistoryLoaded({});
    activeChatRef.current = "global";
  }

  // ── Chat navigation ─────────────────────────────────────────────────────────
  function openChat(id) {
    activeChatRef.current = id;
    setActiveChat(id);
    setNotifications(n => { const m = { ...n }; delete m[id]; return m; });
    if (id !== "global") loadDMHistory(id);
  }

  // ── Send handlers ───────────────────────────────────────────────────────────
  function sendGlobal(text) {
    getSocket().emit("global_message", text);
  }

  async function sendDM(toUserId, text) {
    try {
      const recipientPubKeyStr = await fetchPublicKey(token, toUserId);
      const senderPubKeyJwk    = loadPublicKeyJwk();
      if (!senderPubKeyJwk) throw new Error("Your encryption key is missing. Please re-login.");

      const payload = await encryptMessage(text, recipientPubKeyStr, senderPubKeyJwk);
      getSocket().emit("private_message", { toUserId, ...payload });
    } catch (err) {
      console.error("Encryption failed:", err);
      alert(`Could not send message: ${err.message}`);
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  if (!token || !me) return <AuthScreen onAuth={handleAuth} />;

  const activeChatMessages = activeChat === "global"
    ? globalMessages
    : dmMessages[dmKey(me.id, activeChat)] || [];

  const activeUser = users.find(u => u.id === activeChat);
  const activeChatTitle = activeChat === "global" ? "🌐 General" : `💬 ${activeUser?.username || "DM"}`;
  const isEncryptedChat = activeChat !== "global";

  const globalTypingStr = Object.values(typingGlobal).join(", ");
  const dmTypingStr = activeChat !== "global" ? (typingPrivate[dmKey(me.id, activeChat)] || "") : "";
  const activeTyping = activeChat === "global" ? globalTypingStr : dmTypingStr;

  return (
    <div style={S.appWrap}>
      {/* Sidebar */}
      <div style={S.sidebar}>
        <div style={S.sidebarTop}>
          <div>
            <div style={S.myName}>👤 {me.username}</div>
            <div style={S.keyStatus}>🔑 Keys loaded</div>
          </div>
          <button onClick={handleLogout} style={S.logoutBtn} title="Sign out">⏻</button>
        </div>

        <div style={S.onlineLine}>{users.length + 1} online</div>

        {/* General room */}
        <div
          style={{ ...S.sidebarItem, ...(activeChat === "global" ? S.sidebarItemActive : {}) }}
          onClick={() => openChat("global")}
        >
          🌐 General
          {notifications.global > 0 && <span style={S.badge}>{notifications.global}</span>}
        </div>

        <div style={S.divider}>Direct Messages ({users.length})</div>

        {users.length === 0 && <p style={S.noUsers}>No other users online.</p>}
        {users.map(u => (
          <div key={u.id}
            style={{ ...S.sidebarItem, ...(activeChat === u.id ? S.sidebarItemActive : {}) }}
            onClick={() => openChat(u.id)}
          >
            <span style={S.dot} /> {u.username}
            {notifications[u.id] > 0 && <span style={S.badge}>{notifications[u.id]}</span>}
          </div>
        ))}

        {systemLog.length > 0 && (
          <div style={S.sysLog}>
            {systemLog.slice(-5).map((s, i) => <p key={i} style={S.sysEntry}>• {s}</p>)}
          </div>
        )}
      </div>

      {/* Chat */}
      <ChatPanel
        key={activeChat}
        title={activeChatTitle}
        messages={activeChatMessages}
        myId={me.id}
        typing={activeTyping}
        loadingHistory={loadingHistory}
        isEncrypted={isEncryptedChat}
        onSend={text => { if (activeChat === "global") sendGlobal(text); else sendDM(activeChat, text); }}
      />
    </div>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const S = {
  authWrap:   { display:"flex", alignItems:"center", justifyContent:"center", minHeight:"100vh", background:"#f0f2f5" },
  authBox:    { background:"#fff", borderRadius:10, padding:"40px 32px", boxShadow:"0 4px 24px rgba(0,0,0,0.10)", width:340 },
  authTitle:  { margin:"0 0 4px", fontSize:26, fontWeight:700, textAlign:"center" },
  authSub:    { margin:"0 0 24px", color:"#888", fontSize:13, textAlign:"center" },
  tabRow:     { display:"flex", marginBottom:20, borderRadius:6, overflow:"hidden", border:"1px solid #ddd" },
  tab:        { flex:1, padding:"9px 0", border:"none", background:"#f5f5f5", cursor:"pointer", fontSize:14, fontWeight:500 },
  tabActive:  { background:"#0070f3", color:"#fff" },
  authForm:   { display:"flex", flexDirection:"column", gap:8 },
  label:      { fontSize:12, fontWeight:600, color:"#555", marginBottom:2 },
  input:      { padding:"9px 12px", border:"1px solid #ddd", borderRadius:6, fontSize:14, outline:"none" },
  statusText: { color:"#0070f3", fontSize:13, margin:0 },
  errorText:  { color:"#e53e3e", fontSize:13, margin:0 },
  authBtn:    { marginTop:4, padding:"10px 0", background:"#0070f3", color:"#fff", border:"none", borderRadius:6, fontSize:15, cursor:"pointer", fontWeight:600 },
  cryptoNote: { marginTop:16, fontSize:11, color:"#888", textAlign:"center", lineHeight:1.5 },

  appWrap:    { display:"flex", height:"100vh", overflow:"hidden", fontFamily:"system-ui,sans-serif", fontSize:14 },

  sidebar:          { width:230, background:"#1a1a2e", color:"#e0e0e0", display:"flex", flexDirection:"column", overflowY:"auto", borderRight:"1px solid #2a2a3e" },
  sidebarTop:       { padding:"14px 12px 8px", display:"flex", alignItems:"center", justifyContent:"space-between", borderBottom:"1px solid #2a2a3e" },
  myName:           { fontWeight:700, fontSize:14, color:"#fff" },
  keyStatus:        { fontSize:10, color:"#22c55e", marginTop:2 },
  logoutBtn:        { background:"transparent", border:"none", color:"#888", cursor:"pointer", fontSize:16, padding:4 },
  onlineLine:       { padding:"6px 12px 8px", fontSize:11, color:"#555" },
  sidebarItem:      { padding:"9px 14px", cursor:"pointer", borderRadius:6, margin:"2px 6px", display:"flex", alignItems:"center", gap:6, color:"#bbb" },
  sidebarItemActive:{ background:"#0070f3", color:"#fff" },
  divider:          { padding:"10px 14px 4px", fontSize:11, textTransform:"uppercase", color:"#555", letterSpacing:1 },
  dot:              { width:8, height:8, borderRadius:"50%", background:"#22c55e", display:"inline-block", flexShrink:0 },
  noUsers:          { padding:"4px 14px", color:"#555", fontSize:12, margin:0 },
  badge:            { marginLeft:"auto", background:"#ef4444", color:"#fff", borderRadius:99, padding:"1px 7px", fontSize:11, fontWeight:700 },
  sysLog:           { marginTop:"auto", padding:"10px 12px", borderTop:"1px solid #2a2a3e" },
  sysEntry:         { margin:"2px 0", fontSize:11, color:"#555" },

  chatPanel:   { flex:1, display:"flex", flexDirection:"column", background:"#fff" },
  chatHeader:  { padding:"14px 18px", fontWeight:700, fontSize:15, borderBottom:"1px solid #eee", background:"#fafafa", display:"flex", alignItems:"center", gap:10 },
  encBadge:    { fontSize:11, background:"#dcfce7", color:"#166534", borderRadius:99, padding:"2px 8px", fontWeight:600 },
  messageList: { flex:1, overflowY:"auto", padding:"16px 18px", display:"flex", flexDirection:"column", gap:8 },
  hint:        { color:"#aaa", textAlign:"center", marginTop:40, fontSize:13 },
  typingHint:  { color:"#aaa", fontSize:12, margin:"4px 0 0" },
  inputRow:    { display:"flex", gap:8, padding:"12px 16px", borderTop:"1px solid #eee", background:"#fafafa" },
  chatInput:   { flex:1, padding:"9px 12px", border:"1px solid #ddd", borderRadius:6, fontSize:14, outline:"none" },
  sendBtn:     { padding:"9px 18px", background:"#0070f3", color:"#fff", border:"none", borderRadius:6, fontSize:14, cursor:"pointer", fontWeight:600 },

  bubbleRow:    { display:"flex" },
  bubble:       { maxWidth:"65%", padding:"8px 12px", borderRadius:12, display:"flex", flexDirection:"column", gap:2 },
  bubbleMe:     { background:"#0070f3", color:"#fff", borderBottomRightRadius:3 },
  bubbleThem:   { background:"#f0f0f0", color:"#222", borderBottomLeftRadius:3 },
  bubbleError:  { background:"#fee2e2", color:"#991b1b", borderBottomLeftRadius:3 },
  bubbleSender: { fontSize:11, fontWeight:700, opacity:0.7 },
  bubbleText:   { fontSize:14, lineHeight:1.4 },
  bubbleTime:   { fontSize:10, opacity:0.6, alignSelf:"flex-end" },
};
