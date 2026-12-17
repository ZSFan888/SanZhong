import worker from "../worker/index.js";
import { TableStoreState } from "./tablestore.js";
import { createDatabase, emptyState, pruneState } from "./database.js";

const MAX_STATE_BYTES = 1500000;
export function createApplication(options, injectedStore) {
  const store = injectedStore || new TableStoreState(options);
  return {
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/api/ping")
        return new Response(null, {
          status: 204,
          headers: { "Cache-Control": "no-store" },
        });
      if (
        !url.pathname.startsWith("/api/") &&
        !url.pathname.startsWith("/media/")
      )
        return new Response("Not found", { status: 404 });
      try {
        let snapshot;
        try {
          snapshot = await store.read();
        } catch (error) {
          if (error.code !== "OTSObjectNotExist") throw error;
          await store.ensure();
          snapshot = await store.read();
        }
        const state = snapshot?.data || emptyState();
        if (state.version !== 1) throw Error("Unsupported data version");
        pruneState(state);
        const db = createDatabase(state);
        db.nativeState = true;
        const requestHeaders = new Headers(request.headers);
        requestHeaders.delete("CF-Connecting-IP");
        // A client-supplied forwarding header must never bypass rate limits.
        requestHeaders.set("CF-Connecting-IP", "esa-shared");
        const local = new Request(request, { headers: requestHeaders });
        const deferred = [];
        const pendingDeletes = [];
        const storageFetch = (target, init) => {
          if (init.method === "DELETE" && request.method === "DELETE") {
            pendingDeletes.push([target, init]);
            return Promise.resolve(new Response(null, { status: 204 }));
          }
          return fetch(target, init);
        };
        const response = await worker.fetch(
          local,
          {
            DB: db,
            PLATFORM: "esa",
            DEFER_CLEANUP: true,
            STORAGE_FETCH: storageFetch,
            ASSETS: { fetch: () => new Response("Not found", { status: 404 }) },
          },
          { waitUntil: (promise) => deferred.push(promise) },
        );
        await Promise.allSettled(deferred);
        if (!db.dirty) return response;
        if (
          new TextEncoder().encode(JSON.stringify(state)).length >
          MAX_STATE_BYTES
        ) {
          await response.body?.cancel();
          return Response.json(
            { error: "纪念册数据已达到当前版本容量上限，请先备份并扩容。" },
            { status: 507, headers: { "Cache-Control": "no-store" } },
          );
        }
        const saved = await store.compareAndSwap(
          snapshot?.revision ?? null,
          state,
        );
        if (!saved) {
          await response.body?.cancel();
          return Response.json(
            { error: "另一位同学刚更新了内容，请重试。" },
            { status: 409, headers: { "Cache-Control": "no-store" } },
          );
        }
        for (const [target, init] of pendingDeletes) {
          const deletion = await fetch(target, init);
          await deletion.body?.cancel();
          if (!deletion.ok && deletion.status !== 404)
            return Response.json(
              {
                error:
                  "投稿已删除，但存储文件删除失败，请在存储服务中清理对应文件。",
              },
              { status: 502, headers: { "Cache-Control": "no-store" } },
            );
        }
        return response;
      } catch (error) {
        return Response.json(
          {
            error: error.status
              ? error.message
              : "暂时无法访问阿里云数据库，请稍后重试。",
          },
          {
            status: error.status || 503,
            headers: { "Cache-Control": "no-store" },
          },
        );
      }
    },
  };
}
