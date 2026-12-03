# GitHub 从零上手

这份教程假设你**没注册过 GitHub、没用过 git**。先按“图形界面（GitHub Desktop）”走一遍；命令行版放在后面，作为以后查用。

目标是：把这个计算器作为一个**公开仓库**放上 GitHub，同时不把本地研究资料、B 站转写和测试截图带上去。

---

## 0. 先理解四个词

- **Git**：本地版本管理工具。它记录你每次提交（commit）的快照。
- **GitHub**：托管 Git 仓库的网站。仓库（repository）= 项目文件夹 + 历史记录。
- **commit**：一次有说明的本地存档。
- **push**：把本地 commit 上传到 GitHub。

本地文件夹和 GitHub 仓库是两份；`push` 之前，GitHub 上什么都没有。

---

## 1. 注册与安装

1. 打开 <https://github.com> 注册账号，验证邮箱。
2. 安装 **GitHub Desktop**：<https://desktop.github.com/>。
   - 它会自带/配置 Git，最适合第一次使用。
   - 安装后用 GitHub 账号登录。
3. 如果之后想用命令行，再安装 Git for Windows：<https://git-scm.com/download/win>。

当前项目没有配置 Git 身份。第一次提交前在终端运行（换成你的名字和邮箱）：

```bash
git config --global user.name "你的名字"
git config --global user.email "你的邮箱"
```

邮箱可以和 GitHub 账号邮箱一致；不想公开真实邮箱，可以在 GitHub 设置里使用 noreply 邮箱。

---

## 2. 在 GitHub 上创建空仓库

1. 登录 GitHub，右上角 `+` → **New repository**。
2. 名称建议：`aoe2-eco-calculator`。
3. 选择 **Public**（公开）或 Private（先私有，确认后再公开）。
4. **不要**勾选 “Add a README file”“Add .gitignore”“Choose a license”。
   - 因为本地已经有这些文件，先建空仓库可以避免第一次推送冲突。
5. 点 **Create repository**。

创建后会看到一个空仓库页面，里面有 HTTPS 地址，例如：

```text
https://github.com/你的用户名/aoe2-eco-calculator.git
```

---

## 3. 让本地文件夹变成 Git 仓库

### 方式 A：GitHub Desktop（推荐第一次用）

1. 打开 GitHub Desktop → **File → Add local repository**。
2. 选择本项目文件夹：
   `E:\SteamLibrary\steamapps\common\AoE2DE\dsh_cal`
3. 如果提示 “not a Git repository”，点 **create a repository**：
   - Name 填 `aoe2-eco-calculator`；
   - Local path 选项目所在目录；
   - 不要勾选 “Initialize with README”（已有）。
4. 左侧会列出变更。先检查列表里**没有** `research/`、`test-output/`、`.tmp-chrome*`、`app.js` 等文件；这些已在 `.gitignore` 中排除。
5. 在左下角 Summary 填第一次提交说明，例如：
   `Initial public release: offline AoE2 economy planner`
6. 点 **Commit to main**。
7. 点 **Publish repository**：
   - 取消勾选 “Keep this code private”（如果要公开）；
   - 选择第 2 步创建的空仓库；
   - 发布。

### 方式 B：命令行

在项目目录打开 PowerShell：

```powershell
git init
git branch -M main

# 第一次先看清楚会提交什么
git status --short

# 添加公开文件（.gitignore 会自动排除本地资料）
git add .
git status --short

git commit -m "Initial public release: offline AoE2 economy planner"

git remote add origin https://github.com/你的用户名/aoe2-eco-calculator.git
git push -u origin main
```

推送时会要求登录。推荐使用 GitHub Desktop 的登录，或在 GitHub 设置里创建 **Personal Access Token** 作为 HTTPS 密码；不要把 token 写进文件或发给别人。

---

## 4. 检查“不该上传的东西”真的没上传

在项目目录运行：

```bash
git status --short
git check-ignore -v research test-output .tmp-chrome app.js
```

预期：

- `research/`、`test-output/`、`.tmp-chrome*`、`app.js` 显示被 `.gitignore` 忽略；
- `git status` 里只有源码、README、docs、测试等公开文件；
- 没有 `.env`、token、账号密码、浏览器 profile。

如果已经误提交了隐私文件：

```bash
git rm --cached 路径
git commit -m "Remove private file from repository"
git push
```

注意：`git rm --cached` 只是从后续提交移除；历史里仍有。如果文件含敏感信息，需要重写历史或删除仓库重建，不要只做一次删除提交。

---

## 5. 日常更新流程

每次改完：

```bash
node build-single.js
node test-engine.js
node test-timeline.js
node test-global.js

git status
git add README.md index.html timeline-plan-ui.js timeline-engine.js engine.js AoE2-经济调配计算器.html
git commit -m "Simplify help copy and update military section"
git push
```

用 GitHub Desktop 更简单：

1. 看 Changes；
2. 填 Summary；
3. **Commit to main**；
4. **Push origin**。

建议一次 commit 只做一件事；提交说明写“改了什么”，不要写“update”。

---

## 6. 分支与 Pull Request（以后再用）

第一次不必学。等你要改一个较大功能时：

```bash
git switch -c feature/order-mode
# 改代码、测试、commit
git push -u origin feature/order-mode
```

然后在 GitHub 页面点 **Compare & pull request**，写清楚改了什么、怎么测试。合并后再：

```bash
git switch main
git pull
```

---

## 7. 常见问题

### `Updates were rejected because the remote contains work...`

远端有你本地没有的提交（通常是创建仓库时勾了 README）。先：

```bash
git pull --rebase origin main
```

解决冲突后再 push。第一次建空仓库就不会遇到。

### `Permission denied (publickey)` / 一直要密码

用 GitHub Desktop 登录，或配置 SSH key / Personal Access Token。不要重复输错密码；GitHub 已不支持账号密码推送。

### 推送很慢或仓库很大

先看 `git status` 和 `.gitignore`。不要把 `research/`、`test-output/`、`node_modules/`、浏览器 profile 加进去。已经加入的用 `git rm --cached` 移除后再提交。

### 中文文件名乱码

Git 默认会转义非 ASCII 路径。可设置：

```bash
git config --global core.quotepath false
```

### 想让仓库先私有，之后再公开

GitHub 仓库 **Settings → General → Danger Zone → Change visibility**。公开前再检查一遍历史里有没有版权资料或隐私。

---

## 8. 这个项目第一次公开的建议顺序

1. 确认 `.gitignore` 已排除 `research/`、`mockups/`、`test-output/`、旧 UI/快照和内部笔记。
2. 运行 `node build-single.js` 和三套 Node 测试。
3. 用浏览器打开单文件，确认页面没有加载 `app.js`、没有报错。
4. 提交源码 + 单文件 + README + docs + LICENSE。
5. 先推成 Private，自己在 GitHub 网页上浏览一遍文件列表。
6. 确认没有 B 站转写/截图/缓存后，再改为 Public。
7. 在仓库 About 里填一句描述，加 topics：`age-of-empires`, `aoe2`, `calculator`, `javascript`。

---

## 9. 还需要什么

- `README.md`：别人第一眼看到的介绍；本项目已准备好。
- `LICENSE`：本项目使用 MIT；保留版权行即可。
- `docs/ARCHITECTURE.md`：给贡献者看代码地图。
- `docs/CONTRIBUTING.md`：构建、测试、提交规范。
- Issue 模板 / CI 可以以后再加；第一次公开不必一次做完。

如果某一步卡住，把**完整报错文本**和**你输入的命令**发出来，不要只说“push 失败”。
