const mongoose = require("mongoose");

async function connectDB() {
  const uri = process.env.MONGO_URI || "mongodb://localhost:27017/shieldchat";

  mongoose.connection.on("connected", () =>
    console.log(`[MongoDB] Connected to ${uri}`)
  );
  mongoose.connection.on("error", (err) =>
    console.error("[MongoDB] Connection error:", err)
  );
  mongoose.connection.on("disconnected", () =>
    console.warn("[MongoDB] Disconnected")
  );

  await mongoose.connect(uri);
}

module.exports = connectDB;
