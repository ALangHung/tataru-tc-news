import { afterEach, describe, expect, it, vi } from "vitest";
import { modeFor, run } from "../src/run";
import type { Env } from "../src/types";

const item = (id: number, type = "event", title = `公告${id}`) =>
  `<div class="item"><div class="news_id">${id}</div><div class="type ${type}"></div><div class="title"><a href="/web/news/news_content.aspx?id=N${id}">${title}</a></div><div class="publish_date">2026/12/01</div></div>`;

function memoryKv() {
  const data = new Map<string, string>();
  const kv = {
    get: async (k: string) => (data.has(k) ? JSON.parse(data.get(k)!) : null),
    put: async (k: string, v: string) => void data.set(k, v),
  } as unknown as KVNamespace;
  return { kv, data };
}

/** 依網址回應假的官網頁與 Discord webhook；四個分類頁都回同一份列表 */
function stubFetch(
  listHtml: () => string,
  webhookStatus: () => number = () => 204,
  articleHtml: (url: string) => string = () => "<html></html>",
) {
  const posted: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://discord.test/")) {
        const status = webhookStatus();
        if (status < 300) posted.push(JSON.parse(String(init!.body)).content);
        return new Response(status < 300 ? null : "err", { status });
      }
      if (url.includes("news_list.aspx")) return new Response(listHtml());
      return new Response(articleHtml(url));
    }),
  );
  return posted;
}

const baseEnv = (kv: KVNamespace): Env => ({
  STATE: kv,
  PUSH_TYPES: "event,maintain,report",
  DISCORD_WEBHOOK_URL: "https://discord.test/hook",
});

const link = (id: number, title = `公告${id}`) =>
  `[${title}](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=N${id})`;

afterEach(() => vi.unstubAllGlobals());

describe("run", () => {
  it("第一次只建立已讀清單，之後只推新項目且由舊到新", async () => {
    const { kv } = memoryKv();
    let html = item(2) + item(1);
    const posted = stubFetch(() => html);

    const first = await run(baseEnv(kv));
    expect(first.bootstrapped).toEqual(["news"]);
    expect(posted).toEqual([]);

    html = item(4) + item(3) + item(2) + item(1);
    const second = await run(baseEnv(kv));
    expect(second.errors).toEqual([]);
    expect(posted).toEqual([link(3), link(4)]);

    await run(baseEnv(kv));
    expect(posted).toHaveLength(2);
  });

  it("推播失敗不記成已讀，下一輪重試", async () => {
    const { kv } = memoryKv();
    let html = item(1);
    let status = 204;
    const posted = stubFetch(() => html, () => status);
    await run(baseEnv(kv));

    html = item(2) + item(1);
    status = 500;
    const failed = await run(baseEnv(kv));
    expect(failed.errors[0]).toContain("推播失敗");

    status = 204;
    await run(baseEnv(kv));
    expect(posted).toEqual([link(2)]);
  });

  it("沒開啟的類型與不推播的分類直接略過", async () => {
    const { kv } = memoryKv();
    let html = item(1);
    const posted = stubFetch(() => html);
    const env = { ...baseEnv(kv), PUSH_TYPES: "maintain" };
    await run(env);

    html = item(4, "update") + item(3, "maintain") + item(2, "event") + item(1);
    await run(env);
    expect(posted).toEqual([link(3)]);
  });

  it("同一回營運報告的預告與報告只推一次", async () => {
    const { kv } = memoryKv();
    let html = item(1);
    const posted = stubFetch(() => html);
    await run(baseEnv(kv));

    html = item(5, "other", "第XI回 營運團隊報告預告") + item(1);
    await run(baseEnv(kv));
    html = item(6, "event", "12/20 第XI回 營運團隊報告") + item(5, "other", "第XI回 營運團隊報告預告") + item(1);
    await run(baseEnv(kv));
    expect(posted).toEqual([link(5, "第XI次營運報告")]);
  });

  it("超過 MAX_POSTS_PER_RUN 的留到下一輪", async () => {
    const { kv } = memoryKv();
    let html = item(1);
    const posted = stubFetch(() => html);
    const env = { ...baseEnv(kv), MAX_POSTS_PER_RUN: "2" };
    await run(env);

    html = item(5) + item(4) + item(3) + item(2) + item(1);
    const r = await run(env);
    expect(posted).toEqual([link(2), link(3)]);
    expect(r.deferred).toBe(2);
    await run(env);
    expect(posted).toEqual([link(2), link(3), link(4), link(5)]);
  });

  it("非遊戲維護（官網、金流）不推播", async () => {
    const { kv } = memoryKv();
    let html = item(1);
    const posted = stubFetch(() => html);
    await run(baseEnv(kv));

    html = item(3, "maintain", "12/8 官網維護作業") + item(2, "maintain", "11/18 GASH金流系統維護") + item(1);
    await run(baseEnv(kv));
    expect(posted).toEqual([]);
  });

  it("列表解析不到東西時回報錯誤，不建立已讀清單", async () => {
    const { kv, data } = memoryKv();
    stubFetch(() => "<html>改版了</html>");
    const r = await run(baseEnv(kv));
    expect(r.errors[0]).toContain("解析結果為空");
    expect(data.size).toBe(0);
  });
});

