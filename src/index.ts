import { modeFor, run } from "./run";
import type { Env } from "./types";

export default {
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const mode = modeFor(controller.scheduledTime, env.FULL_SCAN_INTERVAL_MINUTES);
    const report = await run(env, { mode });
    // tracking 模式且沒事發生時不寫 log，避免每 2 分鐘一行
    if (mode === "full" || report.posted.length || report.tracking.length || report.errors.length) {
      console.log(JSON.stringify({ mode, ...report, preview: undefined }));
    }
    if (report.errors.length) console.error(report.errors.join("\n"));
  },

  /**
   * 只提供存活檢查。刻意不開放手動觸發，避免公開網址被拿來反覆觸發抓取；
   * 要預覽會推什麼，在本機跑 `npm run preview`。
   */
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname === "/health") {
      return Response.json({ ok: true });
    }
    return new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
