// 看板：你的每个请求是一张卡片，按「待办 / 进行中 / 等你处理 / 已完成」分列。
import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { ICON, alpha, avatar, chip, button, iconButton, stageColor, ago, empty, sectionTitle } from "./ui.js";
import { askCard, ticketTree, report, detailComposer } from "./tasks.js";

const COLUMNS = [
  { id: "todo", name: "待办" },
  { id: "working", name: "进行中" },
  { id: "waiting", name: "等你处理" },
  { id: "done", name: "已完成" },
];

function card(v, n, t) {
  const bots = n.bots.map((id) => v.botById(id)).filter(Boolean).slice(0, 4);
  return v_flex().id(`need-${n.id}`).w_full().min_w(0).p(9).gap(6).rounded(10).border_1().border_color(n.column === "waiting" ? alpha(t.blocked, "88") : t.border).bg(t.raised)
    .cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.openNeed(n.id, cx))
    .child(h_flex().gap(6).items_center()
      .child(div().flex_none().text_size(10.8).text_color(t.dim).font_medium().child(n.ref))
      .when(n.status === "failed", (el) => el.child(chip("没做成", t.ansi1, t)))
      .child(div().flex_1())
      .child(div().flex_none().text_size(10.5).text_color(t.dim).child(ago(n.updatedAt))))
    .child(div().w_full().min_w(0).text_size(12.6).child(n.title))
    .when(bots.length > 0 || n.progress.total > 0, (el) => el.child(h_flex().gap(4).items_center()
      .children(bots.map((b) => avatar(b, 18, null, t)))
      .child(div().flex_1())
      .when(n.waiting.length > 0, (x) => x.child(chip(`${n.waiting.length} 个问题`, t.blocked, t, { solid: true })))
      .when(n.progress.total > 0, (x) => x.child(chip(`完成 ${n.progress.done}/${n.progress.total}`, n.progress.done === n.progress.total ? stageColor("done", t) : t.muted, t)))));
}

function needDetail(v, n, t) {
  const tops = n.tickets.map((id) => v.ticketById(id)).filter(Boolean);
  const asks = v.snap.asks.filter((a) => n.waiting.includes(a.id));
  const open = n.status === "working" || n.status === "waiting";
  return v_flex().size_full().min_w(0).min_h(0)
    .child(h_flex().flex_none().h(44).px(10).gap(8).items_center().border_b(1).border_color(t.border)
      .child(iconButton("need-back", ICON("back"), "返回看板", t, (_e, cx) => { v.need = null; cx.notify(); }))
      .child(div().flex_none().text_size(12).text_color(t.dim).font_medium().child(n.ref))
      .child(chip(n.statusText, stageColor(n.status === "todo" ? "queued" : n.status, t), t))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(n.projectName)))
    .child(v_flex().id("need-scroll").flex_1().min_h(0).w_full().overflow_y_scrollbar().px(12).py(10).gap(10)
      .child(div().w_full().text_size(14.5).font_semibold().child(n.title))
      .when(Boolean(n.description), (el) => el.child(div().w_full().text_color(t.muted).child(n.description)))
      .child(h_flex().w_full().gap(6).flex_wrap()
        .when(n.status === "todo", (el) => el.child(button("need-start", "开始：交给 Atlas", t, (_e, cx) => v.needDo(n.id, "start", cx), { small: true, primary: true })))
        .when(n.status !== "done", (el) => el.child(button("need-done", "标记完成", t, (_e, cx) => v.needDo(n.id, "done", cx), { small: true, icon: ICON("check") })))
        .when(open || n.status === "todo", (el) => el.child(button("need-drop", "不用做了", t, (_e, cx) => v.needDo(n.id, "drop", cx), { small: true, danger: true })))
        .when(!open, (el) => el.child(button("need-archive", n.archived ? "恢复" : "归档", t, (_e, cx) => v.needDo(n.id, n.archived ? "restore" : "archive", cx), { small: true }))))
      .children(asks.map((a) => askCard(v, a, t)))
      .when(n.asks.length > 0, (el) => el
        .child(sectionTitle("你的原话", null, t))
        .children(n.asks.map((a, i) => h_flex().w_full().min_w(0).gap(8)
          .child(div().flex_none().w(3).rounded(2).bg(t.border))
          .child(div().id(`need-ask-${i}`).flex_1().min_w(0).py(2).text_color(t.muted).child(a.text)))))
      .when(n.results.length > 0, (el) => el
        .child(sectionTitle("交付的结果", null, t))
        .children(n.results.map((r, i) => report(v, r, `need-${n.id}-${i}`, t, v.botById(r.bot)))))
      .child(sectionTitle("背后的任务", n.progress.total, t))
      .when(tops.length === 0, (el) => el.child(empty(n.status === "todo" ? "还没开始。点「开始」交给 Atlas，或者在聊天里提到它。" : "没有任务。", t)))
      .children(tops.flatMap((tk) => ticketTree(v, tk, t, 0))))
    .child(detailComposer(v, t, "补充这个需求：会发给正在做它的 bot，没有的话交给 Atlas · Enter 发送"));
}

