/** 抓取來源：官網最新消息、更新筆記列表 */
export type SourceKey = "news" | "patchnote";

/** 推播類型 */
export type PushType = "maintain" | "patchnote" | "report" | "event" | "shop";

export const PUSH_TYPES: readonly PushType[] = ["maintain", "patchnote", "report", "event", "shop"];

/** 抓取後統一的項目格式 */
export interface FeedItem {
  source: SourceKey;
  /** 在該來源內唯一、穩定的鍵，用來去重 */
  key: string;
  /** 排序用（越大越新），例如公告編號、版本號；沒有就照列表順序 */
  order?: number;
  type: PushType;
  /** 官網上的原始標題 */
  title: string;
  url: string;
}

/** 公告內容頁解析結果 */
export interface NewsDetail {
  /** 內容頁上的標題（開機後營運會改成「…(已開機)」） */
  title?: string;
  /** 內文純文字 */
  text: string;
  /** 內文裡的所有連結（絕對網址） */
  links: string[];
}

/** 已推播、等待開放登入的遊戲維護公告 */
export interface TrackedMaintenance {
  key: string;
  url: string;
  /** 開機訊息開頭的日期，例如 "6/23"；抓不到就是空字串 */
  date: string;
  /** 開始追蹤的時間（ISO 8601），超過期限就放棄 */
  since: string;
}

/** 最後要推出去的一則訊息 */
export interface Post {
  type: PushType;
  title: string;
  url: string;
}

export interface Env {
  STATE: KVNamespace;
  PUSH_TYPES?: string;
  MAX_POSTS_PER_RUN?: string;
  FULL_SCAN_INTERVAL_MINUTES?: string;
  DISCORD_WEBHOOK_URL: string;
  /** 選填：執行出錯時通知的 webhook */
  ERROR_WEBHOOK_URL?: string;
  /** 選填：同樣的錯誤多久內不重複通知（分鐘），預設 60 */
  ALERT_COOLDOWN_MINUTES?: string;
  [key: string]: unknown;
}
