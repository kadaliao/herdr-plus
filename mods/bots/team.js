// 团队：调度员和两个小队的成员、怎么开始、运行设置和共享记忆。
import { div, svg } from "gpui-kit";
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
        .when(b.lead, (el) => el.child(chip("负责人", t.accent, t)))
        .when(Boolean(b.own?.agent), (el) => el.child(chip(b.agentName, t.muted, t))))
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

/**
 * 可选的 CLI：引擎知道的（专门适配的、已经加进设置的），加上 Herdr 认识并且本机装了的。
 * 没装的不列出来，除非它正被选着或者是自己加的（好让人拿掉）。
 */
export function agentChoices(v) {
  const list = (v.snap.agents ?? []).map((a) => ({ ...a }));
  for (const k of v.known ?? []) {
    if (!k?.run?.length) continue;
    const mine = list.find((a) => a.id === k.key);
    if (mine) { mine.installed = mine.installed || k.installed; mine.run = k.run; }
    else if (k.installed) list.push({ id: k.key, name: k.name, kind: "generic", source: "herdr", installed: true, command: k.run.join(" "), run: k.run, fresh: true });
  }
  const used = new Set([v.snap.config.agent || "claude", ...v.snap.bots.map((b) => b.own?.agent).filter(Boolean)]);
  return list.filter((a) => a.installed || used.has(a.id) || a.source !== "builtin");
}

/** 一排 CLI 选项。target 是 global 或某个 bot；bot 那一排最前面多一个「默认」。 */
function agentChips(v, t, target, current, choices) {
  const pick = (a) => (_e, cx) => cx.spawn((cx) => v.act(cx, a
    ? ["config", target, "agent", a.id, ...(a.run ? ["--name", a.name, "--run", JSON.stringify(a.run)] : [])]
    : ["config", target, "agent", ""]));
  const one = (id, label, on, tip, action, dim) => div().id(`cfg-agent-${target}-${id}`).flex_none().h(24).px(8).flex().items_center().rounded(6).text_size(11.5)
    .border_1().border_color(on ? t.accent : t.border).text_color(on ? t.foreground : dim ? t.dim : t.muted).when(on, (el) => el.bg(t.selected))
    .cursor_pointer().hover((s) => s.bg(t.hover)).when(Boolean(tip), (el) => el.tooltip(tip)).on_click(action).child(label);
  return h_flex().w_full().min_w(0).flex_wrap().gap(4)
    .when(target !== "global", (el) => el.child(one("default", "默认", !current, "用上面选的默认 CLI", pick(null), false)))
    .children(choices.map((a) => {
      const tip = `${a.command}${a.installed ? "" : "（本机没找到这个命令）"}${a.kind === "generic" ? " · 通用方式：消息打字进它的终端，答复由它用 hb reply 交回来" : ""}`;
      return one(a.id, a.name, current === a.id, tip, pick(a), !a.installed);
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
  const choices = agentChoices(v);
  const mine = choices.filter((a) => (a.source !== "builtin" && !a.fresh) || a.changed);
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
      .child(div().w_full().pb(2).text_size(11.2).text_color(t.dim).child("每个 bot 会话是 herdr-core 里的一个真实终端，跑的是你自己的 CLI。改动在 bot 下一次启动终端时生效，已经开着的终端不受影响。"))
      .child(setting("用哪个 CLI", "想用什么用什么。Claude Code、Codex、Pi、OpenCode 做了专门适配；别的 CLI 按通用方式跑：消息打字进它的终端，答复由它用 hb reply 交回来。", v_flex().w_full().min_w(0).gap(6)
        .child(agentChips(v, t, "global", cfg.agent || "claude", choices))
        .child(Input.new(v.agentInput).w_full().h(28).px(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground))
        .when(mine.length > 0, (el) => el.child(h_flex().w_full().min_w(0).flex_wrap().gap(4).children(mine.map((a) => h_flex().id(`cfg-agent-forget-${a.id}`).flex_none().h(22).pl(7).pr(5).gap(4).items_center().rounded(6)
          .text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(a.changed ? `${a.name} 现在用的是「${a.command}」：点一下恢复默认的启动命令` : `把 ${a.name}（${a.command}）从列表里拿掉`)
          .on_click((_e, cx) => cx.spawn((cx) => v.act(cx, ["config", "agent-forget", a.id])))
          .child(a.changed ? `${a.name}（改过启动命令）` : a.name).child(svg(ICON("close")).size(10))))))
        .child(h_flex().id("cfg-perbot").flex_none().h(22).gap(4).items_center().text_size(11.5).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { v.perBot = !v.perBot; cx.notify(); })
          .child(svg(ICON(v.perBot ? "down" : "right")).size(11)).child("给某个 bot 单独指定"))
        .when(Boolean(v.perBot), (el) => el.children(snap.bots.map((b) => v_flex().w_full().min_w(0).gap(3).pl(15)
          .child(div().text_size(11.5).text_color(t.muted).child(b.name))
          .child(agentChips(v, t, b.id, b.own?.agent ?? "", choices))))), t))
      .child(setting("终端开在哪", snap.home === "project"
        ? "项目目录：每个 bot 的终端开在当前空间的目录里。CLI 第一次进一个目录时可能要你确认是否信任它。"
        : "固定工作空间：所有 bot 的终端都开在这一个目录里，CLI 的信任确认只用做一次；项目用绝对路径访问，不受影响。", v_flex().w_full().min_w(0).gap(5)
        .child(choice(v, t, "home", snap.home || "workspace", [["workspace", "固定工作空间"], ["project", "项目目录"]]))
        .when(snap.home !== "project", (el) => el.child(h_flex().w_full().min_w(0).gap(6).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).tooltip(snap.workspace).child(snap.workspace))
          .child(button("cfg-workspace-open", "打开", t, () => v.openOutside(snap.workspace), { small: true }))
          .child(button("cfg-workspace-pick", "更换…", t, (_e, cx) => v.pickWorkspace(cx), { small: true })))), t))
      .child(setting("权限", "跟随 CLI：用你平时的默认模式，需要批准时任务会显示「等你批准」。「自动接受编辑」只对 Claude Code 起作用，「跳过所有确认」对 Claude Code 和 Codex 起作用；别的 CLI 用它自己的设置。", choice(v, t, "permission", cfg.permission || "default", [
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
