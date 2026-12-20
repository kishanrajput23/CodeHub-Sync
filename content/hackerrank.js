// Isolated-world bridge: receives HR_SUBMISSION from hr-bridge and forwards to background.
openCodehubChannel("hr", (d) => {
  if (d.__codehub === "HR_SUBMISSION_PENDING") {
    showToast("⏳ Submission detected, waiting for result…");
    return;
  }

  if (d.__codehub === "HR_SUBMISSION") {
    if (!d.code) {
      showToast("⚠️ CodeHub Sync: Could not capture code — try submitting again.", true);
      return;
    }
    pushToBackground({
      platform:      "HackerRank",
      problemSlug:   d.challengeSlug,
      problemTitle:  d.title,
      language:      d.language,
      code:          d.code,
      difficulty:    d.difficulty,
      trackSlug:     d.trackSlug,
      trackName:     d.trackName,
      subdomainSlug: d.subdomainSlug,
      subdomainName: d.subdomainName,
      bodyHtml:      d.bodyHtml,
      problemStatement: d.problemStatement,
      inputFormat:      d.inputFormat,
      constraints:      d.constraints,
      outputFormat:     d.outputFormat,
      problemUrl:    d.problemUrl,
      contestSlug:   d.contestSlug,
    });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "PING") sendResponse({ active: true });
});

