// background.js — the brain of the extension.
// Every content script sends a PUSH_SOLUTION message here; this file talks to
// the GitHub REST API and decides where/how to save the file.

const GITHUB_API = "https://api.github.com";

// ---------- settings ----------
const PLATFORM_PREFIX = { LeetCode: "lc", GeeksforGeeks: "gfg", HackerRank: "hr" };

// The token lives in storage.local (this device only); older versions kept it in storage.sync.
async function getToken() {
  const { githubToken } = await chrome.storage.local.get(["githubToken"]);
  if (githubToken) return githubToken;
  const legacy = (await chrome.storage.sync.get(["githubToken"])).githubToken;
  if (legacy) {
    await chrome.storage.local.set({ githubToken: legacy });
    await chrome.storage.sync.remove("githubToken");
  }
  return legacy || "";
}

async function getSettings(platform) {
  const prefix = PLATFORM_PREFIX[platform];
  const s = await chrome.storage.sync.get([
    // New per-platform keys
    ...(prefix ? [`${prefix}_owner`, `${prefix}_repo`, `${prefix}_branch`] : []),
    // Legacy LeetCode-only keys for backward compatibility
    "githubOwner", "githubRepo", "githubBranch",
  ]);
  const owner  = (prefix ? s[`${prefix}_owner`]  : "") || (prefix === "lc" ? s.githubOwner  : "") || "";
  const repo   = (prefix ? s[`${prefix}_repo`]   : "") || (prefix === "lc" ? s.githubRepo   : "") || "";
  const branch = (prefix ? s[`${prefix}_branch`] : "") || (prefix === "lc" ? s.githubBranch : "") || "main";
  return { token: await getToken(), owner, repo, branch };
}

function b64EncodeUnicode(str) {
  // btoa() chokes on non-latin1 chars (comments in other languages, etc.)
  return btoa(
    encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, (_, p1) =>
      String.fromCharCode("0x" + p1)
    )
  );
}

function b64DecodeUnicode(str) {
  return decodeURIComponent(
    atob(str).split("").map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join("")
  );
}

// ---------- README builders ----------

// Strips noise from LeetCode/HackerRank HTML before writing to README.
function cleanLeetCodeHtml(html) {
  if (!html) return "";
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    // Convert MathJax source to GitHub-flavoured math before generic script strip.
    .replace(/<script\s[^>]*type="math\/tex(?:;[^"]*)?"\s*[^>]*>([\s\S]*?)<\/script>/gi, (_, tex) => ` $${tex.trim()}$ `)
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    // Use SVG <title> as math fallback (MathJax v3 adds these); drop untitled SVGs.
    .replace(/<svg\b[^>]*>([\s\S]*?)<\/svg>/gi, (_, inner) => {
      const t = inner.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      return t ? ` $${t[1].trim()}$ ` : "";
    })
    .replace(/<span[^>]*MathJax[^>]*>[\s\S]*?<\/span>/gi, "")  // remove leftover MathJax wrappers
    .replace(/<p[^>]*>\s*&nbsp;\s*<\/p>/gi, "")
    .replace(/\s*style="[^"]*"/gi, "")
    .replace(/\s*class="[^"]*"/gi, "")
    .trim();
}

function buildProblemReadme({ folderName, questionId, slug, title, difficulty, topicTags, problemStatementHtml, problemUrl }) {
  const numericId = questionId ? String(parseInt(questionId, 10)) : "";
  const displayTitle = numericId ? `${numericId}. ${title || slug}` : (title || slug);
  const url = problemUrl || `https://leetcode.com/problems/${slug}/`;
  let md = `## [${displayTitle}](${url})\n\n`;
  if (difficulty) md += `**Difficulty:** ${difficulty}  \n`;
  if (topicTags?.length) md += `**Topics:** ${topicTags.join(", ")}  \n`;
  md += "\n";
  const cleaned = cleanLeetCodeHtml(problemStatementHtml);
  if (cleaned) md += `**Problem Description:**\n\n${cleaned}\n`;
  return md;
}

