import { chromium, type BrowserContext, type Page } from "playwright-core";
import { readPage, type Channel, type Entry } from "./source";
import * as fs from "node:fs/promises";

export class ReaderBrowser {
  context?: BrowserContext;
  login = false;
  private readonly pages = new Map<Channel, Page>();
  constructor(private readonly directory: string) {}
  async start(login = false) {
    if (this.context && this.login === login) return;
    if (this.context && this.login && !login && !(await this.hasSession())) {
      throw Error("请先在官方窗口完成登录。");
    }
    await this.close();
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    this.context = await chromium.launchPersistentContext(this.directory, {
      channel: "chrome",
      headless: !login,
      timeout: 20000,
    });
    this.login = login;
    this.context.on("close", () => {
      this.context = undefined;
      this.pages.clear();
    });
    await this.context.route("**/*", (route) => {
      const request = route.request();
      const target = new URL(request.url());
      if (
        request.isNavigationRequest() &&
        !login &&
        (target.protocol !== "https:" ||
          !/(^|\.)zhihu\.com$/.test(target.hostname))
      ) {
        return route.abort();
      }
      const omit =
        !login && ["image", "media", "font"].includes(request.resourceType());
      return omit ? route.abort() : route.continue();
    });
  }
  private async hasSession() {
    return (await this.context.cookies("https://www.zhihu.com")).some(
      (cookie) => cookie.name === "z_c0" && Boolean(cookie.value),
    );
  }
  async signIn() {
    await this.start(true);
    const page = this.context.pages()[0] || (await this.context.newPage());
    await page.goto("https://www.zhihu.com/signin", {
      waitUntil: "domcontentloaded",
    });
    await page.bringToFront();
  }
  async list(channel: Channel, more: boolean, known: Set<string>) {
    await this.start();
    // 登录凭据留在专用浏览器配置中，仅检查会话标识是否存在。
    if (!(await this.hasSession())) throw Error("需要登录知乎。");
    let page = this.pages.get(channel);
    if (!page) {
      page = await this.context.newPage();
      this.pages.set(channel, page);
    }
    const selector = channel === "hot" ? ".HotItem" : ".ContentItem-title";
    if (!more || page.url() === "about:blank") {
      await this.navigate(
        page,
        channel === "hot"
          ? "https://www.zhihu.com/hot"
          : "https://www.zhihu.com/",
      );
      await page
        .locator(selector)
        .first()
        .waitFor({ timeout: 12000 })
        .catch(() => {});
    }
    if (more) {
      await page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight),
      );
    }
    const until = Date.now() + (more ? 8000 : 0);
    do {
      const result = await page.evaluate(
        readPage as (mode: string) => ReturnType<typeof readPage>,
        channel,
      );
      const fresh = result.items.filter((x) => !known.has(x.id));
      if (fresh.length) return fresh;
      if (Date.now() >= until) break;
      await page.waitForTimeout(400);
    } while (Date.now() < until);
    throw Error(
      more
        ? "暂未取得更多推荐，可稍后重试。"
        : "未能识别频道内容，请检查登录状态或页面结构。",
    );
  }
  async navigate(page: Page, url: string) {
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 25000,
    });
    if (response?.status() === 403) throw Error("知乎限制了本次访问（403）。");
    if (response?.status() >= 400)
      throw Error("知乎返回 HTTP " + response.status());
    if (new URL(page.url()).pathname.startsWith("/signin"))
      throw Error("需要登录知乎。");
  }
  private manualPage?: Page;
  private manualId?: string;

  async openOriginal(item: Entry) {
    await this.start(true);
    const page = this.manualPage && !this.manualPage.isClosed() ? this.manualPage : await this.context.newPage();
    this.manualPage = page;
    this.manualId = item.id;
    await page.goto(item.url || item.id, {waitUntil:"domcontentloaded"});
    await page.bringToFront();
  }

  async detail(item: Entry, channel: Channel = "recommended") {
    if (item.media) return "仅媒体";
    if (this.login && this.manualId === item.id && this.manualPage && !this.manualPage.isClosed()) {
      const page = this.manualPage;
      const url = new URL(page.url());
      if (url.origin + url.pathname !== item.id && !(url.origin === "https://www.zhihu.com" && item.id.startsWith(url.origin + "/question/") && (url.origin + url.pathname).startsWith(item.id + "/answer/"))) {
        throw Error("请先在官方窗口打开本条问题或回答。");
      }
      const result = await page.evaluate(readPage as (mode: string) => ReturnType<typeof readPage>, "detail");
      await this.start(false);
      return result.body;
    }
    await this.start();
    const listing = this.pages.get(channel);
    let page: Page | undefined;
    if (listing) {
      const links = listing.locator(
        channel === "hot"
          ? ".HotItem-content a[href]"
          : ".TopstoryItem .ContentItem-title a[href]",
      );
      const index = await links.evaluateAll(
        (nodes, id) =>
          nodes.findIndex((node) => {
            const url = new URL(node.getAttribute("href"), location.href);
            return url.origin + url.pathname === id;
          }),
        item.id,
      );
      if (index >= 0) {
        const link = links.nth(index);
        if (channel === "recommended") {
          const card = link.locator(
            'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " TopstoryItem ")][1]',
          );
          const more = card.locator("button.ContentItem-more").first();
          const expanded = await more.isVisible();
          if (expanded) await more.click();
          const full = card
            .locator(
              ".RichContent:not(.is-collapsed) .RichContent-inner .RichText",
            )
            .first();
          if (expanded || (await full.count())) {
            await full.waitFor({ timeout: 5000 }).catch(() => {});
            if (await full.isVisible())
              return (await full.evaluate(readPage)).body;
          }
        }
        if ((await link.getAttribute("target")) === "_blank") {
          [page] = await Promise.all([
            listing.waitForEvent("popup", { timeout: 10000 }),
            link.click(),
          ]);
        }
      }
    }
    const opened = Boolean(page);
    page ??= await this.context.newPage();
    try {
      if (opened) {
        await page.waitForURL((url) => url.protocol === "https:", {
          waitUntil: "domcontentloaded",
          timeout: 15000,
        });
        const status = await page.evaluate(
          () =>
            performance.getEntriesByType("navigation")[0]?.["responseStatus"],
        );
        if (status === 403) throw Error("知乎限制了本次访问（403）。");
        if (status >= 400) throw Error("知乎返回 HTTP " + status);
      } else await this.navigate(page, item.url || item.id);
      const expand = page
        .getByRole("button", {
          name: /^(显示全部|显示全部内容|展开阅读全文|阅读全文)$/,
        })
        .first();
      if (await expand.isVisible()) await expand.click({ timeout: 3000 });
      await page
        .locator(
          ".RichContent-inner .RichText, .Post-RichTextContainer, .QuestionRichText, article .RichText",
        )
        .first()
        .waitFor({ timeout: 8000 })
        .catch(() => {});
      return (
        await page.evaluate(
          readPage as (mode: string) => ReturnType<typeof readPage>,
          "detail",
        )
      ).body;
    } finally {
      await page.close();
    }
  }
  async close() {
    if (this.context) await this.context.close();
    this.pages.clear();
  }
}
