"use strict";

const SESSION_KEY = "desktop.session";
const WORKER_KEY = "desktop.worker";
const USER_KEY = "desktop.username";
const $ = (selector) => document.querySelector(selector);

let workerURL = "";
let adminAuthorization = "";
let userCursor = "0";
let inviteCursor = "0";
let currentInviteCode = "";
let currentInviteReference = "";
let inviteCodeRevealed = false;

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
    await Promise.all([loadUsers(true), loadInvites(true)]);
    showNotice("Mode admin aktif.");
  } catch (error) {
    adminAuthorization = "";
    $("#admin-tools").hidden = true;
    $("#admin-login").hidden = false;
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

function formatRemainingTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes === 0) return `${remainder} dtk`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours === 0) return `${minutes} mnt ${remainder} dtk`;
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  if (days === 0) return `${hours} jam ${remainingMinutes} mnt`;
  return `${days} hari ${remainingHours} jam`;
}

function updateInviteCountdowns() {
  document.querySelectorAll("[data-invite-expires-at]").forEach((countdown) => {
    const remaining = Math.max(0, Math.ceil((Number(countdown.dataset.inviteExpiresAt) - Date.now()) / 1000));
    const row = countdown.closest(".invite-row");
    const status = row.querySelector(".invite-status");
    countdown.textContent = remaining === 0 ? "Kedaluwarsa" : formatRemainingTime(remaining);
    if (row.dataset.inviteStatus === "unclaimed") {
      status.textContent = remaining === 0 ? "Kedaluwarsa" : "Belum diklaim";
    }
  });
}

async function loadInvites(reset = false) {
  if (reset) {
    inviteCursor = "0";
    $("#invite-list").replaceChildren();
  }
  const result = await request(`/v1/admin/invites?cursor=${encodeURIComponent(inviteCursor)}`, { admin: true });
  const list = $("#invite-list");
  if (reset && result.invites.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "Belum ada undangan aktif.";
    list.append(empty);
  }
  for (const invite of result.invites) {
    const row = document.createElement("div");
    row.className = "invite-row";
    row.dataset.inviteStatus = invite.status;

    const reference = document.createElement("span");
    reference.className = "invite-reference";
    reference.textContent = `ID ${invite.reference}`;

    const status = document.createElement("span");
    status.className = "invite-status";
    status.textContent = invite.status === "claimed" ? "Sudah diklaim" : "Belum diklaim";

    const remaining = document.createElement("span");
    remaining.dataset.inviteExpiresAt = String(Date.now() + invite.remainingSeconds * 1000);

    row.append(reference, status, remaining);
    list.append(row);
  }
  inviteCursor = result.cursor;
  $("#load-more-invites").hidden = inviteCursor === "0";
  updateInviteCountdowns();
}

$("#create-invite").addEventListener("click", async () => {
  let result;
  try {
    result = await request("/v1/admin/invites", { method: "POST", admin: true, body: {} });
  } catch (error) {
    showNotice(error.message, true);
    return;
  }
  currentInviteCode = result.code;
  currentInviteReference = result.reference;
  inviteCodeRevealed = false;
  $("#invite-code-value").textContent = `Kode •••••••••••••••••••••••••••••••• · ID ${currentInviteReference}`;
  $("#toggle-invite-code").textContent = "Lihat kode";
  $("#toggle-invite-code").setAttribute("aria-pressed", "false");
  $("#invite-result").hidden = false;
  try {
    await loadInvites(true);
    showNotice(`Kode undangan dibuat. Berlaku ${formatRemainingTime(result.expiresInSeconds)}; simpan atau bagikan sebelum meninggalkan halaman.`);
  } catch (error) {
    showNotice(`Kode undangan dibuat, tetapi daftar gagal diperbarui: ${error.message}`, true);
  }
});

$("#toggle-invite-code").addEventListener("click", () => {
  if (!currentInviteCode) return;
  inviteCodeRevealed = !inviteCodeRevealed;
  $("#invite-code-value").textContent = inviteCodeRevealed
    ? `Kode ${currentInviteCode}`
    : `Kode •••••••••••••••••••••••••••••••• · ID ${currentInviteReference}`;
  $("#toggle-invite-code").textContent = inviteCodeRevealed ? "Sembunyikan kode" : "Lihat kode";
  $("#toggle-invite-code").setAttribute("aria-pressed", String(inviteCodeRevealed));
});

$("#admin-logout").addEventListener("click", () => {
  adminAuthorization = "";
  currentInviteCode = "";
  currentInviteReference = "";
  inviteCodeRevealed = false;
  $("#admin-tools").hidden = true;
  $("#admin-login").hidden = false;
  $("#invite-result").hidden = true;
  $("#user-list").replaceChildren();
  $("#invite-list").replaceChildren();
  $("#load-more-users").hidden = true;
  $("#load-more-invites").hidden = true;
  showNotice("Mode admin keluar.");
});

$("#load-more-users").addEventListener("click", async () => {
  try {
    await loadUsers();
  } catch (error) {
    showNotice(error.message, true);
  }
});

$("#load-more-invites").addEventListener("click", async () => {
  try {
    await loadInvites();
  } catch (error) {
    showNotice(error.message, true);
  }
});

$("#refresh-invites").addEventListener("click", async () => {
  try {
    await loadInvites(true);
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
  setInterval(updateInviteCountdowns, 1_000);

  const token = sessionStorage.getItem(SESSION_KEY);
  const username = sessionStorage.getItem(USER_KEY);
  if (token && username) await showText(token, username);
}

start();