function buildGFGProblemReadme({ slug, title, difficulty, topicTags, problemStatement, problemUrl, expectedComplexity }) {
  const url = problemUrl || `https://www.geeksforgeeks.org/problems/${slug}/1`;
  let md = `## [${title || slug}](${url})\n\n`;
  if (difficulty) md += `**Difficulty:** ${difficulty}  \n`;
  if (topicTags?.length) md += `**Topics:** ${topicTags.join(", ")}  \n`;
  md += "\n";
  if (problemStatement) md += `**Problem Description:**\n\n${problemStatement}\n`;
  if (expectedComplexity) {
    // Two trailing spaces before \n = Markdown hard line break; keeps entries on separate lines.
    const formatted = expectedComplexity
      .replace(/\s*((?:Expected\s+)?(?:Time\s+Complexity|Auxiliary\s+Space|Space\s+Complexity)\s*:)/gi, "  \n$1")
      .trim();
    md += `\n**Expected Complexities:**\n\n${formatted}\n`;
  }
  return md;
}

function buildHRProblemReadme({ slug, title, difficulty, trackName, subdomainName, bodyHtml, problemUrl,
                                problemStatement, inputFormat, constraints, outputFormat }) {
  const url = problemUrl || `https://www.hackerrank.com/challenges/${slug}/problem`;
  let md = `## [${title || slug}](${url})\n\n`;
  if (trackName)     md += `**Domain:** ${trackName}  \n`;
  if (subdomainName) md += `**Subdomain:** ${subdomainName}  \n`;
  if (difficulty)    md += `**Difficulty:** ${difficulty}  \n`;
  md += "\n";
  // Raw fields keep the original LaTeX ($...$) that GitHub renders; body_html only has MathJax SVG paths.
  const sections = [
    ["Problem Description", problemStatement],
    ["Input Format",        inputFormat],
    ["Constraints",         constraints],
    ["Output Format",       outputFormat],
  ].map(([h, v]) => [h, cleanLeetCodeHtml(v)]).filter(([, v]) => v);
  if (sections.length) {
    for (const [h, v] of sections) md += `**${h}:**\n\n${v}\n\n`;
    return md.trimEnd() + "\n";
  }
  const cleaned = cleanLeetCodeHtml(bodyHtml);
  if (cleaned) md += `**Problem Description:**\n\n${cleaned}\n`;
  return md;
}

// Insert the problem into each topic section of the repo's root README, between per-platform markers.
function updateTopicIndex(existing, label, folderPath, topics, owner, repo, branch) {
  const START = `<!---${label} Topics Start-->`;
  const END   = `<!---${label} Topics End-->`;
  const displayName = folderPath.split("/").pop();
  const ghUrl = `https://github.com/${owner}/${repo}/tree/${encodePath(branch)}/${encodePath(folderPath)}`;
  const entry = `| [${displayName.replace(/[[\]|\\]/g, "\\$&")}](${ghUrl}) |`;
  const tags  = topics?.length ? topics : ["Uncategorized"];

  let content = existing || "";
  if (!content.includes(START)) {
    // Bootstrap the managed section on a fresh or unmanaged README
    content = content.trimEnd();
    content += `${content ? "\n\n" : ""}${START}\n# ${label} Topics\n${END}\n`;
  }

  const startIdx = content.indexOf(START);
  const endIdx   = content.indexOf(END);
  const before   = content.slice(0, startIdx);
  let   managed  = content.slice(startIdx + START.length, endIdx);
  const after    = content.slice(endIdx + END.length);

  let lines = managed.split("\n");

  for (const tag of tags) {
    const header = `## ${tag}`;
    let headerIdx = lines.findIndex((l) => l.trim() === header);

    if (headerIdx === -1) {
      while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
      lines.push("", header, "|  |", "| ------- |", entry, "");
    } else {
      let sectionEnd = lines.length;
      for (let i = headerIdx + 1; i < lines.length; i++) {
        if (/^##\s/.test(lines[i])) { sectionEnd = i; break; }
      }
      if (lines.slice(headerIdx, sectionEnd).some((l) => l.includes(`/${encodePath(displayName)})`))) continue;
      let insertIdx = sectionEnd;
      while (insertIdx > headerIdx + 1 && lines[insertIdx - 1].trim() === "") insertIdx--;
      lines.splice(insertIdx, 0, entry);
    }
  }

  return before + START + lines.join("\n") + END + after;
}

function sanitize(name) {
  return (name || "untitled")
    .trim()
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 100);
}

