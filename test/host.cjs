// 由 VS Code 的 extensionTestsPath 加载。
const assert = require("node:assert/strict");
const vscode = require("vscode");

exports.run = async function () {
  const extension = vscode.extensions.getExtension(
    "local-reader.zhihu-code-reader",
  );
  assert.ok(extension);
  await extension.activate();
  await vscode.commands.executeCommand("zhihuReader.open");
  await vscode.commands.executeCommand("zhihuReader.open");
  for (let i = 0; i < 40; i++) {
    const tabs = vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter((tab) => tab.label === "notes.ts");
    if (tabs.length) {
      assert.equal(tabs.length, 1);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail("未找到阅读标签");
};