describe("遊戲維護開機追蹤", () => {
  const maintArticle = (opened: boolean) =>
    `<div class="news_title"><h1>12/22 維護更新作業</h1></div><div class="article"><p>維護時間</p><p>12/22 13:00 ~ 18:00</p>${opened ? "<p>(已開機)</p>" : ""}<p>本次將更新至 7.4 版本。</p></div><div class="button_group"></div>`;
  const maintUrl = "https://www.ffxiv.com.tw/web/news/news_content.aspx?id=N9";
  const t0 = new Date("2026-12-20T02:00:00Z");
  const later = (hours: number) => ({ now: new Date(t0.getTime() + hours * 3600_000) });

  async function setup() {
    const { kv, data } = memoryKv();
    const state = { html: item(1), opened: false };
    const posted = stubFetch(
      () => state.html,
      () => 204,
      () => maintArticle(state.opened),
    );
    await run(baseEnv(kv), { now: t0 });
    return { kv, data, state, posted };
  }

  it("維護公告推出後，列表標題改成已開機時推第二則，只推一次", async () => {
    const { kv, data, state, posted } = await setup();

    state.html = item(9, "maintain", "12/22 維護更新作業") + item(1);
    const r1 = await run(baseEnv(kv), later(1));
    expect(posted).toEqual([`[12/22 13:00~18:00 更新7.4](${maintUrl})`]);
    expect(r1.tracking).toEqual([maintUrl]);

    // 還沒開機：不推
    await run(baseEnv(kv), later(2));
    expect(posted).toHaveLength(1);

    state.html = item(9, "maintain", "12/22 維護更新作業(已開機)") + item(1);
    const r2 = await run(baseEnv(kv), later(3));
    expect(posted).toEqual([`[12/22 13:00~18:00 更新7.4](${maintUrl})`, `[12/22 維護結束，已開放登入](${maintUrl})`]);
    expect(r2.tracking).toEqual([]);
    expect(JSON.parse(data.get("tracking:maintain")!)).toEqual([]);

    await run(baseEnv(kv), later(4));
    expect(posted).toHaveLength(2);
  });

  it("標題沒改但內文寫已開機，也算開機", async () => {
    const { kv, state, posted } = await setup();
    state.html = item(9, "maintain", "12/22 維護更新作業") + item(1);
    await run(baseEnv(kv), later(1));

    state.opened = true;
    await run(baseEnv(kv), later(2));
    expect(posted[1]).toBe(`[12/22 維護結束，已開放登入](${maintUrl})`);
  });

  it("發現時已經開機就不追蹤", async () => {
    const { kv, state, posted } = await setup();
    state.html = item(9, "maintain", "12/22 維護更新作業(已開機)") + item(1);
    state.opened = true;
    const r = await run(baseEnv(kv), later(1));
    expect(posted).toHaveLength(1);
    expect(r.tracking).toEqual([]);
  });

  it("超過 72 小時沒開機就放棄追蹤", async () => {
    const { kv, state, posted } = await setup();
    state.html = item(9, "maintain", "12/22 維護更新作業") + item(1);
    await run(baseEnv(kv), later(1));

    const r = await run(baseEnv(kv), later(1 + 73));
    expect(r.tracking).toEqual([]);
    state.opened = true;
    await run(baseEnv(kv), later(1 + 74));
    expect(posted).toHaveLength(1);
  });

  it("開機訊息推失敗時保留追蹤，下一輪重試", async () => {
    const { kv, data } = memoryKv();
    const state = { html: item(1), opened: false, status: 204 };
    const posted = stubFetch(
      () => state.html,
      () => state.status,
      () => maintArticle(state.opened),
    );
    await run(baseEnv(kv), { now: t0 });
    state.html = item(9, "maintain", "12/22 維護更新作業") + item(1);
    await run(baseEnv(kv), later(1));

    state.opened = true;
    state.status = 500;
    await run(baseEnv(kv), later(2));
    expect(JSON.parse(data.get("tracking:maintain")!)).toHaveLength(1);

    state.status = 204;
    await run(baseEnv(kv), later(3));
    expect(posted).toHaveLength(2);
  });
});

