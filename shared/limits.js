export const MAX_FILE_SIZE = 30 * 1024 * 1024;
export const MAX_ATTACHMENTS = 9;
export const MAX_TEXT_LENGTH = 2000;
export const MAX_NICKNAME_LENGTH = 20;
export const PAGE_SIZE = 24;

export const MEDIA_TYPES = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/gif": "image",
  "image/webp": "image",
  "image/avif": "image",
  "video/mp4": "video",
  "video/webm": "video",
  "video/quicktime": "video",
};

const EXTENSIONS = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

export function mediaType(file) {
  const type = file.type.toLowerCase().split(";")[0];
  return MEDIA_TYPES[type]
    ? type
    : !type || type === "application/octet-stream"
      ? EXTENSIONS[file.name.split(".").pop().toLowerCase()] || null
      : null;
}

export function matchesSignature(bytes, mime) {
  const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  if (mime === "image/jpeg")
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png")
    return bytes[0] === 0x89 && ascii(1, 8) === "PNG\r\n\x1a\n";
  if (mime === "image/gif") return ["GIF87a", "GIF89a"].includes(ascii(0, 6));
  if (mime === "image/webp")
    return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
  if (mime === "video/webm")
    return (
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3
    );
  if (mime === "image/avif")
    return (
      ascii(4, 8) === "ftyp" &&
      /avif|avis/.test(ascii(8, Math.min(bytes.length, 64)))
    );
  if (mime === "video/mp4")
    return (
      ascii(4, 8) === "ftyp" && !/avif|avis|heic|heix|mif1/.test(ascii(8, 16))
    );
  if (mime === "video/quicktime")
    return ["ftyp", "moov", "mdat", "wide", "free"].includes(ascii(4, 8));
  return false;
}
