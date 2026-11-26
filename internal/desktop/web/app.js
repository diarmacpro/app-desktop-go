"use strict";

const SESSION_KEY = "desktop.session";
const WORKER_KEY = "desktop.worker";
const USER_KEY = "desktop.username";
const $ = (selector) => document.querySelector(selector);

let workerURL = "";
let adminAuthorization = "";
let userCursor = "0";

function showNotice(message, isError = false) {
  const notice = $("#notice");
  notice.textContent = message;
  notice.classList.toggle("error", isError);
  notice.hidden = !message;
}

function setStatus(name, state) {
  const element = $(`#${name}-status`);
  const text = state === "ok" ? "terhubung" : state === "down" ? "tidak tersedia" : "tidak diketahui";
  element.textContent = `${name === "worker" ? "Worker" : "Redis"}: ${text}`;
  element.className = `status ${state}`;
}

async function request(path, { method = "GET", body, token, admin = false } = {}) {
  if (!workerURL) throw new Error("URL Cloudflare Worker belum dikonfigurasi untuk build ini.");
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  if (admin && adminAuthorization) headers.Authorization = adminAuthorization;

  const response = await fetch(`${workerURL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Worker mengirim respons yang tidak dapat dibaca.");
  }
  if (!response.ok) throw new Error(payload.error || `Permintaan gagal (${response.status}).`);
  return payload;
}

async function refreshHealth() {
  if (!workerURL) {
    setStatus("worker", "down");
    setStatus("redis", "unknown");
    return;
  }
  try {
    const status = await request("/v1/status");
    setStatus("worker", status.worker === "ok" ? "ok" : "down");
    setStatus("redis", status.redis === "ok" ? "ok" : "down");
  } catch {
    setStatus("worker", "down");
    setStatus("redis", "unknown");
  }
}

function showLogin() {
  $("#auth-panel").hidden = false;
  $("#text-panel").hidden = true;
}

async function showText(token, username) {
  $("#auth-panel").hidden = true;
  $("#text-panel").hidden = false;
  $("#welcome").textContent = `Halo, ${username}`;
  try {
    const result = await request("/v1/text", { token });
    $("#text-value").value = result.text || "";
    $("#delete-text").disabled = !result.exists;
    showNotice("");
  } catch (error) {
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(USER_KEY);
    showLogin();
    showNotice(error.message, true);
  }
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function basicAuthorization(username, password) {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((item) => item.classList.toggle("active", item === tab));
    document.querySelectorAll(".panel-view").forEach((panel) => { panel.hidden = panel.id !== tab.dataset.panel; });
    showNotice("");
  });
});

$("#login-panel").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const result = await request("/v1/login", { method: "POST", body: formValues(form) });
    sessionStorage.setItem(SESSION_KEY, result.token);
    sessionStorage.setItem(USER_KEY, result.username);
    form.reset();
    await showText(result.token, result.username);
  } catch (error) {
    showNotice(error.message, true);
  }
});

$("#register-panel").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await request("/v1/register", { method: "POST", body: formValues(form) });
    form.reset();
    document.querySelector('[data-panel="login-panel"]').click();
    showNotice("Akun berhasil dibuat. Silakan login.");
  } catch (error) {
    showNotice(error.message, true);
  }
});

$("#admin-login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const credentials = formValues(event.currentTarget);
  adminAuthorization = basicAuthorization(credentials.username, credentials.password);
  try {
    await request("/v1/admin/users", { admin: true });
    $("#admin-login").reset();
    $("#admin-login").hidden = true;
    $("#admin-tools").hidden = false;
    await loadUsers(true);
    showNotice("Mode admin aktif.");
  } catch (error) {
    adminAuthorization = "";
    showNotice(error.message, true);
  }
});

async function loadUsers(reset = false) {
  if (reset) {
    userCursor = "0";
    $("#user-list").replaceChildren();
  }
  const result = await request(`/v1/admin/users?cursor=${encodeURIComponent(userCursor)}`, { admin: true });
  const list = $("#user-list");
  for (const user of result.users) {
    const row = document.createElement("div");
    row.className = "user-row";
    const name = document.createElement("span");
    name.textContent = user.username;
    const revoke = document.createElement("button");
    revoke.type = "button";
    revoke.className = "danger";
    revoke.textContent = "Cabut semua sesi";
    revoke.addEventListener("click", async () => {
      if (!window.confirm(`Cabut semua sesi aktif milik ${user.username}? Akun tetap dapat login kembali.`)) return;
      try {
        await request(`/v1/admin/users/${encodeURIComponent(user.username)}/revoke-sessions`, {
          method: "POST",
          admin: true,
          body: {},
        });
        showNotice(`Semua sesi ${user.username} sudah dicabut.`);
      } catch (error) {
        showNotice(error.message, true);
      }
    });
    row.append(name, revoke);
    list.append(row);
  }
  userCursor = result.cursor;
  $("#load-more-users").hidden = userCursor === "0";
}

$("#create-invite").addEventListener("click", async () => {
  try {
    const result = await request("/v1/admin/invites", { method: "POST", admin: true, body: {} });
    const output = $("#invite-result");
    output.textContent = `Bagikan kode ini sekali saja. Berlaku ${result.expiresInSeconds} detik: ${result.code}`;
    output.hidden = false;
    await loadUsers(true);
    showNotice("Kode undangan dibuat. Simpan atau bagikan sekarang; kode tidak dapat ditampilkan kembali.");
  } catch (error) {
    showNotice(error.message, true);
  }
});

$("#admin-logout").addEventListener("click", () => {
  adminAuthorization = "";
  $("#admin-tools").hidden = true;
  $("#admin-login").hidden = false;
  $("#invite-result").hidden = true;
  $("#user-list").replaceChildren();
  $("#load-more-users").hidden = true;
  showNotice("Mode admin keluar.");
});

$("#load-more-users").addEventListener("click", async () => {
  try {
    await loadUsers();
  } catch (error) {
    showNotice(error.message, true);
  }
});

$("#text-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const token = sessionStorage.getItem(SESSION_KEY);
  try {
    const result = await request("/v1/text", {
      method: "PUT",
      token,
      body: { text: $("#text-value").value },
    });
    $("#delete-text").disabled = !result.exists;
    showNotice("Teks berhasil disimpan.");
  } catch (error) {
    showNotice(error.message, true);
  }
});

$("#delete-text").addEventListener("click", async () => {
  const token = sessionStorage.getItem(SESSION_KEY);
  try {
    await request("/v1/text", { method: "DELETE", token });
    $("#text-value").value = "";
    $("#delete-text").disabled = true;
    showNotice("Teks berhasil dihapus.");
  } catch (error) {
    showNotice(error.message, true);
  }
});

$("#logout").addEventListener("click", async () => {
  const token = sessionStorage.getItem(SESSION_KEY);
  try {
    await request("/v1/logout", { method: "POST", token, body: {} });
  } catch {
    // Local logout still clears the browser-held token if Worker is unavailable.
  }
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(USER_KEY);
  showLogin();
  showNotice("Anda sudah logout.");
});

async function start() {
  try {
    const configResponse = await fetch("/config.json", { cache: "no-store" });
    const config = await configResponse.json();
    workerURL = (config.workerUrl || "").replace(/\/+$/, "");
  } catch {
    showNotice("Konfigurasi aplikasi lokal tidak dapat dibaca.", true);
  }
  await refreshHealth();
  if (!workerURL) showNotice("URL Cloudflare Worker belum dikonfigurasi untuk build ini.", true);
  setInterval(refreshHealth, 30_000);

  const token = sessionStorage.getItem(SESSION_KEY);
  const username = sessionStorage.getItem(USER_KEY);
  if (token && username) await showText(token, username);
}

start();
