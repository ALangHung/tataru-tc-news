import type { SourceKey, TrackedMaintenance } from "./types";

/** 每個來源保留最近幾筆已推播的鍵；官網列表每類一頁 9 則，留 300 筆綽綽有餘 */
const MAX_KEYS = 300;

const seenKey = (source: SourceKey) => `seen:${source}`;

export class SeenStore {
  private constructor(
    private readonly kv: KVNamespace,
    private readonly source: SourceKey,
    private readonly keys: string[],
    /** KV 裡還沒有這個來源的紀錄（第一次執行） */
    readonly isFresh: boolean,
  ) {}

  static async load(kv: KVNamespace, source: SourceKey): Promise<SeenStore> {
    const raw = await kv.get<string[]>(seenKey(source), "json");
    return new SeenStore(kv, source, Array.isArray(raw) ? raw : [], raw === null);
  }

  has(key: string): boolean {
    return this.keys.includes(key);
  }

  add(key: string): void {
    if (this.has(key)) return;
    this.keys.unshift(key);
    if (this.keys.length > MAX_KEYS) this.keys.length = MAX_KEYS;
  }

  async save(): Promise<void> {
    await this.kv.put(seenKey(this.source), JSON.stringify(this.keys));
  }
}

const TRACKING_KEY = "tracking:maintain";

/** 追蹤中的遊戲維護公告：推過維護訊息、還沒推開機訊息的 */
export class TrackingStore {
  private dirty = false;

  private constructor(
    private readonly kv: KVNamespace,
    private items: TrackedMaintenance[],
  ) {}

  static async load(kv: KVNamespace): Promise<TrackingStore> {
    const raw = await kv.get<TrackedMaintenance[]>(TRACKING_KEY, "json");
    return new TrackingStore(kv, Array.isArray(raw) ? raw : []);
  }

  list(): readonly TrackedMaintenance[] {
    return this.items;
  }

  add(item: TrackedMaintenance): void {
    if (this.items.some((i) => i.key === item.key)) return;
    this.items.push(item);
    this.dirty = true;
  }

  remove(key: string): void {
    const before = this.items.length;
    this.items = this.items.filter((i) => i.key !== key);
    if (this.items.length !== before) this.dirty = true;
  }

  async save(): Promise<void> {
    if (!this.dirty) return;
    await this.kv.put(TRACKING_KEY, JSON.stringify(this.items));
    this.dirty = false;
  }
}
