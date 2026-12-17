// Keep the native dialog and focus handling active until its exit finishes.
export function createDialog(
  dialog,
  { canClose = () => true, closeOnSurface = false } = {},
) {
  let pendingClose = null;
  function settled() {
    if (dialog.open) return;
    dialog.classList.remove("is-closing");
    document.body.classList.toggle(
      "dialog-open",
      !!document.querySelector("dialog[open]"),
    );
    const closing = pendingClose;
    pendingClose = null;
    closing?.resolve(true);
  }

  function open() {
    if (dialog.open || pendingClose) return false;
    dialog.classList.remove("is-closing");
    dialog.showModal();
    document.body.classList.add("dialog-open");
    return true;
  }

  function close() {
    if (pendingClose) return pendingClose.promise;
    if (!dialog.open || !canClose()) return Promise.resolve(false);
    let resolve;
    const promise = new Promise((done) => (resolve = done));
    const closing = { promise, resolve };
    pendingClose = closing;
    dialog.dispatchEvent(new Event("dialog-closing"));
    dialog.classList.add("is-closing");
    const animations = dialog
      .getAnimations()
      .filter((animation) =>
        Number.isFinite(animation.effect.getComputedTiming().endTime),
      );
    const finish = () => {
      if (pendingClose === closing && dialog.open) {
        dialog.close();
        settled();
      }
    };
    if (animations.length) {
      Promise.allSettled(
        animations.map((animation) => animation.finished),
      ).then(finish);
    } else finish();
    return promise;
  }

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    void close();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      closeOnSurface ||
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      void close();
  });
  dialog.addEventListener("close", settled);

  return {
    open,
    close,
    get closing() {
      return !!pendingClose;
    },
  };
}
