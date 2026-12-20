const PLATFORMS = ["lc", "gfg", "hr"];
const PLATFORM_NAMES = { lc: "LeetCode", gfg: "GfG", hr: "HackerRank" };
const PLATFORM_KEYS = { LeetCode: "lc", GeeksforGeeks: "gfg", HackerRank: "hr" };
const PLATFORM_HOSTS = {
  lc:  "leetcode.com",
  gfg: "geeksforgeeks.org",
  hr:  "hackerrank.com",
};

const OWNER_RE  = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE   = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^(?!\/)(?!.*(?:\.\.|\/\/|\/$|\.lock$))[^\s~^:?*[\\]+$/;
const REPO_URL_RE = /github\.com[/:]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:[/#?].*)?$/i;

let activePlatform = "lc";
let pagePlatform = null;
const buffer = {};  // in-memory store while switching tabs
let saved = {};     // last saved settings, used for repo links
let savedSnapshot = "";

const $ = (id) => document.getElementById(id);

function setStatus(el, text, kind = "") {
  el.className = kind ? `status-${kind}` : "";
  el.textContent = text;
}

const isConfigured = (d) => !!(d?.owner && d?.repo);

// ── Tab status ───────────────────────────────────────────────────────────────

function platformForUrl(url) {
  let host = "";
  try { host = new URL(url).hostname; } catch { return null; }
  return PLATFORMS.find((p) => host === PLATFORM_HOSTS[p] || host.endsWith(`.${PLATFORM_HOSTS[p]}`)) || null;
}

function checkTabStatus(tab) {
  const el = $("tab-status");
  if (!pagePlatform) return setStatus(el, "Navigate to LeetCode, GfG or HackerRank.", "muted");

  chrome.tabs.sendMessage(tab.id, { type: "PING" }, (res) => {
    if (chrome.runtime.lastError || !res?.active) {
      return setStatus(el, "⚠️ Script not active — hard-refresh the tab (Ctrl+Shift+R).", "error");
    }
    if (pagePlatform === "lc" && !res.bridgeActive) {
      return setStatus(el, "⚠️ Fetch interceptor not loaded — hard-refresh the tab.", "error");
    }
    setStatus(el, `✅ Detection active on this ${PLATFORM_NAMES[pagePlatform]} tab.`, "ok");
  });
}

// ── Stats ─────────────────────────────────────────────────────────────────────

function loadStats() {
  chrome.runtime.sendMessage({ type: "GET_STATS" }, (stats) => {
    if (chrome.runtime.lastError) return;
    stats = stats || {};
    for (const [name, p] of Object.entries(PLATFORM_KEYS)) $(`stat-${p}`).textContent = stats[name] || 0;
  });
}

function repoUrl(d) {
  return `https://github.com/${encodeURIComponent(d.owner)}/${encodeURIComponent(d.repo)}`;
}

function renderStatLinks() {
  document.querySelectorAll(".stat").forEach((a) => {
    const d = saved[a.dataset.platform];
    if (isConfigured(d)) {
      a.href = repoUrl(d);
      a.title = `Open ${d.owner}/${d.repo} on GitHub`;
    } else {
      a.removeAttribute("href");
      a.title = "Not configured yet";
    }
  });
}

// ── Recent syncs & failed pushes ───────────────────────────────────────────────

const STATUS_ICON = { pushed: "✅", skipped: "ℹ️", failed: "⚠️" };
const SHORT_NAMES = { LeetCode: "LC", GeeksforGeeks: "GfG", HackerRank: "HR" };

function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function syncRow({ icon, platform, title, at, detail, url, actions = [] }) {
  const li = document.createElement("li");
  li.className = "sync-row";
  const main = document.createElement("div");
  main.className = "sync-main";
  const head = document.createElement(url ? "a" : "div");
  head.className = "sync-title";
  head.textContent = `${icon} ${title}`;
  head.title = url ? `${title} — open on GitHub` : title;
  if (url) {
    head.href = url;
    head.target = "_blank";
    head.rel = "noopener";
  }
  const meta = document.createElement("div");
  meta.className = "sync-meta";
  meta.textContent = `${SHORT_NAMES[platform] || platform} · ${timeAgo(at)}${detail ? ` · ${detail}` : ""}`;
  meta.title = detail || "";
  main.append(head, meta);
  li.append(main);
  if (actions.length) {
    const box = document.createElement("div");
    box.className = "sync-actions";
    actions.forEach((a) => box.append(a));
    li.append(box);
  }
  return li;
}

function actionButton(label, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "sync-btn";
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function loadSyncState() {
  chrome.runtime.sendMessage({ type: "GET_SYNC_STATE" }, (state) => {
    if (chrome.runtime.lastError || !state) return;
    const failedList = document.getElementById("failed-list");
    const historyList = document.getElementById("history-list");
    failedList.replaceChildren();
    historyList.replaceChildren();

    document.getElementById("failed-section").hidden = !state.failed.length;
    state.failed.forEach((f) => {
      const retry = actionButton("Retry", () => {
        retry.disabled = true;
        retry.textContent = "…";
        chrome.runtime.sendMessage({ type: "RETRY_FAILED", id: f.id }, () => { loadSyncState(); loadStats(); });
      });
      const dismiss = actionButton("✕", () => {
        chrome.runtime.sendMessage({ type: "DISMISS_FAILED", id: f.id }, () => loadSyncState());
      });
      dismiss.title = "Dismiss";
      failedList.append(syncRow({ icon: STATUS_ICON.failed, ...f, detail: f.error, actions: [retry, dismiss] }));
    });

    document.getElementById("history-empty").hidden = state.history.length > 0;
    state.history.slice(0, 5).forEach((h) => {
      historyList.append(syncRow({
        icon: STATUS_ICON[h.status] || "•", ...h,
        detail: h.status === "pushed" ? h.filePath.split("/").pop() : h.message,
        url: h.status === "pushed" && h.url?.startsWith("https://github.com/") ? h.url : "",
      }));
    });
  });
}

// ── Settings load/save ────────────────────────────────────────────────────────

// The token is kept on this device only; older versions stored it in storage.sync.
async function loadToken() {
  const { githubToken } = await chrome.storage.local.get(["githubToken"]);
  if (githubToken) return githubToken;
  const legacy = (await chrome.storage.sync.get(["githubToken"])).githubToken || "";
  if (legacy) {
    await chrome.storage.local.set({ githubToken: legacy });
    await chrome.storage.sync.remove("githubToken");
  }
  return legacy;
}

async function loadSettings() {
  const keys = ["githubOwner", "githubRepo", "githubBranch",
    ...PLATFORMS.flatMap((p) => [`${p}_owner`, `${p}_repo`, `${p}_branch`])];
  const s = await chrome.storage.sync.get(keys);

  document.getElementById("githubToken").value = await loadToken();

  // Migrate old single-platform keys → lc_*
  if (s.githubOwner && !s.lc_owner) {
    await chrome.storage.sync.set({
      lc_owner: s.githubOwner, lc_repo: s.githubRepo || "", lc_branch: s.githubBranch || "main",
    });
    s.lc_owner = s.githubOwner; s.lc_repo = s.githubRepo || ""; s.lc_branch = s.githubBranch || "main";
  }

  PLATFORMS.forEach((p) => {
    buffer[p] = { owner: s[`${p}_owner`] || "", repo: s[`${p}_repo`] || "", branch: s[`${p}_branch`] || "main" };
  });
  markSaved();

  $("settings").open = !$("githubToken").value || !PLATFORMS.some((p) => isConfigured(buffer[p]))
    || (pagePlatform && !isConfigured(buffer[pagePlatform]));
  renderTabs();
  renderFields(activePlatform);
}

function snapshot() {
  return JSON.stringify({ token: $("githubToken").value.trim(), ...buffer });
}

function markSaved() {
  saved = structuredClone(buffer);
  savedSnapshot = snapshot();
  renderStatLinks();
}

function renderTabs() {
  document.querySelectorAll(".tab").forEach((t) => {
    const p = t.dataset.platform;
    const selected = p === activePlatform;
    t.classList.toggle("active", selected);
    t.setAttribute("aria-selected", String(selected));
    t.tabIndex = selected ? 0 : -1;
    const dot = t.querySelector(".dot");
    dot.classList.toggle("on", isConfigured(buffer[p]));
    t.title = `${PLATFORM_NAMES[p]} — ${isConfigured(buffer[p]) ? "configured" : "not configured"}`;
  });
  $("platform-panel").setAttribute("aria-labelledby", `tab-${activePlatform}`);
}

function renderFields(platform) {
  const d = buffer[platform] || {};
  $("platform-owner").value  = d.owner  || "";
  $("platform-repo").value   = d.repo   || "";
  $("platform-branch").value = d.branch || "main";
  $("platform-label").textContent = `${PLATFORM_NAMES[platform]} Repository`;
}

function captureFields() {
  buffer[activePlatform] = {
    owner:  $("platform-owner").value.trim(),
    repo:   $("platform-repo").value.trim(),
    branch: $("platform-branch").value.trim() || "main",
  };
}

function validate(p) {
  const { owner, repo, branch } = buffer[p];
  if (!owner && !repo) return "";
  const name = PLATFORM_NAMES[p];
  if (!OWNER_RE.test(owner)) return `⚠️ ${name}: "${owner}" isn't a valid GitHub owner.`;
  if (!REPO_RE.test(repo))   return `⚠️ ${name}: "${repo}" isn't a valid repository name.`;
  if (!BRANCH_RE.test(branch)) return `⚠️ ${name}: "${branch}" isn't a valid branch name.`;
  return "";
}

function onFieldInput() {
  captureFields();
  renderTabs();
  const status = $("save-status");
  if (snapshot() !== savedSnapshot) setStatus(status, "Unsaved changes", "warn");
  else if (status.className === "status-warn") setStatus(status, "");
}

// Pasting a repo URL into Owner or Repository fills in both.
for (const id of ["platform-owner", "platform-repo"]) {
  $(id).addEventListener("input", (e) => {
    const m = e.target.value.trim().match(REPO_URL_RE);
    if (m) {
      $("platform-owner").value = m[1];
      $("platform-repo").value = m[2];
    }
  });
}
for (const id of ["githubToken", "platform-owner", "platform-repo", "platform-branch"]) {
  $(id).addEventListener("input", onFieldInput);
}

$("token-toggle").addEventListener("click", () => {
  const input = $("githubToken");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("token-toggle").setAttribute("aria-pressed", String(show));
  $("token-toggle").setAttribute("aria-label", show ? "Hide token" : "Show token");
});

// ── Platform tab switching ────────────────────────────────────────────────────

function selectPlatform(p, focus = false) {
  captureFields();
  activePlatform = p;
  renderTabs();
  renderFields(p);
  if (focus) $(`tab-${p}`).focus();
}

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    selectPlatform(btn.dataset.platform);
    if ($("save-status").className !== "status-warn") setStatus($("save-status"), "");
  });
  btn.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = PLATFORMS.indexOf(activePlatform);
    selectPlatform(PLATFORMS[(i + step + PLATFORMS.length) % PLATFORMS.length], true);
  });
});

