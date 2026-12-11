import { describe, expect, it } from "vitest";
import { buildMessage } from "../src/discord";
import {
  findMaintenanceWindow,
  formatOpenPost,
  formatPost,
  isMaintenanceOpen,
  maintenanceDate,
  simplifyEventTitle,
} from "../src/format";
import { mergeNewsLists, parseNewsDetail, parseNewsList } from "../src/sources/news";
import { parsePatchNotes } from "../src/sources/patchnote";
import type { FeedItem } from "../src/types";

// 以下片段照官網實際 HTML 結構縮寫而成
const item = (id: number, type: string, newsId: string, title: string) =>
  `<div class="item">     <div class="first_block">        <div class="news_id">${id}</div>        <div class="type ${type}">            <div class="type_icon"><svg></svg></div>        </div>    </div>    <div class="second_block">        <div class="title new"><a href="/web/news/news_content.aspx?id=${newsId}">${title}</a></div>        <div class="publish_date">2026/12/02</div>    </div></div>`;

const article = (body: string) =>
  `<div class="news_title"><h1>標題</h1></div><div class="article">${body}</div><div class="button_group"><div class="button">回列表</div></div>`;

const news = (type: FeedItem["type"], title: string, id = "X"): FeedItem => ({
  source: "news",
  key: id,
  type,
  title,
  url: `https://www.ffxiv.com.tw/web/news/news_content.aspx?id=${id}`,
});

describe("parseNewsList", () => {
  it("只留遊戲維護、活動、營運報告與商城折扣，營運報告用回數當鍵", () => {
    const html =
      item(290, "maintain", "M1", "12/22 臨時維護") +
      item(289, "maintain", "W1", "12/8 官網維護作業") +
      item(287, "maintain", "G1", "11/18 GASH金流系統維護") +
      item(286, "maintain", "S1", "11/26 會員系統維護") +
      item(288, "event", "E1", "12/10 免費登入活動") +
      item(278, "update", "U1", "7.3Patch開放更新") +
      item(191, "other", "O1", "反詐騙宣導") +
      item(285, "other", "D1", "水晶商城週年紀念折扣") +
      item(273, "other", "N1", "12/01 商城新品上架") +
      item(200, "other", "R1", "第IX回 營運團隊報告預告") +
      item(201, "event", "R2", "11/13 第X回 營運團隊報告");
    const items = parseNewsList(html);
    expect(items.map((i) => [i.type, i.key, i.order])).toEqual([
      ["maintain", "M1", 290],
      ["event", "E1", 288],
      ["shop", "D1", 285],
      ["report", "report:IX", 200],
      ["report", "report:X", 201],
    ]);
    expect(items[0]!.url).toBe("https://www.ffxiv.com.tw/web/news/news_content.aspx?id=M1");
  });

  it("合併分類頁時同一回的營運報告只留最早那篇", () => {
    const a = parseNewsList(item(150, "other", "PRE", "第VI回 營運團隊報告預告"));
    const b = parseNewsList(item(160, "update", "RPT", "FINAL FANTASY XIV 繁體中文版 第VI回營運團隊報告"));
    const merged = mergeNewsLists([b, a]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.url).toContain("id=PRE");
  });
});

describe("parsePatchNotes", () => {
  it("解析版本與網址，版本號可排序", () => {
    const html = `<a href="../dawntrail/patch_7_3/" class="major_patch__image"><a href="patch_7.3_notes.html" class="btn__color">7.3版本更新筆記</a><a href="patch_7.15_notes.html" class="btn__color">7.15版本更新筆記</a>`;
    const items = parsePatchNotes(html);
    expect(items.map((i) => [i.key, i.order, i.title, i.url])).toEqual([
      ["7.3", 7.3, "7.3版本更新筆記", "https://www.ffxiv.com.tw/web/special/patchnote_log/patch_7.3_notes.html"],
      ["7.15", 7.15, "7.15版本更新筆記", "https://www.ffxiv.com.tw/web/special/patchnote_log/patch_7.15_notes.html"],
    ]);
  });

  it("同版本先出現圖片連結時，標題取後面有文字的連結；都沒文字就用版本號組", () => {
    const html = `<a href="patch_7.4_notes.html"><img src="x.jpg"></a><a href="patch_7.4_notes.html" class="btn__color"> 7.4版本更新筆記 </a><a href="patch_7.41_notes.html"><img src="y.jpg"></a>`;
    expect(parsePatchNotes(html).map((i) => i.title)).toEqual(["7.4版本更新筆記", "7.41版本更新筆記"]);
  });
});

