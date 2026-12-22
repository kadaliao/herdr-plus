// 聊天：左边是按小队分组的 bot 列表，右边是和一个 bot 的对话（窄面板里两者轮流显示）。
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Textarea, TextView } from "gpui-base";
import { ICON, alpha, avatar, chip, button, iconButton, stageColor, clock, elapsed, clip, plain as strip, empty, fileCard } from "./ui.js";
import { liveSteps, liveToggle, runSteps } from "./process.js";

const STATE_TEXT = { working: "工作中", blocked: "等你处理", idle: "空闲" };

function activityLine(bot, state) {
  if (state === "working") {
    const a = bot.activity;
    return [a?.text || "正在工作…", a?.since ? elapsed(a.since) : ""].filter(Boolean).join(" · ");
  }
  if (state === "blocked") return "等你批准，打开终端处理";
  if (bot.openTickets) return `${bot.openTickets} 个任务进行中`;
  return bot.last?.text || bot.bio;
}

function rail(v, t) {
  const snap = v.snap;
  const byId = new Map(snap.bots.map((b) => [b.id, b]));
  const row = (b) => {
    const on = v.bot === b.id;
    const state = v.botState(b);
    return h_flex().id(`bot-${b.id}`).w_full().min_w(0).px(8).py(7).gap(9).items_center().rounded(9).cursor_pointer()
      .when(on, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => v.selectBot(b.id, cx))
      .child(avatar(b, 30, state, t))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().min_w(0).gap(5).items_center()
          .child(div().min_w(0).truncate().text_size(12.8).font_medium().child(b.name))
          .when(b.role === "primary", (el) => el.child(chip("调度员", t.accent, t)))
          .when(b.lead, (el) => el.child(chip("负责人", t.accent, t))))
        .child(div().w_full().truncate().text_size(11.2).text_color(state === "blocked" ? t.blocked : state === "working" ? t.working : t.dim).child(activityLine(b, state))))
      .when(b.asks > 0, (el) => el.child(chip(`${b.asks} 个问题`, t.blocked, t, { solid: true })))
      .when(b.unread > 0 && !on && !b.asks, (el) => el.child(div().flex_none().min_w(18).h(18).px(5).rounded_full().bg(t.accent).text_color("#ffffff").text_size(10.5).font_semibold().flex().items_center().justify_center().child(String(b.unread))));
  };
  const group = (team) => {
    const members = team.members.map((id) => byId.get(id)).filter(Boolean);
    const folded = Boolean(v.folded[team.id]);
    const busy = members.filter((b) => v.botState(b) === "working").length;
    const asks = members.reduce((n, b) => n + b.asks, 0);
    return v_flex().w_full().gap(1)
      .child(h_flex().id(`team-${team.id}`).h(28).px(8).gap(7).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { v.folded[team.id] = !folded; cx.notify(); })
        .child(svg(ICON(folded ? "right" : "down")).size(11).text_color(t.dim))
        .child(div().w(8).h(8).rounded_full().bg(team.color))
        .child(div().text_size(11.8).font_medium().text_color(t.muted).child(team.name))
        .child(div().text_size(11).text_color(t.dim).child(String(members.length)))
        .child(div().flex_1())
        .when(busy > 0, (el) => el.child(div().text_size(11).text_color(t.working).child(`${busy} 个在忙`)))
        .when(folded && asks > 0, (el) => el.child(chip(`${asks} 个问题`, t.blocked, t, { solid: true }))))
      .when(!folded, (el) => el.children(members.map(row)));
  };
  return v_flex().id("bots-rail").size_full().min_h(0).overflow_y_scrollbar().p(8).gap(6)
    .child(v_flex().w_full().gap(1)
      .child(div().h(24).px(8).flex().items_center().text_size(11.5).text_color(t.dim).child("调度员"))
      .children(snap.bots.filter((b) => b.role === "primary").map(row)))
    .children(snap.teams.map(group));
}

