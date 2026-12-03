# 帝国时代 II：决定版 · 经济调配计算器

一个离线、中文、单页的 AoE2 DE 开局经济规划工具。它把村民分配、建筑、科技、升时代和军事生产放在同一条时间轴上，实时算资源、人口和队列冲突。

**在线试玩：<https://loessshroud.github.io/aoe2-eco-calculator/>**

![军事生产甘特](docs/screenshot.png)

直接双击 **`AoE2-经济调配计算器.html`** 即可使用，不需要安装、服务器或网络。也可以用任意静态文件服务器打开 `index.html` 开发预览。

## 能做什么

- **村民与资源**：从起始村民数补农，拖动资源池图标分配食物/木材/黄金/石头；自动出农、房屋、采集建筑和农田复耕。
- **时间轴**：任意秒插入调配事件，拖动播放头查看该时刻资源、人口和村民去向；改历史行会重算后续。
- **建筑计划**：按时刻或条件开工，设置建造人数、数量和完成后去向；多座同类建筑并行施工。
- **科技计划**：通用科技树按建筑分组，支持前置、时代、等级、触发时刻；共享同建筑研究位。
- **升时代**：黑暗→封建→城堡→帝王；计入前置建筑、成本和时间，支持实际/假设模式。
- **军事计划**：14 个兵种系、32 个生产阶段；目标批次按“数量 + 完成时刻”反推，持续订单按“开始 + 可选截止”填空闲队列。
- **军事甘特**：每座军事建筑一条 site 行，显示训练/研究任务、目标线、订单窗口、播放头和点击详情。
- **时间修正接口**：征兵（Conscription）、文明单位训练乘数、建筑建造乘数都在引擎输入层统一处理。

> 这是**开局经济账本**，不是战斗模拟器。它不模拟单位战斗、移动、阵型、市场买卖、文明独特科技/独特单位，也不计算采集点距离；单位升级只作为训练解锁条件，不改变战斗数值。

## 快速开始

1. 下载或克隆本仓库。
2. 双击 `AoE2-经济调配计算器.html`（单文件，含全部脚本）。
3. 在页面顶部设置起始资源、村民和房屋上限，然后在左侧添加计划。
4. 拖动资源池图标分配村民，拖动资源曲线或点时间轴行移动播放头。

开发时需要改源码，请打开 `index.html`，改完后再重新生成单文件（见下）。

## 项目结构

```text
index.html                  开发入口（本地脚本）
engine.js                   基础数据表、资源/科技/单位快照计算
timeline-engine.js          时间轴状态、模拟、建筑/科技/军事队列
timeline-plan-ui.js         时间轴 UI、交互、甘特、帮助
build-single.js             把 3 个脚本内联成单文件
AoE2-经济调配计算器.html     发布用单文件（构建生成）
test-engine.js              基础引擎断言
test-timeline.js            时间轴/科技/军事/订单断言
test-global.js              单文件与页面结构断言
test-*-browser.js           CDP 浏览器端到端测试（可选）
docs/                       架构、贡献与 GitHub 教程
```

更细的模块说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 开发与测试

要求 Node.js 22+（只用内置模块，不需要 `npm install`）。

```bash
node build-single.js        # 重建单文件
node test-engine.js         # 基础引擎
node test-timeline.js       # 时间轴 + 科技 + 军事 + 订单
node test-global.js         # 单文件/页面结构
```

浏览器测试需要 Chrome/Edge 和 CDP，步骤见 [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md)。

## 扩展接口

- **科技**：在 `timeline-engine.js` 的 `RESEARCH_TECHS` 中加数据；经济效果接 `ratesFor`，训练时间接 `unitTrainSeconds`，其余效果在对应结算点读取 `ctx.techs`。
- **单位/兵种系**：在 `MILITARY_UNITS` 与 `MILITARY_FAMILIES` 中加阶段和升级科技；建筑占用由 `buildTypeOf`/生产建筑决定。
- **文明加成**：传入 `modifiers.unitTrainTime.byUnit/byBuilding` 与 `modifiers.buildingTime.byBuilding`，乘数小于 1 表示更快；具体结构见架构文档。
- **UI**：`timeline-plan-ui.js` 是单文件 UI，按区块搜索 `renderBuild`、`renderTech`、`renderMilitary`、`renderMilitaryGantt`。

## 数据与版权说明

仓库**不包含** B 站视频转写、知识库卡片和本地研究缓存。页面中的基础采集率、科技和单位数据是通用游戏数据；具体数值请在对应版本的游戏内 tooltip 校对。

本项目使用 MIT License，详见 [LICENSE](LICENSE)。

## GitHub

第一次使用 GitHub？从 [docs/GITHUB.md](docs/GITHUB.md) 开始：创建空仓库、提交、推送和后续更新都在里面。

## 已知边界

- 只覆盖 1v1 陆战开局经济；不含海战、贸易和市场。
- 文明独特科技、独特单位、单位战斗数值未接入；通用科技树约 83 项数据。
- 采集点距离、鹿/猪拉扯、出兵后的实际交战不在模型内。
- 时间轴是规划工具，不是逐帧游戏模拟；复杂局请以自己的实战判断为准。
