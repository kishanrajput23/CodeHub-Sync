<h1 align="center">
  <img src="icons/icon128.png" alt="CodeHub Sync" width="48" height="48" style="vertical-align: middle;" />
  &nbsp;CodeHub Sync
</h1>

<p align="center">
  A Chrome extension that automatically pushes your <strong>accepted</strong> coding solutions to GitHub across LeetCode, GeeksforGeeks, and HackerRank with per-problem READMEs, topic-based folder organization, and multi-solution history that never overwrites your previous work.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Chrome-Extension-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Extension" />
  <img src="https://img.shields.io/badge/Platforms-LeetCode%20%7C%20GFG%20%7C%20HackerRank-orange?style=flat-square" alt="Platforms" />
  <img src="https://img.shields.io/github/stars/kishanrajput23/CodeHub-Sync?style=flat-square" alt="Stars" />
  <img src="https://img.shields.io/github/forks/kishanrajput23/CodeHub-Sync?style=flat-square" alt="Forks" />
  <img src="https://visitor-badge.laobi.icu/badge?page_id=kishanrajput23.CodeHub-Sync" alt="Visitors" />
</p>

<img width="1536" height="1024" alt="CodeHub Sync" src="https://github.com/kishanrajput23/CodeHub-Sync/blob/main/Assets/CodeHub%20Sync.png" />

---

## Why CodeHub Sync?

Most sync extensions push one file per problem and silently overwrite it on every new submission. CodeHub Sync keeps **every distinct solution** you ever write:

```
Solutions/0001-two-sum/
  README.md          ← auto-generated problem description
  0001-two-sum_1.cpp ← first accepted solution
  0001-two-sum_2.py  ← second attempt in a different language
  0001-two-sum_3.cpp ← optimized approach
```

Nothing is ever deleted. Identical re-submissions are silently skipped.

---

## Features

| Feature | LeetCode | GeeksforGeeks | HackerRank |
|---|:---:|:---:|:---:|
| Accepted submission detection | ✅ | ✅ | ✅ |
| Per-problem README with description | ✅ | ✅ | ✅ |
| Difficulty & topic tags | ✅ | ✅ | ✅ |
| Multi-solution history | ✅ | ✅ | ✅ |
| Duplicate submission guard | ✅ | ✅ | ✅ |
| One commit per submission | ✅ | ✅ | ✅ |
| Topic-indexed main README | ✅ | — | — |
| Retry failed syncs from the popup | ✅ | ✅ | ✅ |
| Runtime / memory in commit message | ✅ | — | — |
| Track / subdomain folder structure | — | — | ✅ |

---

## How It Works

The extension runs two content scripts per platform, one in the **page's own JavaScript context** (to intercept network calls before they leave the browser) and one in the **isolated extension context** (to hand the result to the background service worker, which talks to GitHub). The two communicate over a private channel that other scripts on the page can't read or forge. No polling for verdict banners.

### LeetCode
Intercepts the `/graphql` and submission fetch calls directly. Captures the exact code you submitted along with runtime percentile, memory percentile, difficulty, and topic tags. Pushes under `Solutions/{padded-id}-{slug}/`.

### GeeksforGeeks
Intercepts XHR and fetch calls to GFG's `practiceapi` endpoints. Captures the exact code and language from your Submit request, and detects acceptance via the result payload (`view_mode === "correct"` or `sub_status === 1`). Topic tags, difficulty, description and expected complexities are read from GFG's problem API, so it works no matter which tab (Problem, Editorial, Comments, Submissions) is open when you submit. Selects the primary topic folder using a 60+ entry priority list (Dynamic Programming beats Arrays, Sliding Window beats Searching, etc.).

### HackerRank
Intercepts the XHR submission POST to HackerRank's REST API, extracts the submission ID, then polls the result endpoint until a terminal status arrives. Fetches challenge metadata (track, subdomain, difficulty) in the same pass, and builds the README from the problem's statement, input format, constraints and output format, with math rendered by GitHub (e.g. $1 \le t \le 100$).

---

