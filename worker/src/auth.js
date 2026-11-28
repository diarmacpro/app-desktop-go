import { constantTimeEqual, randomToken, sha256 } from "./encoding.js";
import { HttpError } from "./errors.js";
import { hashPassword, verifyPassword } from "./passwords.js";
import { readSecret, redisCommand } from "./redis.js";
import {
  normalizeUsername,
  validateLoginPassword,
  validateRegistrationPassword,
} from "./validation.js";

export const SESSION_TTL_SECONDS = 6 * 60 * 60;

const REGISTER_ACCOUNT_SCRIPT = `-- register-account
if redis.call("EXISTS", KEYS[3]) == 1 then return -2 end
if redis.call("EXISTS", KEYS[1]) == 0 then return -1 end
redis.call("DEL", KEYS[1])
local metadata = redis.call("GET", KEYS[2])
if metadata then
  local parsed = cjson.decode(metadata)
  parsed.claimedAt = ARGV[4]
  local ttl = redis.call("PTTL", KEYS[2])
  if ttl > 0 then
    redis.call("SET", KEYS[2], cjson.encode(parsed), "PX", ttl)
  else
    redis.call("DEL", KEYS[2])
    redis.call("SREM", KEYS[6], ARGV[3])
  end
end
redis.call("SET", KEYS[3], ARGV[1])
redis.call("SET", KEYS[4], ARGV[2])
redis.call("SADD", KEYS[5], ARGV[1])
return 1`;

const CREATE_INVITE_SCRIPT = `-- create-invite
if redis.call("SET", KEYS[1], "1", "EX", ARGV[1], "NX") == false then return 0 end
redis.call("SET", KEYS[2], ARGV[2], "EX", ARGV[1])
redis.call("SADD", KEYS[3], ARGV[3])
return 1`;

const INCREMENT_SESSION_VERSION_SCRIPT = `-- increment-session-version
local account = redis.call("GET", KEYS[1])
if not account then return 0 end
local parsed = cjson.decode(account)
parsed.sessionVersion = (parsed.sessionVersion or 0) + 1
redis.call("SET", KEYS[1], cjson.encode(parsed))
return parsed.sessionVersion`;

const RATE_LIMIT_SCRIPT = `-- rate-limit
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
return count`;

export async function rateLimit(env, request, scope, limit, windowSeconds = 60) {
  const address = request.headers.get("CF-Connecting-IP") || "unknown";
  const addressHash = await sha256(address);
  const count = await redisCommand(
    env,
    "EVAL",
    RATE_LIMIT_SCRIPT,
    "1",
    `rate:${scope}:${addressHash}`,
    String(windowSeconds),
  );
  if (Number(count) > limit) throw new HttpError(429, "Terlalu banyak permintaan. Coba lagi nanti.");
}

export async function createAccount(env, { inviteCode, username, password }) {
  const normalizedUsername = normalizeUsername(username);
  validateRegistrationPassword(password);
  const ttl = Number(env.INVITE_TTL_SECONDS || 600);
  if (!Number.isSafeInteger(ttl) || ttl < 60 || ttl > 86_400) {
    throw new HttpError(500, "Konfigurasi masa berlaku undangan tidak valid.");
  }
  if (typeof inviteCode !== "string" || inviteCode.length < 20 || inviteCode.length > 128) {
    throw new HttpError(400, "Kode undangan tidak valid atau sudah kedaluwarsa.");
  }
  if (!(await redisCommand(env, "GET", `invite:${await sha256(inviteCode)}`))) {
    throw new HttpError(400, "Kode undangan tidak valid atau sudah kedaluwarsa.");
  }
  if (await redisCommand(env, "GET", `username:${normalizedUsername}`)) {
    throw new HttpError(409, "Username sudah digunakan.");
  }
  const passwordHash = await hashPassword(password);
  const userId = randomToken(16);
  const account = JSON.stringify({
    id: userId,
    username,
    passwordHash,
    sessionVersion: 0,
    createdAt: new Date().toISOString(),
  });
  const inviteDigest = await sha256(inviteCode);
  const inviteKey = `invite:${inviteDigest}`;
  const result = Number(await redisCommand(
    env,
    "EVAL",
    REGISTER_ACCOUNT_SCRIPT,
    "6",
    inviteKey,
    `invite-meta:${inviteDigest}`,
    `username:${normalizedUsername}`,
    `account:${userId}`,
    "accounts",
    "invite-index",
    userId,
    account,
    userId,
    new Date().toISOString(),
  ));
  if (result === -1) throw new HttpError(400, "Kode undangan tidak valid atau sudah kedaluwarsa.");
  if (result === -2) throw new HttpError(409, "Username sudah digunakan.");
  if (result !== 1) throw new HttpError(503, "Akun tidak dapat dibuat saat ini.");
  return { username };
}

