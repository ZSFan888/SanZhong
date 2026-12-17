// Best effort: browser menus and accessibility overrides remain browser-owned.
const preventZoom = (event) => event.preventDefault();
for (const name of ["gesturestart", "gesturechange", "gestureend"])
  document.addEventListener(name, preventZoom, { passive: false });

document.addEventListener(
  "touchmove",
  (event) => {
    if (event.touches.length > 1) event.preventDefault();
  },
  { passive: false },
);

document.addEventListener(
  "wheel",
  (event) => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  },
  { passive: false },
);

document.addEventListener("keydown", (event) => {
  if (
    (event.ctrlKey || event.metaKey) &&
    ["+", "=", "-", "0"].includes(event.key)
  )
    event.preventDefault();
});

document.addEventListener("dblclick", (event) => {
  if (!event.target.closest("input, textarea, select, [contenteditable]"))
    event.preventDefault();
});
