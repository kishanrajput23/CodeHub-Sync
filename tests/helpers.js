// Test helpers: load the real extension scripts into VM contexts with mocked browser APIs.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fastTimeout = (fn) => setTimeout(fn, 0);

function gitBlobSha(text) {
  const body = Buffer.from(text, "utf8");
  return crypto.createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${body.length}\0`), body])).digest("hex");
}

// ---------- in-memory GitHub (Contents API + Git Data API) ----------
function makeGitHub({ fail500Times = 0, files: initial = {}, empty = false } = {}) {
  const files = new Map(Object.entries(initial));
  const commits = [];                 // { sha, parent, message, files: Map }
  const pendingTrees = new Map();     // treeSha -> Map
  let head = null;
  let remaining500 = fail500Times;
  let beforeRefUpdate = null;         // test hook, called once before the next ref PATCH
  let seq = 0;
  const id = (p) => `${p}${++seq}`;

  function commit(message, newFiles, paths) {
    const sha = id("c");
    commits.push({ sha, parent: head, message, paths, files: new Map(newFiles) });
    head = sha;
    files.clear();
    for (const [k, v] of newFiles) files.set(k, v);
  }
  if (!empty) commit("initial", new Map(files), [...files.keys()]);

  const json = (status, body) => ({
    ok: status < 300, status, statusText: String(status),
    json: async () => body, text: async () => (body == null ? "" : JSON.stringify(body)),
  });

  function listing(dir) {
    const out = new Map();
    for (const k of files.keys()) {
      if (!k.startsWith(dir + "/")) continue;
      const rest = k.slice(dir.length + 1);
      const name = rest.split("/")[0];
      if (out.has(name)) continue;
      out.set(name, rest.includes("/") ? { name, type: "dir", sha: "x" } : { name, type: "file", sha: gitBlobSha(files.get(k)) });
    }
    return [...out.values()];
  }

  async function fetch(url, opts = {}) {
    const u = new URL(url);
    const p = decodeURIComponent(u.pathname);
    const method = opts.method || "GET";
    const body = opts.body ? JSON.parse(opts.body) : null;
    let m;

    if (method !== "GET" && remaining500 > 0) { remaining500--; return json(500, null); }

    if ((m = p.match(/^\/repos\/[^/]+\/[^/]+\/contents\/(.*)$/))) {
      const fp = m[1];
      if (method === "GET") {
        if (head === null) return json(404, { message: "This repository is empty." });
        if (files.has(fp)) return json(200, { content: Buffer.from(files.get(fp)).toString("base64"), sha: gitBlobSha(files.get(fp)) });
        const list = listing(fp);
        return list.length ? json(200, list) : json(404, { message: "Not Found" });
      }
      if (method === "PUT") {
        await sleep(2);
        if (files.has(fp) && body.sha !== gitBlobSha(files.get(fp))) return json(422, { message: "sha wasn't supplied" });
        const next = new Map(files);
        next.set(fp, Buffer.from(body.content, "base64").toString("utf8"));
        commit(body.message, next, [fp]);
        return json(201, { content: { path: fp } });
      }
    }
    if ((m = p.match(/\/git\/ref\/heads\/(.+)$/)) && method === "GET") {
      if (head === null) return json(409, { message: "Git Repository is empty." });
      return m[1] === "main" ? json(200, { object: { sha: head } }) : json(404, { message: "Not Found" });
    }
    if ((m = p.match(/\/git\/commits\/([^/]+)$/)) && method === "GET") {
      return json(200, { sha: m[1], tree: { sha: `tree-of-${m[1]}` } });
    }
    if (p.endsWith("/git/trees") && method === "POST") {
      const baseCommit = commits.find((c) => `tree-of-${c.sha}` === body.base_tree);
      const t = new Map(baseCommit ? baseCommit.files : []);
      for (const e of body.tree) t.set(e.path, e.content);
      const sha = id("t");
      pendingTrees.set(sha, { files: t, paths: body.tree.map((e) => e.path) });
      return json(201, { sha });
    }
    if (p.endsWith("/git/commits") && method === "POST") {
      const sha = id("pc");
      pendingTrees.set(sha, { ...pendingTrees.get(body.tree), parent: body.parents[0], message: body.message });
      return json(201, { sha });
    }
    if ((m = p.match(/\/git\/refs\/heads\/(.+)$/)) && method === "PATCH") {
      if (beforeRefUpdate) { const f = beforeRefUpdate; beforeRefUpdate = null; f(); }
      const c = pendingTrees.get(body.sha);
      if (!c || c.parent !== head) return json(422, { message: "Update is not a fast forward" });
      commit(c.message, c.files, c.paths);
      return json(200, { object: { sha: head } });
    }
    return json(404, { message: `unhandled ${method} ${p}` });
  }

  return {
    files, commits, fetch,
    get head() { return head; },
    // Simulates someone else pushing to the branch between our read and our ref update.
    externalCommitBeforeNextRefUpdate(path, content) {
      beforeRefUpdate = () => { const next = new Map(files); next.set(path, content); commit("external", next, [path]); };
    },
  };
}

// ---------- background service worker ----------
function storageArea(obj) {
  return {
    data: obj,
    get: async (keys) => Object.fromEntries((keys || []).filter((k) => k in obj).map((k) => [k, structuredClone(obj[k])])),
    set: async (v) => { Object.assign(obj, structuredClone(v)); },
    remove: async (k) => { for (const key of [].concat(k)) delete obj[key]; },
  };
}

const HOSTS = { LeetCode: "leetcode.com", GeeksforGeeks: "www.geeksforgeeks.org", HackerRank: "www.hackerrank.com" };

function loadBackground(gh, { sync, local, tabs = [] } = {}) {
  const listeners = { message: null, installed: null, startup: null };
  const storage = {
    sync: storageArea(sync || { lc_owner: "o", lc_repo: "r", gfg_owner: "o", gfg_repo: "r", hr_owner: "o", hr_repo: "r" }),
    local: storageArea(local || { githubToken: "t" }),
  };
  const badge = { text: "" };
  const injected = [];
  const chrome = {
    storage,
    runtime: {
      id: "ext",
      onMessage: { addListener: (f) => (listeners.message = f) },
      onInstalled: { addListener: (f) => (listeners.installed = f) },
      onStartup: { addListener: (f) => (listeners.startup = f) },
    },
    action: { setBadgeText: async ({ text }) => { badge.text = text; }, setBadgeBackgroundColor: async () => {} },
    tabs: { query: async () => tabs },
    scripting: { executeScript: async (opts) => { injected.push(opts); } },
  };
  const ctx = vm.createContext({
    chrome, fetch: gh.fetch, TextEncoder, crypto: crypto.webcrypto, btoa, atob, URL, console,
    setTimeout: fastTimeout,
  });
  vm.runInContext(read("background/service-worker.js"), ctx, { filename: "service-worker.js" });

  const call = (message, sender) => new Promise((resolve) => {
    if (listeners.message(message, sender, resolve) !== true) setTimeout(() => resolve(undefined), 0);
  });
  return {
    ctx, chrome, storage, badge, injected, listeners,
    push: (payload, sender) => call({ type: "PUSH_SOLUTION", payload }, sender || { id: "ext", url: `https://${HOSTS[payload.platform]}/problems/x/`, tab: { id: 1 } }),
    popup: (message) => call(message, { id: "ext" }),
  };
}

