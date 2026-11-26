import { HttpError } from "./errors.js";

export async function readSecret(binding, name) {
  if (typeof binding === "string" && binding.length > 0) return binding;
  if (!binding || typeof binding.get !== "function") {
    throw new Error(`Missing Cloudflare Secrets Store binding: ${name}`);
  }
  const value = await binding.get();
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Empty Cloudflare Secrets Store binding: ${name}`);
  }
  return value;
}

export async function redisCommand(env, ...command) {
  const [url, token] = await Promise.all([
    readSecret(env.UPSTASH_REDIS_REST_URL, "UPSTASH_REDIS_REST_URL"),
    readSecret(env.UPSTASH_REDIS_REST_TOKEN, "UPSTASH_REDIS_REST_TOKEN"),
  ]);
  let endpoint;
  try {
    endpoint = new URL(url);
  } catch {
    throw new Error("Invalid Upstash REST URL configuration");
  }
  if (
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    (endpoint.pathname !== "/" && endpoint.pathname !== "") ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error("Upstash REST URL must use HTTPS and contain no user info");
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new HttpError(503, "Penyimpanan data tidak dapat dijangkau.");
  }

  if (!response.ok) {
    throw new HttpError(503, "Penyimpanan data menolak permintaan.");
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new HttpError(503, "Respons penyimpanan data tidak valid.");
  }
  if (payload.error) {
    throw new HttpError(503, "Operasi penyimpanan data gagal.");
  }
  return payload.result;
}

export async function pingRedis(env) {
  await redisCommand(env, "PING");
  return true;
}