## 🎥 Demo
#### Click on images to watch the demo!
<p align="center">
  <a href="https://drive.google.com/file/d/1hvw4adv3P3r8WYV48tpOHaphd41GbXeu/view?usp=sharing">
    <img src="https://github.com/user-attachments/assets/7fb94a15-d0c3-4908-9c9c-43a255f7fed1" width="250" alt="GeeksforGeeks Demo">
  </a>
  &nbsp;&nbsp;
  <a href="https://drive.google.com/file/d/1llN7NchTzRf-XPlQu1pwOXSDMHs6jGwH/view?usp=sharing">
    <img src="https://github.com/user-attachments/assets/49544266-2fc3-4299-abd1-63e3eea9624e" width="250" alt="LeetCode Demo">
  </a>
  &nbsp;&nbsp;
  <a href="https://drive.google.com/file/d/1BmMkb0nA4b2zTuxOagx8Vm5jD6wYWKlV/view?usp=sharing">
    <img src="https://github.com/user-attachments/assets/7e4cb1dc-6e22-451d-890b-e28663cdd91d" width="250" alt="HackerRank Demo">
  </a>
</p>

---

## Folder Structure

### LeetCode repo
```
Solutions/
  0001-two-sum/
    README.md
    0001-two-sum_1.cpp
  0102-binary-tree-level-order-traversal/
    README.md
    0102-binary-tree-level-order-traversal_1.java
README.md   ← managed topic index (Array, Dynamic Programming, …)
```

### GeeksforGeeks repo
```
Dynamic_Programming/
  0-1-knapsack-problem/
    README.md
    0-1-knapsack-problem_1.cpp
Sliding_Window/
  sliding-window-maximum/
    README.md
    sliding-window-maximum_1.cpp
```

### HackerRank repo
```
Algorithms/
  Warmup/
    solve-me-first/
      README.md
      solve-me-first_1.cpp
Data_Structures/
  Arrays/
    arrays-ds/
      README.md
      arrays-ds_1.py
SQL/
  Basic_Select/
    revising-the-select-query/
      README.md
      revising-the-select-query_1.sql
```

Each submission is written as a **single commit** containing the solution, the problem README (first time only) and, for LeetCode, the topic index update — so your history stays clean and a failed sync never leaves a half-written folder.

---

## Setup

### 1. Create GitHub repos
Create one repo per platform you want to track (or reuse existing ones), e.g. `leetcode-solutions`, `gfg-solutions`, `hackerrank-solutions`.

### 2. Generate a GitHub Personal Access Token
1. GitHub → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens**
2. Set **Repository access** to your solution repos
3. Grant **Contents: Read and write**
4. Copy the token — you only need one token for all three platforms

### 3. Load the extension
Requires Chrome (or another Chromium browser) **version 111 or newer**.

