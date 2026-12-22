// 文件预览：bot 交付的文件点开就在 Herdr 里看，不用切到别的 app。
// 同一个 mod 的另一种摆法（props.part = "preview"）：平时是一个弹窗，也可以留成标签页。
// 内容由 `hb preview` 读好（engine/lib/preview.mjs），这里按种类画。
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView } from "gpui-base";
import { settings } from "herdr";
import { ICON, ago, iconButton, button, empty, fileSize } from "./ui.js";

const PAGE = 100;

/** 编辑器的状态不能在画的时候新建：读到文件、切到源码时建。 */
export function openEditor(file, t) {
  return EditorState.new({
    language: file.lang, readonly: true, soft_wrap: file.lang === "md" || file.lang === "txt",
    value: file.cut ? `${file.text}\n…（文件太长，只显示前面这部分）` : file.text,
    syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 },
  });
}

function table(v, file, t) {
  const { head, rows, total } = file.table;
  const number = 44;
  // 窗口比表格宽：多出来的给最后一列。
  const spare = Math.max(0, Math.floor(v.width) - number - file.table.widths.reduce((a, b) => a + b, 0));
  const widths = file.table.widths.map((w, i, all) => (i === all.length - 1 ? w + spare : w));
  const wide = widths.reduce((a, b) => a + b, number);
  const line = (cells, key, first) => h_flex().id(key).flex_none().w(wide).min_h(27).items_center().border_b(1).border_color(t.border)
    .when(first, (el) => el.bg(t.raised).font_medium()).when(!first, (el) => el.hover((s) => s.bg(t.hover)))
    .child(div().flex_none().w(number).px(8).text_size(10.5).text_color(t.dim).child(first ? "" : key.slice(4)))
    .children(cells.map((c, i) => div().id(`${key}-${i}`).flex_none().w(widths[i]).px(8).truncate().when(c.length > 40, (el) => el.tooltip(c)).child(c || " ")));
  const shown = rows.slice(0, v.rows);
  const rest = Math.min(rows.length, total) - shown.length;
  return v_flex().size_full().min_h(0).min_w(0)
    .child(div().id("preview-table-x").flex_1().min_h(0).w_full().overflow_x_scrollbar()
      .child(v_flex().h_full().w(wide).min_h(0).text_size(12)
        .when(Boolean(head), (el) => el.child(line(head, "head", true)))
        .child(v_flex().id("preview-table-y").flex_1().min_h(0).w(wide).overflow_y_scrollbar()
          .children(shown.map((r, i) => line(r, `row-${i + 1}`, false)))
          .when(rest > 0, (el) => el.child(h_flex().flex_none().px(8).py(8).child(button("preview-more", `再显示 ${Math.min(PAGE, rest)} 行`, t, (_e, cx) => { v.rows += PAGE; cx.notify(); }, { small: true })))))))
    .child(h_flex().flex_none().h(28).px(14).items_center().text_size(11).text_color(t.dim)
      .child([`${total} 行 × ${widths.length} 列`, total > rows.length ? `这里最多看前 ${rows.length} 行，看全部就用默认程序打开` : "", file.cut ? "文件太大，只读了前面一部分" : ""].filter(Boolean).join(" · ")));
}

function picture(v, file, t) {
  // 按窗口缩放，不放大；很长的图（整页截图）按宽度放，可以往下滚。
  const room = { w: Math.max(200, v.width - 48), h: Math.max(200, v.height - (file.note ? 130 : 96)) };
  const { width, height } = file.image;
  const small = file.name.toLowerCase().endsWith(".svg") ? Math.max(1, 320 / Math.max(width, height)) : 1;
  const tall = height / width > 2.5;
  const scale = Math.min(small, room.w / width, tall ? Infinity : room.h / height);
  return v_flex().size_full().min_h(0)
    .child(v_flex().id("preview-image").flex_1().min_h(0).w_full().overflow_y_scrollbar().p(16).items_center().when(!tall, (el) => el.justify_center())
      .child(image(file.image.src).flex_none().w(Math.round(width * scale)).h(Math.round(height * scale)).rounded(6)))
    .when(Boolean(file.note), (el) => el.child(div().flex_none().px(14).py(8).text_center().text_size(11.5).text_color(t.dim).child(file.note)));
}

