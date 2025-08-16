// ===== helpers =====
const $ = (id) => document.getElementById(id);

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab");
  return await chrome.tabs.sendMessage(tab.id, message);
}

function nowTs() {
  const d = new Date(),
    p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function toCSV(rows) {
  const esc = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const head = ["timestamp", "action", "handle", "before", "scrolled", "mode", "reason"];
  const lines = [head.map(esc).join(",")];
  for (const r of rows) {
    lines.push([r.ts, r.action, r.handle, r.before || "", r.scrolled || "", r.mode || "", r.reason || ""].map(esc).join(","));
  }
  return lines.join("\n");
}
function downloadCSV(name, text) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 0);
}

function addLoadingAnimation(btn, ms = 800) {
  if (!btn) return;
  btn.classList.add("loading");
  setTimeout(() => btn.classList.remove("loading"), ms);
}

// ===== UI refs =====
const btnUnfScr = $("unfollowScroll");
const btnJustScr = $("justScroll");
const btnRepost = $("btnRepost");
const btnLike = $("btnLike");
const curHandle = $("curHandle");
const curState = $("curState");

const cntAll = $("cntAll"),
  cntOk = $("cntOk"),
  cntRepost = $("cntRepost"),
  cntLike = $("cntLike"),
  cntSkip = $("cntSkip"),
  cntFail = $("cntFail"),
  cntFollow = $("cntFollow"); // optional di HTML

const btnExport = $("export"),
  btnClear = $("clear"),
  table = $("logTable");

// avatar refs (pastikan ada di HTML)
const avatarImg = $("avatarImg");
const avatarText = $("avatarText");
const userAvatar = $("userAvatar");

// ===== state =====
let logs = [];
let currentFollowing = false; // NEW: status follow video aktif
let pollTimer = null;

// ===== logs =====
function addLog(e) {
  logs.push(e);
  updateStats();
  renderLogs();
  chrome.storage.local.set({ TT_AH_LOGS: logs });
}
async function loadLogs() {
  const r = await chrome.storage.local.get(["TT_AH_LOGS"]);
  logs = Array.isArray(r.TT_AH_LOGS) ? r.TT_AH_LOGS : [];
  updateStats();
  renderLogs();
}
function updateStats() {
  if (cntAll) cntAll.textContent = logs.length;
  if (cntOk) cntOk.textContent = logs.filter((x) => x.action === "unfollowed").length;
  if (cntRepost) cntRepost.textContent = logs.filter((x) => x.action === "reposted" || x.action === "unreposted").length;
  if (cntLike) cntLike.textContent = logs.filter((x) => x.action === "liked" || x.action === "unliked").length;
  if (cntSkip) cntSkip.textContent = logs.filter((x) => x.action === "skipped").length;
  if (cntFail) cntFail.textContent = logs.filter((x) => x.action === "failed").length;
  if (cntFollow) cntFollow.textContent = logs.filter((x) => x.action === "followed").length;
}
function renderLogs() {
  if (!table) return;
  table.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (const it of [...logs].reverse()) {
    const row = document.createElement("div");
    row.className = "rowlog";
    const cls =
      it.action === "unfollowed"
        ? "log-action-ok"
        : it.action === "reposted"
        ? "log-action-repost"
        : it.action === "unreposted"
        ? "log-action-repost"
        : it.action === "liked"
        ? "log-action-like"
        : it.action === "unliked"
        ? "log-action-like"
        : it.action === "followed"
        ? "log-action-follow"
        : it.action === "skipped"
        ? "log-action-skip"
        : "log-action-fail";
    const reasonParts = [];
    if (it.before) reasonParts.push(`before:${it.before}`);
    if (it.scrolled) reasonParts.push(`via:${it.scrolled}`);
    if (it.mode) reasonParts.push(`mode:${it.mode}`);
    if (it.reason) reasonParts.push(it.reason);
    const reasonTxt = reasonParts.join(" | ");
    row.innerHTML = `
      <div class="log-ts">${it.ts}</div>
      <div class="${cls}">${it.action}</div>
      <div class="handle" title="${it.handle || "-"}">${it.handle || "-"}</div>
      <div class="reason" title="${reasonTxt}">${reasonTxt || "-"}</div>`;
    frag.appendChild(row);
  }
  table.appendChild(frag);
}

