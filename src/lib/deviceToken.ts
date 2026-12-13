/**
 * A random identifier for this browser/device (32 bytes, hex). The server only
 * stores a SHA-256 hash of it, once the manager approves the device with the
 * emailed 6-digit code. Not a secret credential on its own: the manager's
 * Supabase session is still required for every request.
 */
const DEVICE_TOKEN_KEY = 'pos_device_token_v1';

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function getDeviceToken(): string {
  try {
    const existing = localStorage.getItem(DEVICE_TOKEN_KEY);
    if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing;
    const created = randomHex(32);
    localStorage.setItem(DEVICE_TOKEN_KEY, created);
    return created;
  } catch {
    return randomHex(32);
  }
}

/** Short human label for the device list, e.g. "Chrome on Android". */
export function describeThisDevice(): string {
  if (typeof navigator === 'undefined') return 'This device';
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
      ? 'iPhone/iPad'
      : /Mac OS X/i.test(ua)
        ? 'Mac'
        : /Windows/i.test(ua)
          ? 'Windows'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Unknown OS';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : /Firefox\//.test(ua)
            ? 'Firefox'
            : 'Browser';
  return `${browser} on ${os}`;
}
