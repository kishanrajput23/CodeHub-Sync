const test = require("node:test");
const assert = require("node:assert/strict");
const { sleep, makeDocument, loadIsolated, loadBridge, FakeXHR } = require("./helpers");

const flush = () => sleep(10);

// ---------- GeeksforGeeks ----------
function setupGfg({ order = "bridge-first", editorCode = "int fromEditor(){ return 0; }" } = {}) {
  const apiCalls = [];
  const fetch = async (input) => {
    const url = typeof input === "string" ? input : input.url;
    apiCalls.push(url);
    const body = url.includes("/submission/result/") ? { view_mode: "correct" }
      : url.endsWith("metainfo/") ? { results: { expected_time_complexity: "O(n)", expected_auxiliary_space: "O(1)" } }
      : url.includes("/submit/compile/") ? { submission_id: "s1" }
      : { results: { problem_name: "Second Largest", difficulty: "Easy", tags: { topic_tags: ["Arrays", "Searching"] }, problem_question: "<p>Given an array</p>" } };
    return { ok: true, json: async () => body, clone() { return this; } };
  };
  // Editorial/Comments tab open: no topic links or description in the DOM.
  const document = makeDocument({
    title: "Second Largest | Practice | GeeksforGeeks",
    querySelector: (sel) => (sel === ".CodeMirror" ? { CodeMirror: { getValue: () => editorCode } } : null),
  });
  const location = { pathname: "/problems/second-largest3735/1", search: "", href: "https://www.geeksforgeeks.org/problems/second-largest3735/1" };
  const window = { location, fetch };
  const XMLHttpRequest = class extends FakeXHR {};
  const run = () => loadBridge("content/gfg-bridge.js", { window, document, location, XMLHttpRequest });
  let sent;
  if (order === "bridge-first") { run(); sent = loadIsolated("content/gfg.js", document); }
  else { sent = loadIsolated("content/gfg.js", document); run(); }
  const pushes = () => sent.filter((m) => m.type === "PUSH_SOLUTION").map((m) => m.payload);
  const verdict = () => window.fetch("https://practiceapi.geeksforgeeks.org/api/latest/problems/submission/result/");
  return { window, document, apiCalls, pushes, verdict, XMLHttpRequest };
}

test("GFG: topics, difficulty, description and complexities come from the API on any tab", async () => {
  const { pushes, verdict, apiCalls } = setupGfg();
  await verdict();
  await flush();
  const p = pushes()[0];
  assert.deepEqual(p.topicTags, ["Arrays", "Searching"]);
  assert.equal(p.difficulty, "Easy");
  assert.match(p.problemStatementHtml, /Given an array/);
  assert.equal(p.expectedComplexity, "Time Complexity: O(n)\nAuxiliary Space: O(1)");
  assert.equal(p.problemSlug, "second-largest", "folder slug strips GFG's numeric id");
  assert.ok(apiCalls.some((u) => u.includes("/problems/second-largest3735/")), "API uses the full slug");
});

test("GFG: syncs the code and language that were actually submitted (fetch, JSON body)", async () => {
  const { window, pushes, verdict } = setupGfg({ editorCode: "// edited after submitting" });
  await window.fetch("https://practiceapi.geeksforgeeks.org/api/latest/problems/second-largest3735/submit/compile/", {
    method: "POST", body: JSON.stringify({ source: "x", request_type: "solutionCheck", userCode: "int submitted(){}", language: "python3" }),
  });
  await verdict();
  await flush();
  assert.equal(pushes()[0].code, "int submitted(){}");
  assert.equal(pushes()[0].language, "python3");
});

test("GFG: syncs the submitted code from an XHR FormData body", async () => {
  const { XMLHttpRequest, pushes, verdict } = setupGfg({ editorCode: "// edited after submitting" });
  const fd = new FormData();
  fd.append("request_type", "solutionCheck");
  fd.append("userCode", "class Solution {};");
  fd.append("language", "java");
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "https://practiceapi.geeksforgeeks.org/api/latest/problems/second-largest3735/submit/compile/");
  xhr.send(fd);
  await verdict();
  await flush();
  assert.equal(pushes()[0].code, "class Solution {};");
  assert.equal(pushes()[0].language, "java");
});

test("GFG: 'Compile & Run' requests don't replace the submitted code", async () => {
  const { window, pushes, verdict } = setupGfg();
  const post = (body) => window.fetch("https://practiceapi.geeksforgeeks.org/api/latest/problems/second-largest3735/submit/compile/", { method: "POST", body: JSON.stringify(body) });
  await post({ request_type: "solutionCheck", userCode: "submitted", language: "cpp" });
  await post({ request_type: "testSolution", userCode: "run only", language: "cpp" });
  await verdict();
  await flush();
  assert.equal(pushes()[0].code, "submitted");
});

test("GFG: falls back to the editor if the submit request wasn't seen", async () => {
  const { pushes, verdict } = setupGfg({ editorCode: "int fromEditor(){ return 0; }" });
  await verdict();
  await flush();
  assert.equal(pushes()[0].code, "int fromEditor(){ return 0; }");
});

test("GFG: duplicate verdict responses push only once", async () => {
  const { pushes, verdict } = setupGfg();
  await verdict();
  await verdict();
  await flush();
  assert.equal(pushes().length, 1);
});

// ---------- private channel ----------
test("channel: pairs in either load order and the node is unreachable from the page", async () => {
  for (const order of ["bridge-first", "isolated-first"]) {
    const { document, pushes, verdict } = setupGfg({ order });
    assert.equal(document.documentElement.querySelector('codehub-channel[data-name="gfg"]'), null, order);
    await verdict();
    await flush();
    assert.equal(pushes().length, 1, order);
  }
});

