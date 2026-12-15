// Runs before anything is drawn, so the page never flashes in the wrong theme.
try {
  const theme = localStorage.getItem("vstf.theme");
  if (theme && theme !== "auto") document.documentElement.dataset.theme = theme;
} catch {
  // No storage: the theme of the system.
}
