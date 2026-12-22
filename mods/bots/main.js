// Bots 面板：和 bot 聊天、看需求看板、处理等你回答的问题、看每个任务背后的真实终端。
// 它只是一个界面：所有状态由 engine/ 里的 hb 命令维护，这里读快照、发命令。
// 同一个 mod 有四种摆法：右侧面板（默认）、标签页（props.full）、标签栏上的按钮（props.part = "button"）、
// 文件预览（props.part = "preview"，弹窗或标签页）。
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, InputState, ScrollHandle } from "gpui-base";
import { exec, appHome, home, checking, spaces, terminals, theme, run, notify, props, window, layout, watchFolder, nextCommand, readTextFile, shared, setShared, knownAgents, pickFolder, openOverlay, closeOverlay } from "herdr";
import { ICON, alpha, chip, iconButton } from "./ui.js";
import { chatTab } from "./chat.js";
import { boardTab } from "./board.js";
import { tasksTab } from "./tasks.js";
import { teamTab } from "./team.js";
import { previewView, openEditor } from "./preview.js";
import { DEMO } from "./demo.js";

const PANEL = "bots-panel";

function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

const TABS = [
  { id: "chat", label: "聊天", icon: "chat" },
  { id: "board", label: "看板", icon: "board" },
  { id: "tasks", label: "任务", icon: "tasks" },
  { id: "team", label: "团队", icon: "team" },
];

