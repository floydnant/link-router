const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
async function key(secret: string) {
  const raw = decode(secret);
  if (raw.length !== 32) throw new Error('ENCRYPTION_KEY must be base64 encoding of 32 bytes');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function encrypt(value: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await key(secret),
    new TextEncoder().encode(value),
  );
  return `v1.${encode(iv)}.${encode(new Uint8Array(data))}`;
}
export async function decrypt(value: string, secret: string): Promise<string> {
  const [version, iv, data] = value.split('.');
  if (version !== 'v1' || !iv || !data) throw new Error('Invalid encrypted token');
  return new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv) }, await key(secret), decode(data)),
  );
}
export async function hash(value: string): Promise<string> {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
    (x) => x.toString(16).padStart(2, '0'),
  ).join('');
}
export function newApiKey(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  return 'lr_' + Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => alphabet[n & 31]).join('');
}