describe("findMaintenanceWindow", () => {
  it.each([
    ["維護時間\n06/23 13:00 ~ 18:00\n(已開機)", "06/23 13:00~18:00"],
    ["維護時間\n12/8 10:00 ～ 10:30", "12/08 10:00~10:30"],
    ["維護時間\n2026/11/18（三）10:30～11:30", "11/18 10:30~11:30"],
    ["我們預計將於 09/29 13:00 ~ 18:00 進行維護更新作業。", "09/29 13:00~18:00"],
  ])("%s", (text, expected) => {
    expect(findMaintenanceWindow(text)).toBe(expected);
  });
});

describe("formatPost（使用者給的範例）", () => {
  it("維護公告：06/23 13:00~18:00 更新7.15", () => {
    const detail = parseNewsDetail(
      article(
        `<p>我們預計將於 <strong>06/23 13:00 ~ 18:00</strong> 進行維護更新作業。</p><p>維護時間</p><p>06/23 13:00 ~ 18:00</p><p>(已開機)</p><p>本次將更新至 <strong>7.15 版本</strong>。</p><p>更新內容請見<a href="https://www.ffxiv.com.tw/web/special/patchnote_log/patch_7.15_notes.html">7.15 版本更新筆記</a></p>`,
      ),
    );
    const post = formatPost(news("maintain", "06/23 維護更新作業(已開機)", "mPeMl8odRa"), detail);
    expect(buildMessage(post).content).toBe(
      "[06/23 13:00~18:00 更新7.15](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mPeMl8odRa)",
    );
  });

  it("維護公告：沒有版本號時接原標題", () => {
    const detail = parseNewsDetail(article(`<p>維護時間</p><p>12/22 15:00 ～ 17:00</p>`));
    expect(formatPost(news("maintain", "12/22 臨時維護"), detail).title).toBe("12/22 15:00~17:00 臨時維護");
  });

  it("維護公告：找不到時間就用原標題", () => {
    expect(formatPost(news("maintain", "10/22 全World暫停登入公告"), parseNewsDetail(article("<p>暫停登入</p>"))).title).toBe(
      "10/22 全World暫停登入公告",
    );
  });

  it("更新筆記：照官方標題「7.15版本更新筆記」", () => {
    const [item] = parsePatchNotes(`<a href="patch_7.15_notes.html" class="btn__color">7.15版本更新筆記</a>`);
    expect(buildMessage(formatPost(item!)).content).toBe(
      "[7.15版本更新筆記](https://www.ffxiv.com.tw/web/special/patchnote_log/patch_7.15_notes.html)",
    );
  });

  it("營運報告：07/10 第IX次營運報告（延期時仍用原定日期）", () => {
    const detail = parseNewsDetail(
      article(`<p>直播時間：</p><p>07/10 (五) 19:00</p><p>因颱風影響，直播時間將延至 07/13(一) 19:00 進行</p>`),
    );
    const post = formatPost(news("report", "第IX回 營運團隊報告預告", "mPPbN7Y5lm"), detail);
    expect(buildMessage(post).content).toBe(
      "[07/10 第IX次營運報告](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mPPbN7Y5lm)",
    );
  });

  it("活動公告：標題照官網原樣，連到活動頁", () => {
    const detail = parseNewsDetail(
      article(
        `<p>請參閱官方活動頁面：</p><p><a href="https://event.ffxiv.com.tw/2026/mogmog-collection_phantasmagoria/" target="_blank">莫古莫古★大收集～與幻想邂逅～</a></p>`,
      ),
    );
    const post = formatPost(news("event", "06/30 莫古莫古★大收集～與幻想邂逅～"), detail);
    expect(buildMessage(post).content).toBe(
      "[06/30 莫古莫古★大收集～與幻想邂逅～](https://event.ffxiv.com.tw/2026/mogmog-collection_phantasmagoria/)",
    );
  });

  it("商城公告：標題照原樣，連到公告本身", () => {
    const post = formatPost(news("shop", "水晶商城週年紀念折扣", "mP19Ge6bea"), parseNewsDetail(article("<p>12/10～12/28</p>")));
    expect(buildMessage(post).content).toBe(
      "[水晶商城週年紀念折扣](https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mP19Ge6bea)",
    );
  });

  it("活動公告：內文沒有活動頁就連到公告本身", () => {
    const post = formatPost(news("event", "週年徵稿比賽", "mP1GWXlYZa"), parseNewsDetail(article("<p>歡迎投稿</p>")));
    expect(post.url).toBe("https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mP1GWXlYZa");
  });
});

