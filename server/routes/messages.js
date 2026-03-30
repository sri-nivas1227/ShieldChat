const router  = require("express").Router();
const mongoose = require("mongoose");
const Message  = require("../models/Message");
const requireAuth = require("../middleware/auth");

const LIMIT = 50;

// GET /api/messages/global
router.get("/global", requireAuth, async (req, res) => {
  try {
    const messages = await Message.find({ type: "global" })
      .sort({ createdAt: -1 })
      .limit(LIMIT)
      .lean();

    return res.json(messages.reverse().map(toClient));
  } catch (err) {
    console.error("[messages/global]", err);
    return res.status(500).json({ error: "Server error." });
  }
});

// GET /api/messages/dm/:otherUserId
router.get("/dm/:otherUserId", requireAuth, async (req, res) => {
  try {
    const myId    = new mongoose.Types.ObjectId(req.user.id);
    const otherId = new mongoose.Types.ObjectId(req.params.otherUserId);

    const messages = await Message.find({
      type: "private",
      $or: [
        { senderId: myId,    recipientId: otherId },
        { senderId: otherId, recipientId: myId    },
      ],
    })
      .sort({ createdAt: -1 })
      .limit(LIMIT)
      .lean();

    return res.json(messages.reverse().map(toClient));
  } catch (err) {
    console.error("[messages/dm]", err);
    return res.status(500).json({ error: "Server error." });
  }
});

function toClient(doc) {
  return {
    id:                   doc._id.toString(),
    senderId:             doc.senderId.toString(),
    senderName:           doc.senderName,
    recipientId:          doc.recipientId ? doc.recipientId.toString() : null,
    recipientName:        doc.recipientName,
    type:                 doc.type,
    timestamp:            doc.createdAt.getTime(),
    // global
    text:                 doc.text || null,
    // private (encrypted)
    ciphertext:           doc.ciphertext           || null,
    iv:                   doc.iv                   || null,
    encryptedKey:         doc.encryptedKey         || null,
    encryptedKeyForSender:doc.encryptedKeyForSender|| null,
  };
}

module.exports = router;
