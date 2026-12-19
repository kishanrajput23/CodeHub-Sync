// Isolated-world end of the private channel used by the MAIN-world *-bridge.js scripts.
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
