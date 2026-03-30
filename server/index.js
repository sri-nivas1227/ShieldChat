require("dotenv").config();
const express  = require("express");
const http     = require("http");
const { Server } = require("socket.io");
const cors     = require("cors");
const jwt      = require("jsonwebtoken");

const connectDB      = require("./db");
const Message        = require("./models/Message");
const authRoutes     = require("./routes/auth");
const messageRoutes  = require("./routes/messages");
const userRoutes     = require("./routes/users");

const app = express();
app.use(cors({ origin: "http://localhost:3000" }));
app.use(express.json({ limit: "64kb" })); // encrypted payloads are larger than plain text

app.use("/api/auth",     authRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/users",    userRoutes);
app.get("/health", (_, res) => res.json({ ok: true }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "http://localhost:3000", methods: ["GET", "POST"] },
});

// JWT auth for every socket connection
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error("AUTH_REQUIRED"));
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    socket.user = payload;
    next();
  } catch {
    next(new Error("AUTH_INVALID"));
  }
});

// socketId -> { socketId, id, username }
const onlineUsers = new Map();

function getUserList() {
  return Array.from(onlineUsers.values()).map(({ socketId, id, username }) => ({ socketId, id, username }));
}

io.on("connection", (socket) => {
  const { id: userId, username } = socket.user;

  // Kick duplicate tab / session
  const existing = Array.from(onlineUsers.values()).find((u) => u.id === userId);
  if (existing) {
    const old = io.sockets.sockets.get(existing.socketId);
    if (old) { old.emit("force_logout", "Signed in from another tab."); old.disconnect(true); }
    onlineUsers.delete(existing.socketId);
  }

  onlineUsers.set(socket.id, { socketId: socket.id, id: userId, username });
  socket.join("global");

  socket.emit("online_users", getUserList().filter((u) => u.id !== userId));
  socket.to("global").emit("user_joined", {
    user: { socketId: socket.id, id: userId, username },
    users: getUserList(),
  });
  console.log(`+ ${username} online: ${onlineUsers.size}`);

  // ── Global message (plaintext) ───────────────────────────────────────────
  socket.on("global_message", async (text) => {
    if (!text?.trim()) return;
    try {
      const saved = await Message.create({
        senderId: userId, senderName: username,
        text: text.trim(), type: "global",
      });
      io.to("global").emit("global_message", {
        id: saved._id.toString(), senderId: userId, senderName: username,
        text: saved.text, type: "global", timestamp: saved.createdAt.getTime(),
      });
    } catch (e) { console.error("global_message:", e); }
  });

  // ── Private message (encrypted payload) ─────────────────────────────────
  // Payload from client: { toUserId, ciphertext, iv, encryptedKey, encryptedKeyForSender }
  socket.on("private_message", async ({ toUserId, ciphertext, iv, encryptedKey, encryptedKeyForSender }) => {
    if (!toUserId || !ciphertext || !iv || !encryptedKey || !encryptedKeyForSender) return;

    const recipient = Array.from(onlineUsers.values()).find((u) => u.id === toUserId);
    try {
      const saved = await Message.create({
        senderId: userId, senderName: username,
        recipientId: toUserId, recipientName: recipient?.username || "Unknown",
        type: "private",
        ciphertext, iv, encryptedKey, encryptedKeyForSender,
      });

      const payload = {
        id: saved._id.toString(),
        senderId: userId, senderName: username,
        recipientId: toUserId, recipientName: recipient?.username || "Unknown",
        type: "private", timestamp: saved.createdAt.getTime(),
        ciphertext, iv, encryptedKey, encryptedKeyForSender,
      };

      if (recipient) socket.to(recipient.socketId).emit("private_message", payload);
      socket.emit("private_message", payload);
    } catch (e) { console.error("private_message:", e); }
  });

  // ── Typing indicators ────────────────────────────────────────────────────
  socket.on("typing_global", (isTyping) => {
    socket.to("global").emit("typing_global", { userId, username, isTyping });
  });

  socket.on("typing_private", ({ toUserId, isTyping }) => {
    const r = Array.from(onlineUsers.values()).find((u) => u.id === toUserId);
    if (r) socket.to(r.socketId).emit("typing_private", { userId, username, isTyping });
  });

  // ── Disconnect ────────────────────────────────────────────────────────────
  socket.on("disconnect", () => {
    onlineUsers.delete(socket.id);
    io.to("global").emit("user_left", { userId, username, users: getUserList() });
    console.log(`- ${username} offline: ${onlineUsers.size}`);
  });
});

const PORT = process.env.PORT || 4000;
connectDB()
  .then(() => server.listen(PORT, () => console.log(`Server on http://localhost:${PORT}`)))
  .catch((e) => { console.error("MongoDB failed:", e); process.exit(1); });
