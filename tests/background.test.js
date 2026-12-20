const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { makeGitHub, loadBackground, gitBlobSha } = require("./helpers");

const GFG = { platform: "GeeksforGeeks", problemSlug: "second-largest", problemTitle: "Second Largest", language: "cpp", topicTags: ["Arrays", "Searching"] };
const LC = { platform: "LeetCode", problemSlug: "two-sum", problemTitle: "Two Sum", questionId: "1", language: "cpp", topicTags: ["Array", "Hash Table"] };
const HR = { platform: "HackerRank", problemSlug: "magic-spells", problemTitle: "Magic Spells", language: "cpp14", trackSlug: "cpp", trackName: "C++", subdomainName: "Inheritance" };

test("git blob SHA matches git's own hashing (ascii and unicode)", async () => {
  const bg = loadBackground(makeGitHub());
  for (const s of ["int main(){}\n", "// こんにちは — ünïcode\nprint('≤')\n"]) {
    assert.equal(await bg.ctx.gitBlobSha(s), gitBlobSha(s));
  }
});

test("a submission is written as one commit containing the solution and problem README", async () => {
  const gh = makeGitHub();
  const bg = loadBackground(gh);
  const before = gh.commits.length;
  const r = await bg.push({ ...LC, code: "class Solution {};" });
  assert.equal(r.ok, true);
  assert.equal(r.filePath, "Solutions/0001-two-sum/0001-two-sum_1.cpp");
  assert.equal(gh.commits.length, before + 1, "exactly one new commit");
  const c = gh.commits.at(-1);
  assert.deepEqual([...c.paths].sort(), ["Solutions/0001-two-sum/0001-two-sum_1.cpp", "Solutions/0001-two-sum/README.md"]);
  assert.match(c.message, /CodeHub Sync/);
});

test("second solution for a problem doesn't rewrite its README", async () => {
  const gh = makeGitHub();
  const bg = loadBackground(gh);
  await bg.push({ ...LC, code: "v1" });
  const r = await bg.push({ ...LC, code: "v2" });
  assert.equal(r.filePath, "Solutions/0001-two-sum/0001-two-sum_2.cpp");
  assert.deepEqual(gh.commits.at(-1).paths, ["Solutions/0001-two-sum/0001-two-sum_2.cpp"]);
});

test("pushes never create or change the repo's root README", async () => {
  for (const [def, files] of [
    [LC, ["Solutions/0001-two-sum/0001-two-sum_1.cpp", "Solutions/0001-two-sum/README.md"]],
    [GFG, ["Arrays/second-largest/README.md", "Arrays/second-largest/second-largest_1.cpp"]],
    [HR, ["CPP/Inheritance/magic-spells/README.md", "CPP/Inheritance/magic-spells/magic-spells_1.cpp"]],
  ]) {
    const gh = makeGitHub();
    await loadBackground(gh).push({ ...def, code: "b" });
    assert.equal(gh.files.has("README.md"), false, def.platform);
    assert.deepEqual([...gh.commits.at(-1).paths].sort(), files);

    const shared = makeGitHub({ files: { "README.md": "# Mine\n" } });
    await loadBackground(shared).push({ ...def, code: "b" });
    assert.equal(shared.files.get("README.md"), "# Mine\n", def.platform);
  }
});

test("empty repositories fall back to the Contents API", async () => {
  const gh = makeGitHub({ empty: true });
  const bg = loadBackground(gh);
  const r = await bg.push({ ...GFG, code: "x" });
  assert.equal(r.ok, true);
  assert.ok(gh.files.has("Arrays/second-largest/second-largest_1.cpp"));
  assert.ok(gh.files.has("Arrays/second-largest/README.md"));
  const r2 = await bg.push({ ...GFG, code: "y" });
  assert.equal(r2.filePath, "Arrays/second-largest/second-largest_2.cpp", "later pushes use the Git Data API");
});

test("if the branch moves between read and write, the commit is rebuilt on the new tip", async () => {
  const gh = makeGitHub();
  const bg = loadBackground(gh);
  gh.externalCommitBeforeNextRefUpdate("notes.txt", "added elsewhere");
  const r = await bg.push({ ...GFG, code: "x" });
  assert.equal(r.ok, true);
  assert.equal(gh.files.get("notes.txt"), "added elsewhere", "external change kept");
  assert.ok(gh.files.has("Arrays/second-largest/second-largest_1.cpp"));
});

