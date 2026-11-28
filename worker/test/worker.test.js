import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import worker from "../src/index.js";
import { hashPassword } from "../src/passwords.js";

class FakeRedis {
  constructor() {
    this.values = new Map();
    this.sets = new Map();
    this.expirations = new Map();
    this.fail = false;
  }

  current(key) {
    const expiresAt = this.expirations.get(key);
    if (expiresAt && expiresAt <= Date.now()) {
      this.values.delete(key);
      this.sets.delete(key);
      this.expirations.delete(key);
      return null;
    }
    return this.values.get(key) ?? null;
  }

  async fetch(_url, init) {
    if (this.fail) return new Response("unavailable", { status: 503 });
    const command = JSON.parse(init.body);
    const [name, ...args] = command;
    let result;
    switch (String(name).toUpperCase()) {
      case "PING":
        result = "PONG";
        break;
      case "GET":
        result = this.current(args[0]);
        break;
      case "SET": {
        const [key, value, ...options] = args;
        if (options.includes("NX") && this.current(key) !== null) {
          result = null;
          break;
        }
        this.values.set(key, value);
        const expireIndex = options.indexOf("EX");
        const millisecondExpireIndex = options.indexOf("PX");
        if (expireIndex >= 0) this.expirations.set(key, Date.now() + Number(options[expireIndex + 1]) * 1000);
        if (millisecondExpireIndex >= 0) this.expirations.set(key, Date.now() + Number(options[millisecondExpireIndex + 1]));
        result = "OK";
        break;
      }
      case "DEL": {
        result = 0;
        for (const key of args) {
          if (this.current(key) !== null) result += 1;
          this.values.delete(key);
          this.sets.delete(key);
          this.expirations.delete(key);
        }
        break;
      }
      case "SADD": {
        const [key, ...members] = args;
        if (!this.sets.has(key)) this.sets.set(key, new Set());
        const set = this.sets.get(key);
        result = 0;
        for (const member of members) {
          if (!set.has(member)) result += 1;
          set.add(member);
        }
        break;
      }
      case "SREM": {
        const [key, ...members] = args;
        const set = this.sets.get(key);
        result = 0;
        for (const member of members) {
          if (set?.delete(member)) result += 1;
        }
        break;
      }
      case "SMEMBERS":
        result = [...(this.sets.get(args[0]) || [])];
        break;
      case "SSCAN": {
        const members = [...(this.sets.get(args[0]) || [])];
        const offset = Number(args[1]);
        const countIndex = args.indexOf("COUNT");
        const count = countIndex >= 0 ? Number(args[countIndex + 1]) : 10;
        const page = members.slice(offset, offset + count);
        const nextOffset = offset + page.length >= members.length ? "0" : String(offset + page.length);
        result = [nextOffset, page];
        break;
      }
      case "EVAL":
        result = this.evaluate(args);
        break;
      default:
        return Response.json({ error: `Unsupported fake command: ${name}` }, { status: 400 });
    }
    return Response.json({ result });
  }

  evaluate([script, keyCountText, ...values]) {
    const keyCount = Number(keyCountText);
    const keys = values.slice(0, keyCount);
    const args = values.slice(keyCount);
    if (script.includes("-- rate-limit")) {
      const key = keys[0];
      const count = Number(this.current(key) || 0) + 1;
      this.values.set(key, String(count));
      if (count === 1) this.expirations.set(key, Date.now() + Number(args[0]) * 1000);
      return count;
    }
    if (script.includes("-- register-account")) {
      if (this.current(keys[2]) !== null) return -2;
      if (this.current(keys[0]) === null) return -1;
      this.values.delete(keys[0]);
      this.expirations.delete(keys[0]);
      const metadata = this.current(keys[1]);
      if (metadata) {
        const parsed = JSON.parse(metadata);
        parsed.claimedAt = args[3];
        this.values.set(keys[1], JSON.stringify(parsed));
      }
      this.values.set(keys[2], args[0]);
      this.values.set(keys[3], args[1]);
      if (!this.sets.has(keys[4])) this.sets.set(keys[4], new Set());
      this.sets.get(keys[4]).add(args[0]);
      return 1;
    }
    if (script.includes("-- create-invite")) {
      if (this.current(keys[0]) !== null) return 0;
      const expiresAt = Date.now() + Number(args[0]) * 1000;
      this.values.set(keys[0], "1");
      this.values.set(keys[1], args[1]);
      this.expirations.set(keys[0], expiresAt);
      this.expirations.set(keys[1], expiresAt);
      if (!this.sets.has(keys[2])) this.sets.set(keys[2], new Set());
      this.sets.get(keys[2]).add(args[2]);
      return 1;
    }
    if (script.includes("-- increment-session-version")) {
      const serialized = this.current(keys[0]);
      if (!serialized) return 0;
      const account = JSON.parse(serialized);
      account.sessionVersion = (account.sessionVersion || 0) + 1;
      this.values.set(keys[0], JSON.stringify(account));
      return account.sessionVersion;
    }
    throw new Error("Unrecognized Lua script in fake Redis");
  }
}

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function createEnvironment() {
  const redis = new FakeRedis();
  globalThis.fetch = redis.fetch.bind(redis);
  const secret = (value) => ({ get: async () => value });
  return {
    redis,
    env: {
      APP_ORIGIN: "http://127.0.0.1:43127",
      INVITE_TTL_SECONDS: "600",
      MAX_TEXT_LENGTH: "10000",
      UPSTASH_REDIS_REST_URL: secret("https://fake-upstash.test"),
      UPSTASH_REDIS_REST_TOKEN: secret("fake-token"),
      SUPER_ADMIN_USERNAME: secret("admin"),
      SUPER_ADMIN_PASSWORD: secret("admin-test-password"),
    },
  };
}