/** 多行纯文本：一行一个元素，保证换行按原样显示。 */
function plain(text) {
  return v_flex().min_w(0).children(String(text ?? "").split("\n").map((line) => div().min_w(0).child(line || " ")));
}

function files(v, m, t) {
  return (m.files ?? []).map((f, i) => fileCard(`file-${m.id}-${i}`, f, t, () => v.openFile(f.path)));
}

function message(v, m, t, width) {
  const bubbleMax = Math.max(180, Math.round(width * 0.84));
  const who = (id) => v.botById(id);
  if (m.kind === "topic") {
    const project = v.snap.projects.find((p) => p.id === m.project);
    return h_flex().w_full().py(4).gap(8).items_center()
      .child(div().flex_1().h(1).bg(t.border))
      .child(div().flex_none().text_size(10.8).text_color(t.dim).child(["新话题", project?.name, clock(m.at)].filter(Boolean).join(" · ")))
      .child(div().flex_1().h(1).bg(t.border));
  }
  if (m.kind === "user") {
    const target = m.to ? who(m.to) : null;
    return v_flex().w_full().items_end().gap(3)
      .child(v_flex().max_w(bubbleMax).px(11).py(8).rounded(12).bg(alpha(t.accent, "33")).child(plain(m.text)))
      .child(h_flex().gap(6).items_center().text_size(10.5).text_color(t.dim)
        .when(Boolean(target), (el) => el.child(`发给 ${target?.name}`))
        .when(m.via === "terminal", (el) => el.child("在终端里输入"))
        .when(Boolean(m.pending), (el) => el.child(div().text_color(t.blocked).tooltip("已送达，bot 做完手头这一步就会看到。").child("排队中")))
        .child(clock(m.at)));
  }
  if (m.kind === "delegate" || m.kind === "followup" || (m.kind === "report" && m.quiet)) {
    const from = who(m.from);
    const to = who(m.to);
    const label = m.kind === "delegate" ? m.title : m.kind === "followup" ? `补充：${clip(strip(m.text), 60)}` : `汇报：${clip(strip(m.text), 60)}`;
    return h_flex().id(`line-${m.id}`).w_full().min_w(0).px(8).py(5).gap(6).items_center().rounded(8).text_size(11.5).text_color(t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.openTicket(m.ticket, cx)).tooltip("打开这个任务")
      .child(div().flex_none().font_medium().child(`${from?.name ?? m.from} → ${to?.name ?? m.to}`))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(label))
      .when(Boolean(m.stageText) && m.kind === "delegate", (el) => el.child(chip(m.stageText, stageColor(m.stage, t), t)));
  }
  if (m.kind === "ask") {
    const bot = who(m.from);
    const open = v.snap.asks.some((a) => a.id === m.ask);
    return v_flex().w_full().p(10).gap(8).rounded(11).border_1().border_color(alpha(t.blocked, open ? "88" : "33")).bg(alpha(t.blocked, open ? "1c" : "0d"))
      .child(h_flex().gap(7).items_center()
        .child(avatar(bot, 20, null, t))
        .child(div().text_size(12).font_medium().child(`${bot?.name ?? m.from} 在问你`))
        .child(div().flex_1())
        .child(div().text_size(10.5).text_color(t.dim).child(clock(m.at))))
      .child(TextView.markdown(`ask-${m.id}`, m.text).selectable(true))
      .when(open, (el) => el.child(h_flex().flex_wrap().gap(6)
        .children((m.options ?? []).map((o, i) => button(`ask-${m.id}-o${i}`, o, t, (_e, cx) => v.answer(m.ask, o, cx), { small: true })))
        .child(button(`ask-${m.id}-reply`, v.answering === m.ask ? "在下面输入回答…" : "自己写回答", t, (_e, cx) => { v.answering = m.ask; v.composer.focus(); cx.notify(); }, { small: true, primary: v.answering !== m.ask }))))
      .when(!open, (el) => el.child(div().text_size(11).text_color(t.dim).child("已回答")));
  }
  // reply / report：bot 说的话。
  const bot = who(m.from);
  return h_flex().w_full().min_w(0).gap(8).items_start()
    .child(avatar(bot, 26, null, t))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(h_flex().gap(6).items_center()
        .child(div().text_size(12).font_medium().child(bot?.name ?? m.from))
        .when(m.kind === "report" && Boolean(m.ticket), (el) => el.child(h_flex().id(`rep-${m.id}`).cursor_pointer().on_click((_e, cx) => v.openTicket(m.ticket, cx)).tooltip("打开这个任务")
          .child(chip(m.stageText ?? "任务结果", stageColor(m.stage ?? "done", t), t))))
        .child(div().text_size(10.5).text_color(t.dim).child(clock(m.at))))
      .when(Boolean(m.run), (el) => el.child(runSteps(v, m.run, m.id, t)))
      .when(Boolean(m.text), (el) => el.child(div().w_full().min_w(0).child(TextView.markdown(`md-${m.id}`, m.text).selectable(true))))
      .children(files(v, m, t)));
}