test("duplicates are detected against files already in the repo (no local cache needed)", async () => {
  const gh = makeGitHub();
  const bg = loadBackground(gh);
  assert.equal((await bg.push({ ...GFG, code: "code A" })).ok, true);
  assert.equal((await bg.push({ ...GFG, code: "code A" })).skipped, true);
  const fresh = loadBackground(gh); // reinstall / other machine
  assert.equal((await fresh.push({ ...GFG, code: "code A" })).skipped, true);
  for (let i = 0; i < 25; i++) await fresh.push({ ...GFG, code: `variant ${i}` });
  assert.equal((await fresh.push({ ...GFG, code: "code A" })).skipped, true, "still detected with >20 prior solutions");
});

test("numbering uses the highest existing number + 1", async () => {
  const gh = makeGitHub({ files: { "Arrays/second-largest/second-largest_7.py": "old" } });
  const bg = loadBackground(gh);
  const r = await bg.push({ ...GFG, code: "new" });
  assert.equal(r.filePath, "Arrays/second-largest/second-largest_8.cpp");
});

test("slugs with regex special characters work", async () => {
  const gh = makeGitHub();
  const bg = loadBackground(gh);
  const p = { ...GFG, problemSlug: "sum (a+b) [v2]", topicTags: [] };
  assert.equal((await bg.push({ ...p, code: "1" })).ok, true);
  assert.match((await bg.push({ ...p, code: "2" })).filePath, /_2\.cpp$/);
  assert.equal((await bg.push({ ...p, code: "1" })).skipped, true);
});

for (const def of [LC, GFG, HR]) {
  test(`${def.platform}: concurrent submissions get distinct numbers and duplicates are skipped`, async () => {
    const gh = makeGitHub();
    const bg = loadBackground(gh);
    const results = await Promise.all(["x1", "x2", "x3", "x1"].map((code) => bg.push({ ...def, code })));
    assert.deepEqual(results.filter((r) => !r.ok), []);
    assert.deepEqual(results.filter((r) => r.ok && !r.skipped).map((r) => r.solutionNumber).sort(), [1, 2, 3]);
    assert.equal(results[3].skipped, true);
  });
}

test("transient GitHub 5xx errors are retried", async () => {
  const bg = loadBackground(makeGitHub({ fail500Times: 2 }));
  assert.equal((await bg.push({ ...GFG, code: "c" })).ok, true);
});

test("HackerRank README is built from raw fields so math and constraints render", async () => {
  const gh = makeGitHub();
  const bg = loadBackground(gh);
  await bg.push({
    ...HR, code: "x",
    bodyHtml: "<svg><path d='M0'/></svg>",
    problemStatement: "Identify the spell.",
    inputFormat: "The wizard will read $t$ scrolls.",
    constraints: "- $1 \\le t \\le 100$",
    outputFormat: "Print its name.",
  });
  const md = gh.files.get("CPP/Inheritance/magic-spells/README.md");
  for (const s of ["**Input Format:**", "**Constraints:**", "$1 \\le t \\le 100$", "$t$ scrolls", "**Output Format:**"]) assert.ok(md.includes(s), s);
  assert.doesNotMatch(md, /<svg/);
});

