import { truncate } from "./html";
import type { Env, Post, PushType } from "./types";

export interface DiscordMessage {
  content: string;
  allowed_mentions: { parse: string[]; roles?: string[] };
}

/** 標題裡的 [ ] 會弄壞 Markdown 遮罩連結，先跳脫 */
const escapeLinkText = (s: string) => s.replace(/([\\[\]])/g, "\\$1");

/**
 * 訊息格式就是一個遮罩連結：
 *   [6/23 13:00~18:00 更新7.15](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=…)
 * 有設定身分組提及時放在最前面。
 */
export function buildMessage(post: Post, mention?: string): DiscordMessage {
  const link = `[${escapeLinkText(truncate(post.title, 200))}](${post.url})`;
  // 只允許提及設定裡明確寫的身分組，避免意外 @everyone
  const roles = [...(mention ?? "").matchAll(/<@&(\d+)>/g)].map((m) => m[1]!);
  return {
    content: mention ? `${mention} ${link}` : link,
    allowed_mentions: { parse: [], roles },
  };
}

export function envString(env: Env, name: string): string | undefined {
  const v = env[name];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

export function webhookFor(env: Env, type: PushType): string | undefined {
  return envString(env, `DISCORD_WEBHOOK_URL_${type.toUpperCase()}`) ?? envString(env, "DISCORD_WEBHOOK_URL");
}

export function mentionFor(env: Env, type: PushType): string | undefined {
  return envString(env, `MENTION_${type.toUpperCase()}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 送出 webhook；碰到 429 依 retry_after 等一次再重送 */
export async function sendWebhook(webhookUrl: string, message: DiscordMessage): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
    });
    if (res.ok) return;
    if (res.status === 429 && attempt === 0) {
      const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await sleep(Math.min(10, body.retry_after ?? 2) * 1000);
      continue;
    }
    throw new Error(`Discord webhook → HTTP ${res.status}: ${truncate(await res.text(), 300)}`);
  }
}
