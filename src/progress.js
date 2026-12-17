export function createUploadProgress(element) {
  const fill = element.querySelector(".upload-progress-fill");
  const label = element.querySelector(".upload-progress-value");
  let current = 0,
    target = 0,
    frame = 0,
    previous = 0,
    finished;

  function paint() {
    fill.style.transform = `scaleX(${current / 100})`;
    const value = Math.floor(current);
    label.textContent = `${value}%`;
    element.setAttribute("aria-valuenow", String(value));
  }
  function step(now) {
    const elapsed = previous ? Math.min(now - previous, 64) : 16;
    previous = now;
    const reduced =
      matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.motion === "off";
    current = reduced
      ? target
      : current +
        (target - current) * (1 - Math.exp(-elapsed / (finished ? 85 : 160)));
    if (target - current < 0.08) current = target;
    paint();
    if (current < target) frame = requestAnimationFrame(step);
    else {
      frame = 0;
      previous = 0;
      if (finished) {
        const resolve = finished;
        finished = null;
        resolve();
      }
    }
  }
  function set(value) {
    target = Math.max(target, Math.min(100, value));
    if (!frame) frame = requestAnimationFrame(step);
  }
  return {
    set,
    reset() {
      cancelAnimationFrame(frame);
      frame = 0;
      previous = 0;
      current = 0;
      target = 0;
      if (finished) {
        finished();
        finished = null;
      }
      paint();
    },
    finish() {
      return new Promise((resolve) => {
        finished = resolve;
        set(100);
      });
    },
  };
}