test("HackerRank README keeps sample input/output and math-free explanations from body_html", async () => {
  const bg = loadBackground(makeGitHub());
  const style = "<style id=\"MathJax_SVG_styles\">.MathJax_SVG {display: inline}</style><svg style=\"display: none;\"><defs id=\"MathJax_SVG_glyphs\"></defs></svg>";
  const section = (kind, title, body) =>
    `<div class='challenge_${kind}'><div class='msB challenge_${kind}_title'><p><strong>${title}</strong></p></div>` +
    `<div class='msB challenge_${kind}_body'><div class='hackdown-content'>${style}${body}</div></div></div>`;
  const bodyHtml =
    section("sample_input", "Sample Input 0", "<pre><code>0 3 4 2\na &lt; b &amp;&amp; c\n</code></pre>") +
    section("sample_output", "Sample Output 0", "<pre><code>YES\n</code></pre>") +
    section("explanation", "Explanation 0", "<p>The kangaroos meet after 4 jumps.</p>") +
    section("sample_input", "Sample Input 1", "<pre><code>0 2 5 3\n</code></pre>") +
    section("explanation", "Explanation 1", "<p>Never meet because <span class=\"MathJax_SVG\" id=\"MathJax-Element-3-Frame\"><svg><path d=\"M1\"/></svg></span> is larger.</p>");
  const md = bg.ctx.buildHRProblemReadme({ slug: "kangaroo", title: "Kangaroo", bodyHtml, constraints: "$0 \\le x1 < x2 \\le 10000$" });

  assert.ok(md.includes("**Sample Input 0:**\n\n```\n0 3 4 2\na < b && c\n```"), "sample input as a decoded code block");
  assert.ok(md.includes("**Sample Output 0:**\n\n```\nYES\n```"));
  assert.ok(md.includes("**Explanation 0:**\n\n<p>The kangaroos meet after 4 jumps.</p>"), "math-free explanation kept");
  assert.ok(md.includes("**Sample Input 1:**"));
  assert.ok(!md.includes("Explanation 1"), "explanation with rendered math is skipped");
  assert.ok(md.indexOf("**Constraints:**") < md.indexOf("**Sample Input 0:**"), "examples come after the raw sections");
  assert.doesNotMatch(md, /<style|<svg|MathJax/);
});

test("HackerRank samples written as <pre> with <span> lines (no <code>) are kept too", async () => {
  const bg = loadBackground(makeGitHub());
  const bodyHtml =
    "<div class='challenge_sample_input'><div class='msB challenge_sample_input_title'><p><strong>Sample Input 0</strong></p></div>" +
    "<div class='msB challenge_sample_input_body'><div class='hackdown-content'><div><pre><span></span><span>10</span>\n<span>15</span>\n</pre></div>\n</div></div></div>" +
    "<div class='challenge_sample_output'><div class='msB challenge_sample_output_title'><p><strong>Sample Output 0</strong></p></div>" +
    "<div class='msB challenge_sample_output_body'><div class='hackdown-content'><div><pre><span>7</span>\n</pre></div>\n</div></div></div>";
  const md = bg.ctx.buildHRProblemReadme({ slug: "maximizing-xor", title: "Maximizing XOR", bodyHtml, problemStatement: "Given two integers." });
  assert.ok(md.includes("**Sample Input 0:**\n\n```\n10\n15\n```"), md);
  assert.ok(md.includes("**Sample Output 0:**\n\n```\n7\n```"), md);
});

test("HackerRank samples written as paragraphs with inline code are kept as HTML", async () => {
  const bg = loadBackground(makeGitHub());
  const bodyHtml =
    "<div class='challenge_sample_input'><div class='msB challenge_sample_input_title'><p><strong>Sample Input</strong></p></div>" +
    "<div class='msB challenge_sample_input_body'><div class='hackdown-content'><p><strong>Sample Input 0</strong></p>\n<p><code>We promptly judged antique ivory buckles</code></p>\n<p><strong>Sample Output 0</strong></p>\n<p><code>pangram</code></p></div></div></div>";
  const md = bg.ctx.buildHRProblemReadme({ slug: "pangrams", title: "Pangrams", bodyHtml, problemStatement: "Check the sentence." });
  assert.ok(md.includes("**Sample Input:**\n\n<p><strong>Sample Input 0</strong></p>"), md);
  assert.ok(md.includes("<code>pangram</code>"), md);
});

test("GFG README lists expected complexities on separate lines after the description", async () => {
  const bg = loadBackground(makeGitHub());
  const md = bg.ctx.buildGFGProblemReadme({ slug: "s", title: "S", problemStatement: "<p>desc</p>", expectedComplexity: "Time Complexity: O(n)Auxiliary Space: O(1)" });
  assert.ok(md.indexOf("**Problem Description:**") < md.indexOf("**Expected Complexities:**"));
  assert.match(md, /O\(n\) {2}\nAuxiliary Space: O\(1\)/);
});