function sanitizeTopic(name) {
  return ((name || "General").trim()
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, "_")
    .slice(0, 50)) || "General";
}

// Lower index = higher priority (more specific/advanced topic wins over generic ones).
const TOPIC_PRIORITY = [
  // ── DP variants ───────────────────────────────────────────────
  "Dynamic Programming",
  "Digit DP", "Bitmask DP", "DP on Trees",
  // ── Graph algorithms ──────────────────────────────────────────
  "Graph",
  "BFS", "DFS",
  "Shortest Path", "Dijkstra", "Bellman Ford", "Floyd Warshall",
  "Topological Sort",
  "Strongly Connected Components",
  "Minimum Spanning Tree",
  "Network Flow", "Maximum Flow",
  "Bipartite Graph",
  "Eulerian Circuit", "Eulerian Path",
  "Bridges", "Articulation Points",
  // ── Advanced data structures ──────────────────────────────────
  "Trie",
  "Segment Tree", "Persistent Segment Tree", "Merge Sort Tree",
  "Fenwick Tree", "Binary Indexed Tree",
  "Sparse Table",
  "Suffix Array", "Suffix Tree",
  "Disjoint Set", "Disjoint Set Union", "Union Find",
  "Heap", "Priority Queue",
  "Binary Search Tree", "AVL Tree", "Red Black Tree", "Treap",
  "Lowest Common Ancestor",
  // ── Core techniques ───────────────────────────────────────────
  "Binary Search",
  "Sliding Window",
  "Two Pointers", "Two Pointer",
  "Prefix Sum",
  "Kadane's Algorithm", "Kadanes Algorithm",
  "Greedy",
  "Backtracking",
  "Divide and Conquer",
  "Meet in the Middle",
  "Game Theory",
  "Geometry", "Convex Hull",
  // ── String algorithms ─────────────────────────────────────────
  "Pattern Searching", "KMP", "Z Algorithm",
  "Rabin Karp", "Aho Corasick", "Manacher",
  // ── Data structures ───────────────────────────────────────────
  "Hashing", "Hash",
  "Tree", "Binary Tree",
  "Linked List",
  "Stack", "Monotonic Stack",
  "Queue", "Deque", "Circular Queue", "Monotonic Queue",
  // ── Matrix / linear ───────────────────────────────────────────
  "Matrix",
  "Strings", "String",
  "Arrays", "Array",
  // ── Sorting & searching ───────────────────────────────────────
  "Searching",
  "Sorting",
  "Merge Sort", "Quick Sort", "Heap Sort", "Counting Sort", "Radix Sort", "Bucket Sort",
  // ── Foundational ──────────────────────────────────────────────
  "Recursion", "Memoization",
  "Combinatorics", "Permutation and Combination",
  "Modular Arithmetic",
  "Number Theory", "Prime Number", "Sieve", "GCD", "LCM",
  "Bit Magic", "Bit Manipulation",
  "Mathematical", "Math",
  "Simulation", "Implementation",
  "Data Structures",  // catch-all DSA tag GFG sometimes uses
];

