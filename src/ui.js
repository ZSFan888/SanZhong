import "./viewport.js";
import "./latency.js";
import "./media-cache.js";

let toastTimer;
export function notify(message) {
  let toast = document.querySelector("#toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "toast";
    toast.className = "toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.append(toast);
  }
  clearTimeout(toastTimer);
  toast.replaceChildren();
  const mark = document.createElement("span");
  mark.className = "toast-mark";
  mark.textContent = "✓";
  const text = document.createElement("span");
  text.textContent = message;
  toast.append(mark, text);
  toast.classList.add("show");
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1500);
}
export function busyButton(button, label) {
  button.replaceChildren(document.createTextNode(label));
  const ring = document.createElement("span");
  ring.className = "spinner";
  ring.setAttribute("aria-hidden", "true");
  button.append(ring);
  button.setAttribute("aria-busy", "true");
}
export function applyAppearance(config) {
  document.documentElement.dataset.theme = config.accentTheme || "ocean";
  document.documentElement.style.setProperty(
    "--glass-alpha",
    String((config.glassOpacity || 66) / 100),
  );
  document.documentElement.style.setProperty(
    "--glass-blur",
    `${config.glassBlur ?? 24}px`,
  );
  document.documentElement.style.setProperty(
    "--desktop-columns",
    config.desktopColumns || 3,
  );
  document.documentElement.style.setProperty(
    "--mobile-columns",
    config.mobileColumns || 2,
  );
  document.documentElement.dataset.motion =
    config.animationsEnabled === false ? "off" : "on";
}
