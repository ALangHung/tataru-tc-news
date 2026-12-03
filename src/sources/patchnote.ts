import { absoluteUrl, SITE_ORIGIN, stripTags } from "../html";
import type { FeedItem } from "../types";

export const PATCHNOTE_INDEX_URL = `${SITE_ORIGIN}/web/special/patchnote_log/index.html`;

/**
 * 更新筆記總覽頁：
 *   <a href="patch_7.15_notes.html" class="btn__color">7.15版本更新筆記</a>
 *
 * 標題用連結上的官方文字；同一版本有多個連結時取第一個有文字的。
 */
export function parsePatchNotes(html: string): FeedItem[] {
  const byVersion = new Map<string, FeedItem>();
  const re = /<a[^>]+href="?((?:[^"\s>]*\/)?patch_(\d+(?:\.\d+)*)_notes\.html)"?[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(re)) {
    const [, href, version, inner] = m;
    const text = stripTags(inner!).replace(/\s+/g, "");
    const existing = byVersion.get(version!);
    if (existing) {
      if (!existing.title && text) existing.title = text;
      continue;
    }
    byVersion.set(version!, {
      source: "patchnote",
      key: version!,
      // FF14 版本號當小數比較剛好是對的：7.01 < 7.05 < 7.1 < 7.15 < 7.2 < 7.25 < 7.3
      order: Number(version),
      type: "patchnote",
      title: text,
      url: absoluteUrl(href!, PATCHNOTE_INDEX_URL),
    });
  }
  // 連結沒有文字（例如只有圖片）時，退回用版本號組出官方的寫法
  return [...byVersion.values()].map((i) => ({ ...i, title: i.title || `${i.key}版本更新筆記` }));
}