/** 聊天底部：正在做的会话各占一块，状态一行，下面是最近几步；点「过程」展开看全部。 */
function workingRows(v, t) {
  const sessions = v.chat?.sessions ?? [];
  // 展开的列表最多占掉一半高度，几个 bot 同时在忙时平分。
  const room = Math.max(150, Math.round((v.height || 700) * 0.5) / Math.max(1, sessions.filter((s) => v.openWork[s.id]).length));
  const rows = sessions.map((s) => {
    const bot = v.botById(s.bot);
    const state = v.liveState(s);
    const blocked = state === "blocked";
    const a = s.activity;
    const steps = s.trace?.total || a?.steps;
    // 下面列着步骤的时候，这一行不再重复正在做的那一步。
    const text = blocked
      ? `${bot?.name} 等你批准${s.blocked ? `：${s.blocked}` : ""}`
      : [s.trace?.steps.length ? bot?.name : `${bot?.name} ${a?.text || "正在工作…"}`, steps ? `第 ${steps} 步` : "", a?.since ? `已用 ${elapsed(a.since)}` : ""].filter(Boolean).join(" · ");
    const line = h_flex().w_full().min_w(0).h(28).gap(7).items_center().text_size(11.5).text_color(blocked ? t.blocked : t.muted)
      .child(blocked ? div().flex_none().w(8).h(8).rounded_full().bg(t.blocked) : svg(ICON("spinner")).size(12).flex_none().text_color(t.working).spin(900))
      .child(div().flex_1().min_w(0).truncate().child(text))
      .child(liveToggle(v, s, t))
      .when(Boolean(s.terminal), (el) => el.child(button(`work-${s.id}`, blocked ? "打开终端" : "终端", t, () => v.peek(s.terminal), { small: true, icon: ICON("terminal"), primary: blocked })));
    const list = liveSteps(v, s, t, room);
    return v_flex().w_full().min_w(0).child(line).when(Boolean(list), (el) => el.child(list));
  });
  return rows.length ? v_flex().flex_none().w_full().min_w(0).px(12).pt(5).pb(2).gap(4).border_t(1).border_color(t.border).children(rows) : null;
}

