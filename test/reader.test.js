const { test } = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const { chromium } = require("playwright-core");
const { ReaderBrowser } = require("../dist/browser");
const { readPage } = require("../dist/source");

function parse(html, mode, url = "https://www.zhihu.com/") {
  const dom = new JSDOM(html, { url, runScripts: "outside-only" });
  try {
    return dom.window.eval("(" + readPage.toString() + ")")(mode);
  } finally {
    dom.window.close();
  }
}
function card(id, title) {
  return (
    '<div class="TopstoryItem"><h2 class="ContentItem-title"><a href="/question/' +
    id +
    '">' +
    title +
    "</a></h2></div>"
  );
}
test("热榜保留来源次序和名次", () => {
  const html = [7, 9]
    .map(
      (n) =>
        '<div class="HotItem"><span class="HotItem-rank">' +
        n +
        '</span><div class="HotItem-content"><a href="/question/' +
        n +
        '">问题</a></div></div>',
    )
    .join("");
  assert.deepEqual(
    Array.from(parse(html, "hot").items, (x) => x.rank),
    ["7", "9"],
  );
});
test("正文保留文字顺序与代码缩进，移除媒体", () => {
  const result = parse(
    '<article><div class="RichText"><p>第一段</p><img><pre>  let x = 2;\n    x++;</pre></div></article>',
    "detail",
  );
  assert.match(result.body, /第一段[\s\S]+  let x = 2;\n    x\+\+;/);
  assert.equal(
    parse('<article><div class="RichText"><img></div></article>', "detail")
      .body,
    "仅媒体",
  );
  assert.throws(() => parse("<article></article>", "detail"), /正文/);
});
test("拒绝外站条目并识别登录页", () => {
  assert.equal(
    parse(
      card(1, "链接").replace("/question/1", "https://example.org/question/1"),
      "recommended",
    ).items.length,
    0,
  );
  assert.throws(
    () => parse("", "recommended", "https://www.zhihu.com/signin"),
    /登录/,
  );
});
test("真实 Chrome 中验证续页、去重和详情，站点响应使用离线样本", async () => {
  const context = await chromium.launchPersistentContext("", {
    channel: "chrome",
    headless: true,
  });
  const reader = new ReaderBrowser("");
  reader.context = context;
  reader.login = false;
  try {
    await context.addCookies([
      { name: "z_c0", value: "test-session", url: "https://www.zhihu.com" },
    ]);
    await context.route("**/*", (route) => {
      const detail = route.request().url().includes("/question/");
      const html = detail
        ? '<div class="QuestionRichText"><p>问题描述</p></div>'
        : card(1, "首批") +
          '<div style="height:300vh"></div><script>onscroll=()=>{document.body.insertAdjacentHTML("beforeend",' +
          JSON.stringify(card(2, "次批")) +
          ");onscroll=null}</script>";
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: html,
      });
    });
    const first = await reader.list("recommended", false, new Set());
    const second = await reader.list(
      "recommended",
      true,
      new Set(first.map((x) => x.id)),
    );
    assert.deepEqual(
      second.map((x) => x.title),
      ["次批"],
    );
    assert.equal(await reader.detail(first[0]), "问题描述");
  } finally {
    await reader.close();
  }
});

test("热榜简介保留来源文字，与独立正文分开", () => {
  const result = parse(
    '<div class="HotItem"><div class="HotItem-content"><a href="/question/2">标题</a><p class="HotItem-excerpt">榜单简介</p></div></div>',
    "hot",
  );
  assert.equal(result.items[0].excerpt, "榜单简介");
  assert.equal(result.body, "");
});
