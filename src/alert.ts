/**
 * 執行出錯時通知到另一個 Discord 頻道（ERROR_WEBHOOK_URL）。
 *
 * - 同樣的錯誤在冷卻時間內（預設 60 分鐘）只通知一次，避免官網掛掉時每 2 分鐘洗一則。
 * - 出過錯之後，下一次完整巡官網沒有錯誤就推一則「已恢復」。
 * - 沒設定 ERROR_WEBHOOK_URL 就什麼都不做（錯誤仍會寫進 Workers log）。
 */
import { envString, sendWebhook } from "./discord";
import { truncate } from "./html";
import type { RunMode } from "./run";
import type { Env } from "./types";

const ALERT_KEY = "alert:last";
const DEFAULT_COOLDOWN_MINUTES = 60;
/** Discord 訊息上限 2000 字，留點空間給標頭 */
const MAX_BODY = 1700;

interface AlertState {
  /** 上次通知的錯誤內容，用來判斷是不是同一個錯誤 */
  sig: string;
  /** 上次通知的時間（ISO） */
  at: string;
}

/** 台灣時間 "2026-12-03 10:20" */
function twTime(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

export function buildAlertContent(mode: RunMode, errors: string[], now: Date): string {
  // 錯誤內容放進程式碼區塊；把裡面的 ``` 換掉，避免提早結束區塊
  const body = truncate(errors.map((e) => `- ${e}`).join("\n").replace(/```/g, "'''"), MAX_BODY);
  return `⚠️ **tataru-tc-news 執行錯誤**（${mode}，${twTime(now)}）\n\`\`\`\n${body}\n\`\`\``;
}

async function post(webhook: string, content: string): Promise<boolean> {
  try {
    await sendWebhook(webhook, { content, allowed_mentions: { parse: [] } });
    return true;
  } catch (e) {
    // 通知本身失敗只寫 log，不影響主流程
    console.error("錯誤通知送出失敗", e instanceof Error ? e.message : e);
    return false;
  }
}

export async function notifyErrors(env: Env, mode: RunMode, errors: string[], now = new Date()): Promise<void> {
  const webhook = envString(env, "ERROR_WEBHOOK_URL");
  if (!webhook) return;

  if (errors.length === 0) {
    // tracking 模式不連官網，沒有錯誤不代表官網已經恢復，只在 full 模式判斷恢復
    if (mode !== "full") return;
    const last = await env.STATE.get<AlertState>(ALERT_KEY, "json");
    if (!last) return;
    if (await post(webhook, `✅ **tataru-tc-news 已恢復正常**（${twTime(now)}）`)) {
      await env.STATE.delete(ALERT_KEY);
    }
    return;
  }

  const sig = errors.join("\n");
  const cooldownMs =
    Math.max(0, Number(env.ALERT_COOLDOWN_MINUTES ?? DEFAULT_COOLDOWN_MINUTES) || DEFAULT_COOLDOWN_MINUTES) * 60_000;
  const last = await env.STATE.get<AlertState>(ALERT_KEY, "json");
  if (last && last.sig === sig && now.getTime() - Date.parse(last.at) < cooldownMs) return;

  if (await post(webhook, buildAlertContent(mode, errors, now))) {
    const state: AlertState = { sig, at: now.toISOString() };
    await env.STATE.put(ALERT_KEY, JSON.stringify(state));
  }
}
