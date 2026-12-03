# 架构说明

这是给第一次读代码的人看的“地图”。不需要先理解所有公式，先知道数据从哪里来、状态存在哪里、一次计算经过哪些模块即可。

## 文件分层

```text
index.html
  └─ engine.js              基础数据 + 旧版单点快照计算
  └─ timeline-engine.js     时间轴状态 + 逐秒/逐事件模拟
  └─ timeline-plan-ui.js    页面、交互、表格、甘特、帮助文案
       └─ build-single.js   把上面 3 个脚本内联进单文件
```

### `engine.js`

提供游戏基础数据和纯函数：

- `BASE_RATES`：村民基础采集率。
- `TECHS` / `UNITS` / `TARGETS`：旧版快照使用的数据表。
- 经济公式、科技效果、训练成本等工具函数。
- 通过 `window.EcoEngine` 暴露；Node 测试可 `require`。

时间轴不再使用旧版快照 UI，但仍复用这里的表和小工具函数；不要把 `engine.js` 当成可删除的历史文件。

### `timeline-engine.js`

时间轴的核心。主入口是 `createTimeline(input)` 和 `simulateTimeline(input)`：

1. **归一化**：把外部输入合并到默认值，补齐建筑、科技、军事计划字段。
2. **建上下文**：村民池、资源、建筑 site、研究位、军事计划。
3. **按时间推进**：处理采集、训练、建造、科技、升时代，生成事件和帧。
4. **输出结果**：`events`、`frames`、`builds`、`unitTasks`、`techTasks`、`militaryPlan` 状态等。

关键概念：

- **村民池**：`alloc = {food, wood, gold, stone, other}`；池内村民产出资源，调配时在池之间移动。
- **建筑 site**：每座同类建筑有独立队列；`buildingTasks` 把研究、单位、TC 科技等任务挂到 site 上。
- **军事计划**：`militaryPlan` 同时承载两种模式：
  - 目标批次：`mode:'target'`，固定 `qty + target`，反推最晚开始；
  - 持续订单：`mode:'order'`，从 `start` 开始，`end` 可选，条件满足就持续开训，目标批次优先。
- **升时代**：按时代前置建筑数量、成本和时间推进。
- **时间乘数**：`input.modifiers.unitTrainTime` / `buildingTime` 统一影响有效时长；征兵等科技在 `unitTrainSeconds` 中叠加。

### `timeline-plan-ui.js`

单文件 UI，主要块：

- `load/save`：本地存储键 `aoe2-plan-v5`。
- `simulate()`：调用引擎，得到 `result` 和表格行。
- `renderAll()`：按区块调用建筑、科技、交互图、农田、军事、甘特、曲线。
- `shell()`：一次性写入时间轴主界面。
- `HELP_HTML`：精简后的使用说明。
- 事件绑定集中在各 `bind*` 函数；新增控件时优先复用现有 `data-*` 约定。

UI 刻意保持“无框架、无构建依赖”，这样单文件可以离线打开。代价是这个文件很长；读代码时按 `renderXxx` / `bindXxx` 搜索，不要从头顺序读。

## 一次计算的顺序

大致为：

```text
load input
  → normalize
  → simulate frames/events
  → render summary + table + charts
  → save input
```

模拟内部不是严格按“每秒”跑满；它按任务完成/资源变化/计划触发等事件推进，再生成用于显示的帧。新增规则时，优先在事件推进处加判定，不要在渲染层补算。

## 扩展点

### 加一项普通科技

1. 在 `timeline-engine.js` 的 `RESEARCH_TECHS` 中加数据和前置。
2. 如果是经济效果，在 `ratesFor` 中读取 `ctx.techs[id]`。
3. 如果是训练/建造时间，在 `unitTrainSeconds` / `buildingSeconds` 中叠加乘数。
4. UI 会自动从数据表生成科技树条目；无需为每个科技改 HTML。

### 加一个兵种或升级阶段

1. 在 `MILITARY_UNITS` 中加单位、建筑、成本、时间、人口。
2. 在 `MILITARY_FAMILIES` 的对应系中加阶段；升级阶段指向 `UNIT_UPGRADE_TECHS`。
3. 如果新增生产建筑，补 `DEFAULT_BUILDS` / 建筑类型映射。
4. 目标批次和持续订单共用同一套 site 队列；不要另起一套队列，否则甘特和门禁会不一致。

### 加文明/民族加成

推荐只改输入，不改散落的 `def.time`：

```js
input.modifiers = {
  unitTrainTime: {
    byUnit: { militia: 0.85 },       // 具体单位
    byBuilding: { barracks: 0.9 }    // 该建筑训练的所有单位
  },
  buildingTime: {
    byBuilding: { house: 0.8 }
  }
};
```

乘数小于 1 表示更快；`unitTrainSeconds` 会同时叠加科技乘数（例如征兵 ×2/3）。反推、门禁、事件时长和 UI 秒数都走同一函数。

### 加页面区块

1. 在 `shell()` 的 HTML 中加容器。
2. 加 `renderXxx()` 并在 `renderAll()` 调用。
3. 在 `bindXxx()` 中处理输入，改完后 `simulate()` + `renderAll()` + `save()`。
4. 需要单文件发布时运行 `node build-single.js`。

## 测试地图

- `test-engine.js`：基础数据/公式的纯函数断言。
- `test-timeline.js`：时间轴、科技、建筑、升时代、军事、订单、时间修正。
- `test-global.js`：`index.html` 的脚本加载、单文件结构、关键文案。
- `test-*-browser.js`：用 Chrome DevTools Protocol 打开真实页面，验证渲染和交互。
- `research/tools/check_engine.js`：本地研究用的额外金标准断言，**不随公开仓库发布**。

## 公开仓库边界

不发布：

- `research/`：B 站转写、知识库、抓取缓存；
- `mockups/`、`test-output/`、`.tmp-chrome*`：生成物/本地测试产物；
- `app.js`、`timeline-ui.js`、`dbg.js`：已移除或未使用的旧实验；
- `AGENTS.md`、`docs/科技系统-新会话交接.md` 等内部开发笔记。

这些路径在 `.gitignore` 中排除。新增代码时如果产生同类本地资料，继续放这些目录，不要改 `.gitignore` 把它们带进仓库。
