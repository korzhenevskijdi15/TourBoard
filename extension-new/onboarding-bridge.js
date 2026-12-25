(() => {
  "use strict";
  if (location.origin !== "https://tourboard.online" || window.top !== window) return;
  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const input = event.data;
    if (!input || typeof input.nonce !== "string" || input.nonce.length > 100) return;
    let ready = false;
    try {
      if (input.type === "tb-first-run-ping") ready = true;
      else if (input.type === "tb-first-run-begin") {
        const response = await chrome.runtime.sendMessage({ type: "tourboard:first-run-begin", runId: input.runId });
        ready = response?.ready === true;
      } else if (input.type === "tb-first-run-end") {
        const response = await chrome.runtime.sendMessage({ type: "tourboard:first-run-end" });
        ready = response?.ready === true;
      } else return;
    } catch {}
    window.postMessage({ type: "tb-first-run-reply", nonce: input.nonce, protocol: 1, ready }, location.origin);
  });
})();