async function call(env, path, { method = "GET", body, authorization, origin = env.APP_ORIGIN } = {}) {
  const headers = new Headers();
  if (origin) headers.set("Origin", origin);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (authorization) headers.set("Authorization", authorization);
  const request = new Request(`https://worker.test${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return worker.fetch(request, env);
}

function basic(username, password) {
  return `Basic ${btoa(`${username}:${password}`)}`;
}

test("invite registration, private text, six-hour session, and revoke flow", async () => {
  const { env, redis } = createEnvironment();
  const adminAuth = basic("admin", "admin-test-password");

  const inviteResponse = await call(env, "/v1/admin/invites", {
    method: "POST",
    body: {},
    authorization: adminAuth,
  });
  assert.equal(inviteResponse.status, 201);
  const invite = await inviteResponse.json();
  assert.equal(invite.expiresInSeconds, 600);
  assert.ok(invite.code);
  assert.ok(invite.reference);

  const pendingInvites = await call(env, "/v1/admin/invites", { authorization: adminAuth });
  const pendingList = await pendingInvites.json();
  assert.equal(pendingList.invites.length, 1);
  assert.equal(pendingList.invites[0].status, "unclaimed");
  assert.ok(pendingList.invites[0].remainingSeconds > 0);
  assert.equal(pendingList.invites[0].reference, invite.reference);
  assert.equal(JSON.stringify(pendingList).includes(invite.code), false);

  const registration = await call(env, "/v1/register", {
    method: "POST",
    body: { inviteCode: invite.code, username: "alice", password: "alice1!" },
  });
  assert.equal(registration.status, 201);
  const accountId = redis.values.get("username:alice");
  const savedAccount = JSON.parse(redis.values.get(`account:${accountId}`));
  assert.match(savedAccount.passwordHash, /^pbkdf2-sha256\$/);
  assert.ok(Number(savedAccount.passwordHash.split("$")[1]) <= 100_000);
  assert.notEqual(savedAccount.passwordHash, "a-long-test-password");
  assert.ok(![...redis.values.values()].includes(invite.code));

  const claimedInvites = await call(env, "/v1/admin/invites", { authorization: adminAuth });
  const claimedList = await claimedInvites.json();
  assert.equal(claimedList.invites[0].status, "claimed");
  assert.ok(claimedList.invites[0].remainingSeconds > 0);

  const replay = await call(env, "/v1/register", {
    method: "POST",
    body: { inviteCode: invite.code, username: "alice2", password: "alice2!" },
  });
  assert.equal(replay.status, 400);

  const loginResponse = await call(env, "/v1/login", {
    method: "POST",
    body: { username: "alice", password: "alice1!" },
  });
  assert.equal(loginResponse.status, 200);
  const session = await loginResponse.json();
  assert.equal(session.expiresInSeconds, 21_600);
  assert.ok(![...redis.values.values()].includes(session.token));

  const saved = await call(env, "/v1/text", {
    method: "PUT",
    body: { text: "Teks pribadi Alice" },
    authorization: `Bearer ${session.token}`,
  });
  assert.equal(saved.status, 200);

  const read = await call(env, "/v1/text", { authorization: `Bearer ${session.token}` });
  assert.deepEqual(await read.json(), { exists: true, text: "Teks pribadi Alice" });

  const users = await call(env, "/v1/admin/users", { authorization: adminAuth });
  const listedUsers = (await users.json()).users;
  assert.deepEqual(listedUsers.map((user) => user.username), ["alice"]);
  assert.ok(!JSON.stringify(listedUsers).includes("passwordHash"));

  const secondInviteResponse = await call(env, "/v1/admin/invites", {
    method: "POST",
    body: {},
    authorization: adminAuth,
  });
  const secondInvite = await secondInviteResponse.json();
  const secondRegistration = await call(env, "/v1/register", {
    method: "POST",
    body: { inviteCode: secondInvite.code, username: "bob", password: "bob123" },
  });
  assert.equal(secondRegistration.status, 201);
  const bobLogin = await call(env, "/v1/login", {
    method: "POST",
    body: { username: "bob", password: "bob123" },
  });
  const bobSession = await bobLogin.json();
  const bobText = await call(env, "/v1/text", { authorization: `Bearer ${bobSession.token}` });
  assert.deepEqual(await bobText.json(), { exists: false, text: "" });
  const bobSave = await call(env, "/v1/text", {
    method: "PUT",
    body: { text: "Teks pribadi Bob" },
    authorization: `Bearer ${bobSession.token}`,
  });
  assert.equal(bobSave.status, 200);
  const aliceStillOwnsText = await call(env, "/v1/text", { authorization: `Bearer ${session.token}` });
  assert.deepEqual(await aliceStillOwnsText.json(), { exists: true, text: "Teks pribadi Alice" });

  const secondAliceLogin = await call(env, "/v1/login", {
    method: "POST",
    body: { username: "alice", password: "alice1!" },
  });
  const secondAliceSession = await secondAliceLogin.json();

  const revoked = await call(env, "/v1/admin/users/alice/revoke-sessions", {
    method: "POST",
    body: {},
    authorization: adminAuth,
  });
  assert.equal(revoked.status, 200);

  const staleSession = await call(env, "/v1/text", { authorization: `Bearer ${session.token}` });
  assert.equal(staleSession.status, 401);
  const secondStaleSession = await call(env, "/v1/text", { authorization: `Bearer ${secondAliceSession.token}` });
  assert.equal(secondStaleSession.status, 401);
  const bobStillAuthenticated = await call(env, "/v1/text", { authorization: `Bearer ${bobSession.token}` });
  assert.equal(bobStillAuthenticated.status, 200);

  const relogin = await call(env, "/v1/login", {
    method: "POST",
    body: { username: "alice", password: "alice1!" },
  });
  assert.equal(relogin.status, 200);
  const newSession = await relogin.json();
  const logoutResponse = await call(env, "/v1/logout", {
    method: "POST",
    body: {},
    authorization: `Bearer ${newSession.token}`,
  });
  assert.equal(logoutResponse.status, 200);
  const loggedOut = await call(env, "/v1/text", { authorization: `Bearer ${newSession.token}` });
  assert.equal(loggedOut.status, 401);
});

test("worker reports redis failure without exposing details", async () => {
  const { env, redis } = createEnvironment();
  redis.fail = true;
  const response = await call(env, "/v1/status");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { worker: "ok", redis: "unavailable" });
});

test("worker rejects unapproved browser origins", async () => {
  const { env } = createEnvironment();
  const response = await call(env, "/v1/status", { origin: "https://attacker.example" });
  assert.equal(response.status, 403);
});

test("registration requires six characters with a letter and digit but allows symbols", async () => {
  const { env } = createEnvironment();
  const shortPassword = await call(env, "/v1/register", {
    method: "POST",
    body: { inviteCode: "abcdefghijklmnopqrstuvwx", username: "alice", password: "a1b2!" },
  });
  assert.equal(shortPassword.status, 400);
  const missingDigit = await call(env, "/v1/register", {
    method: "POST",
    body: { inviteCode: "abcdefghijklmnopqrstuvwx", username: "alice", password: "abcdef" },
  });
  assert.equal(missingDigit.status, 400);
  const missingLetter = await call(env, "/v1/register", {
    method: "POST",
    body: { inviteCode: "abcdefghijklmnopqrstuvwx", username: "alice", password: "123456" },
  });
  assert.equal(missingLetter.status, 400);
  const tooLongPassword = await call(env, "/v1/register", {
    method: "POST",
    body: { inviteCode: "abcdefghijklmnopqrstuvwx", username: "alice", password: `a1${"x".repeat(255)}` },
  });
  assert.equal(tooLongPassword.status, 400);
});

test("existing accounts with longer passwords can still log in", async () => {
  const { env, redis } = createEnvironment();
  const password = "legacy-long-password";
  const passwordHash = await hashPassword(password);
  const account = {
    id: "legacy-user",
    username: "legacy",
    passwordHash,
    sessionVersion: 0,
    createdAt: new Date().toISOString(),
  };
  redis.values.set("username:legacy", account.id);
  redis.values.set(`account:${account.id}`, JSON.stringify(account));

  const response = await call(env, "/v1/login", {
    method: "POST",
    body: { username: account.username, password },
  });
  assert.equal(response.status, 200);
});
