function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function derivePbkdf2Bits(password: string, salt: Uint8Array): Promise<Uint8Array> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error('Secure password hashing requires HTTPS or localhost.');
  }
  const encoder = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);
  const derivedBuffer = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltCopy,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(derivedBuffer);
}

export async function hashChatPassword(password: string): Promise<string> {
  const clean = password.trim();
  if (clean.length < 4 || clean.length > 64) {
    throw new Error('Chat password must be 4 to 64 characters.');
  }
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePbkdf2Bits(clean, salt);
  return `pbkdf2$${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

export async function verifyChatPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const salt = hexToBytes(parts[1]);
  const expected = hexToBytes(parts[2]);
  if (!salt || !expected || salt.length !== 16 || expected.length !== 32) {
    return false;
  }

  const candidate = await derivePbkdf2Bits(password.trim(), salt);
  if (candidate.length !== expected.length) return false;

  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= candidate[i] ^ expected[i];
  }
  return diff === 0;
}
