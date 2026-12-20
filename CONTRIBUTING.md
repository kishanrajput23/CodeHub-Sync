# Contributing to CodeHub Sync

Thanks for your interest in contributing! CodeHub Sync is a Chrome extension that auto-syncs accepted
submissions from LeetCode, GeeksforGeeks, and HackerRank to GitHub. This guide will help you get set up
and make a meaningful contribution.

---

## Getting Started

### Prerequisites

- Google Chrome 111+ (or another Chromium-based browser that supports Manifest V3 `world: "MAIN"` content scripts)
- A GitHub account and a fine-grained personal access token with **Contents: Read and write** on a
  test repository (for testing pushes)
- Basic familiarity with Chrome Extension APIs (`chrome.runtime`, `chrome.storage`, content scripts)

### Local Setup

1. Fork this repository and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/CodeHub-Sync.git
   cd CodeHub-Sync
   ```
2. Load the extension in Chrome:
   - Go to `chrome://extensions`
   - Enable **Developer mode** (top-right toggle)
   - Click **Load unpacked** and select the project folder
3. Open the extension popup, paste your GitHub token, and configure a **test repository**
   (do not test against your real solutions repo) for each platform tab you plan to work on.
4. After making changes to any file, go back to `chrome://extensions` and click the **reload** icon
   on the CodeHub Sync card to pick up your changes. Open platform tabs then show a notice — click
   **Refresh** (or `Ctrl+Shift+R`) before testing content-script changes.
5. Run the automated tests (Node 22+, no `npm install` needed):
   ```bash
   npm test
   ```

---

## Project Structure

```
manifest.json           # Manifest V3 config — permissions, content script registration
background/
  service-worker.js     # GitHub API calls, README generation, push pipeline, retry queue
popup/
  popup.html/js/css     # Extension popup UI — settings, stats, recent/failed syncs
content/
  channel.js            # Isolated world — private bridge ↔ content-script channel, shared toast/push helpers
  inject-bridge.js      # MAIN world — intercepts LeetCode GraphQL/REST calls
  leetcode.js           # Isolated world — forwards LeetCode payload to the service worker
  gfg-bridge.js         # MAIN world — captures GFG submit requests, reads problem metadata from GFG's API
  gfg.js                # Isolated world — forwards GFG payload to the service worker
  hr-bridge.js          # MAIN world — intercepts HackerRank XHR/fetch, polls verdict
  hackerrank.js         # Isolated world — forwards HackerRank payload to the service worker
icons/                  # Extension icons
docs/assets/            # README images and demo videos (not shipped in the extension)
tests/                  # Node test runner suites + helpers (mocked chrome API, in-memory GitHub, fake DOM)
.github/                # CI and release workflows, issue/PR templates
```

Each platform follows the same **two-script pattern**:
- A `*-bridge.js` script runs in the page's own JS context (`world: "MAIN"`) to intercept network
  calls before they leave the browser. It has no access to `chrome.runtime`.
- A paired isolated-world script (`leetcode.js`, `gfg.js`, `hackerrank.js`) receives messages
  from the bridge over a private channel and forwards a clean payload to the service worker via
  `chrome.runtime.sendMessage`.

> **Do not use `window.postMessage` between the bridge and the content script.** Any script on the
> page (ads, analytics) can read and forge those messages, which would let it commit arbitrary files
> to the user's repo. Both sides instead share a detached `<codehub-channel>` DOM node that is set up
> at `document_start`, before page scripts run (`content/channel.js` and the top of each bridge).
> The service worker also rejects pushes that don't come from the matching platform's site.

`background/service-worker.js` is the only place that talks to the GitHub REST API. Each platform is a small entry
in `PLATFORM_DEFS` (folder, file prefix, README builder, commit message); `pushSolution()` does the
rest the same way for every platform — duplicate detection against the repo, numbering, and
writing everything as **one commit** through the Git Data API.

### Adding a platform

1. Add a `<name>-bridge.js` (MAIN world) that detects accepted submissions and sends the payload over
   the private channel (copy the channel setup at the top of an existing bridge).
2. Add a `<name>.js` (isolated world) that opens the channel with `openCodehubChannel()` and sends
   `PUSH_SOLUTION` to the background.
3. Register both in `manifest.json` at `document_start` (`channel.js` before the isolated script) and
   add the site to `host_permissions`.
4. Add an entry to `PLATFORM_DEFS`, `PLATFORM_HOSTS` and `PLATFORM_PREFIX` in `background/service-worker.js`, and a
   tab in the popup.
5. Add tests in `tests/`.

---

## How to Contribute

1. **Check open issues** first — look for something labeled `good first issue` or `help wanted`,
   or pick any open bug/feature you'd like to work on.
2. **Comment on the issue** before starting, so two people don't end up working on the same thing.
3. **Create a branch** off `main` with a descriptive name, e.g. `fix/hackerrank-mathjax-readme`.
4. **Make your changes**, following the conventions below, and add or update tests in `tests/`.
5. **Run `npm test`**, then **test manually** on the real platform (LeetCode/GFG/HackerRank) against
   your test repo — the tests mock the browser and GitHub, so a real submission is still needed.
6. **Open a Pull Request** against `main`, referencing the issue it fixes (e.g. `Fixes #12`). The PR
   template has a short checklist, and CI runs the tests automatically.

---

## Code Conventions

- Plain JavaScript (ES2020+), no build step, no TypeScript, no frameworks.
- Keep content scripts framework-free — they run directly in the page context.
- Comments should explain **why**, not what — avoid restating what the next line already shows.
- Match existing formatting (2-space indent, semicolons, template literals for strings).
- Avoid adding new npm dependencies unless there's no reasonable alternative — this is a
  dependency-free extension by design.
- When touching platform-specific logic, change only the file(s) for that platform unless the
  fix is in shared code (`background/service-worker.js`, `content/channel.js`).

---

## Reporting Bugs

Use the **Bug report** issue template — it asks for the platform, steps to reproduce, expected vs.
actual result, console output, and versions. The popup's **Recent syncs** / **Needs attention**
message is often the quickest clue. Never paste your GitHub token.

---

## Releasing (maintainers)

1. Bump `version` in both `manifest.json` and `package.json` (CI checks they match) and commit.
2. Push a tag `vX.Y.Z` and publish a GitHub release from it.
3. The release workflow attaches `codehub-sync-vX.Y.Z.zip` (runtime files only) to the release — the
   same ZIP can be uploaded to the Chrome Web Store.

---

## Suggesting Features

Feature requests are welcome — use the **Feature request** issue template and, if possible, describe
how it would fit into the existing architecture (popup vs. background vs. content script).

---

## Questions?

Open an issue with the `question` label, or comment on an existing related issue. Happy to clarify
any part of the codebase to help you get started.
