# ShieldChat — Security & Encryption Documentation

## Overview

ShieldChat is a real-time messaging application built with a **Zero-Knowledge architecture**. The core principle is simple: the server should never be able to read user messages, even if the entire database is compromised. Every private message is encrypted in the sender's browser before it ever touches the network, and decrypted only in the recipient's browser after it arrives.

This document explains exactly how that is achieved — the cryptographic algorithms used, why they were chosen, how they work together, and what guarantees they provide.

---

## Table of Contents

1. [The Zero-Knowledge Principle](#1-the-zero-knowledge-principle)
2. [Cryptographic Algorithms Used](#2-cryptographic-algorithms-used)
3. [Key Generation at Registration](#3-key-generation-at-registration)
4. [Sending an Encrypted Message](#4-sending-an-encrypted-message)
5. [Receiving and Decrypting a Message](#5-receiving-and-decrypting-a-message)
6. [Message Integrity — Tamper Detection](#6-message-integrity--tamper-detection)
7. [Encrypted Message History](#7-encrypted-message-history)
8. [What the Server Stores](#8-what-the-server-stores)
9. [What is NOT Encrypted and Why](#9-what-is-not-encrypted-and-why)
10. [Transport Security (HTTPS/TLS)](#10-transport-security-httpstls)
11. [Authentication — Registration and Login](#11-authentication--registration-and-login)
12. [Key Lifecycle and Edge Cases](#12-key-lifecycle-and-edge-cases)
13. [Technology Stack](#13-technology-stack)
14. [Running the Application](#14-running-the-application)

---

## 1. The Zero-Knowledge Principle

"Zero-knowledge" in the context of ShieldChat means the server has **zero knowledge** of the content of private messages. It is not a security claim about the server's code quality or infrastructure — it is a structural guarantee enforced by the cryptographic design.

The server acts as a **relay and storage layer** only. It receives encrypted blobs, stores them in MongoDB, and forwards them to the intended recipient. At no point in this pipeline does the server have the information needed to decrypt a message. Even the developer running the server cannot read user DMs.

This is achieved because:

- The **private key** (the only thing that can decrypt messages) is generated in the user's browser and stored only in `localStorage`. It is never sent to the server.
- Messages are encrypted **before** leaving the browser, using the recipient's public key.
- The server only ever sees `ciphertext`, `iv`, `encryptedKey`, and `encryptedKeyForSender` — none of which are meaningful without the private key.

---

## 2. Cryptographic Algorithms Used

ShieldChat uses **Hybrid Cryptography** — a combination of asymmetric and symmetric encryption. This is the same pattern used by TLS, PGP, and Signal.

### RSA-OAEP (Asymmetric)
- **Full name**: Rivest–Shamir–Adleman with Optimal Asymmetric Encryption Padding
- **Key size**: 2048-bit
- **Hash**: SHA-256
- **Purpose**: Encrypts (wraps) the per-message AES key
- **Why not RSA for the whole message?**: RSA-OAEP with a 2048-bit key can only encrypt ~190 bytes of data. A chat message can be much longer. RSA is also significantly slower than AES. So RSA is used only for the small task of encrypting the AES key — the "envelope seal."

### AES-GCM (Symmetric)
- **Full name**: Advanced Encryption Standard in Galois/Counter Mode
- **Key size**: 256-bit
- **IV size**: 12 bytes (96 bits), randomly generated per message
- **Purpose**: Encrypts the actual message content
- **Why AES-GCM specifically?**: GCM mode (Galois/Counter Mode) provides both **encryption and authentication** in a single operation. It produces a 16-byte authentication tag automatically, which is used for tamper detection. This eliminates the need for a separate HMAC step.

### Web Crypto API
All cryptographic operations run inside the browser using the native **`window.crypto.subtle`** interface. This is a browser-built-in API available in all modern browsers. It runs in a separate, isolated thread and is significantly more secure than third-party JavaScript crypto libraries because it is part of the browser's trusted computing base.

---

## 3. Key Generation at Registration

When a new user registers, before any request is sent to the server, the following happens entirely in the browser:
```
Browser
│
├── window.crypto.subtle.generateKey()
│     algorithm : RSA-OAEP, 2048-bit, SHA-256
│     extractable: true
│     usages    : ["encrypt", "decrypt"]
│
├── Exports key pair as JWK (JSON Web Key format)
│
├── Private Key JWK ──▶ localStorage ("sc_privkey")   [NEVER leaves device]
│
└── Public Key JWK  ──▶ POST /api/auth/register        [Sent to server]
                         alongside username + password
```

The public key is stored in the user's MongoDB document so that any other user who wants to send them a message can fetch it. The private key stays in the browser, always.

**JWK (JSON Web Key)** is a standard format for representing cryptographic keys as JSON objects, defined in RFC 7517. It allows keys to be exported, stored, and re-imported in a consistent, interoperable way.

---

## 4. Sending an Encrypted Message

When User A sends a DM to User B, this entire process happens in User A's browser:

### Step 1 — Fetch recipient's public key
```
GET /api/users/:userBId/pubkey
Authorization: Bearer <JWT>

← { publicKey: "{ JWK JSON string }" }
```
Public keys are cached in memory after the first fetch, so subsequent messages to the same user don't require another network call.

### Step 2 — Generate a fresh AES-256 key
```javascript
const aesKey = await window.crypto.subtle.generateKey(
  { name: "AES-GCM", length: 256 },
  true,
  ["encrypt", "decrypt"]
);
```
A **new AES key is generated for every single message**. This is called "ephemeral key generation." If one message's AES key is somehow compromised, it reveals only that one message, not any others. This is similar to the concept of Forward Secrecy.

### Step 3 — Generate a random 12-byte IV
```javascript
const iv = window.crypto.getRandomValues(new Uint8Array(12));
```
The IV (Initialization Vector) ensures that encrypting the same plaintext twice with the same AES key produces different ciphertext. It does not need to be secret — it is stored alongside the ciphertext. It must be unique per message, which is guaranteed by using `crypto.getRandomValues`.

### Step 4 — Encrypt the message with AES-GCM
```javascript
const ciphertextBuffer = await window.crypto.subtle.encrypt(
  { name: "AES-GCM", iv },
  aesKey,
  new TextEncoder().encode(plaintext)
);
```
The result is a binary buffer containing the encrypted message **plus** a 16-byte authentication tag appended at the end. AES-GCM handles both confidentiality and integrity in one step.

### Step 5 — Wrap the AES key with recipient's RSA public key
```javascript
const rawAesKey = await window.crypto.subtle.exportKey("raw", aesKey);

const encryptedKey = await window.crypto.subtle.encrypt(
  { name: "RSA-OAEP" },
  recipientPublicKey,  // User B's RSA public key
  rawAesKey
);
```
This "wraps" the AES key inside RSA encryption. Only User B, with their RSA private key, can unwrap it.

### Step 6 — Wrap the AES key with sender's own RSA public key
```javascript
const encryptedKeyForSender = await window.crypto.subtle.encrypt(
  { name: "RSA-OAEP" },
  senderPublicKey,  // User A's own RSA public key
  rawAesKey
);
```
This extra step is critical for **sent message history**. When User A later opens the chat and loads their sent messages from the server, they need to be able to decrypt them too. Since the AES key is wrapped with their own public key here, they can unwrap it with their private key when reading history.

### Step 7 — Send encrypted payload to server
```javascript
socket.emit("private_message", {
  toUserId,
  ciphertext:            bufToBase64(ciphertextBuffer),
  iv:                    bufToBase64(iv),
  encryptedKey:          bufToBase64(encryptedKey),
  encryptedKeyForSender: bufToBase64(encryptedKeyForSender),
});
```
All binary buffers are encoded as Base64 strings for transport. The server receives this, saves it to MongoDB as-is, and forwards it to User B's socket connection.

---

## 5. Receiving and Decrypting a Message

When User B receives the Socket.IO event, this happens in their browser:

### Step 1 — Load private key from localStorage
```javascript
const privateKeyJwk = JSON.parse(localStorage.getItem("sc_privkey"));
const privateKey = await window.crypto.subtle.importKey(
  "jwk",
  privateKeyJwk,
  { name: "RSA-OAEP", hash: "SHA-256" },
  false,
  ["decrypt"]
);
```

### Step 2 — Unwrap the AES key using RSA private key
```javascript
const rawAesKey = await window.crypto.subtle.decrypt(
  { name: "RSA-OAEP" },
  privateKey,
  base64ToBuf(encryptedKey)  // the recipient's copy
);
```

### Step 3 — Re-import the raw AES key
```javascript
const aesKey = await window.crypto.subtle.importKey(
  "raw",
  rawAesKey,
  { name: "AES-GCM" },
  false,
  ["decrypt"]
);
```

### Step 4 — Decrypt the ciphertext
```javascript
const plaintextBuffer = await window.crypto.subtle.decrypt(
  { name: "AES-GCM", iv: base64ToBuf(iv) },
  aesKey,
  base64ToBuf(ciphertext)
);

const plaintext = new TextDecoder().decode(plaintextBuffer);
```

The plaintext is now available and rendered in the chat UI. At no point did the server participate in or observe this process.

---

## 6. Message Integrity — Tamper Detection

AES-GCM includes built-in message authentication via a **Galois/Counter Mode authentication tag** (16 bytes), appended to the ciphertext automatically during encryption.

When decrypting, the Web Crypto API verifies this tag before returning the plaintext. If the ciphertext was modified in any way — even a single bit changed — during storage or transit, `crypto.subtle.decrypt()` throws a `DOMException` with the message `"The operation failed for an operation-specific reason"`.

This means:

- An attacker who modifies the stored ciphertext in MongoDB will not produce garbled plaintext — decryption will outright **fail and be caught**
- The application surfaces this as `"Decryption failed (message may be corrupted)"` in the UI rather than silently showing wrong content
- No separate HMAC or digital signature step is needed — GCM provides confidentiality and integrity together

---

## 7. Encrypted Message History

Messages are stored encrypted in MongoDB. When a user opens a chat thread, the last 50 messages are fetched from the REST API:
```
GET /api/messages/dm/:otherUserId
Authorization: Bearer <JWT>

← [
    {
      id, senderId, senderName, recipientId,
      ciphertext, iv, encryptedKey, encryptedKeyForSender,
      timestamp
    },
    ...
  ]
```

Each message is then decrypted client-side using the correct key copy:
```
Is the current user the sender of this message?
│
├── YES → decrypt using encryptedKeyForSender + private key
│
└── NO  → decrypt using encryptedKey + private key
```

This happens in parallel using `Promise.all()` so the entire history decrypts in one batch before being displayed.

---

## 8. What the Server Stores

Here is exactly what exists in MongoDB for each private message:

| Field | Value | Can server decrypt it? |
|---|---|---|
| `senderId` | MongoDB ObjectId | Yes — identity only |
| `senderName` | Plaintext username | Yes |
| `recipientId` | MongoDB ObjectId | Yes — identity only |
| `recipientName` | Plaintext username | Yes |
| `ciphertext` | Base64 AES-GCM encrypted message | **No** |
| `iv` | Base64 12-byte IV | Yes — but useless without AES key |
| `encryptedKey` | Base64 RSA-wrapped AES key (recipient's copy) | **No** — needs recipient's private key |
| `encryptedKeyForSender` | Base64 RSA-wrapped AES key (sender's copy) | **No** — needs sender's private key |
| `timestamp` | Unix milliseconds | Yes — metadata only |

The server knows **who** communicated and **when**, but not **what** was said. This is metadata, not content — the same limitation that applies to Signal's server.

---

## 9. What is NOT Encrypted and Why

### Global room messages
Messages sent to the General room are stored and transmitted as plaintext. This is intentional.

A public chat room is, by definition, a space where all participants can read every message. Encrypting it would require either:
- A shared group key (which must be distributed to all members, defeating the zero-knowledge property), or
- Encrypting the message N times for N users (prohibitively expensive as room size grows)

This matches the threat model of real applications: WhatsApp encrypts 1-on-1 and group chats within a closed membership, but a publicly joinable room has no meaningful E2E encryption story. The General room in ShieldChat is public by design.

### Usernames
Usernames are stored in plaintext. They are public identifiers — the whole point is that other users can see and select them.

### Timestamps
Message timestamps are stored in plaintext. Hiding when messages were sent would require dummy traffic and timing obfuscation, which is outside the scope of this project.

### Public keys
RSA public keys are stored in plaintext in MongoDB. This is correct — a public key is not a secret. Its purpose is to be shared so others can encrypt messages for you.

---

## 10. Transport Security (HTTPS/TLS)

The client-side encryption described above protects message **content at rest and in transit at the application layer**. However, the HTTP requests themselves (login, registration, key fetching) also need protection.

In production, all traffic must be served over **HTTPS**, which uses TLS (Transport Layer Security) to encrypt the entire HTTP connection. This protects:

- The username and password during login/registration
- The JWT token sent in Authorization headers
- The encrypted message payloads in transit (double-encrypted — once by AES-GCM at the application layer, once by TLS at the transport layer)

For local development, `http://localhost` is acceptable. Before deploying publicly, HTTPS must be configured — typically via:
- A reverse proxy like **Nginx** with a Let's Encrypt certificate
- A platform like **Railway, Render, or Vercel** that provides HTTPS automatically

---

## 11. Authentication — Registration and Login

### Password Storage
Passwords are never stored in plaintext. At registration:

1. The password is received by the server
2. `bcrypt` hashes it with a **cost factor of 12** (bcrypt automatically generates and embeds a random salt)
3. Only the hash is stored in MongoDB

bcrypt is specifically designed for password hashing — it is intentionally slow to compute, making brute-force attacks expensive. The embedded salt means two users with the same password have different hashes.

### JWT (JSON Web Token)
After a successful login or registration, the server issues a signed JWT:
```json
{
  "id": "<mongodb user id>",
  "username": "alice",
  "iat": 1710000000,
  "exp": 1710604800
}
```

This token is:
- Signed with `HS256` using a secret key (`JWT_SECRET` in `.env`) — any tampering invalidates the signature
- Valid for **7 days**
- Stored in `localStorage` on the client
- Sent as `Authorization: Bearer <token>` on all REST requests
- Sent via `socket.handshake.auth.token` on Socket.IO connections

The Socket.IO server validates the JWT before allowing any socket events. Unauthenticated or expired connections are rejected immediately.

---

## 12. Key Lifecycle and Edge Cases

### What happens if the user clears localStorage?
The private key is lost. The user can still log in (their password and account are in MongoDB), but they will not be able to decrypt previous messages. Those messages remain encrypted in the database — accessible to no one.

ShieldChat handles this gracefully: on login, if no local key is found, a **new key pair is generated** and the new public key is uploaded to the server. The user can send and receive new messages normally. Old messages are displayed as `"🔒 Encrypted (private key not found — re-login)"` rather than crashing.

This is the same trade-off Signal makes: losing your device means losing access to old messages. It is the cost of true client-side encryption.

### What happens if the server is compromised?
An attacker gains access to:
- Usernames, timestamps, and public keys (not sensitive)
- Encrypted ciphertext blobs (meaningless without private keys)

An attacker does **not** gain access to:
- Any user's private key (never stored server-side)
- Any message plaintext

The zero-knowledge guarantee holds even under full server compromise.

### What happens if a user's device is compromised?
If an attacker has physical access to the user's device and browser storage, they can extract the private key from `localStorage`. This breaks the encryption — but it also breaks every other client-side security system, including Signal. Device security is outside the threat model of application-layer cryptography.

---

## 13. Technology Stack

| Layer | Technology | Role |
|---|---|---|
| Frontend | Next.js 14 (App Router) | React framework, client-side rendering |
| Crypto | Web Crypto API (`window.crypto.subtle`) | RSA-OAEP + AES-GCM operations |
| Real-time | Socket.IO (client) | WebSocket transport |
| Backend | Express.js + Node.js | REST API + HTTP server |
| Real-time | Socket.IO (server) | WebSocket relay |
| Database | MongoDB + Mongoose | Persistent storage |
| Auth | bcryptjs + jsonwebtoken | Password hashing + JWT signing |

---

## 14. Running the Application

### Prerequisites
- Node.js 18+
- MongoDB running locally (`mongod`) — or substitute an Atlas URI in `.env`

### Start the server
```bash
cd server
npm install
cp .env .env.local        # edit JWT_SECRET to a long random string
npm run dev               # starts on http://localhost:4000
```

### Start the client
```bash
cd client
npm install
npm run dev               # starts on http://localhost:3000
```

### Test multi-user encryption
Open `http://localhost:3000` in two different browsers (e.g. Chrome and Firefox, or two Chrome profiles). Register two separate accounts. Click each other's name in the sidebar and send messages. The messages are encrypted in the sender's browser and decrypted in the recipient's browser — the server only ever sees the ciphertext.

To verify: open MongoDB Compass or run `db.messages.find()` in `mongosh` while chatting. You will see `ciphertext` fields containing Base64 strings — no readable text.

---

## Summary of Guarantees

| Guarantee | Provided by |
|---|---|
| Message content is unreadable by the server | AES-GCM client-side encryption |
| Only the intended recipient can decrypt a message | RSA-OAEP with recipient's public key |
| The sender can read their own sent messages | RSA-OAEP with sender's own public key |
| A tampered message is detected and rejected | AES-GCM authentication tag |
| Each message uses a unique encryption key | Ephemeral AES key per message |
| Passwords are not stored in plaintext | bcrypt with cost factor 12 |
| All API requests are authenticated | JWT with HS256 signature |
| Unauthenticated socket connections are rejected | JWT middleware on Socket.IO |