// ===== avatar & status =====
function initialsFromHandle(handle) {
  const h = (handle || "").replace(/^@/, "").trim();
  if (!h) return "?";
  const parts = h.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (h[0] + (h[1] || "")).toUpperCase();
}
function updateAvatar(handle, url) {
  if (!userAvatar) return;
  if (url) {
    if (avatarImg) {
      avatarImg.src = url;
      avatarImg.style.display = "block";
    }
    if (avatarText) {
      avatarText.textContent = "";
      avatarText.style.display = "none";
    }
    userAvatar.classList.remove("fallback");
  } else {
    if (avatarImg) {
      avatarImg.src = "";
      avatarImg.style.display = "none";
    }
    if (avatarText) {
      avatarText.textContent = initialsFromHandle(handle);
      avatarText.style.display = "flex";
    }
    userAvatar.classList.add("fallback");
  }
}
function updateStatus(status) {
  if (!curState) return;
  curState.textContent = `status: ${status}`;
  curState.classList.remove("ok", "warn");
  if (status === "Following") curState.classList.add("ok");
  if (status === "Not following") curState.classList.add("warn");
}

// ===== current peek =====
async function updateCurrent() {
  try {
    const res = await sendToActiveTab({ type: "TTUH_PEEK_CURRENT" });
    if (res?.ok) {
      const handle = res.handle || "@unknown";
      curHandle && (curHandle.textContent = handle);

      // avatar
      updateAvatar(handle, res.avatar);

      // status text
      const status = res.following ? "Following" : "Not following";
      updateStatus(status);

      // simpan state follow
      currentFollowing = !!res.following;

      // tombol utama adaptif
      if (currentFollowing) {
        btnUnfScr.textContent = "Unfollow + Scroll";
        btnUnfScr.title = "Berhenti mengikuti & lanjut scroll";
        btnUnfScr.classList.add("danger");
      } else {
        btnUnfScr.textContent = "Follow";
        btnUnfScr.title = "Ikuti akun ini";
        btnUnfScr.classList.remove("danger");
      }

      // like UI
      if (res.liked) {
        btnLike.classList.add("liked");
        btnLike.textContent = "❤️ Liked";
        btnLike.title = "Sudah di-like";
      } else {
        btnLike.classList.remove("liked");
        btnLike.textContent = "Like";
        btnLike.title = "";
      }

      // repost UI
      if (res.reposted) {
        btnRepost.classList.add("reposted");
        btnRepost.textContent = "🔄 Reposted";
        btnRepost.title = "Sudah direpost";
      } else {
        btnRepost.classList.remove("reposted");
        btnRepost.textContent = "Repost";
        btnRepost.title = "";
      }
    } else {
      curHandle && (curHandle.textContent = "@—");
      updateAvatar("", "");
      updateStatus(res?.reason || "unknown");
      currentFollowing = false;
      btnUnfScr.textContent = "Follow";
      btnUnfScr.title = "Ikuti akun ini";
      btnUnfScr.classList.remove("danger");
      btnLike.classList.remove("liked");
      btnLike.textContent = "Like";
      btnLike.title = "";
      btnRepost.classList.remove("reposted");
      btnRepost.textContent = "Repost";
      btnRepost.title = "";
    }
  } catch {
    curHandle && (curHandle.textContent = "@—");
    updateAvatar("", "");
    updateStatus("tab TikTok belum aktif");
    currentFollowing = false;
    btnUnfScr.textContent = "Follow";
    btnUnfScr.title = "Ikuti akun ini";
    btnUnfScr.classList.remove("danger");
    btnLike.classList.remove("liked");
    btnLike.textContent = "Like";
    btnLike.title = "";
    btnRepost.classList.remove("reposted");
    btnRepost.textContent = "Repost";
    btnRepost.title = "";
  }
}
function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(updateCurrent, 600);
}

// ===== actions =====
async function unfollowAndScroll() {
  addLoadingAnimation(btnUnfScr, 900);
  try {
    const res = await sendToActiveTab({ type: "TTUH_UNFOLLOW_CURRENT" });
    const ts = nowTs();
    if (res?.ok && res.action === "unfollowed") {
      addLog({ ts, action: "unfollowed", handle: res.handle || "-", scrolled: res.scrolled || "-", before: res.before, mode: res.mode });
    } else {
      addLog({ ts, action: "failed", handle: res?.handle || "-", scrolled: res?.scrolled || "-", before: res?.before, reason: res?.reason || "unknown" });
    }
  } catch {
    addLog({ ts: nowTs(), action: "failed", handle: "-", reason: "send_error" });
  } finally {
    setTimeout(updateCurrent, 400);
  }
}

