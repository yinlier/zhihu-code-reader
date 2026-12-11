// @ts-ignore VS Code 在 Webview 内注入此函数。
const host = acquireVsCodeApi();
const nav = document.querySelector("nav");
const main = document.querySelector("main");
const statusLine = document.querySelector("[role=status]");
const positions = host.getState() || {};
let current = "";
let snapshot;
let reading;
let paging = false;
function drawBody(section, item) {
  const content = section.querySelector(".feed-body");
  content.replaceChildren();
  if (item.bodyError) {
    content.append(document.createTextNode(item.bodyError + " "));
    const retry = button(content, "重试正文", "inline", {id:item.id,retry:true});
    retry.onclick = () => {
      reading = item.id;
      retry.disabled = true;
      request("inline", {id:item.id,retry:true});
    };
  } else {
    content.textContent = item.body || "正在等待正文…";
  }
}
function loadVisible() {
  if (reading || snapshot?.busy || snapshot?.login || current !== "recommended") return;
  for (const article of main.querySelectorAll("article")) {
    const rect = article.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > innerHeight + 400) continue;
    const id = article.dataset.id;
    const item = snapshot.items.find(entry => entry.id === id);
    if (!item || item.body || item.bodyError) continue;
    reading = id;
    host.postMessage({action:"inline",id});
    return;
  }
}
function loadMore() {
  if (paging || snapshot.busy) return;
  paging = true;
  request("more");
}
function remember() {
  if (!current) return;
  const row = Array.from(main.children).find(
    (el) => el.getBoundingClientRect().bottom > nav.offsetHeight,
  );
  const focused = document.activeElement
    ?.closest("[data-id]")
    ?.getAttribute("data-id");
  positions[current] = {
    focused: focused || positions[current]?.focused,
    y: scrollY,
    id: row?.getAttribute("data-id"),
    top: row?.getBoundingClientRect().top,
  };
  host.setState(positions);
}
function request(action, values = {}) {
  remember();
  host.postMessage({ action, ...values });
}
function button(parent, label, action, values = {}) {
  const el = document.createElement("button");
  el.textContent = label;
  el.disabled = snapshot.busy;
  el.onclick = () => request(action, values);
  parent.append(el);
  return el;
}
let scrollFrame = 0;
window.addEventListener(
  "scroll",
  () => {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      remember();
      loadVisible();
      if (current === "recommended" && !snapshot.error && snapshot.items.length &&
          scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 160) loadMore();
    });
  },
  { passive: true },
);
window.addEventListener("message", (event) => {
  const s = event.data;
  if (s.inline) {
    if (reading === s.id) reading = undefined;
    if (current === "recommended") {
      const article = Array.from(main.querySelectorAll("article")).find(el => el.dataset.id === s.id);
      const item = snapshot.items.find(entry => entry.id === s.id);
      if (article && item) {
        item.body = s.body;
        item.bodyError = s.error;
        drawBody(article,item);
      }
      loadVisible();
    }
    return;
  }
  if (!Array.isArray(s.items)) return;
  if (!s.busy) paging = false;
  reading = undefined;
  const changedView = current !== (s.detail?.id || s.channel);
  const reset = snapshot && s.resetScroll !== snapshot.resetScroll;
  snapshot = s;
  current = s.detail?.id || s.channel;
  if (reset) delete positions[current];
  const saved = positions[current];
  nav.replaceChildren();
  main.replaceChildren();
  if (s.detail) button(nav, "返回", "back");
  else {
    for (const [channel, label] of [
      ["recommended", "推荐"],
      ["hot", "热榜"],
    ]) {
      button(nav, label, "switch", { channel }).setAttribute(
        "aria-pressed",
        String(channel === s.channel),
      );
    }
    button(nav, "刷新", "refresh");
  }
  statusLine.textContent = s.busy ? "正在读取…" : s.error;
  if (s.error && !s.busy) {
    if (s.detail && s.channel === "hot") button(nav,"打开知乎原文","original");
    if (s.login) button(nav, "登录知乎", "signin");
    button(nav, s.login ? "继续" : "重试", "retry");
  }
  if (s.detail) {
    const heading = document.createElement("h1");
    heading.textContent = s.detail.title;
    main.append(heading);
    for (const line of s.detail.body.split("\n")) {
      const p = document.createElement("div");
      p.className = "line comment";
      p.textContent = line;
      main.append(p);
    }
  } else {
    for (const item of s.items) {
      if (s.channel === "recommended") {
        const article = document.createElement("article");
        article.dataset.id = item.id;
        const title = document.createElement("h2");
        title.className = "line entry";
        title.textContent = item.title;
        const body = document.createElement("div");
        body.className = "line comment feed-body";
        article.append(title,body);
        main.append(article);
        drawBody(article,item);
        continue;
      }
      const row = document.createElement("div");
      row.className = "line";
      row.dataset.id = item.id;
      const open = button(
        row,
        (item.rank ? item.rank + ". " : "") +
          item.title +
          (item.media ? "（仅媒体）" : ""),
        "detail",
        { id: item.id },
      );
      open.className = "entry";
      main.append(row);
    }
    if (s.channel === "recommended" && s.items.length)
      button(main, s.busy && paging ? "加载中…" : "加载更多", "more").onclick = loadMore;
  }
  const anchor =
    saved?.id &&
    Array.from(main.children).find(
      (el) => el.getAttribute("data-id") === saved.id,
    );
  if (changedView && saved?.focused) {
    const row = Array.from(main.children).find(
      (el) => el.getAttribute("data-id") === saved.focused,
    );
    row?.querySelector("button")?.focus({ preventScroll: true });
  }
  if (anchor) scrollBy(0, anchor.getBoundingClientRect().top - saved.top);
  else scrollTo(0, saved?.y || 0);
  loadVisible();
});
host.postMessage({ action: "ready" });
