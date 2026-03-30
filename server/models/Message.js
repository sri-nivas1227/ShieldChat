const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    senderId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    senderName: { type: String, required: true },
    // null = global room message
    recipientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    recipientName: { type: String, default: null },
    text: { type: String, required: true },
    type: { type: String, enum: ["global", "private"], required: true },
  },
  { timestamps: true }
);

// Index for fast history queries
messageSchema.index({ type: 1, createdAt: -1 });
messageSchema.index({ senderId: 1, recipientId: 1, createdAt: -1 });

module.exports = mongoose.model("Message", messageSchema);
