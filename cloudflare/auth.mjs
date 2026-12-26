// The configured account password is supplied only through a Worker secret.
export async function authorized(header, secret) {
  if (!secret || secret.length < 32 || !header?.startsWith("Basic ")) return false;
  let decoded;
  try { decoded = atob(header.slice(6)); } catch { return false; }
  const expected = new TextEncoder().encode("radar:" + secret);
  const received = new TextEncoder().encode(decoded);
  const key = await crypto.subtle.importKey("raw", new Uint8Array(32), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const a = new Uint8Array(await crypto.subtle.sign("HMAC", key, expected));
  const b = new Uint8Array(await crypto.subtle.sign("HMAC", key, received));
  return a.reduce((difference, byte, index) => difference | (byte ^ b[index]), 0) === 0;
}