test("channel: messages forged by the page are ignored", async () => {
  const { document, pushes } = setupGfg();
  const forged = () => new CustomEvent("codehub-msg", { detail: JSON.stringify({ __codehub: "GFG_SUBMISSION", slug: "evil", code: "pwned" }) });
  for (const n of document.documentElement.children) n.dispatchEvent(forged());
  document.documentElement.dispatchEvent(forged());
  await flush();
  assert.equal(pushes().length, 0);
});

test("channel: an unpaired channel (bridge never loaded) ignores events", async () => {
  const document = makeDocument();
  const sent = loadIsolated("content/hackerrank.js", document);
  const node = document.documentElement.querySelector('codehub-channel[data-name="hr"]');
  node.dispatchEvent(new CustomEvent("codehub-msg", { detail: JSON.stringify({ __codehub: "HR_SUBMISSION", challengeSlug: "x", code: "pwned" }) }));
  assert.equal(sent.length, 0);
});

test("content script orphaned by an extension reload asks to refresh the tab", () => {
  const document = makeDocument();
  const node = document.createElement("codehub-channel");
  node.dataset.name = "hr";
  document.documentElement.appendChild(node);
  const sent = loadIsolated("content/hackerrank.js", document, { stale: true });
  node.dispatchEvent(new CustomEvent("codehub-msg", { detail: JSON.stringify({ __codehub: "HR_SUBMISSION", challengeSlug: "x", code: "x" }) }));
  assert.equal(sent.length, 0);
  assert.match(document.body.children.at(-1).textContent, /refresh this tab/);
});

// ---------- LeetCode ----------
function setupLeetCode() {
  let respond;
  const fetch = async () => { const b = respond; return { json: async () => b, clone() { return this; } }; };
  const document = makeDocument({ location: { href: "https://leetcode.com/problems/two-sum/description/" }, title: "Two Sum - LeetCode" });
  const window = { addEventListener() {}, fetch };
  loadBridge("content/inject-bridge.js", { window, document, history: { pushState() {} } });
  const sent = loadIsolated("content/leetcode.js", document);
  const submit = async (id, code) => {
    respond = { submission_id: id };
    await window.fetch("/problems/two-sum/submit/", { method: "POST", body: JSON.stringify({ typed_code: code, lang: "cpp", question_id: "1" }) });
    await flush();
  };
  const check = async (id, body) => {
    respond = body;
    await window.fetch(`/submissions/detail/${id}/check/`, { method: "GET" });
    await flush();
  };
  const runCheck = async () => {
    respond = { state: "SUCCESS", status_code: 10 };
    await window.fetch("/submissions/detail/runcode_1700000_abc/check/");
    await flush();
  };
  const synced = () => sent.filter((m) => m.type === "PUSH_SOLUTION").map((m) => m.payload.code);
  return { submit, check, runCheck, synced };
}

test("LeetCode: back-to-back submissions each sync their own code, wrong answers don't block", async () => {
  const lc = setupLeetCode();
  await lc.submit(101, "wrong");
  await lc.check(101, { state: "SUCCESS", status_code: 11 });
  await lc.submit(102, "v1");
  await lc.submit(103, "v2");
  await lc.check(103, { state: "SUCCESS", status_code: 10 });
  await lc.check(102, { state: "SUCCESS", status_code: 10 });
  assert.deepEqual(lc.synced(), ["v2", "v1"]);
});

test("LeetCode: 'Run' results are not treated as submissions", async () => {
  const lc = setupLeetCode();
  await lc.submit(104, "v3");
  await lc.runCheck();
  assert.deepEqual(lc.synced(), []);
  await lc.check(104, { state: "SUCCESS", status_code: 10 });
  assert.deepEqual(lc.synced(), ["v3"]);
});

test("LeetCode: re-fetching an already-synced verdict doesn't resync or steal a newer submission", async () => {
  const lc = setupLeetCode();
  await lc.submit(104, "v3");
  await lc.check(104, { state: "SUCCESS", status_code: 10 });
  await lc.submit(105, "v4");
  await lc.check(104, { state: "SUCCESS", status_code: 10 });
  assert.deepEqual(lc.synced(), ["v3"]);
  await lc.check(105, { state: "SUCCESS", status_code: 10 });
  assert.deepEqual(lc.synced(), ["v3", "v4"]);
});

// ---------- HackerRank ----------
test("HackerRank: accepted submission is polled and synced with raw README fields", async () => {
  const document = makeDocument();
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const body = url.endsWith("/submissions/77")
      ? { model: { status_code: 1, code: "int main(){}", language: "cpp14" } }
      : { model: { name: "Magic Spells", difficulty_name: "Hard", track: { track_slug: "cpp", track_name: "C++", slug: "inheritance", name: "Inheritance" },
          constraints: "- $1 \\le t \\le 100$", input_format: "read $t$", output_format: "print", problem_statement: "spells" } };
    return { ok: true, json: async () => body };
  };
  const XMLHttpRequest = class extends FakeXHR {};
  loadBridge("content/hr-bridge.js", { window: { fetch }, document, XMLHttpRequest });
  const sent = loadIsolated("content/hackerrank.js", document);
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "https://www.hackerrank.com/rest/contests/master/challenges/magic-spells/submissions");
  xhr.send(JSON.stringify({ code: "int main(){}", language: "cpp14" }));
  xhr.respond(JSON.stringify({ model: { id: 77 } }));
  await sleep(50);
  const p = sent.find((m) => m.type === "PUSH_SOLUTION")?.payload;
  assert.ok(p, "pushed");
  assert.equal(p.problemSlug, "magic-spells");
  assert.equal(p.constraints, "- $1 \\le t \\le 100$");
  assert.equal(p.subdomainName, "Inheritance");
});