function selectPrimaryTopic(topics) {
  if (!topics?.length) return "General";
  const norm = s => s.trim().toLowerCase().replace(/-/g, " ");
  const rankOf = new Map(TOPIC_PRIORITY.map((t, i) => [norm(t), i]));
  let best = topics[0];
  let bestRank = rankOf.get(norm(topics[0])) ?? Infinity;
  for (const t of topics.slice(1)) {
    const rank = rankOf.get(norm(t)) ?? Infinity;
    if (rank < bestRank) { bestRank = rank; best = t; }
  }
  return best;
}

const EXT_BY_LANG = {
  cpp: "cpp",
  "c++": "cpp",
  c: "c",
  java: "java",
  python: "py",
  python3: "py",
  javascript: "js",
  typescript: "ts",
  csharp: "cs",
  "c#": "cs",
  golang: "go",
  go: "go",
  kotlin: "kt",
  swift: "swift",
  rust: "rs",
  ruby: "rb",
  scala: "scala",
  php: "php",
  // HackerRank-specific language slugs
  cpp14: "cpp", cpp17: "cpp", cpp20: "cpp",
  java8: "java", java15: "java",
  pypy3: "py",
  haskell: "hs",
  bash: "sh",
  mysql: "sql", oracle: "sql", mssql: "sql", db2: "sql",
  perl: "pl",
  lua: "lua",
  clojure: "clj",
};

function extFor(language) {
  const key = (language || "").toLowerCase().trim();
  return EXT_BY_LANG[key] || "txt";
}

const HR_TRACK_NAMES = {
  "algorithms":             "Algorithms",
  "data-structures":        "Data_Structures",
  "mathematics":            "Mathematics",
  "ai":                     "AI",
  "c":                      "C",
  "cpp":                    "CPP",
  "java":                   "Java",
  "python":                 "Python",
  "ruby":                   "Ruby",
  "sql":                    "SQL",
  "databases":              "Databases",
  "linux-shell":            "Linux_Shell",
  "functional-programming": "Functional_Programming",
  "regex":                  "Regex",
};