export default class Bots extends View {
  init(_props, cx) {
    this.part = props()?.part ?? null;
    this.waiting = 0;
    this.navAt = 0;
    this.navQueue = [];
    this.wake = null;
    if (this.part === "button") { this.initButton(cx); return; }
    if (this.part === "preview") { this.initPreview(cx); return; }
    this.snap = null;
    this.chat = null;
    this.error = null;
    this.tab = "chat";
    this.bot = null;
    this.need = null;
    this.ticket = null;
    this.width = 0;
    this.height = 0;
    this.folded = {};
    // 过程：展开着的会话、展开着的旧消息、展开着的单步，以及读过的旧过程。
    this.openWork = {};
    this.openRuns = {};
    this.openSteps = {};
    this.runs = {};
    this.stepScroll = {};
    this.stepCount = {};
    this.project = "all";
    this.answering = null;
    this.sending = false;
    this.adding = false;
    this.stick = false;
    this.focusedInput = null;
    this.scroll = ScrollHandle.new();

    this.composer = TextareaState.new({ placeholder: "发消息…", rows: 1 });
    this.composer.set_auto_grow(1, 8);
    this.detailInput = TextareaState.new({ placeholder: "补充说明…", rows: 1 });
    this.detailInput.set_auto_grow(1, 6);
    for (const [name, state] of [["composer", this.composer], ["detail", this.detailInput]]) {
      state.on("submit", (e, cx) => this.onSubmit(name, state, e, cx));
      state.on("focus", (_e, cx) => { this.focusedInput = name; cx.notify(); });
      state.on("blur", (_e, cx) => { if (this.focusedInput === name) this.focusedInput = null; cx.notify(); });
    }
    this.cardInput = InputState.new({ placeholder: "卡片标题，回车创建" });
    this.cardInput.on("submit", (_e, cx) => this.createCard(cx));
    this.noteInput = InputState.new({ placeholder: "记一条所有 bot 都会读到的记忆，回车保存" });
    this.noteInput.on("submit", (_e, cx) => this.addNote(cx));
    // Herdr 认识的 agent（programs.json 里带启动命令的）：团队页里可以直接选。
    this.known = shared("bots.known") ?? [];
    this.perBot = false;
    this.agentInput = InputState.new({ placeholder: "别的 CLI：写下启动命令，回车添加（例如 gemini）" });
    this.agentInput.on("submit", (_e, cx) => this.addAgent(cx));

    if (checking()) {
      // 检查时把折叠的部分也展开，让它们一起被画一遍。
      this.perBot = true;
      this.snap = DEMO;
      this.chat = DEMO.chat;
      this.bot = DEMO.chat.bot;
      for (const s of DEMO.chat.sessions) this.openWork[s.id] = true;
      for (const m of DEMO.chat.messages) if (m.run) { this.openRuns[m.id] = true; this.runs[m.run.id] = DEMO.run; }
      this.openSteps = new Proxy({}, { get: () => true });
      this.readyScrolls(DEMO);
      this.sampleEditor = openEditor({ lang: "js", text: "const a = 1;" }, theme());
      return;
    }
    cx.spawn(async (cx) => {
      try {
        const known = (await knownAgents()).map((a) => ({ key: a.key, name: a.name, run: a.run, installed: a.installed }));
        if (JSON.stringify(known) !== JSON.stringify(this.known)) setShared("bots.known", known);
        this.known = known;
        cx.notify();
      } catch {}
    });
    cx.spawn(async (cx) => {
      await this.reload(cx);
      await this.act(cx, ["tick"], { quiet: true });
      for (;;) {
        try { await watchFolder(this.dataDir()); } catch { await cx.sleep(4000); }
        await cx.sleep(120);
        await this.reload(cx);
      }
    });
    // 命令面板和快捷键："bots.chat"、"bots.board"、"bots.tasks"、"bots.team"、"bots.atlas"。
    // 命令只送到正显示着的拷贝：这一份显示着就直接处理，并告诉按钮“有人接了”。
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") continue;
        this.navAt = Date.now() + 1500;
        setShared("bots.handled", Date.now());
        await this.command(command, cx);
      }
    });
    // 面板收着的时候命令到不了这里：按钮把它留在共享值里并打开面板，render() 看到后在这里处理。
    cx.spawn(async (cx) => {
      for (;;) {
        while (this.navQueue.length) await this.command(this.navQueue.shift(), cx);
        await new Promise((resolve) => { this.wake = resolve; });
      }
    });
    cx.timer.every(15000, (cx) => { if (window()?.visible !== false) cx.spawn((cx) => this.act(cx, ["tick"], { quiet: true })); });
    cx.timer.every(3000, (cx) => { if (window()?.visible !== false && this.snap?.counts?.busy) cx.spawn((cx) => this.reload(cx)); });
  }

  /** 文件预览：props.path 是要看的文件。 */
  initPreview(cx) {
    this.path = props()?.path ?? "";
    this.file = null;
    this.failed = null;
    this.source = false;
    this.editor = null;
    this.rows = 100;
    this.trail = [];
    this.copied = false;
    this.width = 0;
    this.height = 0;
    if (!checking()) this.showFile(this.path, cx, { back: true });
  }

  /** 换成看另一个文件（从文件夹里点进去）；back：不记进返回的路径。 */
  showFile(path, cx, { back = false } = {}) {
    if (!back) this.trail.push(this.path);
    this.setFile(null);
    this.path = path;
    this.failed = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await this.hb(["preview", "--", path]);
      if (this.path !== path) return;
      if (r.ok) this.setFile(r.preview);
      else this.failed = r.error;
      cx.notify();
    });
  }

  setFile(file) {
    this.editor?.release();
    this.editor = null;
    this.file = file;
    this.source = false;
    this.rows = 100;
    if (file?.kind === "code") this.editor = openEditor(file, theme());
  }

  showSource(on, cx) {
    this.source = on;
    if (on) this.editor ??= openEditor(this.file, theme());
    cx.notify();
  }

  copyPath(cx) {
    cx.write_to_clipboard(this.file.path);
    this.copied = true;
    cx.notify();
    cx.spawn(async (cx) => { await cx.sleep(1500); this.copied = false; cx.notify(); });
  }

  closePreview() { const id = props()?.overlay; if (id) closeOverlay(id); }
  pinPreview() {
    run("tab.new", { mod: "bots", props: { part: "preview", path: this.file.path }, name: `预览：${this.file.name}` });
    this.closePreview();
  }

  /** 标签栏按钮：一直在布局里，所以由它负责提醒；面板收起时也不会漏。 */
  initButton(cx) {
    if (checking()) { this.waiting = DEMO.counts.waiting; return; }
    cx.spawn(async (cx) => {
      for (;;) {
        const r = await this.hb(["notices"]);
        if (r.ok) {
          this.data = r.data;
          this.tell(r.notices);
          if (r.waiting !== this.waiting) { this.waiting = r.waiting; cx.notify(); }
        }
        // 只有状态文件变了才值得再问一次；bot 每用一次工具都会写活动文件，那些不用管。
        for (;;) {
          let changed = null;
          try { changed = await watchFolder(this.dataDir()); } catch { await cx.sleep(4000); break; }
          if (!Array.isArray(changed) || !changed.length || changed.some((p) => !/\/(act|trace)\//.test(String(p)) && !String(p).endsWith(".log"))) break;
        }
        await cx.sleep(200);
      }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") continue;
        // 给显示着的面板或标签页一点时间先接；没人接（面板收着）就打开面板，把命令留给它。
        const at = Date.now();
        await cx.sleep(200);
        if (Number(shared("bots.handled") ?? 0) >= at - 100) continue;
        setShared("bots.nav", { command, at: Date.now() });
        if (findNode(layout(), PANEL)?.hidden) run("layout.show", { id: PANEL });
      }
    });
  }

  /** 把引擎说该提醒的事发成通知。引擎保证每件事只给一次。 */
  tell(notices) {
    const panel = findNode(layout(), PANEL);
    for (const n of notices ?? []) {
      notify({ title: n.title, body: n.body, level: n.level, ...(panel ? { action: { name: "layout.show", args: { id: PANEL } } } : {}) });
    }
  }

  // ---------- 数据 ----------

  /** 数据目录以引擎说的为准（它认 HB_HOME）；还没问到之前用默认位置。 */
  dataDir() { return this.snap?.data || this.data || `${appHome()}/.bots`; }

  async hb(args) {
    let r;
    try {
      r = await exec("/bin/sh", [`${appHome()}/mods/bots/engine/bin/hb`, ...args], { timeout: 60000 });
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
    const line = r.stdout.trim().split("\n").pop() ?? "";
    try { return JSON.parse(line); } catch { return { ok: false, error: (r.stderr || r.stdout || `hb 退出码 ${r.code}`).trim().slice(0, 300) }; }
  }

  async reload(cx) {
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    try {
      do {
        this.again = false;
        const traced = this.traced();
        const r = await this.hb(["snapshot", "--notices", ...(this.bot ? ["--chat", this.bot] : []), ...(traced.length ? ["--trace", traced.join(",")] : [])]);
        if (r.ok) this.apply(r);
        else this.error = r.error;
      } while (this.again);
    } finally {
      this.loading = false;
    }
    cx.notify();
  }

  /** 要看完整过程的会话：展开着的，和正打开着的那个任务。 */
  traced() {
    const ids = Object.keys(this.openWork).filter((id) => this.openWork[id]);
    const ticket = this.tab === "tasks" && this.ticket ? this.ticketById(this.ticket)?.session?.id : null;
    return [...new Set([...ids, ticket].filter(Boolean))];
  }

  /** 展开的步骤列表各有一个滚动状态：在画之前建好。 */
  readyScrolls(snap) {
    for (const id of Object.keys(snap.traces ?? {})) this.stepScroll[`live-${id}`] ??= ScrollHandle.new();
  }

  apply(snap) {
    this.readyScrolls(snap);
    const before = this.chat?.bot === snap.chat?.bot ? this.chat?.messages?.length ?? 0 : -1;
    this.snap = snap;
    this.error = null;
    if (snap.chat) {
      this.chat = snap.chat;
      if (snap.chat.messages.length !== before) this.stick = true;
    }
    this.tell(snap.notices);
  }

  /** 运行一条 hb 命令，然后刷新。失败时把原因显示在面板顶部。 */
  async act(cx, args, { quiet = false } = {}) {
    const at = args.indexOf("--");
    const r = await this.hb(at < 0 ? [...args, "--json"] : [...args.slice(0, at), "--json", ...args.slice(at)]);
    if (!r.ok && !quiet) this.error = r.error;
    if (!quiet) await this.reload(cx);
    return r;
  }

  async command(command, cx) {
    if (TABS.some((x) => x.id === command)) { this.selectTab(command, cx); return; }
    if (command === "atlas") { this.tab = "chat"; this.selectBot("atlas", cx); this.composer.focus(); return; }
    if (command === "goto") {
      // 跳到指定的位置：读数据目录里的 goto.json（{tab, bot, need, ticket}）。
      let to = {};
      try { to = JSON.parse((await readTextFile(`${this.dataDir()}/goto.json`)) ?? "{}"); } catch {}
      if (to.tab) this.tab = to.tab;
      this.need = to.need ?? null;
      this.ticket = to.ticket ?? null;
      if ("bot" in to) this.selectBot(to.bot, cx);
    }
    cx.notify();
  }

  // ---------- 读快照 ----------

  botById(id) { return this.snap?.bots.find((b) => b.id === id) ?? null; }
  botName(id) { return this.botById(id)?.name ?? id; }
  ticketById(id) { return this.snap?.tickets.find((t) => t.id === id) ?? null; }
  needById(id) { return this.snap?.needs.find((n) => n.id === id) ?? null; }

  /** 终端的实时状态以 Herdr 自己看到的为准，比快照更及时。 */
  liveState(session) {
    if (!session?.terminal) return session?.busy ? "working" : null;
    const term = terminals().find((x) => x.address === session.terminal);
    const status = term?.status;
    if (status === "blocked" || session.blocked) return "blocked";
    if (status === "working" || session.busy) return "working";
    return "idle";
  }

  botState(bot) {
    if (bot.state === "blocked") return "blocked";
    if (bot.state === "working") return "working";
    const home = this.liveState(bot.home);
    return home === "working" || home === "blocked" ? home : bot.home?.terminal ? "idle" : null;
  }

  /** 当前空间的目录：新消息和新卡片归到这个项目。 */
  place() {
    const space = spaces().find((s) => s.active && !s.machine) ?? null;
    return { dir: space?.folder || home(), name: space?.name ?? "" };
  }

  // ---------- 操作 ----------

  selectTab(id, cx) {
    this.tab = id;
    if (id !== "tasks") this.ticket = null;
    if (id !== "board") this.need = null;
    cx.notify();
  }

  selectBot(id, cx) {
    this.bot = id;
    this.answering = null;
    this.stick = true;
    cx.notify();
    cx.spawn(async (cx) => {
      await this.reload(cx);
      const last = this.chat?.messages.at(-1);
      if (id && last && this.botById(id)?.unread) await this.act(cx, ["seen", id, last.id], { quiet: true });
    });
  }

  openTicket(id, cx) { this.tab = "tasks"; this.ticket = id; cx.notify(); cx.spawn((cx) => this.reload(cx)); }
  openNeed(id, cx) { this.tab = "board"; this.need = id; cx.notify(); }

  peek(terminal) { if (terminal) run("terminal.peek", { terminal }); }
  keep(terminal) { if (terminal) run("terminal.keep", { terminal }); }
  /** 交付的文件：在 Herdr 里开一个预览弹窗。 */
  openFile(path) { openOverlay({ mod: "bots", kind: "dialog", width: 0.72, height: 0.84, props: { part: "preview", path } }); }
  openOutside(path) { exec("open", [path]).catch(() => {}); }
  reveal(path) { exec("open", ["-R", path]).catch(() => {}); }

  /** 展开或收起一个正在做的会话的过程。 */
  toggleWork(id, cx) {
    if (this.openWork[id]) delete this.openWork[id];
    else this.openWork[id] = true;
    delete this.stepCount[`live-${id}`];
    cx.notify();
    if (this.openWork[id]) cx.spawn((cx) => this.reload(cx));
  }

  /** 展开或收起一条旧消息的过程；第一次展开时去读。key 是哪条消息（同一轮可能出现在聊天和任务里）。 */
  toggleRun(id, key, cx) {
    this.openRuns[key] = !this.openRuns[key];
    cx.notify();
    if (!this.openRuns[key] || (this.runs[id] && !this.runs[id].error)) return;
    cx.spawn(async (cx) => {
      const r = await this.hb(["trace", id]);
      this.runs[id] = r.ok ? r.trace : { error: r.error };
      cx.notify();
    });
  }

  onSubmit(name, state, e, cx) {
    // 多行输入框里 Enter 会先插入换行：Shift+Enter 保留它，单独的 Enter 当作发送。
    if (e?.shift) {
      const at = state.selected_range().start;
      if (state.value()[at - 1] !== "\n") state.replace("\n");
      return;
    }
    if (name === "composer") this.send(cx);
    else this.sendDetail(cx);
  }

  send(cx) {
    const text = this.composer.value().trim();
    if (!text || this.sending || !this.bot) { if (!text) this.composer.set_value(""); return; }
    const answering = this.answering;
    const { dir, name } = this.place();
    this.sending = true;
    this.answering = null;
    this.composer.set_value("");
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await this.act(cx, answering ? ["answer", answering, "--", text] : ["send", this.bot, "--cwd", dir, "--space", name, "--", text]);
      this.sending = false;
      if (!r.ok) this.composer.set_value(text);
      this.stick = true;
      cx.notify();
    });
  }

  sendDetail(cx) {
    const text = this.detailInput.value().trim();
    if (!text || this.sending) { if (!text) this.detailInput.set_value(""); return; }
    const args = this.tab === "tasks" && this.ticket ? ["say", this.ticket, "--user", "--", text]
      : this.tab === "board" && this.need ? ["need", "say", this.need, "--", text] : null;
    if (!args) return;
    this.sending = true;
    this.detailInput.set_value("");
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await this.act(cx, args);
      this.sending = false;
      if (!r.ok) this.detailInput.set_value(text);
      cx.notify();
    });
  }

  answer(ask, text, cx) { cx.spawn((cx) => this.act(cx, ["answer", ask, "--", text])); }
  ticketDo(id, action, cx) { cx.spawn((cx) => this.act(cx, ["ticket", id, action])); }
  needDo(id, action, cx) {
    cx.spawn(async (cx) => {
      await this.act(cx, ["need", action, id]);
      if (action === "archive" || action === "drop") { this.need = null; cx.notify(); }
    });
  }
  newTopic(cx) { cx.spawn((cx) => this.act(cx, ["topic", this.bot, "--cwd", this.place().dir])); }

  createCard(cx) {
    const title = this.cardInput.value().trim();
    if (!title) return;
    const { dir, name } = this.place();
    this.cardInput.set_value("");
    this.adding = false;
    cx.spawn((cx) => this.act(cx, ["need", "new", "--cwd", dir, "--space", name, "--title", title]));
  }

  addNote(cx) {
    const text = this.noteInput.value().trim();
    if (!text) return;
    this.noteInput.set_value("");
    cx.spawn((cx) => this.act(cx, ["note", "--scope", "team", "--", text]));
  }

  /** 自己写一行启动命令，加进可选的 CLI 并设为默认。 */
  addAgent(cx) {
    const line = this.agentInput.value().trim();
    if (!line) return;
    this.agentInput.set_value("");
    cx.spawn(async (cx) => {
      const r = await this.act(cx, ["config", "global", "agent", "--line", line]);
      if (!r.ok) this.agentInput.set_value(line);
      cx.notify();
    });
  }

  /** 换一个目录当工作空间。 */
  pickWorkspace(cx) {
    cx.spawn(async (cx) => {
      let dir = null;
      try { dir = await pickFolder({ prompt: "用作工作空间" }); } catch {}
      if (dir) await this.act(cx, ["config", "global", "workspace", dir]);
    });
  }

  /** 用小队的开场白和调度员开始。 */
  kickoff(team, cx) {
    const { dir, name } = this.place();
    this.tab = "chat";
    this.selectBot("atlas", cx);
    cx.spawn((cx) => this.act(cx, ["send", "atlas", "--cwd", dir, "--space", name, "--", team.kickoff]));
  }

  // ---------- 界面 ----------

  header(t) {
    const full = props()?.full === true;
    const labels = this.width >= 390;
    const waiting = this.snap?.counts.waiting ?? 0;
    const place = this.place();
    const tab = (x) => {
      const on = this.tab === x.id;
      return h_flex().id(`bots-tab-${x.id}`).flex_none().h(28).px(labels ? 9 : 7).gap(5).items_center().rounded(7)
        .text_size(12).text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected).font_medium())
        .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.selectTab(x.id, cx))
        .when(!labels, (el) => el.tooltip(x.label))
        .child(svg(ICON(x.icon)).size(14))
        .when(labels, (el) => el.child(x.label))
        .when(x.id === "tasks" && waiting > 0, (el) => el.child(chip(waiting, t.blocked, t, { solid: true })));
    };
    return h_flex().flex_none().h(40).px(8).gap(4).items_center()
      .child(h_flex().flex_none().gap(6).pl(4).pr(6).items_center().font_semibold().text_size(13)
        .child(svg(ICON("bots")).size(15).text_color(t.accent)).child("Bots"))
      .children(TABS.map(tab))
      .child(div().flex_1().min_w(0))
      .when(this.width >= 560 && Boolean(place.name), (el) => el.child(div().flex_none().max_w(160).truncate().px(6).text_size(11.5).text_color(t.dim).tooltip(place.dir).child(place.name)))
      .when(!full, (el) => el.child(iconButton("bots-expand", ICON("expand"), "在标签页里打开（更宽）", t, () => run("tab.new", { mod: "bots", props: { full: true }, name: "Bots" }))));
  }

  button(t) {
    const panel = findNode(layout(), PANEL);
    const on = Boolean(panel) && !panel.hidden;
    return h_flex().size_full().items_end().justify_end().pr(12)
      .child(h_flex().h(35).flex_none().items_center()
        .child(h_flex().id("panel-bots").h(28).px(9).gap(6).flex_none().items_center().rounded(7)
          .text_size(12.5).when(on, (el) => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
          .hover((s) => s.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(() => run("layout.toggle", { id: PANEL }))
          .child(svg(ICON("bots")).size(14))
          .child("Bots")
          .when(this.waiting > 0, (el) => el.child(chip(this.waiting, t.blocked, t, { solid: true })))));
  }

  preview(t) {
    const overlay = props()?.overlay ?? null;
    return v_flex().id("bots-preview").size_full().min_w(0).min_h(0).text_color(t.foreground).text_size(12.5).when(!overlay, (el) => el.bg(t.background))
      .on_size_change(({ width, height }, cx) => {
        if (Math.abs(width - this.width) < 1 && Math.abs(height - this.height) < 1) return;
        this.width = width;
        this.height = height;
        cx.notify();
      })
      .child(previewView(this, t, { overlay }));
  }

  /** 检查 mod 时把每种预览都画一遍。 */
  previewSamples(t) {
    const base = { path: "/tmp/a.md", name: "a.md", dir: "/tmp", size: 2048, mtime: Date.now(), lang: "md", text: "# 标题\n\n正文" };
    const files = [
      { ...base, kind: "markdown" }, { ...base, kind: "code", lang: "js" }, { ...base, kind: "missing" }, { ...base, kind: "none", reason: "没法预览" },
      { ...base, kind: "table", table: { head: ["名字", "数量"], rows: [["a", "1"], ["b", ""]], widths: [120, 80], total: 2 } },
      { ...base, kind: "image", text: undefined, note: "说明", image: { src: "mods/bots/icons/file.svg", width: 24, height: 24 } },
      { ...base, kind: "folder", text: undefined, total: 2, entries: [{ name: "b", path: "/tmp/b", dir: true, size: null }, { name: "c.txt", path: "/tmp/c.txt", dir: false, size: 12 }] },
    ];
    return [null, ...files].map((file) => div().h(300).child(previewView({ ...this, file, path: "/tmp/a.md", failed: null, source: false, editor: this.sampleEditor, rows: 1, trail: ["/tmp"], copied: false, width: 800, height: 300 }, t, { overlay: "o1" })));
  }

  render() {
    const t = theme();
    if (this.part === "button") return this.button(t);
    if (this.part === "preview") return this.preview(t);
    const nav = shared("bots.nav");
    if (nav?.command && nav.at > this.navAt && Date.now() - nav.at < 8000) {
      this.navAt = nav.at;
      this.navQueue.push(nav.command);
      this.wake?.();
    }
    const full = props()?.full === true;
    const body = !this.snap
      ? v_flex().flex_1().items_center().justify_center().gap(8).text_color(t.dim)
        .child(svg(ICON("spinner")).size(16).spin(900)).child(this.error ? "" : "正在读取…")
      : checking()
        // 检查 mod 时把四个视图和详情都画一遍，让写错的调用现形。
        ? v_flex().flex_1().min_h(0).children([
          chatTab(this, t), boardTab(this, t), tasksTab(this, t), teamTab(this, t),
          (this.need = DEMO.needs[0].id, boardTab(this, t)), (this.ticket = DEMO.tickets[0].id, tasksTab(this, t)),
          div().h(46).child(this.button(t)),
          ...this.previewSamples(t),
        ])
        : this.tab === "board" ? boardTab(this, t) : this.tab === "tasks" ? tasksTab(this, t) : this.tab === "team" ? teamTab(this, t) : chatTab(this, t);
    return v_flex().id("bots-root").size_full().min_w(0).min_h(0).text_color(t.foreground).text_size(12.5)
      .when(full, (el) => el.bg(t.background))
      .on_size_change(({ width, height }, cx) => {
        if (Math.abs(width - this.width) < 1 && Math.abs(height - this.height) < 1) return;
        const wasWide = this.width >= 720;
        this.width = width;
        this.height = height;
        if (!wasWide && width >= 720 && !this.bot && this.snap) this.selectBot("atlas", cx);
        cx.notify();
      })
      .child(this.header(t))
      .when(Boolean(this.error), (el) => el.child(h_flex().flex_none().mx(10).mb(6).px(10).py(7).gap(8).items_center().rounded(8)
        .bg(alpha(t.ansi1, "22")).text_color(t.foreground).text_size(11.8)
        .child(div().flex_1().min_w(0).child(String(this.error)))
        .child(iconButton("bots-error-close", ICON("close"), "关闭", t, (_e, cx) => { this.error = null; cx.notify(); }))))
      .child(body);
  }
}
