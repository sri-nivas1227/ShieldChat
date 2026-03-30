const router = require("express").Router();
const User = require("../models/User");
const requireAuth = require("../middleware/auth");

// GET /api/users/:userId/pubkey
// Returns just the public key for a given user — used by clients before encrypting a DM
router.get("/:userId/pubkey", requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.params.userId).select("publicKey username").lean();
    if (!user)
      return res.status(404).json({ error: "User not found." });
    if (!user.publicKey)
      return res.status(404).json({ error: "User has no public key on file." });

    return res.json({ userId: user._id.toString(), username: user.username, publicKey: user.publicKey });
  } catch (err) {
    console.error("[users/pubkey]", err);
    return res.status(500).json({ error: "Server error." });
  }
});

module.exports = router;