// ---------- GitHub REST helpers ----------
async function ghFetch(path, opts = {}) {
  const { token } = await getSettings();
  if (!token) throw new Error("NO_TOKEN");
  const res = await fetch(`${GITHUB_API}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(opts.headers || {}),
    },
  });
  return res;
}

// Each segment of the path must be encoded separately so slashes are preserved.
// Parentheses are encoded too so paths stay valid inside Markdown link targets.
function encodePath(p) {
  return p.split("/").map((s) => encodeURIComponent(s).replace(/\(/g, "%28").replace(/\)/g, "%29")).join("/");
}

function padId(n) {
  return String(n || 0).padStart(4, "0");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// GitHub JSON request with retries for transient 5xx. Returns null for statuses listed in `allow`.
async function ghJson(path, opts = {}, allow = []) {
  for (let attempt = 0; ; attempt++) {
    const res = await ghFetch(path, opts);
    if (res.ok) return res.status === 204 ? null : res.json();
    if (allow.includes(res.status)) return null;
    // GitHub occasionally returns transient 5xx with an empty body; those are safe to retry.
    if (res.status >= 500 && attempt < 2) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    const txt = await res.text().catch(() => "");
    let detail = txt;
    try { detail = JSON.parse(txt).message || txt; } catch (_) {}
    const err = new Error(`GitHub API error ${res.status}: ${detail || res.statusText}`);
    err.status = res.status;
    throw err;
  }
}

const jsonBody = (method, body) => ({ method, body: JSON.stringify(body) });

function repoBase(owner, repo) {
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

// Returns [] when the directory does not exist yet (or the repo is empty).
async function listDir(base, branch, dirPath) {
  const data = await ghJson(`${base}/contents/${encodePath(dirPath)}?ref=${encodeURIComponent(branch)}`, {}, [404]);
  return Array.isArray(data) ? data : [];
}

// Returns { content, sha } or null if the file does not exist.
async function getFile(base, branch, filePath) {
  const data = await ghJson(`${base}/contents/${encodePath(filePath)}?ref=${encodeURIComponent(branch)}`, {}, [404]);
  if (!data || Array.isArray(data)) return null;
  return { content: b64DecodeUnicode(data.content.replace(/\s/g, "")), sha: data.sha };
}

function assertSafePath(filePath) {
  if (filePath.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new Error(`Refusing unsafe repository path: ${filePath}`);
  }
}

// Writes all files in a single commit so a submission never leaves the repo half-updated.
async function commitFiles(base, branch, files, message) {
  files.forEach((f) => assertSafePath(f.path));
  const refPath = `${base}/git/refs/heads/${encodePath(branch)}`;
  for (let attempt = 0; ; attempt++) {
    // 409 = empty repository, 404 = branch doesn't exist yet: the Git Data API can't build on those.
    const ref = await ghJson(`${base}/git/ref/heads/${encodePath(branch)}`, {}, [404, 409]);
    if (!ref) return commitFilesOneByOne(base, branch, files, message);
    const parentSha = ref.object.sha;
    const parent = await ghJson(`${base}/git/commits/${parentSha}`);
    const tree = await ghJson(`${base}/git/trees`, jsonBody("POST", {
      base_tree: parent.tree.sha,
      tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })),
    }));
    const commit = await ghJson(`${base}/git/commits`, jsonBody("POST", { message, tree: tree.sha, parents: [parentSha] }));
    try {
      await ghJson(refPath, jsonBody("PATCH", { sha: commit.sha, force: false }));
      return commit;
    } catch (err) {
      // 422 = branch moved since we read it (e.g. a commit from elsewhere); rebuild on the new tip.
      if (err.status !== 422 || attempt >= 2) throw err;
    }
  }
}

// Contents API fallback for empty repos: one commit per file, which also creates the branch.
async function commitFilesOneByOne(base, branch, files, message) {
  for (const f of files) {
    const body = { message, content: b64EncodeUnicode(f.content), branch };
    if (f.sha) body.sha = f.sha;
    await ghJson(`${base}/contents/${encodePath(f.path)}`, jsonBody("PUT", body));
  }
  return null;
}

// Same SHA GitHub reports per file in directory listings, so duplicates are detected
// against what is actually in the repo without downloading any file contents.
async function gitBlobSha(text) {
  const body = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${body.length}\0`);
  const buf = new Uint8Array(header.length + body.length);
  buf.set(header);
  buf.set(body, header.length);
  const digest = await crypto.subtle.digest("SHA-1", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Uses max+1 rather than count+1 so deleted/missing numbers never cause a filename collision.
function solutionInfo(dirContents, prefix) {
  const re = new RegExp(`^${escapeRegex(prefix)}_(\\d+)\\.[^.]+$`);
  const files = dirContents.filter((f) => f.type === "file" && re.test(f.name));
  const nextNum = files.reduce((max, f) => Math.max(max, Number(f.name.match(re)[1])), 0) + 1;
  return { files, nextNum };
}

async function isDuplicate(files, code) {
  if (!files.length) return false;
  const sha = await gitBlobSha(code);
  return files.some((f) => f.sha === sha);
}

const DUPLICATE_RESULT = { ok: true, skipped: true, reason: "Identical solution already pushed." };

// ---------- platforms ----------
// Each platform only decides where a solution lives and what its README/commit look like;
// pushSolution() handles everything else the same way for all of them.
const PLATFORM_DEFS = {
  LeetCode: {
    popupTab: "LeetCode",
    target(p) {
      const slug = p.problemSlug || "";
      const title = p.problemTitle || slug;
      let questionId = p.questionId;
      if (!questionId) questionId = title.match(/^(\d+)\./)?.[1];
      const paddedId = padId(questionId);
      const prefix = `${paddedId}-${slug}`;
      const rt = p.runtimeDisplay || "N/A";
      const rtPct = p.runtimePct != null ? Number(p.runtimePct).toFixed(2) : "N/A";
      const mem = p.memoryDisplay || "N/A";
      const memPct = p.memoryPct != null ? Number(p.memoryPct).toFixed(2) : "N/A";
      return {
        dir: `Solutions/${prefix}`,
        prefix,
        topics: p.topicTags || [],
        commitMessage: `Time: ${rt} (${rtPct}%) | Space: ${mem} (${memPct}%) - CodeHub Sync`,
        readme: () => buildProblemReadme({
          folderName: prefix, questionId: paddedId, slug, title,
          difficulty: p.difficulty || "",
          topicTags: p.topicTags || [],
          problemStatementHtml: p.problemStatementHtml || "",
          problemUrl: p.problemUrl || `https://leetcode.com/problems/${slug}/`,
        }),
      };
    },
  },

  GeeksforGeeks: {
    popupTab: "GfG",
    // GFG and HackerRank repos are already organised by topic/track folders, so no root README index.
    topicIndex: false,
    target(p) {
      const slug = sanitize(p.problemSlug || "untitled");
      const title = p.problemTitle || slug;
      const topics = p.topicTags?.length ? p.topicTags : ["General"];
      return {
        dir: `${sanitizeTopic(selectPrimaryTopic(topics))}/${slug}`,
        prefix: slug,
        commitMessage: `Added ${title} solution - CodeHub Sync`,
        readme: () => buildGFGProblemReadme({
          slug, title,
          difficulty: p.difficulty || "",
          topicTags: topics,
          problemStatement: p.problemStatementHtml || "",
          problemUrl: p.problemUrl || `https://www.geeksforgeeks.org/problems/${slug}/1`,
          expectedComplexity: p.expectedComplexity || "",
        }),
      };
    },
  },

  HackerRank: {
    popupTab: "HR",
    topicIndex: false,
    target(p) {
      const slug = p.problemSlug || "untitled";
      const title = p.problemTitle || slug;
      const trackFolder = HR_TRACK_NAMES[p.trackSlug] || sanitizeTopic(p.trackName) || "HackerRank";
      const subdomainFolder = p.subdomainName ? sanitizeTopic(p.subdomainName) : "";
      const trackName = p.trackName || trackFolder;
      return {
        dir: subdomainFolder ? `${trackFolder}/${subdomainFolder}/${slug}` : `${trackFolder}/${slug}`,
        prefix: slug,
        commitMessage: `Added ${title} solution - CodeHub Sync`,
        readme: () => buildHRProblemReadme({
          slug, title,
          difficulty: p.difficulty || "",
          trackName,
          subdomainName: p.subdomainName || "",
          bodyHtml: p.bodyHtml || "",
          problemUrl: p.problemUrl || `https://www.hackerrank.com/challenges/${slug}/problem`,
          problemStatement: p.problemStatement || "",
          inputFormat: p.inputFormat || "",
          constraints: p.constraints || "",
          outputFormat: p.outputFormat || "",
        }),
      };
    },
  },
};

async function bumpStats(platform) {
  const store = await chrome.storage.local.get(["stats"]);
  const stats = store.stats || {};
  stats[platform] = (stats[platform] || 0) + 1;
  await chrome.storage.local.set({ stats });
}

async function pushSolution(payload) {
  const def = PLATFORM_DEFS[payload.platform];
  const { owner, repo, branch, token } = await getSettings(payload.platform);
  if (!token || !owner || !repo) {
    return { ok: false, error: `Missing GitHub settings for ${payload.platform}. Open the popup and fill in the ${def.popupTab} tab.` };
  }
  const base = repoBase(owner, repo);
  const t = def.target(payload);

  const dirContents = await listDir(base, branch, t.dir);
  const { files, nextNum } = solutionInfo(dirContents, t.prefix);
  if (await isDuplicate(files, payload.code)) return DUPLICATE_RESULT;

  const filePath = `${t.dir}/${t.prefix}_${nextNum}.${extFor(payload.language)}`;
  const changes = [{ path: filePath, content: payload.code }];
  if (!dirContents.some((f) => f.name === "README.md")) {
    changes.push({ path: `${t.dir}/README.md`, content: t.readme() });
  }
  if (def.topicIndex !== false) {
    const index = await getFile(base, branch, "README.md");
    const indexContent = index?.content || "";
    const updatedIndex = updateTopicIndex(indexContent, payload.platform, t.dir, t.topics, owner, repo, branch);
    if (updatedIndex !== indexContent) changes.push({ path: "README.md", content: updatedIndex, sha: index?.sha });
  }

  await commitFiles(base, branch, changes, t.commitMessage);
  await bumpStats(payload.platform);
  return { ok: true, filePath, solutionNumber: nextNum };
}

// Pushes run one at a time so concurrent submissions can't race on file numbering or the main README.
let pushQueue = Promise.resolve();
function enqueue(job) {
  const run = pushQueue.then(job);
  pushQueue = run.catch(() => {});
  return run;
}

// ---------- sync history & failed-push queue ----------
const HISTORY_LIMIT = 20;
const FAILED_LIMIT = 10;

function describe(payload) {
  return { platform: payload.platform, title: payload.problemTitle || payload.problemSlug || "Untitled" };
}

async function updateBadge() {
  const { failedPushes = [] } = await chrome.storage.local.get(["failedPushes"]);
  await chrome.action.setBadgeBackgroundColor({ color: "#d1242f" });
  await chrome.action.setBadgeText({ text: failedPushes.length ? String(failedPushes.length) : "" });
}

async function recordResult(payload, result) {
  const { syncHistory = [] } = await chrome.storage.local.get(["syncHistory"]);
  const status = !result.ok ? "failed" : result.skipped ? "skipped" : "pushed";
  syncHistory.unshift({
    at: Date.now(), ...describe(payload), status,
    filePath: result.filePath || "", message: result.error || result.reason || "",
  });
  await chrome.storage.local.set({ syncHistory: syncHistory.slice(0, HISTORY_LIMIT) });
}

// Keeps the full payload so the user can retry from the popup (e.g. after fixing settings or the network).
async function saveFailed(payload, error) {
  const { failedPushes = [] } = await chrome.storage.local.get(["failedPushes"]);
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  failedPushes.unshift({ id, at: Date.now(), ...describe(payload), error, payload });
  await chrome.storage.local.set({ failedPushes: failedPushes.slice(0, FAILED_LIMIT) });
  await updateBadge();
}

async function removeFailed(id) {
  const { failedPushes = [] } = await chrome.storage.local.get(["failedPushes"]);
  await chrome.storage.local.set({ failedPushes: failedPushes.filter((f) => f.id !== id) });
  await updateBadge();
}

async function runPush(payload) {
  let result;
  try {
    result = await pushSolution(payload);
  } catch (err) {
    result = { ok: false, error: String(err.message || err) };
  }
  await recordResult(payload, result);
  return result;
}

function enqueuePush(payload) {
  return enqueue(async () => {
    const result = await runPush(payload);
    if (!result.ok) {
      await saveFailed(payload, result.error);
      result.retryable = true;
    }
    return result;
  });
}

function retryFailed(id) {
  return enqueue(async () => {
    const { failedPushes = [] } = await chrome.storage.local.get(["failedPushes"]);
    const entry = failedPushes.find((f) => f.id === id);
    if (!entry) return { ok: false, error: "This failed sync no longer exists." };
    const result = await runPush(entry.payload);
    if (result.ok) {
      await removeFailed(id);
    } else {
      entry.error = result.error;
      entry.at = Date.now();
      await chrome.storage.local.set({ failedPushes });
    }
    return result;
  });
}

// ---------- update notice ----------
// Tabs opened before an install/update still run the old (or no) content scripts until reloaded.
// Show a notice there instead of re-injecting, since a late injection can't set up the private
// channel before the page's own scripts run.
function showReloadNotice() {
  if (document.getElementById("codehub-reload-notice")) return;
  const bar = document.createElement("div");
  bar.id = "codehub-reload-notice";
  bar.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:2147483647;display:flex;gap:10px;align-items:center;" +
    "background:#1f2328;color:#fff;padding:10px 14px;border-radius:8px;font:13px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.3)";
  const text = document.createElement("span");
  text.textContent = "CodeHub Sync was updated — refresh this tab to keep syncing.";
  const refresh = document.createElement("button");
  refresh.textContent = "Refresh";
  refresh.style.cssText = "background:#1a7f37;color:#fff;border:0;border-radius:6px;padding:5px 10px;cursor:pointer;font:inherit";
  refresh.onclick = () => location.reload();
  const close = document.createElement("button");
  close.textContent = "✕";
  close.setAttribute("aria-label", "Dismiss");
  close.style.cssText = "background:none;color:#fff;border:0;cursor:pointer;font:inherit";
  close.onclick = () => bar.remove();
  bar.append(text, refresh, close);
  document.body.appendChild(bar);
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "install" && reason !== "update") return;
  const urls = Object.values(PLATFORM_HOSTS).map((h) => `https://${h}/*`);
  const tabs = await chrome.tabs.query({ url: urls });
  for (const tab of tabs) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, func: showReloadNotice }).catch(() => {});
  }
});

