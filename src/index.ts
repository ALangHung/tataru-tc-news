import { notifyErrors } from "./alert";
import { modeFor, run, type RunReport } from "./run";
import type { Env } from "./types";

export default {
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const mode = modeFor(controller.scheduledTime, env.FULL_SCAN_INTERVAL_MINUTES);
    let report: RunReport | undefined;
    let crash: unknown;
    try {
      report = await run(env, { mode });
    } catch (e) {
      crash = e;
    }

    const errors = report ? [...report.errors] : [];
    if (crash) errors.push(`執行中斷：${crash instanceof Error ? (crash.stack ?? crash.message) : String(crash)}`);

    if (report && (mode === "full" || report.posted.length || report.tracking.length || errors.length)) {
      console.log(JSON.stringify({ mode, ...report, preview: undefined }));
    }
    if (errors.length) console.error(errors.join("\n"));

    try {
      await notifyErrors(env, mode, errors);
    } catch (e) {
      console.error("錯誤通知處理失敗", e);
    }
    // 讓 Cloudflare 把這次觸發標成失敗，方便在儀表板上看到
    if (crash) throw crash;
  },

  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname === "/health") return Response.json({ ok: true });
    return new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
