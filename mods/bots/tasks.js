// 任务：每个任务是一个 bot 在自己终端会话里做的一件事。这里列出等你处理的、进行中的和最近完成的。
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Textarea, TextView } from "gpui-base";
import { liveSteps, liveToggle, runSteps } from "./process.js";
import { ICON, alpha, avatar, chip, button, iconButton, stageColor, clock, ago, elapsed, clip, plain, empty, sectionTitle, fileCard } from "./ui.js";

const NEEDS_YOU = ["question", "approval", "stalled", "failed"];
const REPORT_TEXT = { progress: "进展", done: "完成", question: "提问", blocked: "受阻" };

/** 一个等你回答的问题：选项按钮，或者去聊天里自己写。 */
export function askCard(v, a, t) {
  const bot = v.botById(a.bot);
  return v_flex().w_full().p(10).gap(8).rounded(11).border_1().border_color(alpha(t.blocked, "88")).bg(alpha(t.blocked, "1c"))
    .child(h_flex().gap(7).items_center()
      .child(avatar(bot, 20, null, t))
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().child(`${bot?.name ?? a.bot} 在问你`))
      .when(Boolean(a.ticket), (el) => el.child(div().id(`askcard-${a.id}-open`).flex_none().text_size(10.8).text_color(t.dim).cursor_pointer()
        .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => v.openTicket(a.ticket, cx)).tooltip("打开这个任务").child(a.ref ? `${a.ref} · 任务 ${a.ticket}` : `任务 ${a.ticket}`)))
      .child(div().flex_none().text_size(10.5).text_color(t.dim).child(ago(a.at))))
    .child(TextView.markdown(`askcard-${a.id}`, a.text).selectable(true))
    .child(h_flex().flex_wrap().gap(6)
      .children((a.options ?? []).map((o, i) => button(`askcard-${a.id}-o${i}`, o, t, (_e, cx) => v.answer(a.id, o, cx), { small: true })))
      .child(button(`askcard-${a.id}-reply`, "自己写回答", t, (_e, cx) => {
        v.tab = "chat";
        v.answering = a.id;
        v.selectBot(a.root, cx);
        v.composer.focus();
      }, { small: true, primary: true })));
}

function subline(v, tk) {
  const s = tk.session;
  if (tk.stage === "working" && s?.busy) return [s.activity?.text || "正在工作…", s.activity?.since ? elapsed(s.activity.since) : ""].filter(Boolean).join(" · ");
  if (tk.stage === "approval" || tk.stage === "stalled") return tk.reason || tk.stageText;
  if (tk.stage === "working") return tk.children.length ? "在等子任务的汇报" : "等它继续";
  const last = tk.reports.at(-1);
  if (last?.text) return clip(plain(last.text), 70);
  return `${v.botName(tk.requester)} 发起 · ${ago(tk.createdAt)}`;
}

export function ticketRow(v, tk, t, depth = 0) {
  const bot = v.botById(tk.bot);
  const state = tk.endedAt ? null : v.liveState(tk.session);
  return h_flex().id(`ticket-${tk.id}-${depth}`).w_full().min_w(0).pl(8 + depth * 18).pr(6).py(6).gap(8).items_center().rounded(9).cursor_pointer()
    .hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.openTicket(tk.id, cx))
    .child(avatar(bot, 24, state === "idle" ? null : state, t))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(div().w_full().truncate().text_size(12.4).child(tk.title))
      .child(div().w_full().truncate().text_size(11).text_color(NEEDS_YOU.includes(tk.stage) ? t.blocked : t.dim).child(subline(v, tk))))
    .child(chip(tk.stageText, stageColor(tk.stage, t), t))
    .when(Boolean(tk.session?.terminal), (el) => el.child(iconButton(`ticket-term-${tk.id}-${depth}`, ICON("terminal"), "打开这个任务的终端", t, (_e, cx) => { cx.stop_propagation(); v.peek(tk.session.terminal); })));
}

/** 一个任务和它的子任务，缩进成树。 */
export function ticketTree(v, tk, t, depth = 0) {
  const kids = tk.children.map((id) => v.ticketById(id)).filter(Boolean);
  return [ticketRow(v, tk, t, depth), ...kids.flatMap((c) => ticketTree(v, c, t, depth + 1))];
}

