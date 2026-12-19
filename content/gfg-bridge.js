(function () {
  if (document.documentElement.getAttribute("data-codehub-gfg")) return;
  document.documentElement.setAttribute("data-codehub-gfg", "active");

  // Private channel to content/gfg.js (see content/channel.js); originals captured before page scripts run.
  const send = (() => {
    const CE = CustomEvent, stringify = JSON.stringify, dispatch = EventTarget.prototype.dispatchEvent;
    const root = document.documentElement;
    let node = root.querySelector(':scope > codehub-channel[data-name="gfg"]');
    if (node) node.remove();
    else { node = document.createElement("codehub-channel"); node.dataset.name = "gfg"; root.appendChild(node); }
    return (msg) => dispatch.call(node, new CE("codehub-msg", { detail: stringify(msg) }));
  })();

  const origFetch = window.fetch.bind(window);
  const origOpen  = XMLHttpRequest.prototype.open;
  const origSend  = XMLHttpRequest.prototype.send;
  const FD = FormData, USP = URLSearchParams;

  // GFG's Submit button POSTs { request_type: "solutionCheck", userCode, language } here.
  const SUBMIT_RE = /\/problems\/[^/?#]+\/submit\/compile\/?(?:[?#]|$)/;
  let lastSubmission = null;

  function readSubmitBody(body) {
    try {
      let get;
      if (body instanceof FD || body instanceof USP) get = (k) => body.get(k);
      else if (typeof body === "string") {
        try { const o = JSON.parse(body); get = (k) => o?.[k]; }
        catch (_) { const p = new USP(body); get = (k) => p.get(k); }
      } else if (body && typeof body === "object") get = (k) => body[k];
      else return null;
      if (get("request_type") !== "solutionCheck") return null;
      const code = get("userCode");
      if (typeof code !== "string" || !code) return null;
      return { code, language: String(get("language") || ""), at: Date.now() };
    } catch (_) { return null; }
  }

  function getSlug() {
    const m = location.pathname.match(/\/problems\/([^/?#]+)/);
    if (!m) return "";
    // GFG appends a numeric DB id to slugs (e.g. second-largest3735) — strip it
    return m[1].replace(/\d+$/, "").replace(/-+$/, "");
  }

  // Full slug including GFG's numeric id — required by the practice API.
  function getApiSlug() {
    const m = location.pathname.match(/\/problems\/([^/?#]+)/);
    return m ? m[1] : "";
  }

  // The API returns the same data regardless of which tab (Problem/Editorial/...) is open.
  const metaCache = new Map();
  function fetchProblemMeta(apiSlug) {
    if (!apiSlug) return Promise.resolve(null);
    if (!metaCache.has(apiSlug)) {
      const base = `https://practiceapi.geeksforgeeks.org/api/latest/problems/${encodeURIComponent(apiSlug)}/`;
      const getJson = (u) => origFetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const p = Promise.all([getJson(base), getJson(base + "metainfo/")]).then(([main, info]) => {
        const d = main?.results;
        if (!d) return null;
        const tc = info?.results?.expected_time_complexity || d.expected_time_complexity || "";
        const as = info?.results?.expected_auxiliary_space || d.expected_auxiliary_space || "";
        return {
          title:       d.problem_name || "",
          topics:      Array.isArray(d.tags?.topic_tags) ? d.tags.topic_tags : [],
          difficulty:  d.difficulty || "",
          description: d.problem_question || "",
          complexity:  [tc && `Time Complexity: ${tc}`, as && `Auxiliary Space: ${as}`].filter(Boolean).join("\n"),
        };
      });
      p.then((v) => { if (!v) metaCache.delete(apiSlug); });
      metaCache.set(apiSlug, p);
    }
    return metaCache.get(apiSlug);
  }
  fetchProblemMeta(getApiSlug());

  function getCode() {
    const cm = document.querySelector(".CodeMirror");
    if (cm?.CodeMirror) return cm.CodeMirror.getValue();
    const ace = document.querySelector(".ace_editor");
    if (ace && window.ace) {
      try { return window.ace.edit(ace).getValue(); } catch (_) {}
    }
    return "";
  }

  function getLang() {
    const sel = document.querySelector(
      "[class*='language'] select, [id*='language'], [class*='lang'] select, select"
    );
    if (!sel) return "cpp";
    return sel.options?.[sel.selectedIndex]?.text?.trim() || sel.value?.trim() || "cpp";
  }

  function getTitle() {
    // document.title is "Problem Name | GeeksforGeeks" — most reliable
    const fromDocTitle = document.title.split("|")[0].trim();
    if (fromDocTitle && fromDocTitle.length > 2 && !/geeksforgeeks/i.test(fromDocTitle)) return fromDocTitle;
    const el = document.querySelector(
      "h1[class], [class*='problem-title'], [class*='problemTitle'], [class*='header_content'] h1"
    );
    return el ? el.textContent.trim() : getSlug().replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
  }

  function getTopics() {
    // DOM links are the authoritative source — returns ALL topic tags on the page
    const topicLinks = [...document.querySelectorAll("a[href*='category']")]
      .filter(a => !a.href.includes("company"))
      .map(a => a.textContent.trim())
      .filter(t => t && t.length > 1 && t.length < 40);
    if (topicLinks.length) return [...new Set(topicLinks)].slice(0, 5);
    // Fallback: URL param (only carries one topic)
    const cat = new URLSearchParams(location.search).get("category");
    if (cat) return [cat];
    return [];
  }

  function getDifficulty() {
    // URL param: ?difficulty=Easy
    const fromUrl = new URLSearchParams(location.search).get("difficulty");
    if (fromUrl && /basic|easy|medium|hard/i.test(fromUrl)) return fromUrl;
    // GFG structure: <span>"Difficulty: "<strong>Easy</strong></span>
    const strong = [...document.querySelectorAll("strong")]
      .find(e => /^(Basic|Easy|Medium|Hard)$/i.test(e.textContent.trim()));
    if (strong) return strong.textContent.trim();
    // CSS selectors with partial text match
    for (const sel of ["[class*='difficulty']", "[class*='Difficulty']", "[class*='diffTag']", "[class*='diff_tag']", "[class*='level']"]) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const m = el.textContent.match(/\b(Basic|Easy|Medium|Hard)\b/i);
      if (m) return m[1];
    }
    // Broadest fallback: shortest element whose text contains a difficulty word
    const hits = [...document.querySelectorAll("span, div, a, p")]
      .map(e => ({ e, t: e.textContent.trim() }))
      .filter(({ t }) => /\b(Basic|Easy|Medium|Hard)\b/i.test(t) && t.length < 60)
      .sort((a, b) => a.t.length - b.t.length);
    if (hits.length) {
      const m = hits[0].t.match(/\b(Basic|Easy|Medium|Hard)\b/i);
      if (m) return m[1];
    }
    return "";
  }

  function getProblemDescription() {
    const candidates = [
      "[class*='problems_problem_content']",
      "[class*='problem-statement']",
      "[class*='problem_content']",
      "[class*='questionDetails']",
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const clone = el.cloneNode(true);
      // Remove noise: share widgets, buttons, SVGs, scripts
      clone.querySelectorAll("button, script, style, svg, [class*='share'], [class*='social']").forEach(n => n.remove());
      // Remove company tags, related articles, expected complexity (captured separately)
      clone.querySelectorAll("[class*='company'], [class*='Company'], [class*='related'], [class*='Related'], [class*='complex'], [class*='Complex']").forEach(n => n.remove());
      // Remove company links (href contains company[])
      clone.querySelectorAll("a[href*='company']").forEach(n => n.remove());
      // Remove anchors with no visible text
      clone.querySelectorAll("a").forEach(a => { if (!a.textContent.trim()) a.remove(); });
      const html = clone.innerHTML.trim();
      if (html.length > 50) return html;
    }
    return "";
  }

  function getExpectedComplexity() {
    // Look for the Expected Time/Space Complexity section on the page
    const candidates = [
      "[class*='expected-complexity']", "[class*='expectedComplexity']",
      "[class*='expected_complexity']",
      "[class*='complexity']", "[class*='Complexity']",
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      const text = el?.innerText?.trim() || "";
      if (text.length > 5) return text;
    }
    // Fallback: scan for any element mentioning time/space complexity (with or without "Expected" prefix).
    const all = [...document.querySelectorAll("p, div, section")];
    const found = all.find(el =>
      /\b(expected\s+)?(time|auxiliary|space)\s+complexity/i.test(el.textContent) &&
      el.textContent.length < 500
    );
    return found ? found.innerText.trim() : "";
  }

  // GFG can report the same verdict in several responses; only dispatch once per slug+code.
  let lastDispatchKey = "";
  let lastDispatchAt  = 0;

  async function dispatch() {
    // Prefer what was actually submitted; the editor may have changed since the Submit click.
    const fresh = lastSubmission && Date.now() - lastSubmission.at < 5 * 60 * 1000 ? lastSubmission : null;
    const code = fresh?.code || getCode();
    if (!code || code.length < 5) return;
    const slug = getSlug();
    const key = `${slug}\n${code}`;
    if (key === lastDispatchKey && Date.now() - lastDispatchAt < 30000) return;
    lastDispatchKey = key;
    lastDispatchAt  = Date.now();

    send({ __codehub: "GFG_SUBMISSION_PENDING" });
    const lang = fresh?.language || getLang();
    const url  = window.location.href;
    const meta = (await fetchProblemMeta(getApiSlug())) || {};
    const topics = meta.topics?.length ? meta.topics : getTopics();
    const diff   = meta.difficulty || getDifficulty();
    console.log("[CodeHub GFG] dispatch — difficulty:", diff, "| topics:", topics);
    send({
      __codehub: "GFG_SUBMISSION",
      slug,
      title:       meta.title || getTitle(),
      lang,
      code,
      url,
      topics,
      difficulty:  diff,
      description: meta.description || getProblemDescription(),
      complexity:  meta.complexity || getExpectedComplexity(),
    });
  }

  function isAccepted(data) {
    if (!data || typeof data !== "object") return false;
    // GFG result/ endpoint: view_mode "correct" or sub_status 1 mean accepted
    if (data.view_mode === "correct" || data.sub_status === 1) return true;
    const v = String(data.result ?? data.verdict ?? data.status ?? "").toLowerCase();
    return v === "correct" || v === "accepted";
  }

  // Match geeksforgeeks.org only in the path/domain, not in encoded query params (analytics URLs)
  const GFG_RE = /^https?:\/\/[^?#]*geeksforgeeks\.org/i;

  window.fetch = async function (...args) {
    const url = (typeof args[0] === "string" ? args[0] : args[0]?.url) || "";
    if (SUBMIT_RE.test(url)) {
      let body = args[1]?.body;
      if (body == null && args[0] instanceof Request) {
        try { body = await args[0].clone().text(); } catch (_) {}
      }
      lastSubmission = readSubmitBody(body) || lastSubmission;
    }
    const res = await origFetch(...args);
    if (GFG_RE.test(url)) {
      res.clone().json().then(d => { if (isAccepted(d)) dispatch(); }).catch(() => {});
    }
    return res;
  };

  // Intercept XHR (GFG's axios-based code paths)
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._chUrl = String(url);
    this._chMethod = String(method).toUpperCase();
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (this._chMethod === "POST" && SUBMIT_RE.test(this._chUrl || "")) {
      lastSubmission = readSubmitBody(args[0]) || lastSubmission;
    }
    if (GFG_RE.test(this._chUrl || "")) {
      this.addEventListener("load", () => {
        try {
          const d = JSON.parse(this.responseText);
          if (isAccepted(d)) dispatch();
        } catch (_) {}
      });
    }
    return origSend.apply(this, args);
  };
})();
