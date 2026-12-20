// Shared isolated-world helpers for the platform content scripts (loaded before each of them).

// Private channel to the MAIN-world *-bridge.js scripts.
// Both sides grab the same <codehub-channel> node at document_start and the second one
// detaches it, so no page script can ever reach the node to read or forge messages.
function openCodehubChannel(name, onMessage) {
  const root = document.documentElement;
  let node = root.querySelector(`:scope > codehub-channel[data-name="${name}"]`);
  if (node) {
    node.remove();
  } else {
    node = document.createElement("codehub-channel");
    node.dataset.name = name;
    root.appendChild(node);
  }
  node.addEventListener("codehub-msg", (e) => {
    // Still attached means the bridge never paired, so the page itself could be the sender.
    if (node.isConnected || typeof e.detail !== "string") return;
    let msg;
    try { msg = JSON.parse(e.detail); } catch (_) { return; }
    if (msg && typeof msg === "object") onMessage(msg);
  });
}

const STALE_EXTENSION_MSG = "🔄 CodeHub Sync was updated or reloaded — refresh this tab (Ctrl+Shift+R) and submit again.";

function showToast(text, isError = false) {
  const el = document.createElement("div");
  el.textContent = text;
  el.style.cssText = `
    position: fixed; bottom: 20px; right: 20px; z-index: 999999;
    background: ${isError ? "#c0392b" : "#1a7f37"}; color: #fff;
    padding: 10px 16px; border-radius: 8px; font: 13px system-ui, sans-serif;
    box-shadow: 0 2px 10px rgba(0,0,0,0.25); max-width: 320px;
  `;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), isError ? 8000 : 4500);
}

function pushToBackground(payload) {
  // chrome.runtime.id disappears once the extension is updated/reloaded and this script is orphaned.
  if (!chrome.runtime?.id) return showToast(STALE_EXTENSION_MSG, true);
  try {
    chrome.runtime.sendMessage({ type: "PUSH_SOLUTION", payload }, (result) => {
      if (chrome.runtime.lastError) {
        showToast(chrome.runtime?.id ? `⚠️ CodeHub Sync: ${chrome.runtime.lastError.message}` : STALE_EXTENSION_MSG, true);
        return;
      }
      if (result?.ok && !result.skipped) showToast(`✅ Synced to GitHub: ${result.filePath}`);
      else if (result?.skipped)          showToast(`ℹ️ ${result.reason}`);
      else if (result && !result.ok) {
        showToast(`⚠️ CodeHub Sync: ${result.error}${result.retryable ? " — you can retry from the extension popup." : ""}`, true);
      }
    });
  } catch (_) {
    showToast(STALE_EXTENSION_MSG, true);
  }
}
