const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { JSDOM } = require("jsdom");

function reader() {
  const dom = new JSDOM('<nav></nav><p role="status"></p><main></main>', {
    runScripts: "outside-only",
  });
  const window = dom.window;
  const messages = [];
  window.scrollTo = window.scrollBy = () => {};
  window.acquireVsCodeApi = () => ({
    postMessage: (msg) => messages.push(msg),
    getState: () => ({}),
    setState: () => {},
  });
  window.eval(readFileSync(join(__dirname, "../media/reader.js"), "utf8"));
  const render = (partial) =>
    window.dispatchEvent(
      new window.MessageEvent("message", {
        data: {
          channel: "recommended",
          items: [],
          error: "",
          busy: false,
          login: false,
          ...partial,
        },
      }),
    );
  return { dom, document: window.document, messages, render };
}
test("登录操作和重新读取分别发送，登录凭据不经过阅读标签", () => {
  const ui = reader();
  try {
    ui.render({ error: "需要登录知乎。", login: true });
    const buttons = Array.from(ui.document.querySelectorAll("button"));
    buttons.find((b) => b.textContent === "登录知乎").click();
    buttons.find((b) => b.textContent === "继续").click();
    assert.deepEqual(
      ui.messages.map((m) => m.action),
      ["ready", "signin", "retry"],
    );
  } finally {
    ui.dom.window.close();
  }
});
test("正文按纯文本显示，列表标题可打开并返回", () => {
  const ui = reader();
  try {
    const item = { id: "entry", title: "<img src=x>", rank: "1" };
    ui.render({ channel: "hot", items: [item] });
    ui.document.querySelector(".entry").click();
    assert.equal(ui.messages.at(-1).id, item.id);
    ui.render({ detail: { ...item, body: "第一段\n  <script>文字</script>" } });
    assert.equal(
      ui.document.querySelectorAll("main img, main script").length,
      0,
    );
    assert.equal(
      ui.document.querySelectorAll("main .line")[1].textContent,
      "  <script>文字</script>",
    );
    ui.document.querySelector("nav button").click();
    assert.equal(ui.messages.at(-1).action, "back");
  } finally {
    ui.dom.window.close();
  }
});

test("推荐正文自动载入，底部保留手动续页", () => {
  const ui = reader();
  try {
    ui.render({items:[{id:"a",title:"推荐标题"}]});
    assert.equal(ui.messages.at(-1).action,"inline");
    ui.dom.window.dispatchEvent(new ui.dom.window.MessageEvent("message",{data:{inline:true,id:"a",body:"完整正文\n第二段"}}));
    assert.equal(ui.document.querySelector(".feed-body").textContent,"完整正文\n第二段");
    const more = Array.from(ui.document.querySelectorAll("button")).find(b => b.textContent === "加载更多");
    more.click(); more.click();
    assert.equal(ui.messages.filter(m => m.action === "more").length,1);
  } finally { ui.dom.window.close(); }
});