export function report(v, r, key, t, bot) {
  return v_flex().w_full().min_w(0).p(10).gap(6).rounded(10).border_1().border_color(t.border).bg(t.raised)
    .child(h_flex().gap(6).items_center()
      .when(Boolean(bot), (el) => el.child(avatar(bot, 18, null, t)).child(div().text_size(11.8).font_medium().child(bot.name)))
      .child(chip(REPORT_TEXT[r.status] ?? r.status, stageColor(r.status === "progress" ? "working" : r.status === "done" ? "done" : "question", t), t))
      .child(div().flex_1())
      .child(div().text_size(10.5).text_color(t.dim).child(clock(r.at))))
    .when(Boolean(r.run), (el) => el.child(runSteps(v, r.run, key, t)))
    .when(Boolean(r.text), (el) => el.child(TextView.markdown(`report-${key}`, r.text).selectable(true)))
    .children((r.files ?? []).map((f, i) => fileCard(`report-${key}-f${i}`, f, t, () => v.openFile(f.path))));
}

export function detailComposer(v, t, hint) {
  return v_flex().flex_none().px(10).pt(6).pb(8).gap(4)
    .child(h_flex().w_full().min_w(0).pl(10).pr(6).py(6).gap(6).items_end().rounded(11).border_1()
      .border_color(v.focusedInput === "detail" ? t.accent : t.input).bg(t.background)
      .child(Textarea.new(v.detailInput).flex_1().min_w(0).text_size(12.8).text_color(t.foreground))
      .child(div().id("detail-send").flex_none().w(26).h(26).rounded_full().flex().items_center().justify_center()
        .bg(v.sending ? t.muted : t.solid).text_color(t.solid_foreground).cursor_pointer().hover((s) => s.opacity(0.85))
        .on_click((_e, cx) => v.sendDetail(cx)).tooltip("发送")
        .child(svg(ICON("send")).size(14))))
    .child(div().text_size(10.5).text_color(t.dim).child(hint));
}

function fact(label, value, t) {
  return h_flex().w_full().min_w(0).gap(8).items_center().text_size(12)
    .child(div().flex_none().w(64).text_color(t.dim).child(label))
    .child(div().flex_1().min_w(0).child(value));
}

