(() => {
  "use strict";
  const nav = document.querySelector(".public-bottom-nav");
  if (!nav) return;
  const more = nav.querySelector(".public-bottom-more");
  const summary = more?.querySelector("summary");
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const currentPath = path === "/site.html" || path === "/index.html" ? "/" : path.replace(/\.html$/, "");
  const currentLinks = document.querySelectorAll(".site-header .main-nav a, .public-bottom-nav a");
  for (const link of currentLinks) {
    if (link.getAttribute("href") === currentPath) {
      link.classList.add("active");
      link.setAttribute("aria-current", "page");
    }
  }
  if (!more || !summary) return;
  document.body.classList.add("public-navigation-ready");
  if (more.querySelector("a[aria-current=page]")) summary.classList.add("active");
  function close(restoreFocus = false) {
    if (!more.open) return;
    more.open = false;
    if (restoreFocus) summary.focus();
  }
  more.querySelector(".public-bottom-overlay")?.addEventListener("click", () => close(true));
  more.querySelector(".public-sheet-close")?.addEventListener("click", () => close(true));
  // A link may be a same-page anchor, so close even when there is no navigation.
  nav.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => close()));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && more.open) close(true);
  });
  document.addEventListener("focusin", (event) => {
    if (more.open && !nav.contains(event.target)) close();
  });
  matchMedia("(max-width: 1020px)").addEventListener("change", () => close());
  // Avoid restoring an open sheet when returning with browser Back/Forward.
  window.addEventListener("pageshow", () => close());
})();
