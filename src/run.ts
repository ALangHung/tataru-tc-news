import { collect } from "./collect";
import { buildMessage, mentionFor, sendWebhook, webhookFor, type DiscordMessage } from "./discord";
import { formatOpenPost, formatPost, isMaintenanceOpen, maintenanceDate } from "./format";
import { fetchNewsDetail } from "./sources/news";
import { SeenStore, TrackingStore } from "./state";
import {
  PUSH_TYPES,
  type Env,
  type FeedItem,
  type NewsDetail,
  type Post,
  type PushType,
  type SourceKey,
} from "./types";

/** 維護公告推出去後最多追蹤多久；超過還沒看到開機就放棄（例如營運忘了改標題） */
export const TRACK_LIMIT_MS = 72 * 60 * 60 * 1000;

function parseTypes(value: unknown): Set<PushType> {
  if (typeof value !== "string" || !value.trim()) return new Set(PUSH_TYPES);
  return new Set(
    value
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is PushType => (PUSH_TYPES as readonly string[]).includes(s)),
  );
}

/** 推播類型 → 需要的來源 */
function sourcesFor(types: Set<PushType>): SourceKey[] {
  const sources: SourceKey[] = [];
  if (types.has("maintain") || types.has("report") || types.has("event") || types.has("shop")) sources.push("news");
  if (types.has("patchnote")) sources.push("patchnote");
  return sources;
}

/**
 * full：完整巡官網（找新公告 + 檢查維護追蹤）
 * tracking：只檢查追蹤中的維護公告是否開機；沒有追蹤中的公告就完全不連官網
 */
export type RunMode = "full" | "tracking";

/**
 * Cron 每 2 分鐘觸發一次，分鐘數是完整巡官網間隔（預設 10）的倍數時跑 full，其餘只跑 tracking。
 * 兩種工作放在同一次觸發裡，不會有兩個執行同時改寫 KV。
 */
export function modeFor(scheduledTime: number, fullScanIntervalMinutes: unknown): RunMode {
  const interval = Math.max(1, Math.floor(Number(fullScanIntervalMinutes)) || 10);
  const minutes = Math.floor(scheduledTime / 60_000);
  return minutes % interval === 0 ? "full" : "tracking";
}

export interface RunOptions {
  mode?: RunMode;
  /** 只回報會推什麼，不送 Discord、不寫 KV */
  dryRun?: boolean;
  /** 測試用：目前時間 */
  now?: Date;
}

export interface RunReport {
  bootstrapped: SourceKey[];
  posted: Post[];
  /** dryRun 時會送出的訊息 */
  preview: { post: Post; message: DiscordMessage }[];
  /** 目前追蹤中、等待開機的維護公告網址 */
  tracking: string[];
  deferred: number;
  errors: string[];
}

/** 由舊到新排序：有 order 用 order，否則列表越後面越舊 */
function oldestFirst(items: FeedItem[]): FeedItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      if (a.item.order !== undefined && b.item.order !== undefined) return a.item.order - b.item.order;
      return b.index - a.index;
    })
    .map(({ item }) => item);
}

