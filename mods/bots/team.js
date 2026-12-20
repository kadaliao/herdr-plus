// 团队：调度员和两个小队的成员、怎么开始、运行设置和共享记忆。
import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { ICON, avatar, chip, button, iconButton, ago, sectionTitle } from "./ui.js";

const SCOPE_TEXT = { self: "个人", team: "全体", squad: "小队", project: "项目" };

function member(v, b, t) {
  const state = v.botState(b);
  return h_flex().id(`member-${b.id}`).w_full().min_w(0).px(8).py(7).gap(9).items_center().rounded(9).cursor_pointer()
    .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { v.tab = "chat"; v.selectBot(b.id, cx); }).tooltip("和它聊天")
    .child(avatar(b, 30, state, t))
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(h_flex().min_w(0).gap(5).items_center()
        .child(div().min_w(0).truncate().text_size(12.8).font_medium().child(b.name))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(`@${b.handle}`))
        .when(b.role === "primary", (el) => el.child(chip("调度员", t.accent, t)))
        .when(b.lead, (el) => el.child(chip("负责人", t.accent, t))))
      .child(div().w_full().text_size(11.4).text_color(t.dim).child(b.bio)));
}

function choice(v, t, key, current, options) {
  return h_flex().flex_none().gap(4).children(options.map(([value, label, tip]) => {
    const on = current === value;
    return div().id(`cfg-${key}-${value}`).flex_none().h(24).px(8).flex().items_center().rounded(6).text_size(11.5)
      .border_1().border_color(on ? t.accent : t.border).text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
      .cursor_pointer().hover((s) => s.bg(t.hover)).when(Boolean(tip), (el) => el.tooltip(tip))
      .on_click((_e, cx) => cx.spawn((cx) => v.act(cx, ["config", "global", key, String(value)]))).child(label);
  }));
}

function setting(label, hint, control, t) {
  return v_flex().w_full().min_w(0).gap(5).py(4)
    .child(div().text_size(12).child(label))
    .child(control)
    .when(Boolean(hint), (el) => el.child(div().text_size(10.8).text_color(t.dim).child(hint)));
}

export function teamTab(v, t) {
  const snap = v.snap;
  const byId = new Map(snap.bots.map((b) => [b.id, b]));
  const cfg = snap.config;
  const group = (team) => v_flex().w_full().min_w(0).p(10).gap(6).rounded(11).border_1().border_color(t.border).bg(t.raised)
    .child(h_flex().gap(7).items_center()
      .child(div().w(9).h(9).rounded_full().bg(team.color))
      .child(div().text_size(13).font_semibold().child(team.name))
      .child(div().flex_1())
      .child(button(`team-kick-${team.id}`, "用开场白开始", t, (_e, cx) => v.kickoff(team, cx), { small: true })))
    .child(div().w_full().text_size(11.6).text_color(t.muted).child(team.description))
    .children(team.members.map((id) => byId.get(id)).filter(Boolean).map((b) => member(v, b, t)));
  const notes = [...snap.notes].reverse();
  return v_flex().id("team-scroll").flex_1().min_h(0).w_full().overflow_y_scrollbar().px(10).pb(14).gap(10)
    .child(v_flex().w_full().min_w(0).p(10).gap(6).rounded(11).border_1().border_color(t.border).bg(t.raised)
      .child(div().text_size(13).font_semibold().child("调度员"))
      .child(div().w_full().text_size(11.6).text_color(t.muted).child("所有小队共用一个调度员。它只听懂、分派和跟进，不自己动手；小队的活交给负责人，由负责人找队友、汇总一次。"))
      .children(snap.bots.filter((b) => b.role === "primary").map((b) => member(v, b, t))))
    .children(snap.teams.map(group))
    .child(v_flex().w_full().min_w(0).p(10).gap(4).rounded(11).border_1().border_color(t.border)
      .child(div().text_size(13).font_semibold().child("运行设置"))
      .child(div().w_full().pb(2).text_size(11.2).text_color(t.dim).child("每个 bot 会话是 herdr-core 里的一个真实终端，跑的是你自己的 CLI。改动对之后新开的会话生效。"))
      .child(setting("用哪个 CLI", "Codex 还在实验：没有系统提示参数，规则作为第一条消息发给它。", choice(v, t, "agent", cfg.agent || "claude", [["claude", "Claude Code"], ["codex", "Codex（实验）"]]), t))
      .child(setting("权限", "跟随 CLI：用你平时的默认模式，需要批准时任务会显示「等你批准」。", choice(v, t, "permission", cfg.permission || "default", [
        ["default", "跟随 CLI"], ["acceptEdits", "自动接受编辑"], ["bypass", "跳过所有确认", "等同 --dangerously-skip-permissions：只在你信任的目录里用"],
      ]), t))
      .child(setting("同时进行的任务", "超过上限的任务排队，前面的做完一轮后自动开始。", choice(v, t, "maxWorking", Number(cfg.maxWorking) || 4, [[2, "2"], [4, "4"], [6, "6"], [8, "8"]]), t)))
    .child(v_flex().w_full().min_w(0).p(10).gap(6).rounded(11).border_1().border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().text_size(13).font_semibold().child("团队记忆"))
        .child(div().text_size(11).text_color(t.dim).child(String(notes.length))))
      .child(div().w_full().text_size(11.2).text_color(t.dim).child("每个新会话开场会读到这些。bot 自己也会用 hb note 记：个人、小队、全体、项目四层。"))
      .child(Input.new(v.noteInput).w_full().h(30).px(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.3).text_color(t.foreground))
      .children(notes.map((n) => h_flex().w_full().min_w(0).gap(7).py(3).items_start()
        .child(chip(SCOPE_TEXT[n.scope] ?? n.scope, t.muted, t))
        .child(v_flex().flex_1().min_w(0)
          .child(div().w_full().text_size(12).child(n.text))
          .child(div().text_size(10.5).text_color(t.dim).child(`${n.by === "user" ? "你" : v.botName(n.by)} · ${ago(n.at)}`)))
        .child(iconButton(`note-del-${n.id}`, ICON("close"), "删除这条记忆", t, (_e, cx) => cx.spawn((cx) => v.act(cx, ["note", "forget", n.id])))))))
    .child(sectionTitle(`数据在 ${snap.data}`, null, t));
}
