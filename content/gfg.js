// GeeksforGeeks isolated-world content script — receives from gfg-bridge.js (MAIN world).

const GFG_LANG_MAP = {
  "C++": "cpp", "C++14": "cpp", "C++17": "cpp", "C": "c",
  "Java": "java", "Python": "python", "Python3": "python3",
  "JavaScript": "javascript", "Go": "go", "Rust": "rust",
};

openCodehubChannel("gfg", (d) => {
  if (d.__codehub === "GFG_SUBMISSION_PENDING") {
    showToast("⏳ Submission detected, waiting for results…");
    return;
  }

  if (d?.__codehub !== "GFG_SUBMISSION") return;
  pushToBackground({
    platform:             "GeeksforGeeks",
    problemSlug:          d.slug || d.title,
    problemTitle:         d.title || d.slug,
    language:             GFG_LANG_MAP[d.lang] || d.lang || "cpp",
    code:                 d.code,
    status:               "Accepted",
    topicTags:            d.topics || [],
    difficulty:           d.difficulty || "",
    problemStatementHtml: d.description || "",
    problemUrl:           d.url || `https://www.geeksforgeeks.org/problems/${d.slug || ""}/1`,
    expectedComplexity:   d.complexity || "",
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "PING") sendResponse({ active: true });
});