export async function login(env, username, password) {
  const normalizedUsername = normalizeUsername(username);
  validateLoginPassword(password);
  const userId = await redisCommand(env, "GET", `username:${normalizedUsername}`);
  if (!userId) {
    await hashPassword(password);
    throw new HttpError(401, "Username atau password salah.");
  }
  const serializedAccount = await redisCommand(env, "GET", `account:${userId}`);
  if (!serializedAccount) {
    await hashPassword(password);
    throw new HttpError(401, "Username atau password salah.");
  }
  let account;
  try {
    account = JSON.parse(serializedAccount);
  } catch {
    throw new HttpError(503, "Data akun tidak valid.");
  }
  if (!(await verifyPassword(password, account.passwordHash))) {
    throw new HttpError(401, "Username atau password salah.");
  }

  const token = randomToken();
  const tokenHash = await sha256(token);
  const session = JSON.stringify({ userId, sessionVersion: account.sessionVersion || 0 });
  const result = await redisCommand(
    env,
    "SET",
    `session:${tokenHash}`,
    session,
    "EX",
    String(SESSION_TTL_SECONDS),
    "NX",
  );
  if (result !== "OK") throw new HttpError(503, "Sesi tidak dapat dibuat saat ini.");
  return { token, username: account.username, expiresInSeconds: SESSION_TTL_SECONDS };
}

export async function authenticate(env, request) {
  const authorization = request.headers.get("Authorization") || "";
  const match = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(authorization);
  if (!match) throw new HttpError(401, "Silakan login kembali.");
  const tokenHash = await sha256(match[1]);
  const sessionKey = `session:${tokenHash}`;
  const serializedSession = await redisCommand(env, "GET", sessionKey);
  if (!serializedSession) throw new HttpError(401, "Sesi tidak valid atau telah berakhir.");
  let session;
  try {
    session = JSON.parse(serializedSession);
  } catch {
    throw new HttpError(401, "Sesi tidak valid.");
  }
  const serializedAccount = await redisCommand(env, "GET", `account:${session.userId}`);
  if (!serializedAccount) throw new HttpError(401, "Akun tidak tersedia.");
  let account;
  try {
    account = JSON.parse(serializedAccount);
  } catch {
    throw new HttpError(503, "Data akun tidak valid.");
  }
  if (Number(session.sessionVersion) !== Number(account.sessionVersion || 0)) {
    await redisCommand(env, "DEL", sessionKey);
    throw new HttpError(401, "Sesi telah dicabut. Silakan login kembali.");
  }
  return { userId: session.userId, username: account.username, sessionKey };
}

export async function logout(env, session) {
  await redisCommand(env, "DEL", session.sessionKey);
}

export async function createInvite(env) {
  const ttl = Number(env.INVITE_TTL_SECONDS || 600);
  if (!Number.isSafeInteger(ttl) || ttl < 60 || ttl > 86_400) {
    throw new HttpError(500, "Konfigurasi masa berlaku undangan tidak valid.");
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = randomToken(24);
    const digest = await sha256(code);
    const createdAt = Date.now();
    const result = Number(await redisCommand(
      env,
      "EVAL",
      CREATE_INVITE_SCRIPT,
      "3",
      `invite:${digest}`,
      `invite-meta:${digest}`,
      "invite-index",
      String(ttl),
      JSON.stringify({ createdAt, expiresAt: createdAt + ttl * 1000 }),
      digest,
    ));
    if (result === 1) {
      return {
        code,
        reference: digest.slice(-6),
        expiresAt: createdAt + ttl * 1000,
        expiresInSeconds: ttl,
      };
    }
  }
  throw new HttpError(503, "Kode undangan tidak dapat dibuat saat ini.");
}

