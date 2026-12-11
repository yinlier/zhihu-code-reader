// 此函数同时用于浏览器页面和离线页面样本。
export type Channel = "recommended" | "hot";
export interface Entry {
  id: string;
  title: string;
  rank: string;
  excerpt?: string;
  url?: string;
  body?: string;
  bodyError?: string;
  media: boolean;
}
export function readPage(mode: Channel | "detail" | Element): {
  body: string;
  items: Entry[];
} {
  const text = (node: Element | null) => (node?.textContent || "").trim();
  const visible = (node: Element) =>
    !node.closest('[hidden], [aria-hidden="true"]');
  const challenge = document.querySelector(
    '#captcha, .CaptchaContainer, iframe[src*="captcha"]',
  );
  if (challenge && visible(challenge))
    throw Error("请在知乎官方窗口完成验证，然后重试。");
  if (
    location.pathname.startsWith("/signin") ||
    document.querySelector(".Modal .SignFlow")
  )
    throw Error("需要登录知乎。");
  const items: Entry[] = [];
  if (mode === "detail" || typeof mode !== "string") {
    let selector = ".Post-RichTextContainer, article .RichText";
    if (location.pathname.startsWith("/question/")) {
      selector = location.pathname.includes("/answer/")
        ? ".AnswerItem .RichContent-inner .RichText"
        : ".QuestionRichText";
    }
    let body =
      typeof mode === "string" ? document.querySelector(selector) : mode;
    if (typeof mode === "string" && selector === ".QuestionRichText") {
      const answers = document.querySelectorAll(".AnswerItem .RichContent:not(.is-collapsed) .RichContent-inner .RichText");
      const blocks = [body, ...Array.from(answers)].filter(Boolean);
      if (blocks.length) {
        const combined = document.createElement("section");
        for (const original of blocks) {
          const block = document.createElement("div");
          block.append(original.cloneNode(true));
          combined.append(block);
        }
        body = combined;
      }
    }
    if (!body) throw Error("当前页面未提供可读取的正文。");
    const copy = body.cloneNode(true) as Element;
    const media = !!copy.querySelector("img,video,iframe,figure");
    copy
      .querySelectorAll("script,style,figure,img,video,iframe,button")
      .forEach((n) => n.remove());
    const walk = (node: Node): string => {
      if (node.nodeType === 3) return node.nodeValue;
      if (node.nodeName === "BR") return "\n";
      if (node.nodeName === "PRE") return "\n" + node.textContent + "\n";
      const value = Array.from(node.childNodes).map(walk).join("");
      if (node.nodeName === "LI")
        return "\n" + "  ".repeat(Math.max(0, depth(node) - 1)) + "• " + value;
      return /^(P|DIV|BLOCKQUOTE|H[1-6]|UL|OL)$/.test(node.nodeName)
        ? "\n" + value + "\n"
        : value;
    };
    function depth(node: Node) {
      let count = 0;
      for (let p = node.parentNode; p; p = p.parentNode)
        if (/^(UL|OL)$/.test(p.nodeName)) count++;
      return count;
    }
    const value = walk(copy).replace(/^\n+|\n+$/g, "");
    if (!value.trim() && !media) throw Error("此条目暂无可读正文。");
    return { body: value.trim() ? value : "仅媒体", items };
  }
  const hot = mode === "hot";
  const cards = document.querySelectorAll(
    hot ? ".HotItem" : ".TopstoryItem, .Feed .ContentItem",
  );
  for (const card of cards) {
    const link = card.querySelector(
      hot
        ? '.HotItem-content a[href], a[href*="/question/"]'
        : ".ContentItem-title a[href]",
    );
    if (!link) continue;
    const url = new URL(link.getAttribute("href"), location.href);
    if (
      !["www.zhihu.com", "zhuanlan.zhihu.com"].includes(url.hostname) ||
      url.protocol !== "https:"
    )
      continue;
    if (
      !/^\/(question\/\d+(\/answer\/\d+)?|p\/\d+|zvideo\/\d+)\/?$/.test(
        url.pathname,
      )
    )
      continue;
    const title =
      text(card.querySelector(hot ? ".HotItem-title" : ".ContentItem-title")) ||
      text(link);
    if (title)
      items.push({
        id: url.origin + url.pathname,
        url: url.href,
        excerpt: hot ? text(card.querySelector(".HotItem-excerpt")) : undefined,
        title,
        rank: hot
          ? text(card.querySelector(".HotItem-rank")) ||
            String(items.length + 1)
          : "",
        media: url.pathname.startsWith("/zvideo/"),
      });
  }
  return { items, body: "" };
}
