import { createApplication } from "./runtime.js";

let application;
export default {
  async fetch(request) {
    if (new URL(request.url).pathname === "/api/ping")
      return new Response(null, {
        status: 204,
        headers: { "Cache-Control": "no-store" },
      });
    try {
      application ||= createApplication(
        JSON.parse(process.env.SANZHONG_DATABASE || "{}"),
      );
      return await application.fetch(request);
    } catch {
      return Response.json(
        {
          error:
            "数据库连接未配置或不可用，请检查 ESA 的 SANZHONG_DATABASE 加密变量。",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  },
};
