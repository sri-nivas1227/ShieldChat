const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 2,
      maxlength: 30,
    },
    passwordHash: {
      type: String,
      required: true,
    },
  },
  { timestamps: true }
);

// Hash password before saving
userSchema.pre("save", async function () {
  if (!this.isModified("passwordHash")) return;
  this.passwordHash = await bcrypt.hash(this.passwordHash, 12);
});

// Verify password
userSchema.methods.verifyPassword = function (plainText) {
  return bcrypt.compare(plainText, this.passwordHash);
};

// Never expose the hash
userSchema.methods.toSafeObject = function () {
  return { id: this._id.toString(), username: this.username };
};

module.exports = mongoose.model("User", userSchema);