// ── Save ──────────────────────────────────────────────────────────────────────

$("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  captureFields();
  const status = $("save-status");
  for (const p of PLATFORMS) {
    const err = validate(p);
    if (err) {
      selectPlatform(p);
      return setStatus(status, err, "error");
    }
  }
  const values = {};
  PLATFORMS.forEach((p) => {
    values[`${p}_owner`]  = buffer[p].owner;
    values[`${p}_repo`]   = buffer[p].repo;
    values[`${p}_branch`] = buffer[p].branch;
  });
  await chrome.storage.sync.set(values);
  await chrome.storage.local.set({ githubToken: $("githubToken").value.trim() });
  markSaved();
  setStatus(status, "Saved ✓", "ok");
  setTimeout(() => { if (status.textContent === "Saved ✓") setStatus(status, ""); }, 2000);
});

// ── Test Connection ───────────────────────────────────────────────────────────

$("test-btn").addEventListener("click", async () => {
  captureFields();
  const status = $("save-status");
  const token  = $("githubToken").value.trim();
  const { owner, repo, branch } = buffer[activePlatform];

  if (!token || !owner || !repo) return setStatus(status, "⚠️ Fill in token, owner and repo first.", "error");
  const invalid = validate(activePlatform);
  if (invalid) return setStatus(status, invalid, "error");
  setStatus(status, "Testing…", "muted");

  const api = (path = "") => fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  try {
    const res = await api();
    if (res.status === 401) return setStatus(status, "❌ Invalid token — check your PAT.", "error");
    if (res.status === 404) return setStatus(status, "❌ Repo not found — check owner & name.", "error");
    if (!res.ok) return setStatus(status, `❌ GitHub error ${res.status}.`, "error");
    const data = await res.json();
    const access = data.permissions?.push ? "read/write" : "read-only";

    const br = await api(`/branches/${encodeURIComponent(branch)}`);
    if (br.ok) return setStatus(status, `✅ Connected! ${data.full_name} @ ${branch} (${access})`, "ok");
    if (br.status !== 404) return setStatus(status, `❌ GitHub error ${br.status} checking the branch.`, "error");
    const list = await api("/branches?per_page=1");
    if (list.ok && (await list.json()).length === 0) {
      return setStatus(status, `✅ Connected! ${data.full_name} is empty — the first sync creates "${branch}".`, "ok");
    }
    setStatus(status, `❌ Branch "${branch}" not found — the default branch is "${data.default_branch}".`, "error");
  } catch {
    setStatus(status, "❌ Network error.", "error");
  }
});

// ── Init ──────────────────────────────────────────────────────────────────────

(async () => {
  $("version").textContent = `v${chrome.runtime.getManifest().version}`;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  pagePlatform = platformForUrl(tab?.url || "");
  if (pagePlatform) activePlatform = pagePlatform;
  checkTabStatus(tab);
  loadStats();
  loadSyncState();
  await loadSettings();
})();

