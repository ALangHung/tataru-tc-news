import { fetchHtml } from "./html";
import { mergeNewsLists, NEWS_LIST_URLS, parseNewsList } from "./sources/news";
import { PATCHNOTE_INDEX_URL, parsePatchNotes } from "./sources/patchnote";
import type { FeedItem, SourceKey } from "./types";

export interface CollectResult {
  items: Map<SourceKey, FeedItem[]>;
  errors: string[];
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function collect(sources: SourceKey[]): Promise<CollectResult> {
  const items = new Map<SourceKey, FeedItem[]>();
  const errors: string[] = [];

  const tasks: Promise<void>[] = [];
  if (sources.includes("news")) {
    tasks.push(
      (async () => {
        const pages = await Promise.allSettled(NEWS_LIST_URLS.map((u) => fetchHtml(u)));
        const lists: FeedItem[][] = [];
        pages.forEach((p, i) => {
          if (p.status === "fulfilled") lists.push(parseNewsList(p.value));
          else errors.push(`[news] ${NEWS_LIST_URLS[i]}：${errorText(p.reason)}`);
        });
        // 任一分類頁抓失敗就整個來源跳過這輪，避免把「沒抓到」誤當成「已讀」
        if (lists.length !== NEWS_LIST_URLS.length) return;
        const merged = mergeNewsLists(lists);
        // 維護、活動分類一定有公告，解析出 0 筆幾乎一定是官網改版或被擋
        if (merged.length === 0) errors.push("[news] 解析結果為空，官網可能改版了");
        else items.set("news", merged);
      })(),
    );
  }
  if (sources.includes("patchnote")) {
    tasks.push(
      (async () => {
        try {
          const parsed = parsePatchNotes(await fetchHtml(PATCHNOTE_INDEX_URL));
          if (parsed.length === 0) throw new Error("解析結果為空，更新筆記頁可能改版了");
          items.set("patchnote", parsed);
        } catch (e) {
          errors.push(`[patchnote] ${errorText(e)}`);
        }
      })(),
    );
  }
  await Promise.all(tasks);
  return { items, errors };
}