describe("isMaintenanceOpen", () => {
  it.each([
    ["06/23 維護更新作業(已開機)", "", true],
    ["05/14 奧汀臨時維護(已開放)", "", true],
    ["0729臨時維護公告(維護完成)", "", true],
    ["部分地區臨時維護(維護結束)", "", true],
    ["10/22 全World暫停登入公告", "20:37 更新 相關安全性強化作業已完成，目前已開放玩家登入功能。", true],
    ["06/23 維護更新作業", "維護時間\n06/23 13:00 ~ 18:00\n(已開機)", true],
    ["06/23 維護更新作業", "維護期間將暫停所有伺服器的遊戲登入與遊玩服務。我們將盡速完成相關作業並開放遊戲服務", false],
  ])("%s", (title, text, expected) => {
    expect(isMaintenanceOpen(title, text)).toBe(expected);
  });
});

describe("maintenanceDate / formatOpenPost", () => {
  it("日期優先取內文維護時間，其次標題", () => {
    expect(maintenanceDate("06/23 維護更新作業", "維護時間\n06/23 13:00 ~ 18:00")).toBe("06/23");
    expect(maintenanceDate("12/22 臨時維護")).toBe("12/22");
    expect(maintenanceDate("0729臨時維護公告")).toBe("07/29");
    expect(maintenanceDate("伊弗利特臨時維護")).toBe("");
  });

  it("開機訊息連回同一篇公告", () => {
    const url = "https://www.ffxiv.com.tw/web/news/news_content.aspx?id=mPeMl8odRa";
    expect(buildMessage(formatOpenPost({ key: "k", url, date: "06/23", since: "" })).content).toBe(
      `[06/23 維護結束，已開放登入](${url})`,
    );
    expect(formatOpenPost({ key: "k", url, date: "", since: "" }).title).toBe("維護結束，已開放登入");
  });
});

describe("simplifyEventTitle", () => {
  it.each([
    ["10/20 莫古莫古★大收集～奇譚探究者～", "10/20 莫古莫古★大收集～奇譚探究者～"],
    ["  12/10   免費登入活動 ", "12/10 免費登入活動"],
    ["12/4 星芒祭 PART1 以心相繫的市集，分享彼此的溫暖", "12/04 星芒祭 PART1 以心相繫的市集，分享彼此的溫暖"],
    ["9/30 獻給英雄的夜曲活動", "09/30 獻給英雄的夜曲活動"],
  ])("%s", (input, expected) => {
    expect(simplifyEventTitle(input)).toBe(expected);
  });
});

describe("buildMessage", () => {
  it("跳脫標題中的方括號，只允許提及設定的身分組", () => {
    const msg = buildMessage({ type: "event", title: "[限定] 活動", url: "https://x.test/" }, "<@&123> @everyone");
    expect(msg.content).toBe("<@&123> @everyone [\\[限定\\] 活動](https://x.test/)");
    expect(msg.allowed_mentions).toEqual({ parse: [], roles: ["123"] });
  });
});