function ticketDetail(v, tk, t) {
  const bot = v.botById(tk.bot);
  const need = tk.need ? v.needById(tk.need) : null;
  const parent = tk.parent ? v.ticketById(tk.parent) : null;
  const kids = tk.children.map((id) => v.ticketById(id)).filter(Boolean);
  const asks = v.snap.asks.filter((a) => a.ticket === tk.id);
  const term = tk.session?.terminal;
  const open = !tk.endedAt;
  // 正在做的步骤：快照里给了这个会话的过程才显示。
  const trace = v.snap.traces?.[tk.session?.id];
  const live = trace ? { ...tk.session, trace } : null;
  const link = (id, text, action) => div().id(id).text_color(t.accent).cursor_pointer().truncate().on_click(action).child(text);
  return v_flex().size_full().min_w(0).min_h(0)
    .child(h_flex().flex_none().h(44).px(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(iconButton("ticket-back", ICON("back"), "返回任务列表", t, (_e, cx) => { v.ticket = null; cx.notify(); }))
      .child(div().flex_none().text_size(12).text_color(t.dim).child(`任务 ${tk.id}`))
      .child(chip(tk.stageText, stageColor(tk.stage, t), t))
      .child(div().flex_1())
      .when(Boolean(term), (el) => el
        .child(button("ticket-open-term", "打开终端", t, () => v.peek(term), { small: true, icon: ICON("terminal"), primary: tk.stage === "approval" }))
        .child(iconButton("ticket-pin", ICON("pin"), "把终端固定成一个标签页", t, () => v.keep(term)))))
    .child(v_flex().id("ticket-scroll").flex_1().min_h(0).w_full().overflow_y_scrollbar().px(12).py(10).gap(10)
      .child(div().w_full().text_size(14.5).font_semibold().child(tk.title))
      .child(v_flex().w_full().gap(5)
        .child(fact("执行", h_flex().gap(6).items_center().child(avatar(bot, 18, null, t)).child(bot?.name ?? tk.bot), t))
        .child(fact("发起", parent
          ? link("ticket-parent", `${v.botName(tk.requester)} · 任务 ${parent.id}`, (_e, cx) => v.openTicket(parent.id, cx))
          : v.botName(tk.requester), t))
        .when(Boolean(need), (el) => el.child(fact("需求", link("ticket-need", `${need.ref} ${need.title}`, (_e, cx) => v.openNeed(need.id, cx)), t)))
        .child(fact("时间", `${ago(tk.createdAt)}发起${tk.endedAt ? ` · ${ago(tk.endedAt)}结束` : ""}`, t)))
      .when(tk.stage === "approval" || tk.stage === "stalled" || Boolean(tk.session?.error), (el) => el.child(
        h_flex().w_full().p(10).gap(8).items_center().rounded(10).bg(alpha(t.blocked, "1c")).text_size(12)
          .child(div().flex_1().min_w(0).child(tk.session?.error ? `启动失败：${tk.session.error}` : tk.stage === "approval" ? `终端在等你批准：${tk.reason || "打开终端处理"}` : `卡住了：${tk.reason || "没有进展"}`))
          .when(tk.stage === "stalled", (x) => x.child(button("ticket-retry-banner", "让它继续", t, (_e, cx) => v.ticketDo(tk.id, "retry", cx), { small: true, primary: true })))))
      .children(asks.map((a) => askCard(v, a, t)))
      .when(Boolean(tk.text), (el) => el
        .child(sectionTitle("交代的内容", null, t))
        .child(div().w_full().min_w(0).p(10).rounded(10).bg(t.raised).child(TextView.markdown(`ticket-text-${tk.id}`, tk.text).selectable(true))))
      .when(kids.length > 0, (el) => el
        .child(sectionTitle("子任务", kids.length, t))
        .children(kids.flatMap((c) => ticketTree(v, c, t, 0))))
      .when(Boolean(live), (el) => el
        .child(h_flex().w_full().items_center().child(sectionTitle("正在做", live.trace.total ? `${live.trace.total} 步` : null, t)).child(div().flex_1()).child(liveToggle(v, live, t)))
        .child(liveSteps(v, live, t, 420) ?? div().text_size(11.5).text_color(t.dim).child("刚开始，还没有步骤。")))
      .child(sectionTitle("汇报", tk.reports.length, t))
      .when(tk.reports.length === 0, (el) => el.child(empty(open ? "还没有汇报。它每一轮最后说的话会出现在这里。" : "没有汇报。", t)))
      .children([...tk.reports].reverse().map((r, i) => report(v, r, `${tk.id}-${i}`, t, null)))
      .child(h_flex().w_full().pt(4).gap(6).flex_wrap()
        .when(open, (el) => el
          .child(button("ticket-done", "标为完成", t, (_e, cx) => v.ticketDo(tk.id, "done", cx), { small: true, icon: ICON("check") }))
          .child(button("ticket-stop", "停止", t, (_e, cx) => v.ticketDo(tk.id, "stop", cx), { small: true, icon: ICON("stop"), danger: true })))
        .child(button("ticket-retry", open ? "催一下" : "重新打开", t, (_e, cx) => v.ticketDo(tk.id, "retry", cx), { small: true, icon: ICON("retry") }))))
    .child(detailComposer(v, t, `补充给 ${bot?.name ?? tk.bot}，它会在这个任务里看到 · Enter 发送`));
}

export function tasksTab(v, t) {
  if (v.ticket) {
    const tk = v.ticketById(v.ticket);
    if (tk) return ticketDetail(v, tk, t);
  }
  const all = v.snap.tickets;
  const needsYou = all.filter((x) => NEEDS_YOU.includes(x.stage));
  const active = all.filter((x) => x.stage === "working" || x.stage === "queued");
  const recent = all.filter((x) => x.stage === "done" || x.stage === "stopped").slice(0, 20);
  const asks = v.snap.asks;
  const nothing = !all.length && !asks.length;
  return v_flex().id("tasks-scroll").flex_1().min_h(0).w_full().overflow_y_scrollbar().px(10).pb(12).gap(4)
    .when(nothing, (el) => el.child(empty("还没有任务。在聊天里把事情交给 Atlas，它派出去的每件事会出现在这里，每个任务背后是一个可以打开的真实终端。", t)))
    .when(asks.length > 0, (el) => el.child(sectionTitle("等你回答", asks.length, t)).child(v_flex().w_full().gap(8).children(asks.map((a) => askCard(v, a, t)))))
    .when(needsYou.filter((x) => x.stage !== "question").length > 0, (el) => el
      .child(sectionTitle("需要你处理", needsYou.filter((x) => x.stage !== "question").length, t))
      .children(needsYou.filter((x) => x.stage !== "question").map((x) => ticketRow(v, x, t))))
    .when(active.length > 0, (el) => el.child(sectionTitle("进行中", active.length, t)).children(active.map((x) => ticketRow(v, x, t))))
    .when(recent.length > 0, (el) => el.child(sectionTitle("最近完成", recent.length, t)).children(recent.map((x) => ticketRow(v, x, t))));
}