// ---------- security ----------
test("pushes are rejected unless they come from our content script on the matching site", async () => {
  const gh = makeGitHub();
  const bg = loadBackground(gh);
  const before = gh.commits.length;
  const p = { ...GFG, code: "x" };
  assert.match((await bg.push(p, { id: "ext", url: "https://leetcode.com/problems/x/", tab: { id: 1 } })).error, /platform's site/);
  assert.equal((await bg.push(p, { id: "evil", url: "https://www.geeksforgeeks.org/problems/x/", tab: { id: 1 } })).ok, false);
  assert.match((await bg.push({ ...p, code: "a".repeat(600 * 1024) })).error, /512 KB/);
  assert.match((await bg.push({ ...p, problemSlug: ".." })).error, /unsafe repository path/);
  assert.equal((await bg.push({ ...LC, problemSlug: "a/../../etc", code: "x" })).ok, false);
  assert.equal(gh.commits.length, before, "nothing written");
});

test("popup-only messages are ignored when sent from a web page", async () => {
  const bg = loadBackground(makeGitHub());
  const fromPage = await new Promise((resolve) => {
    if (bg.listeners.message({ type: "GET_SYNC_STATE" }, { id: "ext", tab: { id: 3 } }, resolve) !== true) resolve("ignored");
  });
  assert.equal(fromPage, "ignored");
});

// ---------- failed pushes, history, badge ----------
test("failed pushes are saved for retry, shown in history and badge, and can be retried", async () => {
  const bg = loadBackground(makeGitHub(), { sync: {}, local: { githubToken: "t" } }); // no repo configured
  const r = await bg.push({ ...GFG, code: "x" });
  assert.equal(r.ok, false);
  assert.equal(r.retryable, true);
  assert.match(r.error, /Missing GitHub settings/);
  assert.equal(bg.badge.text, "1");

  let state = await bg.popup({ type: "GET_SYNC_STATE" });
  assert.equal(state.failed.length, 1);
  assert.equal(state.failed[0].payload, undefined, "code is not sent to the popup");
  assert.equal(state.history[0].status, "failed");

  await bg.storage.sync.set({ gfg_owner: "o", gfg_repo: "r" });
  const retried = await bg.popup({ type: "RETRY_FAILED", id: state.failed[0].id });
  assert.equal(retried.ok, true);
  state = await bg.popup({ type: "GET_SYNC_STATE" });
  assert.equal(state.failed.length, 0);
  assert.equal(state.history[0].status, "pushed");
  assert.equal(state.history[0].url, `https://github.com/o/r/blob/main/${state.history[0].filePath}`);
  assert.equal(bg.badge.text, "");
});

test("failed pushes can be dismissed", async () => {
  const bg = loadBackground(makeGitHub(), { sync: {}, local: { githubToken: "t" } });
  await bg.push({ ...GFG, code: "x" });
  const { failed } = await bg.popup({ type: "GET_SYNC_STATE" });
  await bg.popup({ type: "DISMISS_FAILED", id: failed[0].id });
  assert.equal((await bg.popup({ type: "GET_SYNC_STATE" })).failed.length, 0);
  assert.equal(bg.badge.text, "");
});

test("rejected (untrusted) pushes are not saved for retry", async () => {
  const bg = loadBackground(makeGitHub());
  await bg.push({ ...GFG, code: "x" }, { id: "ext", url: "https://evil.example/", tab: { id: 1 } });
  assert.equal((await bg.popup({ type: "GET_SYNC_STATE" })).failed.length, 0);
});

// ---------- token storage, update notice, manifest ----------
test("a token stored by older versions in storage.sync is moved to storage.local", async () => {
  const sync = { gfg_owner: "o", gfg_repo: "r", githubToken: "legacy" };
  const local = {};
  const bg = loadBackground(makeGitHub(), { sync, local });
  assert.equal((await bg.push({ ...GFG, code: "x" })).ok, true);
  assert.equal(local.githubToken, "legacy");
  assert.equal("githubToken" in sync, false);
});

test("after install/update, open platform tabs get a reload notice", async () => {
  const bg = loadBackground(makeGitHub(), { tabs: [{ id: 7 }, { id: 9 }] });
  await bg.listeners.installed({ reason: "update" });
  assert.deepEqual(bg.injected.map((i) => i.target.tabId), [7, 9]);
  assert.equal(typeof bg.injected[0].func, "function");
});

test("manifest: no 'tabs' permission, no web_accessible_resources, valid JSON", () => {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));
  assert.ok(!m.permissions.includes("tabs"));
  assert.equal(m.web_accessible_resources, undefined);
  for (const cs of m.content_scripts) for (const f of cs.js) assert.ok(fs.existsSync(path.join(__dirname, "..", f)), f);
});
