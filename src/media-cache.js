if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker
    .register("/media-cache-sw.js", { scope: "/" })
    .catch(() => {});
}
