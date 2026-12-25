// 面板里各个视图共用的小组件和格式化函数。
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

export const ICON = (name) => `mods/bots/icons/${name}.svg`;

/** 给 #rrggbb 颜色加透明度；别的写法原样返回。 */
export const alpha = (color, aa) => (/^#[0-9a-fA-F]{6}$/.test(color ?? "") ? `${color}${aa}` : color);

export function ago(ms, now = Date.now()) {
  if (!ms) return "";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return "刚刚";
  if (s < 3600) return `${Math.round(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.round(s / 3600)} 小时前`;
  return `${Math.round(s / 86400)} 天前`;
}

/** 一段时长（毫秒）。 */
export function took(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
}

/** 从某个时刻到现在有多久。 */
export const elapsed = (ms, now = Date.now()) => (ms ? took(now - ms) : "");

export function fileSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(1)} GB`;
}

export function clock(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  const today = new Date();
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === today.toDateString() ? time : `${d.getMonth() + 1}/${d.getDate()} ${time}`;
}

/** 预览用：去掉 Markdown 记号。 */
export const plain = (text) => String(text ?? "").replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>]+/g, "").replace(/^\s*[-+]\s+/gm, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

export const clip = (text, max) => {
  const chars = [...String(text ?? "").replace(/\s+/g, " ").trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
};

/**
 * bot 头像：带首字母的圆角方块，右下角是状态点。
 * avatars/<id>.png 盖在方块上面；图不存在时什么都不画，露出首字母。
 */
export function avatar(bot, size, state, t) {
  const letter = (bot?.name ?? "?").trim()[0]?.toUpperCase() ?? "?";
  const dot = Math.max(8, Math.round(size * 0.32));
  const mark = (color) => div().absolute().right(-2).bottom(-2).w(dot).h(dot).rounded_full().bg(color).border(2).border_color(t.chrome);
  const radius = Math.round(size * 0.3);
  return div().relative().flex_none().w(size).h(size)
    .child(div().size_full().rounded(radius).bg(bot?.color ?? t.muted).flex().items_center().justify_center()
      .text_color("#ffffff").text_size(Math.round(size * 0.46)).font_semibold().child(letter))
    .when(Boolean(bot?.id), (el) => el.child(image(`mods/bots/avatars/${bot.id}.png`).absolute().top(0).left(0).size_full().rounded(radius)))
    .when(state === "working", (el) => el.child(mark(t.working).loop("opacity", { from: 0.35, to: 1, period: 1300 })))
    .when(state === "blocked", (el) => el.child(mark(t.blocked)));
}

/** 小标签：负责人、阶段、数量。 */
export function chip(text, color, t, { solid = false } = {}) {
  return h_flex().flex_none().h(18).px(6).items_center().rounded(5)
    .bg(solid ? color : alpha(color, "26")).text_color(solid ? "#ffffff" : color)
    .text_size(10.5).font_medium().whitespace_nowrap().child(String(text));
}

export function stageColor(stage, t) {
  if (stage === "working") return t.working;
  if (stage === "queued") return t.muted;
  if (stage === "question" || stage === "approval" || stage === "stalled" || stage === "waiting") return t.blocked;
  if (stage === "done") return t.done ?? t.ansi2;
  if (stage === "failed") return t.ansi1;
  return t.dim;
}

export function button(id, label, t, action, { primary = false, danger = false, icon = null, small = false, tip = null, disabled = false } = {}) {
  const fg = disabled ? t.dim : primary ? t.solid_foreground : danger ? t.ansi1 : t.foreground;
  return h_flex().id(id).flex_none().h(small ? 24 : 28).px(small ? 8 : 11).gap(5).items_center().justify_center().rounded(7)
    .border_1().border_color(primary ? t.solid : t.border).bg(primary ? t.solid : t.raised)
    .text_color(fg).text_size(small ? 11.5 : 12).font_medium().whitespace_nowrap()
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click(action))
    .when(Boolean(tip), (el) => el.tooltip(tip))
    .when(Boolean(icon), (el) => el.child(svg(icon).size(small ? 12 : 13)))
    .when(Boolean(label), (el) => el.child(label));
}

/** 只有图标的按钮。 */
export function iconButton(id, icon, tip, t, action, { active = false } = {}) {
  return div().id(id).flex_none().w(28).h(28).flex().items_center().justify_center().rounded(7)
    .text_color(active ? t.foreground : t.muted).when(active, (el) => el.bg(t.selected))
    .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action).tooltip(tip)
    .child(svg(icon).size(15));
}

export function sectionTitle(text, count, t) {
  return h_flex().flex_none().h(28).px(2).gap(6).items_center().text_size(11.5).text_color(t.dim).font_medium()
    .child(text).when(count !== null && count !== undefined, (el) => el.child(div().text_color(t.muted).child(String(count))));
}

export function empty(text, t) {
  return v_flex().w_full().py(28).px(16).items_center().text_size(12).text_color(t.dim).text_center().child(text);
}

/** 交付的文件卡片：点开在 Herdr 里预览。 */
export function fileCard(id, file, t, open) {
  return h_flex().id(id).w_full().min_w(0).h(34).px(9).gap(8).items_center().rounded(8).border_1().border_color(t.border).bg(t.raised)
    .cursor_pointer().hover((s) => s.bg(t.hover)).on_click(open).tooltip(`点开预览：${file.path}`)
    .child(svg(ICON("file")).size(14).text_color(t.muted))
    .child(div().flex_1().min_w(0).truncate().text_size(12).child(file.name))
    .when(Boolean(file.note), (el) => el.child(div().flex_none().max_w(140).truncate().text_size(11).text_color(t.dim).child(file.note)));
}
