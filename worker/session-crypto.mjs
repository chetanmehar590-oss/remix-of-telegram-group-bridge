// Shared Web Crypto envelope. The key is supplied by the server/worker, never by browser code.
function bytes(key) {
  const value = Uint8Array.from(atob(key), c => c.charCodeAt(0));
  if (value.length !== 32) throw new Error('ACCOUNT_SESSION_KEY must encode exactly 32 bytes');
  return value;
}
const encode = value => btoa(String.fromCharCode(...value));
const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
export async function encryptSession(value, key, binding) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const imported = await crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, ['encrypt']);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(binding) }, imported, new TextEncoder().encode(value));
  return `v1.${encode(iv)}.${encode(new Uint8Array(cipher))}`;
}
export async function decryptSession(value, key, binding) {
  const [version, iv, cipher] = value.split('.');
  if (version !== 'v1' || !iv || !cipher) throw new Error('Invalid encrypted session');
  const imported = await crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, ['decrypt']);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv), additionalData: new TextEncoder().encode(binding) }, imported, decode(cipher)));
}