chrome.runtime.onStartup.addListener(() => { updateBadge(); });

const PLATFORM_HOSTS = {
  LeetCode:      "leetcode.com",
  GeeksforGeeks: "www.geeksforgeeks.org",
  HackerRank:    "www.hackerrank.com",
};
const MAX_CODE_BYTES = 512 * 1024;

// Only accept pushes from our own content script on the matching platform's site.
function validatePush(payload, sender) {
  if (sender?.id !== chrome.runtime.id) return "Rejected: unknown sender.";
  const host = PLATFORM_HOSTS[payload?.platform];
  let senderHost = "";
  try { senderHost = new URL(sender.url || sender.tab?.url || "").hostname; } catch (_) {}
  if (!host || senderHost !== host) return "Rejected: submission did not come from the platform's site.";
  if (typeof payload.code !== "string" || !payload.code.trim()) return "Rejected: empty code.";
  if (new TextEncoder().encode(payload.code).length > MAX_CODE_BYTES) return "Rejected: code exceeds 512 KB.";
  if (typeof payload.problemSlug !== "string" || !payload.problemSlug.trim()) return "Rejected: missing problem slug.";
  return null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "PUSH_SOLUTION") {
    const invalid = validatePush(message.payload, sender);
    if (invalid) {
      sendResponse({ ok: false, error: invalid });
      return;
    }
    enqueuePush(message.payload).then((result) => sendResponse(result));
    return true; // keep the message channel open for the async response
  }
  // Popup-only messages: never accept them from content scripts running in web pages.
  if (sender?.id !== chrome.runtime.id || sender.tab) return;
  if (message?.type === "GET_STATS") {
    chrome.storage.local.get(["stats"]).then((s) => sendResponse(s.stats || {}));
    return true;
  }
  if (message?.type === "GET_SYNC_STATE") {
    chrome.storage.local.get(["syncHistory", "failedPushes"]).then(({ syncHistory = [], failedPushes = [] }) => {
      // Payloads (code, descriptions) stay in the background; the popup only needs the summary.
      sendResponse({ history: syncHistory, failed: failedPushes.map(({ payload, ...rest }) => rest) });
    });
    return true;
  }
  if (message?.type === "RETRY_FAILED") {
    retryFailed(message.id).then((result) => sendResponse(result));
    return true;
  }
  if (message?.type === "DISMISS_FAILED") {
    enqueue(() => removeFailed(message.id)).then(() => sendResponse({ ok: true }));
    return true;
  }
});