function conversation(v, t, width, narrow) {
  const bot = v.botById(v.bot);
  if (!bot) return empty("选一个 bot 开始聊天。", t);
  const state = v.botState(bot);
  const messages = v.chat?.bot === bot.id ? v.chat.messages : [];
  const items = messages.map((m) => message(v, m, t, width - 24));
  if (!items.length) {
    items.push(v_flex().w_full().py(26).px(8).gap(10).items_center()
      .child(avatar(bot, 44, null, t))
      .child(div().text_size(14).font_semibold().child(bot.name))
      .child(div().max_w(340).text_center().text_size(12).text_color(t.dim).child(bot.role === "primary"
        ? "告诉 Atlas 你要什么。它会把活交给合适的小队，做的过程在看板和任务里都能看到。"
        : bot.bio)));
  }
  if (v.stick) { v.scroll.scroll_to_item(items.length - 1); v.stick = false; }
  const answering = v.answering ? v.snap.asks.find((a) => a.id === v.answering) : null;
  const place = v.place();
  const work = workingRows(v, t);
  const home = bot.home;
  return v_flex().size_full().min_w(0).min_h(0)
    .child(h_flex().flex_none().h(44).px(10).gap(8).items_center().border_b(1).border_color(t.border)
      .when(narrow, (el) => el.child(iconButton("chat-back", ICON("back"), "返回 bot 列表", t, (_e, cx) => v.selectBot(null, cx))))
      .child(avatar(bot, 26, state, t))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13).font_semibold().child(bot.name))
        .child(div().truncate().text_size(11).text_color(t.dim).child(`@${bot.handle} · ${STATE_TEXT[state] ?? "还没开始"}`)))
      .child(iconButton("chat-topic", ICON("topic"), "新话题：下一条消息开一个新的会话", t, (_e, cx) => v.newTopic(cx)))
      .when(Boolean(home?.terminal), (el) => el
        .child(iconButton("chat-term", ICON("terminal"), "打开这个 bot 的终端", t, () => v.peek(home.terminal)))
        .child(iconButton("chat-pin", ICON("pin"), "把终端固定成一个标签页", t, () => v.keep(home.terminal)))))
    .child(v_flex().id("bots-chat-scroll").flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(v.scroll).px(12).py(10).gap(10).children(items))
    .when(Boolean(work), (el) => el.child(work))
    .when(Boolean(home?.error), (el) => el.child(div().id("chat-error").flex_none().mx(12).mt(4).px(9).py(6).rounded(8)
      .bg(alpha(t.blocked, "14")).text_size(11.5).text_color(t.blocked).child(`没能启动：${home.error}`)))
    .child(v_flex().flex_none().px(10).pt(6).pb(8).gap(4)
      .when(Boolean(answering), (el) => el.child(h_flex().gap(6).items_center().text_size(11.5).text_color(t.blocked)
        .child(div().flex_1().min_w(0).truncate().child(`回答 ${v.botName(answering.bot)}：${clip(answering.text, 40)}`))
        .child(button("answer-cancel", "取消", t, (_e, cx) => { v.answering = null; cx.notify(); }, { small: true }))))
      .child(h_flex().w_full().min_w(0).pl(10).pr(6).py(6).gap(6).items_end().rounded(11).border_1()
        .border_color(v.focusedInput === "composer" ? t.accent : t.input).bg(t.background)
        .child(Textarea.new(v.composer).flex_1().min_w(0).text_size(12.8).text_color(t.foreground))
        .child(div().id("chat-send").flex_none().w(26).h(26).rounded_full().flex().items_center().justify_center()
          .bg(v.sending ? t.muted : t.solid).text_color(t.solid_foreground).cursor_pointer().hover((s) => s.opacity(0.85))
          .on_click((_e, cx) => v.send(cx)).tooltip("发送")
          .child(v.sending ? svg(ICON("spinner")).size(13).spin(900) : svg(ICON("send")).size(14))))
      .child(h_flex().gap(6).text_size(10.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(`给 @${bot.handle} · Enter 发送，Shift+Enter 换行`))
        .when(Boolean(place.name), (el) => el.child(div().flex_none().max_w(150).truncate().tooltip(place.dir).child(`项目 ${place.name}`)))));
}

export function chatTab(v, t) {
  if (v.width >= 720) {
    return h_flex().flex_1().min_h(0).min_w(0)
      .child(div().flex_none().w(264).h_full().border_r(1).border_color(t.border).child(rail(v, t)))
      .child(div().flex_1().min_w(0).h_full().child(conversation(v, t, v.width - 264, false)));
  }
  return div().flex_1().min_h(0).min_w(0).child(v.bot ? conversation(v, t, v.width || 360, true) : rail(v, t));
}
