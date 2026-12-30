// Shared script of the simple site pages (privacy policy, payment terms, 404).
(() => {
  const year = document.getElementById("year");
  if (year) year.textContent = new Date().getFullYear();
})();