async function tryFetchDetail(url: string): Promise<NewsDetail | undefined> {
  try {
    return await fetchNewsDetail(url);
  } catch (e) {
    console.warn(`抓公告內容失敗：${url}`, e);
    return undefined;
  }
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function run(env: Env, options: RunOptions = {}): Promise<RunReport> {
  const now = options.now ?? new Date();
  const mode = options.mode ?? "full";
  const types = parseTypes(env.PUSH_TYPES);
  // tracking 模式不抓列表頁，第 2 段的新項目也就不會跑
  const sources = mode === "full" ? sourcesFor(types) : [];
  const report: RunReport = { bootstrapped: [], posted: [], preview: [], tracking: [], deferred: 0, errors: [] };

  const { items, errors } = await collect(sources);
  report.errors.push(...errors);

  let budget = Math.max(1, Number(env.MAX_POSTS_PER_RUN) || 8);

  /** 送出一則訊息；回傳是否成功（dryRun 視為成功但不送） */
  const deliver = async (post: Post): Promise<boolean> => {
    const message = buildMessage(post, mentionFor(env, post.type));
    if (options.dryRun) {
      report.preview.push({ post, message });
      return true;
    }
    const webhook = webhookFor(env, post.type);
    if (!webhook) {
      report.errors.push("沒有設定 DISCORD_WEBHOOK_URL");
      return false;
    }
    try {
      await sendWebhook(webhook, message);
      report.posted.push(post);
      return true;
    } catch (e) {
      report.errors.push(`推播失敗 ${post.url}：${errorText(e)}`);
      return false;
    }
  };

  // ── 1. 追蹤中的維護公告：開機了就推第二則訊息 ──────────────────────────
  const tracking = types.has("maintain") ? await TrackingStore.load(env.STATE) : undefined;
  if (tracking) {
    const newsByKey = new Map((items.get("news") ?? []).map((i) => [i.key, i]));
    for (const tracked of [...tracking.list()]) {
      // 可能已經因為同一天的另一篇開機而被一起移除
      if (!tracking.list().some((t) => t.key === tracked.key)) continue;
      if (now.getTime() - Date.parse(tracked.since) > TRACK_LIMIT_MS) {
        console.warn(`追蹤逾時，放棄：${tracked.url}`);
        if (!options.dryRun) tracking.remove(tracked.key);
        continue;
      }
      // 先看列表上的標題（不用多發請求），沒寫開機再進內容頁確認
      let open = isMaintenanceOpen(newsByKey.get(tracked.key)?.title ?? "");
      if (!open) {
        const detail = await tryFetchDetail(tracked.url);
        open = !!detail && isMaintenanceOpen(detail.title ?? "", detail.text);
      }
      if (!open) continue;
      if (budget <= 0) {
        report.deferred++;
        continue;
      }
      budget--;
      if (!(await deliver(formatOpenPost(tracked))) || options.dryRun) continue;
      tracking.remove(tracked.key);
      // 同一天的其他追蹤（例如另發的「維護更新延長」公告）視為同一次維護，一起結束，避免推兩次開機
      if (tracked.date) {
        for (const other of tracking.list()) if (other.date === tracked.date) tracking.remove(other.key);
      }
    }
  }

  // ── 2. 新項目 ─────────────────────────────────────────────────────────
  for (const source of sources) {
    const list = items.get(source);
    if (!list) continue;
    const store = await SeenStore.load(env.STATE, source);

    // 第一次執行：把目前官網上的項目全部記成已讀，不推播，避免一次洗版
    if (store.isFresh && !options.dryRun) {
      list.forEach((i) => store.add(i.key));
      await store.save();
      report.bootstrapped.push(source);
      continue;
    }

    let dirty = false;
    for (const item of oldestFirst(list.filter((i) => !store.has(i.key)))) {
      // 沒開啟的類型直接記成已讀
      if (!types.has(item.type)) {
        store.add(item.key);
        dirty = true;
        continue;
      }
      if (budget <= 0) {
        report.deferred++;
        continue;
      }
      budget--;

      const detail = item.source === "news" ? await tryFetchDetail(item.url) : undefined;
      if (!(await deliver(formatPost(item, detail)))) continue; // 沒記成已讀，下一輪重試
      if (options.dryRun) continue;
      store.add(item.key);
      dirty = true;

      // 遊戲維護推出去後開始追蹤，等開機再推一則；發現時已經開機就不追蹤
      if (item.type === "maintain" && tracking && !isMaintenanceOpen(item.title, detail?.text)) {
        tracking.add({
          key: item.key,
          url: item.url,
          date: maintenanceDate(item.title, detail?.text),
          since: now.toISOString(),
        });
      }
    }
    if (dirty && !options.dryRun) await store.save();
  }

  if (tracking && !options.dryRun) await tracking.save();
  report.tracking = tracking ? tracking.list().map((t) => t.url) : [];
  return report;
}
