// Record only a coarse device description, never the raw User-Agent or IP.
export function describeDevice(userAgent = "") {
  if (!userAgent.trim()) return null;
  const ua = userAgent.slice(0, 1024);
  const tablet =
    /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const mobile = /Mobile|iPhone|iPod|Android/i.test(ua);
  const os = /iPhone|iPad|iPod/i.test(ua)
    ? "iOS / iPadOS"
    : /Android/i.test(ua)
      ? "Android"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Macintosh|Mac OS X/i.test(ua)
          ? "macOS"
          : /CrOS/i.test(ua)
            ? "ChromeOS"
            : /Linux/i.test(ua)
              ? "Linux"
              : "未知系统";
  const browser = /MicroMessenger/i.test(ua)
    ? "微信"
    : /Edg(?:e|A|iOS)?\//i.test(ua)
      ? "Edge"
      : /(?:OPR|Opera)\//i.test(ua)
        ? "Opera"
        : /(?:Firefox|FxiOS)\//i.test(ua)
          ? "Firefox"
          : /(?:Chrome|CriOS)\//i.test(ua)
            ? "Chrome"
            : /Safari\//i.test(ua)
              ? "Safari"
              : "其他浏览器";
  return { type: tablet ? "平板" : mobile ? "手机" : "电脑", os, browser };
}
