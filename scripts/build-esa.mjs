import { build as viteBuild } from "vite";
import { build } from "esbuild";
import { mkdir, unlink } from "node:fs/promises";
import { validateBackendOrigin } from "../esa/gateway.js";

// Require a valid backend root address before generating either artifact.
const origin = validateBackendOrigin(process.env.SANZHONG_BACKEND_ORIGIN);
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
  define: { __SANZHONG_BACKEND_ORIGIN__: JSON.stringify(origin) },
});
console.log(
  "ESA 构建完成：静态资源 dist-esa，函数 .esa/entry.js；数据库继续由原 Cloudflare 后端提供。",
);
