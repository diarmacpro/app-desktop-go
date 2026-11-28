import { HttpError } from "./errors.js";

export const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,32}$/;

export function normalizeUsername(value) {
  if (typeof value !== "string" || !USERNAME_PATTERN.test(value)) {
    throw new HttpError(400, "Username harus berisi 3-32 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.");
  }
  return value.toLowerCase();
}

export async function readJSON(request, maxBytes = 16_384) {
  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Content-Type harus application/json.");
  }
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > maxBytes) throw new HttpError(413, "Request terlalu besar.");
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > maxBytes) {
    throw new HttpError(413, "Request terlalu besar.");
  }
  try {
    const parsed = JSON.parse(body);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("JSON body must be an object");
    }
    return parsed;
  } catch {
    throw new HttpError(400, "Body JSON tidak valid.");
  }
}

export function validateRegistrationPassword(password) {
  if (
    typeof password !== "string" ||
    password.length < 6 ||
    password.length > 256 ||
    !/[A-Za-z]/.test(password) ||
    !/[0-9]/.test(password)
  ) {
    throw new HttpError(400, "Password minimal 6 karakter, harus berisi huruf dan angka, serta maksimal 256 karakter.");
  }
}

export function validateLoginPassword(password) {
  if (typeof password !== "string" || password.length < 1 || password.length > 256) {
    throw new HttpError(400, "Password tidak valid.");
  }
}