export async function listInvites(env, cursor = "0") {
  if (!/^\d{1,20}$/.test(cursor)) throw new HttpError(400, "Cursor undangan tidak valid.");
  const [nextCursor, digests] = await redisCommand(env, "SSCAN", "invite-index", cursor, "COUNT", "50");
  if (!Array.isArray(digests)) throw new HttpError(503, "Daftar undangan tidak tersedia.");
  const invites = [];
  for (const digest of digests) {
    const serializedMetadata = await redisCommand(env, "GET", `invite-meta:${digest}`);
    if (!serializedMetadata) {
      await redisCommand(env, "SREM", "invite-index", digest);
      continue;
    }
    let metadata;
    try {
      metadata = JSON.parse(serializedMetadata);
    } catch {
      throw new HttpError(503, "Data undangan tidak valid.");
    }
    const remainingSeconds = Math.max(0, Math.ceil((metadata.expiresAt - Date.now()) / 1000));
    if (remainingSeconds === 0) {
      await redisCommand(env, "SREM", "invite-index", digest);
      continue;
    }
    invites.push({
      reference: digest.slice(-6),
      status: metadata.claimedAt ? "claimed" : "unclaimed",
      createdAt: metadata.createdAt,
      expiresAt: metadata.expiresAt,
      remainingSeconds,
    });
  }
  return { invites, cursor: String(nextCursor) };
}

export async function listUsers(env, cursor = "0") {
  if (!/^\d{1,20}$/.test(cursor)) throw new HttpError(400, "Cursor akun tidak valid.");
  const [nextCursor, ids] = await redisCommand(env, "SSCAN", "accounts", cursor, "COUNT", "50");
  if (!Array.isArray(ids)) throw new HttpError(503, "Daftar akun tidak tersedia.");
  const users = [];
  for (const id of ids) {
    const serializedAccount = await redisCommand(env, "GET", `account:${id}`);
    if (!serializedAccount) continue;
    try {
      const account = JSON.parse(serializedAccount);
      users.push({ id: account.id, username: account.username, createdAt: account.createdAt });
    } catch {
      throw new HttpError(503, "Data akun tidak valid.");
    }
  }
  return { users, cursor: String(nextCursor) };
}

export async function revokeUserSessions(env, username) {
  const normalizedUsername = normalizeUsername(username);
  const userId = await redisCommand(env, "GET", `username:${normalizedUsername}`);
  if (!userId) throw new HttpError(404, "Akun tidak ditemukan.");
  const version = await redisCommand(
    env,
    "EVAL",
    INCREMENT_SESSION_VERSION_SCRIPT,
    "1",
    `account:${userId}`,
  );
  if (Number(version) === 0) throw new HttpError(404, "Akun tidak ditemukan.");
  return { revoked: true };
}

export async function authenticateAdmin(env, request) {
  await rateLimit(env, request, "admin", 20);
  const authorization = request.headers.get("Authorization") || "";
  const match = /^Basic ([A-Za-z0-9+/]+=*)$/.exec(authorization);
  if (!match) throw new HttpError(401, "Autentikasi super-admin diperlukan.");
  let decoded;
  try {
    const binary = atob(match[1]);
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(binary, (character) => character.charCodeAt(0)),
    );
  } catch {
    throw new HttpError(401, "Autentikasi super-admin gagal.");
  }
  const separator = decoded.indexOf(":");
  if (separator < 0) throw new HttpError(401, "Autentikasi super-admin gagal.");
  const username = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);
  if (username.length > 128 || password.length > 256) {
    throw new HttpError(401, "Autentikasi super-admin gagal.");
  }
  const [expectedUsername, expectedPassword] = await Promise.all([
    readSecret(env.SUPER_ADMIN_USERNAME, "SUPER_ADMIN_USERNAME"),
    readSecret(env.SUPER_ADMIN_PASSWORD, "SUPER_ADMIN_PASSWORD"),
  ]);
  if (expectedUsername.includes(":")) {
    throw new HttpError(500, "Konfigurasi username super-admin tidak valid.");
  }
  const usernameMatches = constantTimeEqual(username, expectedUsername);
  const passwordMatches = constantTimeEqual(password, expectedPassword);
  if (!usernameMatches || !passwordMatches) {
    throw new HttpError(401, "Autentikasi super-admin gagal.");
  }
}
