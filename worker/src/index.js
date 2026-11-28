import {
  authenticate,
  authenticateAdmin,
  createAccount,
  createInvite,
  listInvites,
  listUsers,
  login,
  logout,
  rateLimit,
  revokeUserSessions,
} from "./auth.js";
import { HttpError } from "./errors.js";
import { pingRedis, redisCommand } from "./redis.js";
import { normalizeUsername, readJSON } from "./validation.js";

const MAX_BODY_BYTES = 65_536;

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

function applyCors(request, env) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== env.APP_ORIGIN) {
    throw new HttpError(403, "Origin tidak diizinkan.");
  }
  const headers = {};
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
    headers["Access-Control-Max-Age"] = "600";
    headers.Vary = "Origin";
  }
  return headers;
}

async function handleRequest(request, env, corsHeaders) {
  if (request.method === "OPTIONS") {
    if (!request.headers.get("Origin")) throw new HttpError(403, "Origin tidak diizinkan.");
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/v1/status" && request.method === "GET") {
    let redis = "unavailable";
    try {
      await pingRedis(env);
      redis = "ok";
    } catch {
      redis = "unavailable";
    }
    return jsonResponse({ worker: "ok", redis }, 200, corsHeaders);
  }

  if (path === "/v1/register" && request.method === "POST") {
    await rateLimit(env, request, "register", 5);
    const body = await readJSON(request, MAX_BODY_BYTES);
    const result = await createAccount(env, body);
    return jsonResponse(result, 201, corsHeaders);
  }

  if (path === "/v1/login" && request.method === "POST") {
    await rateLimit(env, request, "login", 10);
    const body = await readJSON(request, MAX_BODY_BYTES);
    const result = await login(env, body.username, body.password);
    return jsonResponse(result, 200, corsHeaders);
  }

  if (path === "/v1/logout" && request.method === "POST") {
    const session = await authenticate(env, request);
    await logout(env, session);
    return jsonResponse({ loggedOut: true }, 200, corsHeaders);
  }

  if (path === "/v1/text" && request.method === "GET") {
    const session = await authenticate(env, request);
    const text = await redisCommand(env, "GET", `text:${session.userId}`);
    return jsonResponse({ exists: text !== null, text: text || "" }, 200, corsHeaders);
  }

  if (path === "/v1/text" && request.method === "PUT") {
    const session = await authenticate(env, request);
    const body = await readJSON(request, MAX_BODY_BYTES);
    const maximum = Number(env.MAX_TEXT_LENGTH || 10_000);
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 100_000) {
      throw new HttpError(500, "Konfigurasi batas teks tidak valid.");
    }
    if (typeof body.text !== "string" || body.text.length > maximum) {
      throw new HttpError(400, `Teks harus berupa string maksimal ${maximum} karakter.`);
    }
    await redisCommand(env, "SET", `text:${session.userId}`, body.text);
    return jsonResponse({ exists: true }, 200, corsHeaders);
  }

  if (path === "/v1/text" && request.method === "DELETE") {
    const session = await authenticate(env, request);
    await redisCommand(env, "DEL", `text:${session.userId}`);
    return jsonResponse({ exists: false }, 200, corsHeaders);
  }

  if (path === "/v1/admin/invites" && request.method === "POST") {
    await authenticateAdmin(env, request);
    await readJSON(request, MAX_BODY_BYTES);
    const invite = await createInvite(env);
    return jsonResponse(invite, 201, corsHeaders);
  }

  if (path === "/v1/admin/invites" && request.method === "GET") {
    await authenticateAdmin(env, request);
    return jsonResponse(await listInvites(env, url.searchParams.get("cursor") || "0"), 200, corsHeaders);
  }

  if (path === "/v1/admin/users" && request.method === "GET") {
    await authenticateAdmin(env, request);
    return jsonResponse(await listUsers(env, url.searchParams.get("cursor") || "0"), 200, corsHeaders);
  }

  const revokeMatch = /^\/v1\/admin\/users\/([^/]+)\/revoke-sessions$/.exec(path);
  if (revokeMatch && request.method === "POST") {
    await authenticateAdmin(env, request);
    await readJSON(request, MAX_BODY_BYTES);
    let username;
    try {
      username = decodeURIComponent(revokeMatch[1]);
    } catch {
      throw new HttpError(400, "Username tidak valid.");
    }
    normalizeUsername(username);
    return jsonResponse(await revokeUserSessions(env, username), 200, corsHeaders);
  }

  throw new HttpError(404, "Endpoint tidak ditemukan.");
}

export default {
  async fetch(request, env) {
    let corsHeaders = {};
    try {
      corsHeaders = applyCors(request, env);
      return await handleRequest(request, env, corsHeaders);
    } catch (error) {
      if (error instanceof HttpError) {
        return jsonResponse({ error: error.message }, error.status, corsHeaders);
      }
      console.error(
        "Unhandled Worker request error",
        request.method,
        new URL(request.url).pathname,
        error?.name || "Error",
      );
      return jsonResponse({ error: "Terjadi kesalahan internal." }, 500, corsHeaders);
    }
  },
};

export { applyCors, handleRequest };
