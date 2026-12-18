/* Local self-test for the same WebCrypto calls that verify Google ID tokens.
   It makes its own RSA key pair, signs a token, then verifies it the same way
   server.js does against a JWK. Run: bun scripts/test-google-token-crypto.mjs */
const te = new TextEncoder();
const b64url = b => Buffer.from(b).toString("base64url");

const pair = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"]
);
const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);

const header = b64url(te.encode(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" })));
const payload = b64url(te.encode(JSON.stringify({
  iss: "https://accounts.google.com", aud: "test-client.apps.googleusercontent.com",
  sub: "123", email: "test@gmail.com", email_verified: true,
  exp: Math.floor(Date.now() / 1000) + 3600
})));
const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, te.encode(header + "." + payload));
const token = header + "." + payload + "." + b64url(signature);

const [h, p, s] = token.split(".");
const decodedHeader = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
const jwk = { kty: publicJwk.kty, n: publicJwk.n, e: publicJwk.e, alg: "RS256", ext: true };
const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, Buffer.from(s, "base64url"), te.encode(h + "." + p));
const decodedPayload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));

if (!valid || decodedHeader.alg !== "RS256" || decodedPayload.email !== "test@gmail.com") {
  console.error("FAILED: token verify or decode");
  process.exit(1);
}
const tampered = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, Buffer.from(s, "base64url"), te.encode(h + "." + p + "x"));
if (tampered) {
  console.error("FAILED: tampered token passed");
  process.exit(1);
}
console.log("OK: RS256 token sign/verify and tamper check work");
