/**
 * 把官網的原始標題整理成推播用的短標題，例如：
 *
 *   維護公告  「06/23 維護更新作業(已開機)」  → 「06/23 13:00~18:00 更新7.15」
 *   更新筆記  「7.15版本更新筆記」            → 照原樣
 *   營運報告  「第IX回 營運團隊報告預告」      → 「07/10 第IX次營運報告」
 *   活動公告  「12/4 星芒祭 PART1 …」        → 「12/04 星芒祭 PART1 …」（其餘照原樣，連到活動頁）
 *   商城公告  「水晶商城週年紀念折扣」          → 照原樣（只整理開頭日期），連到公告本身
 *
 * 日期一律統一成補零的 MM/DD。
 */
import { REPORT_RE } from "./sources/news";
import type { FeedItem, NewsDetail, Post, TrackedMaintenance } from "./types";

/**
 * 開機後營運會改標題，常見寫法：
 *   「06/23 維護更新作業(已開機)」「05/14 奧汀臨時維護(已開放)」「0729臨時維護公告(維護完成)」
 *   「部分地區臨時維護(維護結束)」「服務異常公告(已排除)」
 */
const OPEN_TITLE_RE = /已開機|已開服|已開放|開放登入|恢復登入|維護完成|維護結束|已排除/;
/** 內文的開機說明：「(已開機)」「目前已開放玩家登入功能」。不能只比對「開放」，維護前的公告也會寫「盡速…開放遊戲服務」 */
const OPEN_TEXT_RE = /已開機|已(?:經)?(?:開放|恢復)(?:玩家)?(?:遊戲)?登入/;

/** 維護公告是否已經開放登入 */
export function isMaintenanceOpen(title: string, text = ""): boolean {
  return OPEN_TITLE_RE.test(title) || OPEN_TEXT_RE.test(text);
}

/** 開機訊息用的日期：優先用內文維護時間的日期，其次是標題開頭的日期 */
export function maintenanceDate(title: string, text = ""): string {
  const window = findMaintenanceWindow(text);
  if (window) return window.split(" ")[0]!;
  const m = title.match(LEADING_DATE) ?? title.match(/^\s*(\d{2})(\d{2})(?!\d)/);
  return m ? md(m[1]!, m[2]!) : "";
}

/** 開放登入的第二則訊息：「06/23 維護結束，已開放登入」，連回同一篇公告 */
export function formatOpenPost(tracked: TrackedMaintenance): Post {
  const prefix = tracked.date ? `${tracked.date} ` : "";
  return { type: "maintain", title: `${prefix}維護結束，已開放登入`, url: tracked.url };
}

const pad2 = (n: string) => String(Number(n)).padStart(2, "0");

/** 日期統一補零："6/23" → "06/23"、"12/4" → "12/04" */
const md = (m: string, d: string) => `${pad2(m)}/${pad2(d)}`;

/** 開頭的日期 "06/30 "、"2/10" */
const LEADING_DATE = /^\s*(\d{1,2})\/(\d{1,2})\s*/;

/** 標題開頭日期統一補零 */
function normalizeLeadingDate(title: string): string {
  return title.replace(LEADING_DATE, (_, m: string, d: string) => `${md(m, d)} `).trim();
}

/** 去掉「(已開機)」「（延長）」這類狀態括號 */
function stripStatus(title: string): string {
  return title.replace(/\s*[(（][^()（）]*[)）]\s*/g, " ").trim();
}

/**
 * 從內文找維護時間，支援：
 *   06/23 13:00 ~ 18:00
 *   12/8 10:00 ～ 10:30
 *   2026/11/18（三）10:30～11:30
 */
export function findMaintenanceWindow(text: string): string | undefined {
  // 優先找「維護時間」後面；沒有這個標籤就只看開頭一段（「預計將於 06/23 13:00 ~ 18:00 進行…」），
  // 避免抓到內文後段無關的時間
  const anchor = text.indexOf("維護時間");
  const scope = anchor >= 0 ? text.slice(anchor, anchor + 200) : text.slice(0, 300);
  const m = scope.match(
    /(?:\d{4}\/)?(\d{1,2})\/(\d{1,2})[^\d\n]{0,8}?(\d{1,2}:\d{2})\s*[~～〜\-－]\s*(?:(?:\d{4}\/)?\d{1,2}\/\d{1,2}[^\d\n]{0,8}?)?(\d{1,2}:\d{2})/,
  );
  return m ? `${md(m[1]!, m[2]!)} ${m[3]}~${m[4]}` : undefined;
}

/** 「本次將更新至 7.15 版本」 */
export function findUpdateVersion(text: string): string | undefined {
  return text.match(/更新至\s*(\d+(?:\.\d+)+)\s*版本/)?.[1];
}

/** 「直播時間：07/10 (五) 19:00」取第一個日期（延期公告的原定日期也是第一個） */
export function findLiveDate(text: string): string | undefined {
  const m = text.match(/直播時間\s*[:：]?\s*(?:\d{4}\/)?(\d{1,2})\/(\d{1,2})/);
  return m ? md(m[1]!, m[2]!) : undefined;
}

/** 活動公告優先連到活動特設頁 */
export function findEventPage(links: string[]): string | undefined {
  return (
    links.find((u) => /^https?:\/\/event\.ffxiv\.com\.tw\//.test(u)) ??
    links.find((u) => /ffxiv\.com\.tw\/web\/(event|special)\//.test(u) && !u.includes("patchnote_log"))
  );
}

/** 活動名稱照官網原樣（★、「～副標～」都保留），只把開頭日期統一補零、整理多餘空白 */
export function simplifyEventTitle(title: string): string {
  return normalizeLeadingDate(title).replace(/\s+/g, " ").trim();
}

export function formatPost(item: FeedItem, detail?: NewsDetail): Post {
  const text = detail?.text ?? "";
  switch (item.type) {
    case "maintain": {
      const window = findMaintenanceWindow(text);
      const version = findUpdateVersion(text);
      const rest = stripStatus(item.title.replace(LEADING_DATE, ""));
      if (window) return { type: item.type, title: `${window} ${version ? `更新${version}` : rest}`, url: item.url };
      return { type: item.type, title: normalizeLeadingDate(stripStatus(item.title)), url: item.url };
    }
    case "patchnote": {
      // 照總覽頁上的官方標題，例如「7.3版本更新筆記」
      return { type: item.type, title: item.title, url: item.url };
    }
    case "report": {
      const round = item.title.match(REPORT_RE)?.[1];
      const titleDate = item.title.match(LEADING_DATE);
      const date = findLiveDate(text) ?? (titleDate ? md(titleDate[1]!, titleDate[2]!) : undefined);
      const name = round ? `第${round}次營運報告` : item.title;
      return { type: item.type, title: date ? `${date} ${name}` : name, url: item.url };
    }
    case "event": {
      return {
        type: item.type,
        title: simplifyEventTitle(item.title),
        url: findEventPage(detail?.links ?? []) ?? item.url,
      };
    }
    case "shop": {
      return { type: item.type, title: simplifyEventTitle(item.title), url: item.url };
    }
  }
}
