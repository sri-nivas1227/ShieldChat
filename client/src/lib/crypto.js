/**
 * crypto.js — Client-side Zero-Knowledge Encryption
 *
 * Architecture:
 *   - RSA-OAEP 2048-bit  : wraps/unwraps per-message AES keys
 *   - AES-GCM 256-bit    : encrypts message plaintext
 *   - AES-GCM auth tag   : built-in integrity check (tamper detection)
 *
 * The private key NEVER leaves the browser. The server only ever sees
 * ciphertext, IVs, and RSA-wrapped AES keys — it cannot decrypt anything.
 */

const KEY_STORAGE = "sc_privkey";
const PUBKEY_STORAGE = "sc_pubkey";

// ── Key generation ────────────────────────────────────────────────────────────

/**
 * Generate a new RSA-OAEP key pair.
 * Call once at registration. Export and store both keys locally;
 * send only the public key to the server.
 */
export async function generateKeyPair() {
  const keyPair = await window.crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true, // extractable — we need to export to JWK for storage
    ["encrypt", "decrypt"]
  );

  const [publicKeyJwk, privateKeyJwk] = await Promise.all([
    window.crypto.subtle.exportKey("jwk", keyPair.publicKey),
    window.crypto.subtle.exportKey("jwk", keyPair.privateKey),
  ]);

  return { publicKeyJwk, privateKeyJwk };
}

// ── Key storage (localStorage) ────────────────────────────────────────────────

export function saveKeyPair(publicKeyJwk, privateKeyJwk) {
  localStorage.setItem(KEY_STORAGE,    JSON.stringify(privateKeyJwk));
  localStorage.setItem(PUBKEY_STORAGE, JSON.stringify(publicKeyJwk));
}

export function loadPrivateKeyJwk() {
  const raw = localStorage.getItem(KEY_STORAGE);
  return raw ? JSON.parse(raw) : null;
}

export function loadPublicKeyJwk() {
  const raw = localStorage.getItem(PUBKEY_STORAGE);
  return raw ? JSON.parse(raw) : null;
}

export function clearKeyPair() {
  localStorage.removeItem(KEY_STORAGE);
  localStorage.removeItem(PUBKEY_STORAGE);
}

// ── Key import helpers ────────────────────────────────────────────────────────

/**
 * Import a JWK public key for encryption (wrapping AES keys).
 */
export async function importPublicKey(jwk) {
  return window.crypto.subtle.importKey(
    "jwk",
    typeof jwk === "string" ? JSON.parse(jwk) : jwk,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"]
  );
}

/**
 * Import a JWK private key for decryption (unwrapping AES keys).
 */
export async function importPrivateKey(jwk) {
  return window.crypto.subtle.importKey(
    "jwk",
    typeof jwk === "string" ? JSON.parse(jwk) : jwk,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["decrypt"]
  );
}

// ── Encryption ────────────────────────────────────────────────────────────────

/**
 * Encrypt a plaintext message for a recipient.
 *
 * Returns:
 *   ciphertext           — base64, AES-GCM encrypted message (includes 16-byte auth tag)
 *   iv                   — base64, 12-byte random IV
 *   encryptedKey         — base64, AES key wrapped with RECIPIENT's RSA public key
 *   encryptedKeyForSender— base64, AES key wrapped with SENDER's own RSA public key
 *
 * Both wrapped keys are needed so that both sides can decrypt the message
 * from history (recipient uses encryptedKey, sender uses encryptedKeyForSender).
 */
export async function encryptMessage(plaintext, recipientPublicKeyJwk, senderPublicKeyJwk) {
  // 1. Generate a fresh AES-GCM 256-bit key for this message
  const aesKey = await window.crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );

  // 2. Generate a random 12-byte IV
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  // 3. Encrypt the plaintext with AES-GCM
  //    AES-GCM appends a 16-byte authentication tag automatically —
  //    decryption will throw if the ciphertext has been tampered with.
  const encoder = new TextEncoder();
  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aesKey,
    encoder.encode(plaintext)
  );

  // 4. Export the raw AES key bytes so we can RSA-wrap them
  const rawAesKey = await window.crypto.subtle.exportKey("raw", aesKey);

  // 5. Wrap AES key with recipient's RSA public key
  const recipientCryptoKey = await importPublicKey(recipientPublicKeyJwk);
  const encryptedKeyBuffer = await window.crypto.subtle.encrypt(
    { name: "RSA-OAEP" },
    recipientCryptoKey,
    rawAesKey
  );

  // 6. Wrap AES key with sender's own RSA public key (for sent-message history)
  const senderCryptoKey = await importPublicKey(senderPublicKeyJwk);
  const encryptedKeyForSenderBuffer = await window.crypto.subtle.encrypt(
    { name: "RSA-OAEP" },
    senderCryptoKey,
    rawAesKey
  );

  return {
    ciphertext:            bufToBase64(ciphertextBuffer),
    iv:                    bufToBase64(iv),
    encryptedKey:          bufToBase64(encryptedKeyBuffer),
    encryptedKeyForSender: bufToBase64(encryptedKeyForSenderBuffer),
  };
}

// ── Decryption ────────────────────────────────────────────────────────────────

/**
 * Decrypt an encrypted message payload.
 *
 * @param payload  — { ciphertext, iv, encryptedKey, encryptedKeyForSender }
 * @param privateKeyJwk — caller's RSA private key (from localStorage)
 * @param isSender — if true, use encryptedKeyForSender; else use encryptedKey
 *
 * Returns the plaintext string, or throws on integrity failure / missing key.
 */
export async function decryptMessage(payload, privateKeyJwk, isSender) {
  const { ciphertext, iv, encryptedKey, encryptedKeyForSender } = payload;

  // 1. Import our RSA private key
  const privateKey = await importPrivateKey(privateKeyJwk);

  // 2. Unwrap the AES key using our RSA private key
  //    (use the right wrapped copy depending on whether we're sender or recipient)
  const wrappedAesKey = isSender ? encryptedKeyForSender : encryptedKey;
  const rawAesKey = await window.crypto.subtle.decrypt(
    { name: "RSA-OAEP" },
    privateKey,
    base64ToBuf(wrappedAesKey)
  );

  // 3. Re-import the raw AES key
  const aesKey = await window.crypto.subtle.importKey(
    "raw",
    rawAesKey,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );

  // 4. Decrypt the ciphertext
  //    AES-GCM will throw here if the auth tag doesn't match (tamper detection)
  const plaintextBuffer = await window.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBuf(iv) },
    aesKey,
    base64ToBuf(ciphertext)
  );

  return new TextDecoder().decode(plaintextBuffer);
}

// ── Base64 helpers ────────────────────────────────────────────────────────────

export function bufToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function base64ToBuf(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