// ---------- content scripts: minimal shared DOM for MAIN/isolated worlds ----------
class FakeEl extends EventTarget {
  constructor(tag) { super(); this.tagName = tag; this.dataset = {}; this.parent = null; this.children = []; this.style = {}; }
  get isConnected() { return !!this.parent; }
  appendChild(n) { n.parent = this; this.children.push(n); return n; }
  remove() { if (this.parent) { this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; } }
  querySelector(sel) {
    const m = sel.match(/codehub-channel\[data-name="([^"]+)"\]/);
    return m ? this.children.find((c) => c.tagName === "codehub-channel" && c.dataset.name === m[1]) || null : null;
  }
  setAttribute(k, v) { this[`attr_${k}`] = v; }
  getAttribute(k) { return this[`attr_${k}`] ?? null; }
}

function makeDocument(extra = {}) {
  const root = new FakeEl("html");
  root.parent = {}; // documentElement is always connected
  return Object.assign({
    documentElement: root, body: new FakeEl("body"), title: "",
    createElement: (t) => new FakeEl(t), querySelector: () => null, querySelectorAll: () => [],
  }, extra);
}

// Runs channel.js + a platform content script in an "isolated world"; returns messages sent to the background.
function loadIsolated(file, document, { stale = false } = {}) {
  const sent = [];
  const ctx = vm.createContext({
    document, console, setTimeout: fastTimeout, JSON,
    chrome: { runtime: { id: stale ? undefined : "test-extension", sendMessage: (m, cb) => { sent.push(m); cb && cb({ ok: true, filePath: "x" }); }, onMessage: { addListener() {} } } },
  });
  vm.runInContext(read("content/channel.js"), ctx, { filename: "channel.js" });
  vm.runInContext(read(file), ctx, { filename: file });
  return sent;
}

// Runs a MAIN-world bridge with the given page globals.
function loadBridge(file, globals) {
  const ctx = vm.createContext({
    console: { log() {}, warn() {} }, setTimeout: fastTimeout, Date, Promise, JSON, URL, URLSearchParams,
    FormData, Request, CustomEvent, EventTarget, ...globals,
  });
  vm.runInContext(read(file), ctx, { filename: file });
  return ctx;
}

class FakeXHR {
  open() {}
  send() {}
  addEventListener(type, fn) { (this.listeners ||= {})[type] = fn; }
  respond(text) { this.responseText = text; this.listeners?.load?.(); }
}

module.exports = {
  ROOT, read, sleep, gitBlobSha, makeGitHub, loadBackground, FakeEl, makeDocument, loadIsolated, loadBridge, FakeXHR,
};
