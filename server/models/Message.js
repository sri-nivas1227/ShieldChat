const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    senderId:      { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    senderName:    { type: String, required: true },
    recipientId:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    recipientName: { type: String, default: null },
    type:          { type: String, enum: ["global", "private"], required: true },

    // ── Global messages: plaintext ──────────────────────────────────────────
    text: { type: String, default: null },

    // ── Private messages: encrypted payload ────────────────────────────────
    // ciphertext   : base64 AES-GCM encrypted message
    // iv           : base64 initialisation vector (12 bytes)
    // encryptedKey : base64 AES key wrapped with RECIPIENT's RSA public key
    // encryptedKeyForSender : base64 AES key wrapped with SENDER's RSA public key
    //                         (so sender can decrypt their own sent messages)
    ciphertext:           { type: String, default: null },
    iv:                   { type: String, default: null },
    encryptedKey:         { type: String, default: null },
    encryptedKeyForSender:{ type: String, default: null },
  },
  { timestamps: true }
);

messageSchema.index({ type: 1, createdAt: -1 });
messageSchema.index({ senderId: 1, recipientId: 1, createdAt: -1 });

module.exports = mongoose.model("Message", messageSchema);
