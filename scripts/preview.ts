/**
 * 在本機直接抓官網，印出「如果現在官網上的項目都是新的，會送出哪些訊息」。
 * 不會送 Discord，也不需要 Cloudflare 帳號。
 *
 *   npm run preview
 *   npm run preview -- --max 20 --types maintain,report
 */
import { run } from "../src/run";
import type { Env } from "../src/types";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

/** 空的記憶體 KV：每個來源都視為沒推過 */
const memoryKv = {
  get: async () => null,
  put: async () => {},
} as unknown as KVNamespace;

const env: Env = {
  STATE: memoryKv,
  DISCORD_WEBHOOK_URL: "",
  PUSH_TYPES: opt("types"),
  MAX_POSTS_PER_RUN: opt("max") ?? "30",
};

const LABEL = { maintain: "維護公告", patchnote: "更新筆記", report: "營運報告", event: "活動公告", shop: "商城公告" } as const;

const report = await run(env, { dryRun: true });
for (const { post, message } of report.preview) {
  console.log(`${LABEL[post.type]}\t${message.content}`);
}
console.log(`\n預覽 ${report.preview.length} 則，另有 ${report.deferred} 則超過上限未列出`);
if (report.errors.length) {
  console.error("錯誤：\n" + report.errors.join("\n"));
  process.exitCode = 1;
}
