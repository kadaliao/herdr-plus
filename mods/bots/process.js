// 过程：bot 这一轮做了哪些步骤。正在做的显示在聊天底部和任务页里，做完的收在它那条消息上面。
// 步骤由引擎从各家 CLI 自己的会话记录里读出来（engine/lib/trace.mjs），这里只管画。
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { settings } from "herdr";
import { ICON, alpha, button, took, clip } from "./ui.js";

/** 收起时显示最近几步。 */
const RECENT = 3;

const mono = () => settings()?.font_family ?? "JetBrains Mono";

/** 等宽的一段文字：一行一个元素，换行和缩进原样保留。 */
function block(text, color, max = 60) {
  const lines = String(text ?? "").split("\n");
  return v_flex().w_full().min_w(0).text_color(color)
    .children(lines.slice(0, max).map((line) => div().w_full().min_w(0).child(line || " ")))
    .when(lines.length > max, (el) => el.child(div().child(`…（还有 ${lines.length - max} 行）`)));
}

function mark(step, t) {
  if (step.status === "run") return svg(ICON("spinner")).size(12).flex_none().text_color(t.working).spin(900);
  const color = step.status === "error" || step.kind === "error" ? t.ansi1 : t.dim;
  return svg(ICON(step.kind === "error" ? "close" : step.icon ?? "tool")).size(12).flex_none().text_color(color);
}

/** 一步。工具调用点开看完整命令和输出；bot 中途说的话直接显示，想法只显示一行，点开看全。 */
function stepRow(v, key, step, t, { brief = false } = {}) {
  const id = `${key}-${step.id}`;
  if (step.kind === "say" && !brief) {
    return v_flex().w_full().min_w(0).py(3).pl(19).text_size(12).text_color(t.foreground)
      .children(step.text.split("\n").filter((l) => l.trim()).map((line) => div().w_full().min_w(0).child(line)));
  }
  const open = !brief && Boolean(v.openSteps[id]);
  const more = !brief && (step.kind !== "tool" ? step.text.length > 24 : Boolean(step.detail || step.out));
  const label = step.kind === "think" ? `想：${clip(step.text, 160)}` : step.kind === "say" ? clip(step.text, 160) : step.text;
  const color = step.kind === "error" || step.status === "error" ? t.ansi1 : step.kind === "think" ? t.dim : step.status === "run" ? t.foreground : t.muted;
  return v_flex().w_full().min_w(0)
    .child(h_flex().id(`step-${id}`).w_full().min_w(0).py(3).gap(7).items_center().rounded(6).text_size(11.8).text_color(color)
      .when(more, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { v.openSteps[id] = !open; cx.notify(); }))
      .child(step.kind === "say" ? svg(ICON("chat")).size(12).flex_none().text_color(t.dim) : step.kind === "think" ? svg(ICON("memory")).size(12).flex_none().text_color(t.dim) : mark(step, t))
      .child(div().flex_1().min_w(0).truncate().when(step.kind === "think", (el) => el.italic()).child(label))
      .when(step.status === "error", (el) => el.child(div().flex_none().text_size(10.5).child("出错")))
      .when(step.status !== "run" && step.ms >= 1000, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(took(step.ms))))
      .when(more, (el) => el.child(svg(ICON(open ? "down" : "right")).size(11).flex_none().text_color(t.dim))))
    .when(open, (el) => el.child(v_flex().ml(19).mt(2).mb(5).px(9).py(7).gap(7).rounded(7).bg(t.background).border_1().border_color(t.border)
      .text_size(11).when(step.kind === "tool", (x) => x.font_family(mono()))
      .child(block(step.kind === "tool" ? step.detail || step.text : step.text, t.foreground))
      .when(Boolean(step.out), (x) => x.child(div().w_full().h(1).bg(t.border)).child(block(step.out, step.status === "error" ? t.ansi1 : t.muted)))
      .when(step.kind === "tool" && step.status === "ok" && !step.out, (x) => x.child(div().text_color(t.dim).child("没有输出")))));
}

