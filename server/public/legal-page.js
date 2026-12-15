// Shared script of the simple site pages (privacy policy, payment terms, 404): the current year in the footer
// and the mobile menu button.
(() => {
  const year = document.getElementById("year");
  if (year) year.textContent = new Date().getFullYear();
  const button = document.querySelector(".menu-toggle"),
    nav = document.querySelector(".main-nav");
  if (button && nav)
    button.addEventListener("click", () => {
      const open = nav.classList.toggle("open");
      button.setAttribute("aria-expanded", String(open));
      button.setAttribute("aria-label", open ? "Закрыть меню" : "Открыть меню");
    });
})();