1. Download the latest `codehub-sync-vX.Y.Z.zip` from [Releases](https://github.com/kishanrajput23/CodeHub-Sync/releases/latest) and extract it, or run `git clone https://github.com/kishanrajput23/CodeHub-Sync.git`
2. Open `chrome://extensions`
3. Enable **Developer mode** (top-right toggle)
4. Click **Load unpacked** → select the extracted folder (the one containing `manifest.json`)
5. The CodeHub Sync icon appears in your toolbar

### 4. Configure each platform
Click the extension icon and fill in the popup:

- **GitHub Token** shared across all platforms (paste once)
- **LeetCode tab** → Owner / Repository / Branch
- **GfG tab** → Owner / Repository / Branch
- **HR tab** → Owner / Repository / Branch

Click **Save Settings**. Use **Test Connection** to verify GitHub access before solving anything.

### 5. Solve and submit as normal
Accept a solution on any supported platform. The extension intercepts the network call in the background and pushes to GitHub automatically. The popup shows your stats and the most recent syncs.

If a sync fails (network issue, GitHub error, missing settings), the toolbar icon shows a red badge and the popup lists it under **Needs attention** — fix the cause and click **Retry**. Your solution isn't lost.

### Updating
Pull the latest code (or download the new release ZIP), then click **reload** on CodeHub Sync in `chrome://extensions`. Any LeetCode / GeeksforGeeks / HackerRank tabs that were already open show a notice with a **Refresh** button — refresh them before submitting.

---

## LeetCode Topic Index

After each LeetCode push, the repo's root `README.md` is updated between managed markers:

```markdown
<!---LeetCode Topics Start-->
# LeetCode Topics

## Array
|  |
| ------- |
| [0001-two-sum](https://github.com/you/repo/tree/main/Solutions/0001-two-sum) |

## Dynamic Programming
|  |
| ------- |
| [0070-climbing-stairs](https://github.com/you/repo/tree/main/Solutions/0070-climbing-stairs) |
<!---LeetCode Topics End-->
```

Problems are filed under every topic tag they carry. Anything you write outside the markers is left untouched, and existing entries are never removed.

GeeksforGeeks and HackerRank repos don't get an index — they're already organised into topic / track folders, and their root `README.md` is never touched.

---

## Duplicate Avoidance

Before every push, the extension compares your code against the solution files **already in your GitHub repo** for that problem (using the same SHA GitHub reports for each file, so no extra downloads). If an identical file exists, the push is skipped — even after reinstalling the extension or switching computers. Any genuinely different solution — different approach, language, or optimization — always gets its own `_N` file.

Pushes are processed one at a time, so submitting several times in quick succession never produces clashing file numbers.

---

## Supported Languages

Any language accepted by the platform is handled. File extension is derived from the submission language:

`cpp` `c` `java` `py` `js` `ts` `cs` `go` `kt` `swift` `rs` `rb` `scala` `php` `hs` `sh` `sql` `pl` `lua` …

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| Nothing pushed after Accepted | Open the popup — check **Recent syncs** / **Needs attention** for the reason. For more detail, open DevTools on the problem page → Console |
| Notice says "CodeHub Sync was updated" | Click **Refresh** on the notice (or `Ctrl+Shift+R`) — tabs opened before an update still run the old scripts |
| `Missing GitHub settings` error | Open popup → fill in Owner/Repo/Branch on the correct platform tab → **Save Settings** → **Retry** the failed sync |
| `GitHub API error 401` | Token expired or invalid — create a new one, save it in the popup, then **Retry** |
| `GitHub API error 403` / `404` | Token can't write to that repo — check it has **Contents: Read and write** on the repo, and that Owner/Repo/Branch are correct (use **Test Connection**) |
| `GitHub API error 5xx` | GitHub-side error. The extension already retries twice — check [githubstatus.com](https://www.githubstatus.com/) and **Retry** later |
| `Rejected: submission did not come from the platform's site` | The push didn't originate from the matching platform tab — reload the extension and refresh the tab |
| Stats counter not incrementing | Open `chrome://extensions` → find CodeHub Sync → click **service worker** → check background console |
| GFG solution filed under wrong topic | The problem's tags didn't match the priority list — open an issue with the problem URL |
| HackerRank: nothing after Accepted | Check Network tab — filter `submissions` — confirm the POST is `xhr` type and URL matches `/rest/contests/.../submissions` |

---

## Privacy & Security

- Your GitHub token is stored only on this device (`chrome.storage.local`) — it is not synced to your Google account.
- The token is sent **only** to `api.github.com` — never to any third-party server.
- No analytics, no tracking. Besides GitHub's API, the only network calls are to the coding platform's own APIs (from the platform tab) to read problem details.
- Other scripts on the platform pages (ads, analytics) cannot trigger commits: content scripts talk over a private channel, and the background worker only accepts pushes from the matching platform's site.
- All source code is in this repo — nothing is minified or obfuscated.

---

## Development

No build step and no dependencies. Load the folder with **Load unpacked** and edit away.

```bash
npm test   # Node 22+, runs tests/*.test.js with Node's built-in test runner
```

CI runs the same checks on every push and pull request. See [CONTRIBUTING.md](CONTRIBUTING.md) for the architecture and contribution guide.

## 🙋‍♂️ Author

**Kishan Kumar Rai**

- GitHub: https://github.com/kishanrajput23

---

<div align="center">

⭐ If you found this repository useful, consider giving it a star!

Made with ❤️ using **CodeHub Sync**

</div>
