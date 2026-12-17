import { build as viteBuild } from "vite";
import { build } from "esbuild";
import { mkdir, unlink } from "node:fs/promises";
await import("./generate-schema.mjs");
await viteBuild({ build: { outDir: "dist-esa" } });
// These are Cloudflare-only control files, not public static resources on ESA.
for (const name of ["_headers", "_routes.json"])
  await unlink(`dist-esa/${name}`).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
await mkdir(".esa", { recursive: true });
await build({
  entryPoints: ["esa/entry.js"],
  outfile: ".esa/entry.js",
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
});
console.log(
  "ESA 独立构建完成：静态资源 dist-esa，后端 .esa/entry.js；数据库使用阿里云表格存储，不依赖 Cloudflare。",
);
