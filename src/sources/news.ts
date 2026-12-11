import { absoluteUrl, decodeEntities, fetchHtml, SITE_ORIGIN, stripTags } from "../html";
import type { FeedItem, NewsDetail, PushType } from "../types";

/**
 * 依分類各抓第一頁。「全部」列表第一頁有 6 則置頂舊文，只看得到最新 3 則，
 * 分類頁則幾乎沒有置頂，每類都能看到最近 9 則，比較不會漏。
 * 營運報告散在活動／更新／其他分類，所以四類都要抓。
 */
export const NEWS_LIST_URLS = [1, 2, 3, 4].map((c) => `${SITE_ORIGIN}/web/news/news_list.aspx?category=${c}`);

/** 「第IX回 營運團隊報告預告」「FINAL FANTASY XIV 繁體中文版 第VI回營運團隊報告」 */
export const REPORT_RE = /第\s*([IVXLC]+|\d+)\s*回\s*營運(?:團隊)?報告/;

/**
 * 維護分類裡不是遊戲伺服器的維護：官網、金流、會員系統…
 * 例：「12/8 官網維護作業」「11/18 GASH金流系統維護」「11/26 會員系統維護」「信用卡系統維護通知」
 */
export const NON_GAME_MAINTENANCE_RE = /官網|網站|金流|GASH|會員系統|信用卡|商城/i;

/** 商城公告：標題含「折扣」，例如「水晶商城週年紀念折扣」（官網放在「其他」分類） */
export const SHOP_RE = /折扣/;

/**
 * 解析最新消息列表頁，只留下要推播的類型。每則公告的結構大致是：
 *
 *   <div class="item">
 *     <div class="first_block"><div class="news_id">288</div><div class="type event">…</div></div>
 *     <div class="second_block">
 *       <div class="title new"><span class="badge top">置頂</span><a href="/web/news/news_content.aspx?id=XXX">標題</a></div>
 *       <div class="publish_date">2026/12/02</div>
 *     </div>
 *   </div>
 *
 * 分類（type class）：event 活動、update 更新、maintain 維護、other 其他
 *
 * 判斷順序：營運報告（看標題，不分分類）→ 維護分類 → 商城（看標題，不分分類）→ 活動分類
 */
export function parseNewsList(html: string): FeedItem[] {
  const items: FeedItem[] = [];
  for (const chunk of html.split(/<div class="item">/).slice(1)) {
    const link = chunk.match(/<a href="([^"]*news_content\.aspx\?id=([^"&]+)[^"]*)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const [, href, id, rawTitle] = link;
    const title = stripTags(rawTitle!);
    const category = chunk.match(/class="type ([a-z]+)"/)?.[1];
    const newsId = chunk.match(/class="news_id">\s*(\d+)\s*</)?.[1];

    let type: PushType;
    let key = id!;
    const report = title.match(REPORT_RE);
    if (report) {
      type = "report";
      // 同一回會有「預告」和「報告」兩篇，用回數去重，只推第一篇
      key = `report:${report[1]}`;
    } else if (category === "maintain") {
      if (NON_GAME_MAINTENANCE_RE.test(title)) continue;
      type = "maintain";
    } else if (SHOP_RE.test(title)) {
      type = "shop";
    } else if (category === "event") {
      type = "event";
    } else {
      continue;
    }

    items.push({
      source: "news",
      key,
      order: newsId ? Number(newsId) : undefined,
      type,
      title,
      url: absoluteUrl(decodeEntities(href!)),
    });
  }
  return items;
}

/** 合併多個分類頁：同一個鍵只留編號最小（最早發）的那篇 */
export function mergeNewsLists(lists: FeedItem[][]): FeedItem[] {
  const byKey = new Map<string, FeedItem>();
  for (const item of lists.flat()) {
    const prev = byKey.get(item.key);
    if (!prev || (item.order ?? Infinity) < (prev.order ?? Infinity)) byKey.set(item.key, item);
  }
  return [...byKey.values()];
}

/** 解析公告內容頁：標題、內文純文字與內文裡的連結 */
export function parseNewsDetail(html: string): NewsDetail {
  const h1 = html.match(/class="news_title">\s*<h1>([\s\S]*?)<\/h1>/)?.[1];
  const title = h1 ? stripTags(h1) : undefined;
  const start = html.indexOf('<div class="article">');
  if (start < 0) return { title, text: "", links: [] };
  const body = html.slice(start, start + 60_000);
  const end = body.search(/<div class="(button_group|share_box|go_top)/);
  const article = end > 0 ? body.slice(0, end) : body;
  const links = [...article.matchAll(/<a[^>]+href="?([^"\s>]+)"?/gi)].map((m) => absoluteUrl(decodeEntities(m[1]!)));
  return { title, text: stripTags(article), links: [...new Set(links)] };
}

export async function fetchNewsDetail(url: string): Promise<NewsDetail> {
  return parseNewsDetail(await fetchHtml(url));
}