/** 全部步骤，自己带滚动条。live 的列表有新步骤时跟到最底下。 */
function stepList(v, key, trace, t, { max, live = false }) {
  const rows = trace.steps.map((s) => stepRow(v, key, s, t));
  if (trace.cut) rows.unshift(div().py(3).text_size(11).text_color(t.dim).child(`前面还有 ${trace.cut} 步没有显示`));
  if (trace.screen !== undefined) {
    rows.push(div().py(3).text_size(11).text_color(t.dim).child("这个 CLI 不提供每一步的记录，下面是它的屏幕："));
    rows.push(v_flex().w_full().px(9).py(7).rounded(7).bg(t.background).font_family(mono()).text_size(10.5).child(block(trace.screen || "（屏幕上还没有内容）", t.muted)));
  }
  if (!rows.length) rows.push(div().py(3).text_size(11.5).text_color(t.dim).child(live ? "刚开始，还没有步骤。" : "这一轮没有用工具。"));
  const list = v_flex().id(`steps-${key}`).w_full().min_w(0).max_h(max).overflow_y_scrollbar();
  // 滚动状态不能在画的时候新建：快照到了就由 main.js 的 apply() 备好。
  const scroll = v.stepScroll[key];
  if (!live || !scroll) return list.children(rows);
  if (v.stepCount[key] !== trace.steps.length) { v.stepCount[key] = trace.steps.length; scroll.scroll_to_item(rows.length - 1); }
  return list.track_scroll(scroll).children(rows);
}

/** 正在做的一轮：收起时是最近几步，展开是全部。session 是快照里的会话。 */
export function liveSteps(v, session, t, max) {
  const open = Boolean(v.openWork[session.id]);
  const full = v.snap.traces?.[session.id];
  const trace = open && full ? full : session.trace;
  if (!trace) return null;
  if (open && full) return stepList(v, `live-${session.id}`, full, t, { max, live: true });
  // 刚收起时手里可能还是完整的那份：同样只取最近几步。
  const recent = trace.steps.filter((x) => x.kind !== "think").slice(-RECENT);
  if (!recent.length) return null;
  return v_flex().w_full().min_w(0).children(recent.map((s) => stepRow(v, `brief-${session.id}`, s, t, { brief: true })));
}

export function liveToggle(v, session, t) {
  const open = Boolean(v.openWork[session.id]);
  return button(`steps-toggle-${session.id}`, open ? "收起" : "过程", t, (_e, cx) => v.toggleWork(session.id, cx), { small: true, icon: ICON(open ? "down" : "steps"), tip: open ? "只看最近几步" : "展开看每一步" });
}

/** 做完的一轮：一行摘要，点开才去读完整过程。run 是消息里带的 { id, steps, from, to }。 */
export function runSteps(v, run, key, t) {
  if (!run?.id) return null;
  const open = Boolean(v.openRuns[key]);
  const data = v.runs[run.id];
  const label = ["过程", run.steps ? `${run.steps} 步` : "", `用时 ${run.to - run.from < 1000 ? "不到 1 秒" : took(run.to - run.from)}`].filter(Boolean).join(" · ");
  return v_flex().w_full().min_w(0).gap(3)
    .child(h_flex().child(h_flex().id(`run-${key}`).h(22).px(7).ml(-7).gap(5).items_center().rounded(6).text_size(11.2).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => v.toggleRun(run.id, key, cx))
      .child(svg(ICON(open ? "down" : "right")).size(11)).child(label)))
    .when(open, (el) => el.child(v_flex().w_full().min_w(0).px(9).py(6).rounded(9).border_1().border_color(t.border).bg(alpha(t.raised, "99"))
      .child(!data ? h_flex().py(3).gap(6).items_center().text_size(11.5).text_color(t.dim).child(svg(ICON("spinner")).size(12).spin(900)).child("正在读取…")
        : data.error ? div().py(3).text_size(11.5).text_color(t.dim).child(data.error)
          : stepList(v, `run-${key}`, data, t, { max: 380 }))));
}
