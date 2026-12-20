# Herdr Bots

在 [Herdr](https://herdr.dev) 桌面 app 里加一个 Bot 团队：你在面板里对调度员说一句话，它把活派给小队，小队成员各自在**真实的终端**里用你自己的 Claude Code 干活，做完把结果汇报回来。

Herdr 原生的侧边栏、标签页、分屏、Files / Changes 一点不动。这个仓库只提供两样东西：

- 一个 **mod**（`mods/bots`）：Bots 面板，以及它背后的协作引擎；
- 一个 **布局**（Herdr + Bots）：在 Herdr 自带的 main 布局上加一个 Bots 按钮和右侧的 Bots 面板。

![面板在终端旁边](docs/panel.png)

## 团队

所有小队共用一个调度员 **Atlas**：它只听懂、分派和跟进，自己不动手。

| 小队 | 成员 |
| --- | --- |
| 研发小队 | **Builder 开发**（负责人）、Tester 测试、Review 审查 |
| 内容工作室 | **Quill 主编**（负责人）、Scout 研究员、Pixel 设计 |

小队的活交给负责人，由负责人规划、找队友、汇总后答复一次。你点名某个成员时，调度员才会直接派给它。你也可以跳过调度员，直接和任何一个 bot 聊。

## 安装

需要：macOS 上的 Herdr app（带 `hc`，即 herdr-core）、Node.js 20+、已经登录的 Claude Code。

```sh
./install.sh            # 安装或升级
./install.sh --switch   # 装完顺便切到「Herdr + Bots」布局
```

安装只往 Herdr app 的目录（`~/.config/herdr-app`）里加 `mods/bots/` 和 `layouts/bots.json`，不改 Herdr 自带的任何文件。之后在命令面板里选 **Switch layout → Herdr + Bots**；换回原来的布局也是同一个地方。

Herdr 更新了自带的 main 布局以后，再跑一次 `./install.sh`，新布局就跟上了。

```sh
./uninstall.sh           # 卸载：关掉 bot 的终端，切回 main 布局，删掉 mod 和布局
./uninstall.sh --purge   # 连聊天和任务数据一起删
```

## 怎么用

- 点标签栏右边的 **Bots** 打开面板；面板右上角的按钮可以把它开成一个更宽的标签页。命令面板里搜 “Bots” 也能打开各个视图。
- **聊天**：选调度员或某个成员，直接说要什么。Enter 发送，Shift+Enter 换行。bot 忙的时候消息会排队，它做完手头这一步就会看到。
- **看板**：每个请求是一张卡片，按 待办 / 进行中 / 等你处理 / 已完成 排列。可以先建卡片，之后再交给调度员。
- **任务**：等你回答的问题在最上面；点进任何任务能看到交代的内容、子任务和汇报，也可以补充说明、停止或重新打开。
- **团队**：成员介绍、每个小队的开场白、运行设置（权限模式、同时进行的任务数）和团队记忆。
- 每个任务旁边的终端按钮会打开它背后的真实终端：可以看它在做什么，也可以直接接手打字。

当前选中的 Herdr 空间的目录就是 bot 干活的目录。调度员不分项目；其他 bot 每个项目有自己的会话。

![看板](docs/board.png)

### 需要你动手的时候

- bot 问你问题：出现问题卡片，点选项或自己写回答。
- Claude Code 自己要你确认（比如第一次进一个目录时问是否信任它，或某个命令需要批准）：任务显示 **等你批准**，打开它的终端处理。这类确认只能你自己来。
- 这两种情况都会计入 Bots 按钮上的数字，并弹一次通知。

## 它是怎么工作的

- 每个 bot 会话是 herdr-core 里的一个终端（`hc run`），里面跑的是 `claude`，带一段追加的系统提示（人设、团队、协作规则）和一组 hooks。
- bot 之间用命令行工具 `hb` 协作：`hb assign` 给队友开任务、`hb ask` 向你提问、`hb present` 交付文件、`hb note` 记一条记忆。完整列表：`mods/bots/engine/bin/hb help`。
- 一个任务一轮结束时说的最后一段话就是它的汇报，由 hooks 交给引擎，再送到发起方：顶层任务直接答复你，子任务回到派它的 bot 那里。
- 没有常驻进程。引擎（`mods/bots/engine`）是一组短命的 Node 命令，状态在 `~/.config/herdr-app/.bots/`（`state.json`、每个 bot 的聊天记录、每个会话的启动文件）。面板只读快照、发命令。
- 终端没了的会话，下次发消息时会用 `claude --resume` 接着原来的对话恢复。

排查问题：`sh ~/.config/herdr-app/mods/bots/engine/bin/hb doctor`，日志在 `~/.config/herdr-app/.bots/engine.log`。

## 开发

```sh
node --import ./test/stubs/register.mjs --test test/   # 引擎和界面的测试（不启动真实终端）
herdr-app check mods/bots                              # 让 Herdr 把 mod 真的画一遍，查写错的界面调用
node scripts/make-demo.mjs                             # 重新生成 check 用的示例数据 mods/bots/demo.js
node scripts/build-layout.mjs [Herdr app 目录]          # 从 main 布局生成 layouts/bots.json
```

- `mods/bots/main.js` 是面板的入口，`chat.js`、`board.js`、`tasks.js`、`team.js` 是四个视图；同一个 mod 也负责标签栏上的 Bots 按钮（`props.part = "button"`）。
- `mods/bots/engine/lib/teams.mjs` 定义团队和人设，`prompt.mjs` 是每个会话读到的规则，`core.mjs` 是任务、需求、提问的逻辑，`runtime.mjs` 负责启动终端和发消息。
- 想在不影响日常使用的 Herdr 的情况下试：用另一个 `HERDR_APP_HOME` 和 `HC_SESSION` 启动一个独立的 Herdr app，再 `HERDR_APP_HOME=… ./install.sh`。

## 已知的限制

- 只接了 Claude Code。设置里的 Codex 选项是实验性的，没有验证过。
- 布局是从安装时的 main 布局生成的：Herdr 改了 main 布局后要重新运行 `./install.sh`。
- bot 的终端在 herdr-core 里，但不属于任何标签页；从面板里的终端按钮打开，或用 `hc ls` 查看。
