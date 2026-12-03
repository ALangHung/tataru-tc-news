import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAlertContent, notifyErrors } from "../src/alert";
import type { Env } from "../src/types";

function memoryKv() {
  const data = new Map<string, string>();
  const kv = {
    get: async (k: string) => (data.has(k) ? JSON.parse(data.get(k)!) : null),
    put: async (k: string, v: string) => void data.set(k, v),
    delete: async (k: string) => void data.delete(k),
  } as unknown as KVNamespace;
  return { kv, data };
}

function stubDiscord(status = 204) {
  const sent: { url: string; content: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({ url, content: JSON.parse(String(init!.body)).content });
      return new Response(status < 300 ? null : "err", { status });
    }),
  );
  return sent;
}

const env = (kv: KVNamespace, extra: Partial<Env> = {}): Env => ({
  STATE: kv,
  DISCORD_WEBHOOK_URL: "https://discord.test/news",
  ERROR_WEBHOOK_URL: "https://discord.test/error",
  ...extra,
});

const at = (min: number) => new Date(Date.UTC(2026, 11, 3, 2, min));

afterEach(() => vi.unstubAllGlobals());

describe("notifyErrors", () => {
  it("沒設定 ERROR_WEBHOOK_URL 就不送", async () => {
    const { kv } = memoryKv();
    const sent = stubDiscord();
    await notifyErrors(env(kv, { ERROR_WEBHOOK_URL: undefined }), "full", ["[news] HTTP 503"], at(0));
    expect(sent).toEqual([]);
  });

  it("送到錯誤頻道，同樣的錯誤在冷卻時間內不重複", async () => {
    const { kv } = memoryKv();
    const sent = stubDiscord();
    await notifyErrors(env(kv), "full", ["[news] HTTP 503"], at(0));
    await notifyErrors(env(kv), "full", ["[news] HTTP 503"], at(10));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://discord.test/error");
    expect(sent[0]!.content).toContain("[news] HTTP 503");
    expect(sent[0]!.content).toContain("2026-12-03 10:00");

    // 換了錯誤內容就馬上通知
    await notifyErrors(env(kv), "full", ["[patchnote] 解析結果為空"], at(12));
    expect(sent).toHaveLength(2);

    // 冷卻時間過後同樣的錯誤再通知一次
    await notifyErrors(env(kv), "full", ["[patchnote] 解析結果為空"], at(12 + 60));
    expect(sent).toHaveLength(3);
  });

  it("出錯後下一次 full 沒錯誤就推「已恢復」，tracking 模式不判斷恢復", async () => {
    const { kv, data } = memoryKv();
    const sent = stubDiscord();
    await notifyErrors(env(kv), "full", ["[news] HTTP 503"], at(0));
    await notifyErrors(env(kv), "tracking", [], at(2));
    expect(sent).toHaveLength(1);

    await notifyErrors(env(kv), "full", [], at(10));
    expect(sent).toHaveLength(2);
    expect(sent[1]!.content).toContain("已恢復正常");
    expect(data.has("alert:last")).toBe(false);

    // 已經恢復後不會再推
    await notifyErrors(env(kv), "full", [], at(20));
    expect(sent).toHaveLength(2);
  });

  it("通知送失敗時不記錄，下一輪會再試", async () => {
    const { kv, data } = memoryKv();
    stubDiscord(500);
    await notifyErrors(env(kv), "full", ["[news] HTTP 503"], at(0));
    expect(data.has("alert:last")).toBe(false);
  });
});

describe("buildAlertContent", () => {
  it("錯誤放在程式碼區塊，內容裡的 ``` 會被換掉，過長會截斷", () => {
    const content = buildAlertContent("full", ["a```b", "x".repeat(3000)], at(0));
    expect(content.startsWith("⚠️ **tataru-tc-news 執行錯誤**（full，2026-12-03 10:00）\n```\n- a'''b")).toBe(true);
    expect(content.endsWith("\n```")).toBe(true);
    expect(content.length).toBeLessThan(2000);
  });
});