export function boardTab(v, t) {
  if (v.need) {
    const n = v.needById(v.need);
    if (n) return needDetail(v, n, t);
  }
  const all = v.snap.needs.filter((n) => !n.archived && (v.project === "all" || n.project === v.project));
  const projects = v.snap.projects.filter((p) => v.snap.needs.some((n) => n.project === p.id && !n.archived));
  const stopped = all.filter((n) => n.column === "stopped");
  const wide = v.width >= 860;
  const filter = (id, label) => {
    const on = v.project === id;
    return div().id(`board-p-${id}`).flex_none().h(24).px(8).flex().items_center().rounded(6).text_size(11.5)
      .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected)).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { v.project = id; cx.notify(); }).child(label);
  };
  const column = (c) => {
    const items = all.filter((n) => n.column === c.id);
    const head = h_flex().flex_none().h(28).px(2).gap(6).items_center()
      .child(div().w(7).h(7).rounded_full().bg(stageColor(c.id === "todo" ? "queued" : c.id, t)))
      .child(div().text_size(11.8).font_medium().text_color(t.muted).child(c.name))
      .child(div().text_size(11).text_color(t.dim).child(String(items.length)));
    if (wide) {
      return v_flex().flex_1().min_w(0).h_full().min_h(0).px(4)
        .child(head)
        .child(v_flex().id(`board-col-${c.id}`).flex_1().min_h(0).overflow_y_scrollbar().gap(7).pb(10)
          .when(items.length === 0, (el) => el.child(div().py(14).text_center().text_size(11).text_color(t.dim).child("空")))
          .children(items.map((n) => card(v, n, t))));
    }
    return v_flex().w_full().gap(6).child(head)
      .when(items.length === 0, (el) => el.child(div().px(4).pb(4).text_size(11).text_color(t.dim).child("空")))
      .children(items.map((n) => card(v, n, t)));
  };
  const toolbar = h_flex().flex_none().w_full().min_w(0).h(34).px(10).gap(4).items_center()
    .child(filter("all", "全部"))
    .children(projects.map((p) => filter(p.id, p.key)))
    .child(div().flex_1())
    .child(button("board-new", "新建卡片", t, (_e, cx) => { v.adding = !v.adding; if (v.adding) v.cardInput.focus(); cx.notify(); }, { small: true, icon: ICON("plus") }));
  const adding = v.adding
    ? h_flex().flex_none().mx(10).mb(6).gap(6).items_center()
      .child(Input.new(v.cardInput).flex_1().min_w(0).h(30).px(9).rounded(8).border_1().border_color(t.accent).bg(t.background).text_size(12.5).text_color(t.foreground))
      .child(div().flex_none().text_size(10.8).text_color(t.dim).child(`放进 ${v.place().name || "当前目录"}`))
    : null;
  const gone = stopped.length
    ? v_flex().w_full().gap(6).child(sectionTitle("已取消", stopped.length, t)).children(stopped.map((n) => card(v, n, t)))
    : null;
  const nothing = all.length === 0 && !v.adding;
  return v_flex().flex_1().min_h(0).min_w(0)
    .child(toolbar)
    .when(Boolean(adding), (el) => el.child(adding))
    .when(nothing, (el) => el.child(empty("看板是空的。你在聊天里交给 Atlas 的每个请求会变成一张卡片；也可以先建卡片放在待办里，想好了再开始。", t)))
    .when(!nothing && wide, (el) => el.child(h_flex().flex_1().min_h(0).w_full().px(6).children(COLUMNS.map(column))))
    .when(!nothing && !wide, (el) => el.child(v_flex().id("board-scroll").flex_1().min_h(0).w_full().overflow_y_scrollbar().px(10).pb(12).gap(10)
      .children(COLUMNS.map(column)).when(Boolean(gone), (x) => x.child(gone))));
}
