const router = require("express").Router();
const jwt = require("jsonwebtoken");
const User = require("../models/User");

function signToken(user) {
  return jwt.sign(
    { id: user._id.toString(), username: user.username },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

// POST /api/auth/register
// Body: { username, password, publicKey }
router.post("/register", async (req, res) => {
  try {
    const { username, password, publicKey } = req.body;

    if (!username || !password)
      return res.status(400).json({ error: "Username and password are required." });
    if (username.trim().length < 2)
      return res.status(400).json({ error: "Username must be at least 2 characters." });
    if (password.length < 6)
      return res.status(400).json({ error: "Password must be at least 6 characters." });
    if (!publicKey)
      return res.status(400).json({ error: "Public key is required." });

    const existing = await User.findOne({
      username: { $regex: new RegExp(`^${username.trim()}$`, "i") },
    });
    if (existing)
      return res.status(409).json({ error: "Username already taken." });

    const user = await User.create({
      username: username.trim(),
      passwordHash: password,
      publicKey,
    });

    const token = signToken(user);
    return res.status(201).json({ token, user: user.toSafeObject() });
  } catch (err) {
    console.error("[auth/register]", err);
    return res.status(500).json({ error: "Server error." });
  }
});

// POST /api/auth/login
// Body: { username, password }
// Optionally accepts { publicKey } to rotate/set a key after login
router.post("/login", async (req, res) => {
  try {
    const { username, password, publicKey } = req.body;

    if (!username || !password)
      return res.status(400).json({ error: "Username and password are required." });

    const user = await User.findOne({
      username: { $regex: new RegExp(`^${username.trim()}$`, "i") },
    });
    if (!user)
      return res.status(401).json({ error: "Invalid username or password." });

    const valid = await user.verifyPassword(password);
    if (!valid)
      return res.status(401).json({ error: "Invalid username or password." });

    // If client is re-sending their public key (e.g. after clearing storage), update it
    if (publicKey && publicKey !== user.publicKey) {
      user.publicKey = publicKey;
      await user.save();
    }

    const token = signToken(user);
    return res.json({ token, user: user.toSafeObject() });
  } catch (err) {
    console.error("[auth/login]", err);
    return res.status(500).json({ error: "Server error." });
  }
});

module.exports = router;
