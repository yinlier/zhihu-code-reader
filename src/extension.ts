import * as vscode from "vscode";
import type { Channel, Entry } from "./source";
const crypto = require("node:crypto");
const path = require("node:path");
import { ReaderBrowser } from "./browser";

let panel: vscode.WebviewPanel | undefined;
let cleanup = Promise.resolve();
export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand("zhihuReader.open", () => {
      if (panel) {
        panel.reveal();
        return;
      }
      const media = vscode.Uri.joinPath(context.extensionUri, "media");
      const view = vscode.window.createWebviewPanel(
        "zhihuReader",
        "notes.ts",
        vscode.ViewColumn.Active,
        { enableScripts: true, localResourceRoots: [media] },
      );
      panel = view;
      const source = new ReaderBrowser(
        path.join(context.globalStorageUri.fsPath, "browser"),
      );
      const lists: Record<Channel, Entry[]> = { recommended: [], hot: [] };
      const state = {
        channel: "recommended" as Channel,
        detail: null as { id: string; title: string; body: string } | null,
        error: "",
        busy: false,
        action: "",
        login: false,
        resetScroll: 0,
      };
      let disposed = false;
      let pending = { action: "refresh" };
      let revision = 0;
      const send = () => {
        if (!disposed)
          void view.webview.postMessage({
            ...state,
            items: lists[state.channel],
          });
      };
      let active = Promise.resolve();
      async function run(msg) {
        if (disposed) return;
        if (msg.action === "inline") {
          const item = lists.recommended.find(entry => entry.id === msg.id);
          if (state.channel !== "recommended" || !item) return;
          if (!item.body && (!item.bodyError || msg.retry)) {
            try {
              item.body = await source.detail(item);
              item.bodyError = undefined;
            } catch (error) {
              item.bodyError = error instanceof Error ? error.message.split("\n")[0] : "正文读取失败";
              if (/登录|验证/.test(item.bodyError)) {
                state.login = true;
                state.error = item.bodyError;
                pending = {action:"refresh"};
                send();
              }
            }
          }
          if (!disposed) void view.webview.postMessage({inline:true,id:item.id,body:item.body,error:item.bodyError});
          return;
        }
        if (msg.action === "original" && state.channel === "hot" && state.detail) {
          const item = lists.hot.find(entry => entry.id === state.detail.id);
          if (item) {
            try {
              await source.openOriginal(item);
              state.error = "请在官方窗口查看原文。正文可见后，点击重试以载入阅读器。";
            } catch { state.error = "官方原文打开失败，请重试。"; }
            send();
          }
          return;
        }
        if (msg.action === "ready") {
          send();
          if (state.busy || lists[state.channel].length || state.error) return;
          msg = { action: "refresh" };
        }
        if (msg.action === "back") {
          revision++;
          state.detail = null;
          state.error = "";
          send();
          return;
        }
        if (state.busy || disposed) return;
        if (msg.action === "retry") msg = pending;
        if (msg.action === "switch") {
          if (!Object.hasOwn(lists, msg.channel)) return;
          state.channel = msg.channel;
          state.detail = null;
          state.error = "";
          if (lists[state.channel].length) {
            send();
            return;
          }
          msg = { action: "refresh" };
        }
        if (!["signin", "refresh", "more", "detail"].includes(msg.action))
          return;
        if (msg.action !== "signin") pending = msg;
        state.action = msg.action;
        state.busy = true;
        state.error = "";
        const version = ++revision;
        send();
        try {
          await cleanup;
          if (disposed) return;
          if (msg.action === "signin") {
            await source.signIn();
            state.login = true;
            state.error = "请在官方窗口完成登录或验证，完成后点击“继续”。";
          } else if (msg.action === "detail") {
            const item = lists[state.channel].find((x) => x.id === msg.id);
            if (!item) return;
            const body = await source.detail(item, state.channel);
            if (version === revision)
              state.detail = { id: item.id, title: item.title, body };
          } else {
            const more = msg.action === "more";
            if (more && state.channel !== "recommended") return;
            const previous = more ? lists[state.channel] : [];
            const items = await source.list(
              state.channel,
              more,
              new Set(previous.map((x) => x.id)),
            );
            if (version === revision) {
              if (!more) state.resetScroll++;
              lists[state.channel] = [
                ...new Map(
                  [...previous, ...items].map((x) => [x.id, x]),
                ).values(),
              ];
              state.detail = null;
            }
          }
          if (msg.action !== "signin") state.login = false;
        } catch (error) {
          if (version === revision) {
            const message = error instanceof Error ? error.message : "读取失败";
            state.error = message.includes("Timeout")
              ? "连接超时，请重试。"
              : message.split("\n")[0];
            state.login = /登录|验证/.test(state.error);
            if (msg.action === "detail" && !state.login) {
              const item = lists[state.channel].find(
                (entry) => entry.id === msg.id,
              );
              if (item && state.channel === "hot") {
                state.detail = {
                  id: item.id,
                  title: item.title,
                  body: item.excerpt || "",
                };
                if (item.excerpt) state.error += " 以下为榜单简介。";
              }
            }
          }
        } finally {
          state.busy = false;
          send();
        }
      }
      view.webview.onDidReceiveMessage((msg) => {
        if (msg && typeof msg.action === "string") {
          active = active.then(() => run(msg)).catch(() => {});
        }
      });
      view.onDidDispose(() => {
        disposed = true;
        panel = undefined;
        cleanup = active.then(() => source.close()).catch(() => {});
      });
      const nonce = crypto.randomBytes(16).toString("hex");
      const asset = (name) =>
        view.webview.asWebviewUri(vscode.Uri.joinPath(media, name));
      view.webview.html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${asset("reader.css")}"></head><body>
<nav aria-label="阅读操作"></nav><p role="status"></p><main></main>
<script nonce="${nonce}" src="${asset("reader.js")}"></script></body></html>`;
    }),
  );
}
export function deactivate() {
  panel?.dispose();
  return cleanup;
}
