(() => {
  // ============= utils =============
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const qs = (s, root = document) => root.querySelector(s);
  const qsa = (s, root = document) => [...root.querySelectorAll(s)];
  const log = (...a) => console.log("[TT-AH]", ...a);

  function isVisible(el) {
    if (!el) return false;
    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
  }

  function hardClick(el) {
    try {
      el.scrollIntoView?.({ block: "center", inline: "center", behavior: "instant" });
    } catch {}
    const opts = { bubbles: true, cancelable: true, composed: true };
    try {
      el.dispatchEvent(new PointerEvent("pointerdown", opts));
    } catch {}
    try {
      el.dispatchEvent(new MouseEvent("mousedown", { ...opts, button: 0 }));
    } catch {}
    try {
      el.dispatchEvent(new PointerEvent("pointerup", opts));
    } catch {}
    try {
      el.dispatchEvent(new MouseEvent("mouseup", { ...opts, button: 0 }));
    } catch {}
    try {
      el.click?.();
    } catch {}
    try {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
    } catch {}
    try {
      el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));
    } catch {}
    try {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }));
    } catch {}
    try {
      el.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true }));
    } catch {}
  }

  async function waitFor(cond, { timeout = 2000, interval = 80 } = {}) {
    const t0 = performance.now();
    while (performance.now() - t0 < timeout) {
      const v = await cond();
      if (v) return v;
      await wait(interval);
    }
    return null;
  }

  // ============= state video aktif =============
  let currentCache = {
    handle: null,
    btn: null,
    card: null,
    following: null,
    actionBar: null,
    liked: false,
    reposted: false,
    avatar: null, // NEW
  };
  let rafId = null;

  // ============= FOLLOW/UNFOLLOW detect =============
  function isFollowingButton(btn) {
    if (!btn) return false;
    const t = (btn.innerText || btn.textContent || "").trim().toLowerCase();
    if (["following", "mengikuti", "diikuti"].some((k) => t.includes(k))) return true;

    // cek ikon: plus (follow) vs check (following)
    const path = btn.querySelector?.("svg path");
    if (!path) return false;
    const d = (path.getAttribute("d") || "").toLowerCase();
    const isCheck = d.includes("9.46 11.25") || d.includes("18.11-28.7") || d.startsWith("m43 ");
    const isPlus = d.includes("v15h15") || (d.includes("v15") && d.includes("h15")) || d.includes("m26 7");
    if (isCheck) return true;
    if (isPlus) return false;
    return false;
  }

  function findUnfollowItem() {
    const cands = qsa('button, [role="button"], [role="menuitem"]').filter(isVisible);
    return cands.find((el) => {
      const t = (el.innerText || el.textContent || "").trim().toLowerCase();
      return t === "unfollow" || t.startsWith("unfollow") || t.startsWith("berhenti mengikuti");
    });
  }

  async function doUnfollow(btn) {
    if (!isFollowingButton(btn)) return { ok: false, reason: "not_following_button", before: "not_following" };
    hardClick(btn);
    // Mode menu
    const item = await waitFor(() => findUnfollowItem(), { timeout: 600 });
    if (item) {
      hardClick(item);
      return { ok: true, mode: "menu", before: "following" };
    }
    // Mode toggle
    const toggled = await waitFor(() => !isFollowingButton(btn), { timeout: 800 });
    if (toggled) return { ok: true, mode: "toggle", before: "following" };
    return { ok: false, reason: "no_unfollow_ui", before: "following" };
  }

  // FOLLOW
  async function doFollow(btn) {
    if (isFollowingButton(btn)) return { ok: false, reason: "already_following", before: "following" };
    try {
      hardClick(btn);
      await wait(120);
      const ok = await waitFor(() => isFollowingButton(btn), { timeout: 1000, interval: 80 });
      if (ok) return { ok: true, mode: "toggle", before: "not_following" };
      return { ok: false, reason: "follow_not_reflected", before: "not_following" };
    } catch {
      return { ok: false, reason: "follow_click_error", before: "not_following" };
    }
  }

  // ============= SHARE / REPOST =============
  function getShareButtonFromBar(actionBar) {
    const span = actionBar?.querySelector?.('span[data-e2e="share-icon"]');
    if (span) {
      const btn = span.closest("button");
      if (btn) return btn;
    }
    return actionBar?.querySelector?.('button[aria-label^="Bagikan video"], button[aria-label^="Share video"]') || null;
  }

  async function ensureShareOpen(actionBar) {
    const shareBtn = getShareButtonFromBar(actionBar);
    if (!shareBtn) return { ok: false, reason: "share_button_not_found" };

    if (shareBtn.getAttribute("aria-expanded") !== "true") {
      hardClick(shareBtn);
    }

    let tries = 0,
      tile = null;
    while (tries++ < 20) {
      await wait(60);
      if (shareBtn.getAttribute("aria-expanded") !== "true") {
        hardClick(shareBtn);
        await wait(80);
      }
      tile = qsa('div[data-e2e="share-repost"]').find(isVisible);
      if (tile) break;
    }

    if (!tile) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      await wait(120);
      hardClick(shareBtn);
      await wait(200);
      tile = qsa('div[data-e2e="share-repost"]').find(isVisible) || null;
    }
    return tile ? { ok: true, tile } : { ok: false, reason: "share_tile_timeout" };
  }

  function getShareRepostTile(mode /* "repost" | "unrepost" */) {
    const nodes = qsa('div[data-e2e="share-repost"]').filter(isVisible);
    const toText = (el) => (el.innerText || el.textContent || "").trim().toLowerCase();
    const wantUn = ["hapus postingan ulang", "hapus posting ulang", "hapus repost", "remove repost", "undo repost", "batalkan repost", "batal repost"];

    for (const wrap of nodes) {
      const target = wrap.querySelector("[tabindex]") || wrap;
      const t = toText(target);
      if (mode === "unrepost" && wantUn.some((k) => t.includes(k))) return target;
      if (mode === "repost" && t.includes("repost") && !/hapus|remove|undo|batal/.test(t)) return target;
    }
    return nodes[0]?.querySelector("[tabindex]") || nodes[0] || null;
  }

  const REPOST_TEXT_PATTS = [/anda memposting ulang/i, /kamu memposting ulang/i, /you reposted/i, /\breposted\b/i];
  function articleOfCard(card) {
    return card?.closest?.("article") || card?.parentElement || document.body;
  }
  function isRepostedInlineStrict(card) {
    const root = articleOfCard(card);
    const tags = qsa('[data-e2e="repost-tag"]', root).filter(isVisible);
    if (!tags.length) return false;
    const txt = (tags[0].innerText || tags[0].textContent || "").trim();
    return REPOST_TEXT_PATTS.some((rx) => rx.test(txt));
  }

  function toastText() {
    const toasts = qsa('[role="status"], [aria-live="polite"], [data-e2e*="toast"]').filter(isVisible);
    return toasts.map((el) => (el.innerText || el.textContent || "").trim().toLowerCase()).join(" | ");
  }

  function closeShareIfOpen(actionBar) {
    const shareBtn = getShareButtonFromBar(actionBar);
    if (!shareBtn) return;
    if (shareBtn.getAttribute("aria-expanded") === "true") {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      setTimeout(() => {
        if (shareBtn.getAttribute("aria-expanded") === "true") hardClick(shareBtn);
      }, 120);
    }
  }

  async function verifyUnreposted(actionBar, card) {
    const inlineGone = await waitFor(() => !isRepostedInlineStrict(card), { timeout: 1200, interval: 100 });
    if (inlineGone) return true;

    let tile = getShareRepostTile("repost");
    if (tile) return true;

    closeShareIfOpen(actionBar);
    await wait(160);
    const opened = await ensureShareOpen(actionBar);
    if (opened.ok) {
      tile = getShareRepostTile("repost");
      if (tile) return true;
    }

    const tt = toastText();
    if (/\bremoved\b|\bdihapus\b|\bhapus\b/i.test(tt)) return true;

    return false;
  }

  async function verifyReposted(actionBar, card) {
    const appears = await waitFor(() => isRepostedInlineStrict(card), { timeout: 1200, interval: 100 });
    if (appears) return true;

    let tile = getShareRepostTile("unrepost");
    if (tile) return true;

    closeShareIfOpen(actionBar);
    await wait(160);
    const opened = await ensureShareOpen(actionBar);
    if (opened.ok) {
      tile = getShareRepostTile("unrepost");
      if (tile) return true;
    }

    const tt = toastText();
    if (/\breposted\b|\bmemposting ulang\b|\bberhasil\b/i.test(tt)) return true;

    return false;
  }

  async function doRepostToggle(actionBar, card) {
    const opened = await ensureShareOpen(actionBar);
    if (!opened.ok) return { ok: false, reason: opened.reason || "open_share_failed" };

    const beforeReposted = isRepostedInlineStrict(card);

    const modeWanted = beforeReposted ? "unrepost" : "repost";
    let tile = getShareRepostTile(modeWanted);
    if (!tile && modeWanted === "unrepost") {
      tile = getShareRepostTile("unrepost");
    }
    if (!tile) return { ok: false, reason: "repost_tile_not_found" };

    hardClick(tile);
    await wait(120);

    if (beforeReposted) {
      const ok = await verifyUnreposted(actionBar, card);
      if (ok) return { ok: true, mode: "unrepost" };
      return { ok: false, reason: "unrepost_not_reflected" };
    } else {
      const ok = await verifyReposted(actionBar, card);
      if (ok) return { ok: true, mode: "repost" };
      return { ok: false, reason: "repost_not_reflected" };
    }
  }

  // ============= LIKE / UNLIKE =============
  function getLikeButtonFromBar(actionBar) {
    const span = actionBar?.querySelector?.('span[data-e2e="like-icon"]');
    if (span) {
      const btn = span.closest("button");
      if (btn) return btn;
    }
    return actionBar?.querySelector?.('button[aria-label^="Like video"], button[aria-label^="Sukai video"]') || null;
  }
  function isLikePressed(btn) {
    if (!btn) return false;
    const ap = btn.getAttribute("aria-pressed");
    if (ap === "true") return true;
    if (ap === "false") return false;
    const red = btn.querySelector('path[fill="#FE2C55"], path[fill="#fe2c55"]');
    return !!red;
  }
  async function doLike(actionBar) {
    const btn = getLikeButtonFromBar(actionBar);
    if (!btn) return { ok: false, reason: "like_button_not_found" };
    if (isLikePressed(btn)) return { ok: false, reason: "already_liked" };
    try {
      hardClick(btn);
      await wait(120);
      const ok = await waitFor(() => isLikePressed(btn), { timeout: 600, interval: 60 });
      return ok ? { ok: true, mode: "like" } : { ok: false, reason: "like_not_reflected" };
    } catch {
      return { ok: false, reason: "like_click_error" };
    }
  }
  async function doUnlike(actionBar) {
    const btn = getLikeButtonFromBar(actionBar);
    if (!btn) return { ok: false, reason: "like_button_not_found" };
    if (!isLikePressed(btn)) return { ok: false, reason: "already_unliked" };
    try {
      hardClick(btn);
      await wait(120);
      const ok = await waitFor(() => !isLikePressed(btn), { timeout: 600, interval: 60 });
      return ok ? { ok: true, mode: "unlike" } : { ok: false, reason: "unlike_not_reflected" };
    } catch {
      return { ok: false, reason: "unlike_click_error" };
    }
  }

  // ============= current card/action bar/handle/avatar =============
  function getFeedCards() {
    return qsa('section[data-e2e="feed-video"], section[id^="one-column-item-"]');
  }
  function chooseMostCenteredCard() {
    const cards = getFeedCards();
    const H = window.innerHeight,
      centerY = H / 2;
    let best = null,
      dist = Infinity;
    for (const el of cards) {
      const r = el.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= H) continue;
      const d = Math.abs(r.top + r.height / 2 - centerY);
      if (d < dist) (dist = d), (best = el);
    }
    return best;
  }
  function getActionBarForCard(card) {
    const sib = card?.nextElementSibling;
    if (sib && sib.matches?.('section[class*="SectionActionBarContainer"]')) return sib;
    return card?.parentElement?.querySelector?.('section[class*="SectionActionBarContainer"]') || null;
  }
  function extractHandleFromActionBar(bar, fallbackCard) {
    const av = bar?.querySelector?.('a[data-e2e="video-author-avatar"]');
    if (av) {
      const href = av.getAttribute("href") || "";
      const m = href.match(/\/@([^/?#]+)/);
      if (m) return "@" + m[1];
      const img = av.querySelector("img[alt]");
      if (img?.alt) return "@" + img.alt;
    }
    const h3 = fallbackCard?.querySelector?.('h3[data-e2e="video-author-uniqueid"]');
    if (h3?.textContent) return "@" + h3.textContent.trim();
    return null;
  }
  function extractAvatarFromActionBar(bar) {
    const img = bar?.querySelector?.('a[data-e2e="video-author-avatar"] img');
    if (img?.src) return img.src;
    if (img?.getAttribute?.("src")) return img.getAttribute("src");
    const any = bar?.querySelector?.("img[alt]") || null;
    if (any?.src) return any.src;
    return null;
  }

  function recomputeCurrent() {
    const card = chooseMostCenteredCard();
    if (!card) {
      currentCache = { handle: null, btn: null, card: null, following: null, actionBar: null, liked: false, reposted: false, avatar: null };
      return;
    }
    const actionBar = getActionBarForCard(card);
    const btn = actionBar?.querySelector?.('button[data-e2e="feed-follow"]') || null;
    const handle = extractHandleFromActionBar(actionBar, card) || null;
    const following = btn ? isFollowingButton(btn) : null;

    const likeBtn = getLikeButtonFromBar(actionBar);
    const liked = isLikePressed(likeBtn);

    const reposted = isRepostedInlineStrict(card);
    const avatarUrl = extractAvatarFromActionBar(actionBar);

    currentCache = { handle, btn, card, following, actionBar, liked, reposted, avatar: avatarUrl };
  }
  function loop() {
    recomputeCurrent();
    rafId = requestAnimationFrame(loop);
  }
  if (!rafId) rafId = requestAnimationFrame(loop);

  // ============= scroll tipis (down) =============
  function findFeedNavContainer() {
    return qs('div[class*="DivFeedNavigationContainer"]');
  }
  function pickDownButton(nav) {
    const btns = qsa("button", nav);
    for (const b of btns) {
      const p = b.querySelector("svg path");
      const d = p?.getAttribute("d") || "";
      if (/27\.76/.test(d)) return b; // panah bawah
    }
    const enabled = btns.filter((b) => b.getAttribute("aria-disabled") === "false" && !b.disabled);
    if (enabled.length >= 2) return enabled[1];
    return enabled.pop() || null;
  }
  function clickTikTokScrollDown() {
    const nav = findFeedNavContainer();
    if (!nav) return { ok: false, reason: "nav_not_found" };
    const down = pickDownButton(nav);
    if (!down) return { ok: false, reason: "down_not_found" };
    try {
      down.click();
      return { ok: true, via: "button" };
    } catch {
      return { ok: false, reason: "click_error" };
    }
  }
  function keyPageDown() {
    try {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", code: "PageDown", keyCode: 34, which: 34, bubbles: true }));
      return { ok: true, via: "pagedown" };
    } catch {
      return { ok: false, reason: "pagedown_fail" };
    }
  }
  function smoothThinScroll() {
    const start = (document.scrollingElement || document.body).scrollTop;
    const distance = Math.max(160, Math.min(280, window.innerHeight * 0.22));
    const duration = 240;
    const el = document.scrollingElement || document.body;
    let t0;
    function step(t) {
      if (!t0) t0 = t;
      const p = Math.min(1, (t - t0) / duration);
      const ease = p < 0.5 ? 2 * p * p : -1 + (4 - 2 * p) * p;
      el.scrollTop = start + distance * ease;
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
    return { ok: true, via: "thin" };
  }
  function scrollDownNow() {
    const a = clickTikTokScrollDown();
    if (a.ok) return a;
    const b = keyPageDown();
    if (b.ok) return b;
    return smoothThinScroll();
  }

  // ============= exposed ops =============
  async function peekCurrent() {
    const { handle, following, liked, reposted, avatar } = currentCache;
    if (!handle) return { ok: false, reason: "no_current" };
    return { ok: true, handle, following: !!following, liked: !!liked, reposted: !!reposted, avatar };
  }

  async function unfollowCurrentAndScroll() {
    const { handle, btn, card } = currentCache;
    if (!card || !btn || !handle) {
      const scr = scrollDownNow();
      return { ok: false, action: "failed", reason: "current_not_resolved", scrolled: scr.via };
    }
    const res = await doUnfollow(btn);
    const scr = scrollDownNow();
    if (res.ok) return { ok: true, action: "unfollowed", handle, scrolled: scr.via, before: res.before, mode: res.mode };
    return { ok: false, action: "failed", handle, scrolled: scr.via, before: res.before, reason: res.reason };
  }

  async function followCurrent() {
    const { handle, btn, card } = currentCache;
    if (!card || !btn || !handle) {
      return { ok: false, action: "failed", reason: "current_not_resolved" };
    }
    const res = await doFollow(btn);
    if (res.ok) return { ok: true, action: "followed", handle, before: res.before, mode: res.mode };
    return { ok: false, action: "failed", handle, before: res.before, reason: res.reason };
  }

  async function repostCurrent() {
    const { handle, actionBar, card } = currentCache;
    if (!handle || !actionBar || !card) return { ok: false, action: "failed", reason: "current_not_resolved" };
    const r = await doRepostToggle(actionBar, card);
    if (r.ok && r.mode === "repost") return { ok: true, action: "reposted", handle, mode: r.mode };
    if (r.ok && r.mode === "unrepost") return { ok: true, action: "unreposted", handle, mode: r.mode };
    return { ok: false, action: "failed", handle, reason: r.reason || "repost_toggle_failed" };
  }

  async function likeCurrent() {
    const { handle, actionBar } = currentCache;
    if (!handle || !actionBar) return { ok: false, action: "failed", reason: "current_not_resolved" };
    const likeBtn = getLikeButtonFromBar(actionBar);
    if (!likeBtn) return { ok: false, action: "failed", reason: "like_button_not_found" };
    if (isLikePressed(likeBtn)) {
      const r = await doUnlike(actionBar);
      if (r.ok) return { ok: true, action: "unliked", handle, mode: r.mode };
      return { ok: false, action: "failed", handle, reason: r.reason || "unlike_failed" };
    } else {
      const r = await doLike(actionBar);
      if (r.ok) return { ok: true, action: "liked", handle, mode: r.mode };
      return { ok: false, action: "failed", handle: "-", reason: r.reason || "like_failed" };
    }
  }

  // ============= bridge =============
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    (async () => {
      if (!msg?.type) return;
      if (msg.type === "TTUH_PEEK_CURRENT") {
        sendResponse(await peekCurrent());
        return;
      }
      if (msg.type === "TTUH_UNFOLLOW_CURRENT") {
        sendResponse(await unfollowCurrentAndScroll());
        return;
      }
      if (msg.type === "TTUH_FOLLOW_CURRENT") {
        sendResponse(await followCurrent());
        return;
      } // NEW
      if (msg.type === "TTUH_REPOST_CURRENT") {
        sendResponse(await repostCurrent());
        return;
      }
      if (msg.type === "TTUH_LIKE_CURRENT") {
        sendResponse(await likeCurrent());
        return;
      }
      if (msg.type === "TTUH_SCROLL_DOWN") {
        const s = scrollDownNow();
        sendResponse({ ok: s.ok, reason: s.ok ? undefined : s.reason });
        return;
      }
    })();
    return true;
  });

  log("content.js ready ✅ (Follow/Unfollow/Like/Repost + Avatar + Smart Scroll)");
})();
