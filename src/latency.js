// HTTP round-trip time to the Pages edge, including the request and response.
const badge = document.createElement("div");
badge.className = "latency-badge";
badge.dataset.state = "checking";
badge.title = "当前浏览器到网站服务端的 HTTP 往返延迟，每 0.3 秒测量一次";
const dot = document.createElement("span");
dot.className = "latency-dot";
dot.setAttribute("aria-hidden", "true");
const text = document.createElement("span");
text.textContent = "测量中";
badge.append(dot, text);
document.body.append(badge);

let controller,
  timer,
  stopped = false;
function display(state, value) {
  badge.dataset.state = state;
  text.textContent = value;
  badge.setAttribute("aria-label", `服务端延迟：${value}`);
}
async function measure() {
  clearTimeout(timer);
  if (stopped || document.hidden || controller) return;
  if (!navigator.onLine) {
    display("offline", "离线");
    return;
  }
  controller = new AbortController();
  const timeout = setTimeout(() => controller?.abort(), 5000);
  const start = performance.now();
  try {
    const response = await fetch(`/api/ping?t=${Date.now()}`, {
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Ping failed");
    await response.arrayBuffer();
    const elapsed = Math.max(1, Math.round(performance.now() - start));
    display(
      elapsed < 200 ? "good" : elapsed < 500 ? "fair" : "slow",
      `${elapsed} ms`,
    );
  } catch {
    if (!document.hidden && !stopped)
      display(
        navigator.onLine ? "error" : "offline",
        navigator.onLine ? "未连接" : "离线",
      );
  } finally {
    clearTimeout(timeout);
    controller = null;
    if (!stopped && !document.hidden && navigator.onLine)
      timer = setTimeout(
        measure,
        Math.max(0, 300 - (performance.now() - start)),
      );
  }
}
window.addEventListener("offline", () => {
  controller?.abort();
  clearTimeout(timer);
  display("offline", "离线");
});
window.addEventListener("online", measure);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearTimeout(timer);
    controller?.abort();
  } else measure();
});
window.addEventListener("pagehide", () => {
  stopped = true;
  clearTimeout(timer);
  controller?.abort();
});
window.addEventListener("pageshow", () => {
  stopped = false;
  measure();
});
measure();