async function followOnly() {
  addLoadingAnimation(btnUnfScr, 900);
  try {
    const res = await sendToActiveTab({ type: "TTUH_FOLLOW_CURRENT" });
    const ts = nowTs();
    if (res?.ok && res.action === "followed") {
      addLog({ ts, action: "followed", handle: res.handle || "-", before: res.before, mode: res.mode || "toggle" });
    } else {
      addLog({ ts, action: "failed", handle: res?.handle || "-", reason: res?.reason || "follow_failed" });
    }
  } catch {
    addLog({ ts: nowTs(), action: "failed", handle: "-", reason: "follow_send_error" });
  } finally {
    setTimeout(updateCurrent, 400);
  }
}

async function repost() {
  addLoadingAnimation(btnRepost, 800);
  try {
    const res = await sendToActiveTab({ type: "TTUH_REPOST_CURRENT" });
    const ts = nowTs();
    if (res?.ok && res.action === "reposted") {
      addLog({ ts, action: "reposted", handle: res.handle || "-", mode: res.mode || "repost" });
      btnRepost.classList.add("reposted");
      btnRepost.textContent = "🔄 Reposted";
      btnRepost.title = "Sudah direpost";
    } else if (res?.ok && res.action === "unreposted") {
      addLog({ ts, action: "unreposted", handle: res.handle || "-", mode: res.mode || "unrepost" });
      btnRepost.classList.remove("reposted");
      btnRepost.textContent = "Repost";
      btnRepost.title = "";
    } else {
      addLog({ ts, action: "failed", handle: res?.handle || "-", reason: res?.reason || "repost_toggle_failed" });
    }
  } catch {
    addLog({ ts: nowTs(), action: "failed", handle: "-", reason: "repost_send_error" });
  } finally {
    setTimeout(updateCurrent, 400);
  }
}

async function likeOnly() {
  addLoadingAnimation(btnLike, 600);
  try {
    const res = await sendToActiveTab({ type: "TTUH_LIKE_CURRENT" });
    const ts = nowTs();
    if (res?.ok && res.action === "liked") {
      addLog({ ts, action: "liked", handle: res.handle || "-", mode: res.mode || "like" });
      btnLike.classList.add("liked");
      btnLike.textContent = "❤️ Liked";
      btnLike.title = "Sudah di-like";
    } else if (res?.ok && res.action === "unliked") {
      addLog({ ts, action: "unliked", handle: res.handle || "-", mode: res.mode || "unlike" });
      btnLike.classList.remove("liked");
      btnLike.textContent = "Like";
      btnLike.title = "";
    } else if (res?.reason === "already_liked") {
      addLog({ ts, action: "skipped", handle: res.handle || "-", reason: "already_liked" });
    } else if (res?.reason === "already_unliked") {
      addLog({ ts, action: "skipped", handle: res.handle || "-", reason: "already_unliked" });
    } else {
      addLog({ ts, action: "failed", handle: res?.handle || "-", reason: res?.reason || "like_toggle_failed" });
    }
  } catch {
    addLog({ ts: nowTs(), action: "failed", handle: "-", reason: "like_send_error" });
  } finally {
    setTimeout(updateCurrent, 300);
  }
}

async function justScroll() {
  try {
    const r = await sendToActiveTab({ type: "TTUH_SCROLL_DOWN" });
    if (r?.ok !== true) addLog({ ts: nowTs(), action: "failed", handle: "-", reason: "scroll_" + (r?.reason || "unknown") });
  } catch {
    addLog({ ts: nowTs(), action: "failed", handle: "-", reason: "scroll_send_error" });
  }
}

// ===== init =====
document.addEventListener("DOMContentLoaded", async () => {
  await loadLogs();
  startPolling();
  updateCurrent();

  // tombol utama: adaptif
  btnUnfScr.addEventListener("click", async () => {
    if (currentFollowing) {
      await unfollowAndScroll();
    } else {
      await followOnly();
    }
  });

  btnRepost.addEventListener("click", repost);
  btnLike.addEventListener("click", likeOnly);
  btnJustScr.addEventListener("click", justScroll);

  btnExport?.addEventListener("click", () => {
    if (!logs.length) return alert("Log masih kosong.");
    downloadCSV(`tiktok-actions-${Date.now()}.csv`, toCSV(logs));
  });
  btnClear?.addEventListener("click", async () => {
    if (!confirm("Hapus semua logs?")) return;
    logs = [];
    await chrome.storage.local.set({ TT_AH_LOGS: logs });
    updateStats();
    renderLogs();
  });
});
