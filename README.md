# Herdr Bots

在 [Herdr](https://herdr.dev) 桌面 app 里加一个 Bot 团队：你在面板里对调度员说一句话，它把活派给小队，小队成员各自在**真实的终端**里用你自己的 CLI agent 干活，做完把结果汇报回来。用哪个 CLI 由你定：Claude Code、Codex、Pi、OpenCode，或者任何别的。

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

需要：macOS 上的 Herdr app（带 `hc`，即 herdr-core）、Node.js 20+、至少一个已经登录的 CLI agent（默认用 Claude Code）。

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

卸载不会删 bot 的工作空间（默认 `~/herdr-bots`），里面可能有它们留下的草稿。

## 怎么用

- 点标签栏右边的 **Bots** 打开面板；面板右上角的按钮可以把它开成一个更宽的标签页。命令面板里搜 “Bots” 也能打开各个视图。
- **聊天**：选调度员或某个成员，直接说要什么。Enter 发送，Shift+Enter 换行。bot 忙的时候消息会排队，它做完手头这一步就会看到。
- **看板**：每个请求是一张卡片，按 待办 / 进行中 / 等你处理 / 已完成 排列。可以先建卡片，之后再交给调度员。
- **任务**：等你回答的问题在最上面；点进任何任务能看到交代的内容、它正在做的步骤、子任务和汇报，也可以补充说明、停止或重新打开。
- **团队**：成员介绍、每个小队的开场白、运行设置（用哪个 CLI、终端开在哪、权限模式、同时进行的任务数）和团队记忆。
- 每个任务旁边的终端按钮会打开它背后的真实终端：可以看它在做什么，也可以直接接手打字。

### 看它怎么做的

bot 干活时，聊天底部会列出它最近的几步：运行了什么命令、读写了哪些文件、搜了什么。点 **过程** 展开看这一轮的全部步骤，包括它中途说的话；再点某一步，能看到完整的命令和输出。任务页里也有同样的一块。

做完以后，过程收在那条答复上面（“过程 · 12 步 · 用时 3 分 20 秒”），随时可以点开回看。

![展开的过程](docs/process.png)

步骤是从各家 CLI 自己的会话记录里读出来的，Claude Code、Codex、Pi、OpenCode 都有。按通用方式接的 CLI 没有这样的记录，展开时显示的是它终端屏幕上的内容，做完以后也没有可以回看的过程。

### 预览交付的文件

点 bot 交付的文件，会在 Herdr 里弹出预览：

- Markdown 按排版显示，CSV / TSV 显示成表格，代码带语法高亮；前两种可以切到源码；
- 图片直接看；文件夹可以点进去，再一路返回；
- 网页、PDF、Office 文档显示系统生成的静态快照（PDF 只有第一页，网页不能操作）。

右上角的按钮可以复制路径、在 Finder 里显示、用默认程序打开，或者把预览留成一个标签页。Esc 关闭。

![文件预览](docs/preview.png)

### 处理哪个项目

当前选中的 Herdr 空间的目录就是 bot 要处理的项目。调度员不分项目；其他 bot 每个项目有自己的会话。

![看板](docs/board.png)

### 用哪个 CLI

在 **团队 → 运行设置 → 用哪个 CLI** 里选，可以给整个团队定一个默认的，也可以给某个 bot 单独指定（比如开发用 Claude Code，审查用 Codex）。改动在 bot 下一次启动终端时生效；已经开着的终端继续用原来的 CLI，想马上换就在聊天里开一个新话题。

| CLI | 怎么接的 |
| --- | --- |
| Claude Code | 角色和规则走系统提示参数，hooks 报告进度和结果，终端重启后用 `--resume` 接上原来的对话 |
| Codex | 规则放在第一条消息前面，一轮结束由它的 `notify` 把结果交回来，终端重启后用 `codex resume` 接上 |
| Pi | 规则走系统提示参数，结果由 bot 用 `hb reply` 交回来，终端重启后用同一个会话 id 接上 |
| OpenCode | 规则放在第一条消息前面，结果由 bot 用 `hb reply` 交回来；终端重启后从头开始 |
| 其他任何 CLI | 通用方式，见下面 |

**其他 CLI**：Herdr 认识并且本机装了的 agent（Herdr 的 `programs.json` 里带启动命令的那些）会直接出现在选项里；别的在输入框里写下启动命令回车就行，比如 `gemini` 或 `aider --no-auto-commits`。命令行里也能加：

```sh
hb config global agent --line "gemini"             # 整个团队默认用它
hb config review agent --line "aider --no-auto-commits"   # 只给 Review 用
hb config builder agent codex                      # 专门适配的直接写名字
```

通用方式不依赖这个 CLI 的任何特殊功能：启动命令原样运行，消息像你自己打字一样发进它的终端；第一条消息会让它先运行 `hb brief` 读自己的角色和规则，每一轮结束前用 `hb reply` 把答复交回来。所以它需要能运行 shell 命令。它停下来却没有交答复时，引擎会提醒一次。

「权限」设置里的「自动接受编辑」只对 Claude Code 起作用，「跳过所有确认」对 Claude Code 和 Codex 起作用；其他 CLI 用它们自己的设置。

### 工作空间

所有 bot 的终端都开在同一个固定的目录里（默认 `~/herdr-bots`，`hb workspace` 会打印它），不开在项目目录里。这样 CLI 的「是否信任这个目录」只需要你确认一次，之后不管处理哪个项目都不会再问。

项目不受影响：每个会话的说明里写着项目的绝对路径，bot 用绝对路径读写项目文件，在项目里跑命令时写成 `cd <项目目录> && …`。有些 CLI 对启动目录以外的文件管得更严，所以每个会话另外带一份只管这个会话、只管这个项目目录的许可：

- Claude Code：读这个项目的文件不用问；开了「自动接受编辑」（或你自己的 Claude Code 默认就是这个模式）时，改这个项目的文件也不用问。没有用 `--add-dir`：它每次启动都会再问一遍。
- Codex：启动时用 `--add-dir` 带上项目目录，沙箱模式下也能写。
- OpenCode：放行它对这个项目目录的「访问外部目录」确认。

其他操作照常按你自己的权限设置来。按通用方式接的 CLI 没有这份许可：它如果限制访问启动目录以外的文件，第一次碰项目时可能会问你。

和开在项目目录里相比，有一点不同：CLI 不会自动加载项目里的 `CLAUDE.md` / `AGENTS.md` 和项目级设置（`.claude/` 里的权限、hooks、技能）。bot 的说明里要求它动手前先读项目根目录的 `AGENTS.md` 或 `CLAUDE.md`；如果你依赖项目级设置，可以在 **团队 → 运行设置 → 终端开在哪** 里改回「项目目录」。同一个地方也可以把工作空间换到别的目录。

不属于任何项目的草稿，bot 会放在工作空间里以自己名字命名的子目录下。

### 需要你动手的时候

- bot 问你问题：出现问题卡片，点选项或自己写回答。
- CLI 自己要你确认（比如第一次用工作空间时问是否信任这个目录，或某个命令需要批准）：任务显示 **等你批准**，打开它的终端处理。这类确认只能你自己来。按通用方式接的 CLI 启动时，引擎会先看一眼屏幕，像是在等确认就不往里打字，等你处理完再发。
- 这两种情况都会计入 Bots 按钮上的数字，并弹一次通知。

## 它是怎么工作的

- 每个 bot 会话是 herdr-core 里的一个终端（`hc run`），里面跑的是你选的 CLI，开在工作空间里，带着同一份说明（人设、团队、协作规则、项目的绝对路径）。说明怎么交给它因 CLI 而异：系统提示参数、第一条消息，或者让它运行 `hb brief`。
- bot 之间用命令行工具 `hb` 协作：`hb assign` 给队友开任务、`hb ask` 向你提问、`hb present` 交付文件、`hb note` 记一条记忆。完整列表：`mods/bots/engine/bin/hb help`。
- 一个任务一轮结束时交出来的话就是它的汇报，再由引擎送到发起方：顶层任务直接答复你，子任务回到派它的 bot 那里。Claude Code 和 Codex 的最后一段话会自动交上来（hooks / notify）；其他 CLI 由 bot 运行 `hb reply`。
- 没有常驻进程。引擎（`mods/bots/engine`）是一组短命的 Node 命令，状态在 `~/.config/herdr-app/.bots/`（`state.json`、每个 bot 的聊天记录、每个会话的启动文件）。面板只读快照、发命令。
- 终端没了的会话，下次发消息时会重新启动：Claude Code、Codex、Pi 接着原来的对话恢复；接不上的（别的 CLI，或者中途换了 CLI、换了目录），bot 会被告知先用 `hb tasks` 看任务做到哪一步。

- 过程不另外记录：正在做的那一轮，面板每次刷新时从 CLI 的会话记录里按时间段读（`hb snapshot --trace`）；一轮结束时存一份到 `.bots/trace/`（只有你自己能读，留最近几百份），点开时用 `hb trace` 取。
- 文件预览由 `hb preview` 读好内容再交给面板画；图片和快照缓存在 `~/.config/herdr-app/data/bots/preview/`。

排查问题：`sh ~/.config/herdr-app/mods/bots/engine/bin/hb doctor`，日志在 `~/.config/herdr-app/.bots/engine.log`。

## 开发

```sh
node --import ./test/stubs/register.mjs --test test/   # 引擎和界面的测试（不启动真实终端）
herdr-app check mods/bots                              # 让 Herdr 把 mod 真的画一遍，查写错的界面调用
node scripts/make-demo.mjs                             # 重新生成 check 用的示例数据 mods/bots/demo.js
node scripts/build-layout.mjs [Herdr app 目录]          # 从 main 布局生成 layouts/bots.json
```

- `mods/bots/main.js` 是面板的入口，`chat.js`、`board.js`、`tasks.js`、`team.js` 是四个视图，`process.js` 画过程；同一个 mod 也负责标签栏上的 Bots 按钮（`props.part = "button"`）和文件预览（`props.part = "preview"`，`preview.js`）。
- `mods/bots/engine/lib/teams.mjs` 定义团队和人设，`prompt.mjs` 是每个会话读到的规则，`core.mjs` 是任务、需求、提问的逻辑，`agents.mjs` 是各种 CLI 的接法，`runtime.mjs` 负责启动终端和发消息，`trace.mjs` 从各家的会话记录里读步骤，`preview.mjs` 读要预览的文件。
- 想在不影响日常使用的 Herdr 的情况下试：用另一个 `HERDR_APP_HOME` 和 `HC_SESSION` 启动一个独立的 Herdr app，再 `HERDR_APP_HOME=… ./install.sh`。

## 已知的限制

- 过程依赖各家 CLI 会话记录的格式，它们改了格式就可能读不全；按通用方式接的 CLI 只能看屏幕内容。这个功能之前的旧消息没有过程可看。
- 按通用方式接的 CLI 靠 bot 自己运行 `hb reply` 交答复，不听话的模型会漏；不上报状态的 CLI 停下来以后，引擎要等一段时间没动静才会发现。
- Pi 的接法只核对过命令行参数，没有用真实模型跑过整条链路。
- 布局是从安装时的 main 布局生成的：Herdr 改了 main 布局后要重新运行 `./install.sh`。
- bot 的终端在 herdr-core 里，但不属于任何标签页；从面板里的终端按钮打开，或用 `hc ls` 查看。
