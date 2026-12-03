# 贡献指南

## 环境

- Node.js 22+（只用内置模块，不需要 `npm install`）。
- 现代 Chrome/Edge（只有浏览器端到端测试需要）。
- 不需要构建工具；先读 [ARCHITECTURE.md](ARCHITECTURE.md) 了解三个 JS 的分工。

## 改代码前

```bash
node test-engine.js
node test-timeline.js
node test-global.js
```

改完后：

```bash
node build-single.js
node test-engine.js
node test-timeline.js
node test-global.js
```

`build-single.js` 只负责把 `engine.js`、`timeline-engine.js`、`timeline-plan-ui.js` 内联进 `AoE2-经济调配计算器.html`。不要手改单文件后不回写源码；源码才是单一事实来源。

## 浏览器测试（可选）

浏览器测试用 Chrome DevTools Protocol，不会自动启动浏览器。先在**本地临时目录**启动一个 headless Chrome：

```bash
# Windows PowerShell 示例
$profile = Join-Path $env:TEMP "aoe2-cdp-9222"
chrome.exe --headless=new --remote-debugging-port=9222 `
  --remote-allow-origins=* --no-sandbox --disable-gpu `
  --user-data-dir="$profile" about:blank
```

再另开终端：

```bash
node test-browser.js
node test-tech-browser.js
node test-tctech-browser.js
node test-military-browser.js
node test-alloc-browser.js
node test-age-cancel-browser.js
```

注意：

- profile 不要放在仓库目录；Windows 下同一目录可能触发 Chrome `ProcessSingleton` 冲突。
- 这些测试会清空 localStorage，适合测试专用 profile。
- 测试截图写入 `test-output/`，该目录不提交。
- 如果 9222 端口被占用，设置 `CDP_PORT` 并同步修改 Chrome 端口。

## 代码约定

- 保持纯静态、无框架、无 CDN；新增依赖会让单文件无法离线使用。
- 中文 UI；代码标识符用英文。
- 时间/资源计算走引擎函数，不要在 UI 里复制公式。
- 新增科技/单位/建筑优先改数据表，不要为单条数据写特判。
- 公共仓库不要提交 `research/`、B 站转写、`mockups/`、`test-output/`、浏览器 profile、内部交接笔记。
- 单文件是发布物，源码是事实来源；提交前两者都要是最新状态。

## 提交前检查

- [ ] `node build-single.js`
- [ ] 三套 Node 测试通过
- [ ] 相关浏览器测试通过
- [ ] 没有把 `research/`、`test-output/`、`.tmp-chrome*` 加入 Git
- [ ] README/架构文档中的命令与文件路径没有过期
- [ ] 新增行为有测试或至少说明为什么无法测试

## 提 Issue / PR

报告问题时尽量附上：

- 页面操作步骤和期望结果；
- 浏览器/Node 版本；
- 是否有报错（控制台截图或文本）；
- 能复现的最小时间轴设置（可导出/粘贴 localStorage JSON）。

第一次用 GitHub 可以先看 [GITHUB.md](GITHUB.md)。
