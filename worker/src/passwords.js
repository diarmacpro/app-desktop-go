import { decodeBase64URL, encodeBase64URL } from "./encoding.js";

const ITERATIONS = 100_000;
const HASH_BITS = 256;

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS);
  return `pbkdf2-sha256$${ITERATIONS}$${encodeBase64URL(salt)}$${encodeBase64URL(hash)}`;
}

export async function verifyPassword(password, encoded) {
  const [algorithm, iterationText, saltText, hashText, extra] = encoded.split("$");
  const iterations = Number(iterationText);
  if (
    algorithm !== "pbkdf2-sha256" ||
    extra !== undefined ||
    !Number.isSafeInteger(iterations) ||
    iterations < 100_000 ||
    iterations > 1_000_000
  ) {
    return false;
  }
  try {
    const expected = decodeBase64URL(hashText);
    const salt = decodeBase64URL(saltText);
    if (expected.length !== HASH_BITS / 8 || salt.length !== 16) return false;
    const actual = await derive(password, salt, iterations);
    let difference = 0;
    for (let index = 0; index < expected.length; index += 1) difference |= expected[index] ^ actual[index];
    return difference === 0;
  } catch {
    return false;
  }
}

export const PASSWORD_HASH_ITERATIONS = ITERATIONS;