describe("維護延長公告", () => {
  it("同一天的延長公告和原公告只推一則開機訊息", async () => {
    const { kv } = memoryKv();
    const state = { html: item(1), extOpened: false };
    const article = (title: string, opened: boolean) =>
      `<div class="news_title"><h1>${title}</h1></div><div class="article"><p>維護時間</p><p>03/10 13:00 ~ 18:00</p>${opened ? "<p>(已開機)</p>" : ""}</div><div class="button_group"></div>`;
    const posted = stubFetch(
      () => state.html,
      () => 204,
      (url) => (url.endsWith("N7") ? article("03/10 維護更新延長", state.extOpened) : article("03/10 維護更新作業", false)),
    );
    const t0 = new Date("2026-03-09T02:00:00Z");
    await run(baseEnv(kv), { now: t0 });

    state.html = item(6, "maintain", "03/10 維護更新作業") + item(1);
    await run(baseEnv(kv), { now: t0 });
    state.html = item(7, "maintain", "03/10 維護更新延長") + item(6, "maintain", "03/10 維護更新作業") + item(1);
    const r1 = await run(baseEnv(kv), { now: t0 });
    expect(r1.tracking).toHaveLength(2);

    state.html = item(7, "maintain", "03/10 維護更新延長(已開機)") + item(6, "maintain", "03/10 維護更新作業(已開機)") + item(1);
    const r2 = await run(baseEnv(kv), { now: t0 });
    expect(posted.filter((p) => p.includes("已開放登入"))).toHaveLength(1);
    expect(r2.tracking).toEqual([]);
  });
});

describe("執行模式", () => {
  const at = (iso: string) => Date.parse(iso);

  it("每 10 分鐘完整巡一次，其餘只查追蹤", () => {
    expect(modeFor(at("2026-12-22T05:00:00Z"), "10")).toBe("full");
    expect(modeFor(at("2026-12-22T05:02:00Z"), "10")).toBe("tracking");
    expect(modeFor(at("2026-12-22T05:08:00Z"), "10")).toBe("tracking");
    expect(modeFor(at("2026-12-22T05:10:00Z"), "10")).toBe("full");
    expect(modeFor(at("2026-12-22T05:10:00Z"), undefined)).toBe("full");
    expect(modeFor(at("2026-12-22T05:04:00Z"), "4")).toBe("full");
  });

  const calledUrls = () => vi.mocked(globalThis.fetch).mock.calls.map((c) => String(c[0]));

  it("tracking 模式沒有追蹤中的公告時完全不連官網", async () => {
    const { kv } = memoryKv();
    stubFetch(() => item(1));
    const r = await run(baseEnv(kv), { mode: "tracking" });
    expect(calledUrls()).toEqual([]);
    expect(r.bootstrapped).toEqual([]);
  });

  it("tracking 模式只抓追蹤中的那篇公告，開機就推，不找新公告", async () => {
    const { kv } = memoryKv();
    const state = { html: item(1), opened: false };
    const maintArticle = () =>
      `<div class="news_title"><h1>12/22 臨時維護${state.opened ? "(已開機)" : ""}</h1></div><div class="article"><p>維護時間</p><p>12/22 15:00 ~ 17:00</p></div><div class="button_group"></div>`;
    const posted = stubFetch(
      () => state.html,
      () => 204,
      maintArticle,
    );
    await run(baseEnv(kv));
    state.html = item(9, "maintain", "12/22 臨時維護") + item(1);
    await run(baseEnv(kv));
    expect(posted).toHaveLength(1);

    // 官網又發了新公告，但 tracking 模式不會去看列表
    state.html = item(10) + item(9, "maintain", "12/22 臨時維護") + item(1);
    vi.mocked(globalThis.fetch).mockClear();
    await run(baseEnv(kv), { mode: "tracking" });
    expect(calledUrls()).toEqual(["https://www.ffxiv.com.tw/web/news/news_content.aspx?id=N9"]);
    expect(posted).toHaveLength(1);

    state.opened = true;
    await run(baseEnv(kv), { mode: "tracking" });
    expect(posted).toEqual([
      "[12/22 15:00~17:00 臨時維護](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=N9)",
      "[12/22 維護結束，已開放登入](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=N9)",
    ]);

    // 下一次完整巡官網才推新公告
    await run(baseEnv(kv));
    expect(posted[2]).toContain("公告10");
  });
});