function folder(v, file, t) {
  return v_flex().id("preview-folder").size_full().min_h(0).overflow_y_scrollbar().p(8).gap(1)
    .children(file.entries.map((e, i) => h_flex().id(`entry-${i}`).flex_none().h(30).px(9).gap(8).items_center().rounded(7).cursor_pointer().text_size(12.5)
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.showFile(e.path, cx))
      .child(svg(ICON(e.dir ? "folder" : "file")).size(14).text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().child(e.name))
      .when(e.size !== null, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(fileSize(e.size))))))
    .when(file.entries.length === 0, (el) => el.child(empty("这个文件夹是空的。", t)))
    .when(file.total > file.entries.length, (el) => el.child(div().px(9).py(6).text_size(11).text_color(t.dim).child(`只列出前 ${file.entries.length} 项，共 ${file.total} 项`)));
}

function body(v, file, t) {
  const waiting = (text, spin) => v_flex().size_full().items_center().justify_center().gap(10).text_size(12.5).text_color(t.dim)
    .when(spin, (el) => el.child(svg(ICON("spinner")).size(16).spin(900))).child(text);
  if (v.failed) return waiting(v.failed, false);
  if (!file) return waiting("正在读取…", true);
  if (file.kind === "missing") return waiting("文件已经不在这个位置了：可能被移动、改名或删除了。", false);
  if (file.kind === "none") return waiting(file.reason, false).child(button("preview-open-anyway", "用默认程序打开", t, () => v.openOutside(file.path), { icon: ICON("external") }));
  if (v.editor && (v.source || file.kind === "code")) {
    const font = settings();
    return Editor.new(v.editor).font_family(font?.font_family ?? "JetBrains Mono").text_size(font?.font_size ?? 13).flex_1().min_h(0);
  }
  if (file.kind === "folder") return folder(v, file, t);
  if (file.kind === "table") return table(v, file, t);
  if (file.kind === "image") return picture(v, file, t);
  return v_flex().id("preview-markdown").size_full().min_h(0).overflow_y_scrollbar().px(28).py(20)
    .child(div().w_full().max_w(860).min_w(0).text_size(13.5).child(TextView.markdown(`preview-${file.path}`, file.cut ? `${file.text}\n\n…（文件太长，只显示前面这部分）` : file.text).selectable(true)));
}

const LOOK = { markdown: "排版", table: "表格", image: "画面" };

export function previewView(v, t, { overlay = null } = {}) {
  const file = v.file;
  const name = file?.name ?? String(v.path ?? "").split("/").pop();
  const about = file ? [file.dir, file.kind !== "folder" && file.size !== undefined ? fileSize(file.size) : "", file.mtime ? `${ago(file.mtime)}修改` : ""].filter(Boolean).join(" · ") : "";
  const both = file && LOOK[file.kind] && file.text !== undefined;
  const side = (id, label, on, source) => div().id(id).h(22).px(9).flex().items_center().rounded(6).text_size(11.5).cursor_pointer()
    .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected).font_medium()).on_click((_e, cx) => v.showSource(source, cx)).child(label);
  return v_flex().size_full().min_w(0).min_h(0)
    .child(h_flex().flex_none().h(50).pl(14).pr(10).gap(9).items_center().border_b(1).border_color(t.border)
      .when(v.trail.length > 0, (el) => el.child(iconButton("preview-back", ICON("back"), "返回上一层", t, (_e, cx) => v.showFile(v.trail.pop(), cx, { back: true }))))
      .child(svg(ICON(file?.kind === "folder" ? "folder" : "file")).size(16).flex_none().text_color(t.muted))
      .child(v_flex().flex_1().min_w(0)
        .child(div().w_full().truncate().text_size(13).font_semibold().child(name))
        .child(div().id("preview-about").w_full().truncate().text_size(11).text_color(t.dim).when(Boolean(file), (el) => el.tooltip(file.path)).child(about || " ")))
      .when(Boolean(both), (el) => el.child(h_flex().flex_none().p(2).gap(1).rounded(8).bg(t.raised)
        .child(side("preview-look", LOOK[file.kind], !v.source, false)).child(side("preview-source", "源码", v.source, true))))
      .when(Boolean(file) && file.kind !== "missing", (el) => el
        .child(iconButton("preview-copy", ICON(v.copied ? "check" : "copy"), "复制路径", t, (_e, cx) => v.copyPath(cx)))
        .child(iconButton("preview-reveal", ICON("folder"), "在 Finder 里显示", t, () => v.reveal(file.path)))
        .child(iconButton("preview-outside", ICON("external"), "用默认程序打开", t, () => v.openOutside(file.path))))
      .when(Boolean(overlay), (el) => el
        .when(Boolean(file) && file.kind !== "missing", (x) => x.child(iconButton("preview-pin", ICON("pin"), "留成一个标签页", t, () => v.pinPreview())))
        .child(iconButton("preview-close", ICON("close"), "关闭（Esc）", t, () => v.closePreview()))))
    .child(v_flex().flex_1().min_h(0).min_w(0).child(body(v, file, t)));
}
