// @ts-ignore VS Code 在 Webview 内注入此函数。
const host = acquireVsCodeApi();
const nav = document.querySelector("nav");
const main = document.querySelector("main");
const statusLine = document.querySelector("[role=status]");
const positions = host.getState() || {};
const folded = new Set(positions.folded || []);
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
    if (folded.has(article.dataset.id)) continue;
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
function articleAtViewport() {
  const articles = Array.from(main.querySelectorAll("article"));
  return articles.find(article => article.getBoundingClientRect().bottom > nav.getBoundingClientRect().bottom + 1);
}

window.addEventListener("keydown", event => {
  if (current !== "recommended" || event.ctrlKey || event.metaKey || event.altKey ||
      event.shiftKey || event.isComposing || (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable=true]"))) return;
  const direction = event.key === "j" ? 1 : event.key === "k" ? -1 : 0;
  if (!direction) return;
  const article = articleAtViewport();
  const next = direction > 0 ? article?.nextElementSibling : article?.previousElementSibling;
  if (next?.tagName !== "ARTICLE") return;
  event.preventDefault();
  next.scrollIntoView({block:"start"});
  next.querySelector("button")?.focus({preventScroll:true});
});

function renderArticle(item) {
  const article = document.createElement("article");
  article.dataset.id = item.id;
  const header = document.createElement("header");
  const title = document.createElement("h2");
  title.className = "line entry";
  title.textContent = item.title;
  const toggle = document.createElement("button");
  toggle.title = "折叠或展开正文（J 下一篇，K 上一篇）";
  const body = document.createElement("div");
  body.className = "line comment feed-body";
  const sync = () => {
    body.hidden = folded.has(item.id);
    toggle.textContent = body.hidden ? "展开" : "折叠";
    toggle.setAttribute("aria-expanded",String(!body.hidden));
  };
  toggle.onclick = () => {
    if (body.hidden) folded.delete(item.id);
    else folded.add(item.id);
    positions.folded = [...folded];
    sync();
    article.scrollIntoView({block:"start"});
    remember();
    loadVisible();
  };
  header.append(title,toggle);
  article.append(header,body);
  main.append(article);
  sync();
  drawBody(article,item);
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
  if (current && snapshot?.items?.length) remember();
  reading = undefined;
  const changedView = current !== (s.detail?.id || s.channel);
  const reset = snapshot && s.resetScroll !== snapshot.resetScroll;
  snapshot = s;
  current = s.detail?.id || s.channel;
  if (reset) {
    delete positions[current];
    if (current === "recommended") {
      const ids = new Set(s.items.map(item => item.id));
      for (const id of folded) if (!ids.has(id)) folded.delete(id);
      positions.folded = [...folded];
    }
  }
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
  const footerStatus = s.action === "more" && !s.login;
  statusLine.textContent = footerStatus ? "" : s.busy ? "正在读取…" : s.error;
  if (s.error && !s.busy && !footerStatus) {
    if (s.detail && s.channel === "hot") button(statusLine,"打开知乎原文","original");
    if (s.login) button(statusLine, "登录知乎", "signin");
    button(statusLine, s.login ? "继续" : "重试", "retry");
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
        renderArticle(item);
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
    if (s.channel === "recommended" && s.items.length) {
      const footer = document.createElement("footer");
      if (footerStatus && s.error) footer.append(document.createTextNode(s.error + " "));
      button(footer, footerStatus && s.busy ? "加载中…" : footerStatus && s.error ? "重试加载更多" : "加载更多", "more").onclick = loadMore;
      main.append(footer);
    }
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
