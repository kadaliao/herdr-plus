/**
 * 文件预览：看一眼是什么文件，读成面板能直接画出来的样子。
 * 文字类直接给内容；CSV 解析成表格；图片和系统能出缩略图的文件（PDF、网页、Office、视频……）
 * 转成一张图，放进 Herdr app 目录里的缓存（mod 只能显示那个目录里的图片）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appHome } from './store.mjs';

const MAX_TEXT = 1 << 20;
const MAX_CHARS = 300000;
const MAX_ROWS = 500;
const MAX_COLS = 30;
const MAX_ENTRIES = 300;
const KEEP_IMAGES = 60;
/** 缓存在 app 目录里的相对位置，也是 mod 里 image() 用的路径。 */
const CACHE = 'data/bots/preview';

const SHOWN = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);
const CONVERTED = new Set(['heic', 'heif', 'tif', 'tiff', 'bmp', 'ico', 'icns', 'avif', 'psd']);
/** 系统（QuickLook）出得了缩略图的。别的不去试：它碰到不认识的文件会一直不返回。 */
const THUMBS = new Set(['pdf', 'html', 'htm', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'pages', 'numbers', 'key', 'rtf', 'rtfd', 'epub', 'mp4', 'mov', 'm4v', 'stl', 'usdz', 'obj', 'ttf', 'otf']);
/** 编辑器组件认的语言名；别的扩展名原样给它。 */
const LANG = {
  ts: 'js', tsx: 'js', mts: 'js', cts: 'js', jsx: 'js', mjs: 'js', cjs: 'js', toml: 'yaml', yml: 'yaml', jsonc: 'json', jsonl: 'json',
  svelte: 'html', vue: 'html', htm: 'html', svg: 'html', xml: 'html', zsh: 'sh', bash: 'sh', fish: 'sh', markdown: 'md', mdx: 'md',
};

const tidy = (dir) => (dir === os.homedir() || dir.startsWith(`${os.homedir()}/`) ? `~${dir.slice(os.homedir().length)}` : dir);

/** 读成文字：UTF-8，带 BOM 的 UTF-16，或者 Windows 上导出的 GB18030；都不是就当二进制。 */
function decode(buf, cut) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  if (buf.includes(0)) return null;
  for (const encoding of ['utf-8', 'gb18030']) {
    try { return new TextDecoder(encoding, { fatal: true }).decode(buf, { stream: cut }); } catch {}
  }
  return null;
}

function readText(file, size) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.min(size, MAX_TEXT));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const text = decode(buf.subarray(0, n), size > MAX_TEXT);
    if (text === null) return null;
    return { text: text.slice(0, MAX_CHARS), cut: size > MAX_TEXT || text.length > MAX_CHARS };
  } finally {
    fs.closeSync(fd);
  }
}

/** 解析 CSV / TSV：认引号、引号里的换行和逗号。 */
export function parseTable(text, ext) {
  const first = text.slice(0, text.indexOf('\n') < 0 ? text.length : text.indexOf('\n'));
  const count = (c) => first.split(c).length;
  const sep = ext === 'tsv' ? '\t' : [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let total = 0;
  const endRow = () => {
    row.push(cell);
    cell = '';
    if (row.length > 1 || row[0] !== '') { total += 1; if (rows.length < MAX_ROWS) rows.push(row); }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) endRow();
  const cols = Math.min(MAX_COLS, Math.max(0, ...rows.map((r) => r.length)));
  const clean = rows.map((r) => Array.from({ length: cols }, (_x, i) => { const v = String(r[i] ?? '').replace(/\s+/g, ' ').trim(); return v.length > 300 ? `${v.slice(0, 299)}…` : v; }));
  // 列宽按内容估：中日韩文字占两格。
  const cells = (s) => [...s].reduce((n, ch) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1), 0);
  const widths = Array.from({ length: cols }, (_x, i) => Math.min(360, Math.max(48, Math.round(Math.max(0, ...clean.slice(0, 120).map((r) => cells(r[i]))) * 6.8) + 22)));
  // 第一行像数据（有空格子、数字、日期、路径）就当没有表头。
  const titled = clean.length > 1 && clean[0].every((c) => c && !/^[-+]?\d/.test(c) && !c.includes('/'));
  return { head: titled ? clean[0] : null, rows: titled ? clean.slice(1) : clean, widths, total: total - (titled ? 1 : 0) };
}

function sips(args) {
  const r = spawnSync('sips', args, { encoding: 'utf8', timeout: 15000 });
  return r.status === 0 ? r.stdout : null;
}

function sizeOf(file) {
  const out = sips(['-g', 'pixelWidth', '-g', 'pixelHeight', file]) ?? '';
  const width = Number(/pixelWidth: (\d+)/.exec(out)?.[1]);
  const height = Number(/pixelHeight: (\d+)/.exec(out)?.[1]);
  return width && height ? { width, height } : null;
}

/** SVG 的尺寸写在它自己里面。 */
function svgSize(file) {
  let head = '';
  try { head = /<svg\b[^>]*>/.exec(fs.readFileSync(file, 'utf8').slice(0, 20000))?.[0] ?? ''; } catch {}
  const num = (name) => Number(new RegExp(`\\s${name}="([\\d.]+)(?:px)?"`).exec(head)?.[1]);
  const box = /viewBox="[\d.-]+[ ,]+[\d.-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/.exec(head);
  const width = num('width') || Number(box?.[1]);
  const height = num('height') || Number(box?.[2]);
  return width && height ? { width, height } : { width: 800, height: 600 };
}

/**
 * 做出一张能显示的图，返回 mod 用的相对路径和尺寸；做不出来返回 null。
 * 文件名里带着原文件的位置、大小和修改时间：没变就用缓存，变了就是新的一张。
 */
function imageOf(file, info, ext) {
  const key = createHash('sha1').update(`${file}\n${info.size}\n${info.mtimeMs}`).digest('hex').slice(0, 20);
  const dir = path.join(appHome(), CACHE);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const drawn = SHOWN.has(ext);
  const name = `${key}.${ext === 'svg' ? 'svg' : drawn && ext !== 'jpeg' ? ext : ext === 'jpeg' ? 'jpg' : 'png'}`;
  let out = path.join(dir, name);
  const png = path.join(dir, `${key}.png`);
  if (!fs.existsSync(out) && fs.existsSync(png)) out = png;
  if (!fs.existsSync(out)) {
    if (drawn || CONVERTED.has(ext)) {
      const dims = ext === 'svg' ? null : sizeOf(file);
      // 太大的图先缩小，免得占很多内存；动图缩了就不动了，原样给。
      const big = dims && Math.max(dims.width, dims.height) > 3200 && ext !== 'gif';
      if (drawn && !big) fs.copyFileSync(file, out);
      else {
        out = png;
        if (sips(['-s', 'format', 'png', ...(big ? ['-Z', '2400'] : []), file, '--out', out]) === null) { fs.rmSync(out, { force: true }); return null; }
      }
    } else {
      if (!THUMBS.has(ext)) return null;
      const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-preview-'));
      try {
        spawnSync('qlmanage', ['-t', '-s', '1600', '-o', work, file], { stdio: 'ignore', timeout: 9000 });
        const made = fs.readdirSync(work).find((f) => f.endsWith('.png'));
        if (!made) return null;
        fs.copyFileSync(path.join(work, made), out);
      } finally {
        fs.rmSync(work, { recursive: true, force: true });
      }
    }
    try { fs.chmodSync(out, 0o600); } catch {}
    const old = fs.readdirSync(dir).map((f) => path.join(dir, f)).map((f) => ({ f, at: fs.statSync(f).mtimeMs })).sort((a, b) => b.at - a.at).slice(KEEP_IMAGES);
    for (const { f } of old) if (f !== out) fs.rmSync(f, { force: true });
  }
  const dims = out.endsWith('.svg') ? svgSize(out) : sizeOf(out);
  return { src: `${CACHE}/${path.basename(out)}`, ...(dims ?? { width: 1200, height: 900 }) };
}

/**
 * kind：missing | folder | markdown | table | code | image | none
 * 除了 image，文字类都带 text（可以切到源码看）；网页和 SVG 同时带 image 和 text。
 */
export function preview(target) {
  const file = path.resolve(String(target).startsWith('~/') ? path.join(os.homedir(), String(target).slice(2)) : String(target));
  const out = { path: file, name: path.basename(file) || file, dir: tidy(path.dirname(file)) };
  let info;
  try { info = fs.statSync(file); } catch { return { ...out, kind: 'missing' }; }
  Object.assign(out, { size: info.size, mtime: info.mtimeMs });
  if (info.isDirectory()) {
    let entries;
    try { entries = fs.readdirSync(file, { withFileTypes: true }); } catch (error) { return { ...out, kind: 'none', reason: `打不开这个文件夹：${error.code ?? error.message}` }; }
    entries = entries.filter((e) => e.name !== '.DS_Store').map((e) => {
      let stat = null;
      try { stat = fs.statSync(path.join(file, e.name)); } catch {}
      return { name: e.name, path: path.join(file, e.name), dir: Boolean(stat?.isDirectory()), size: stat?.isFile() ? stat.size : null };
    }).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    return { ...out, kind: 'folder', entries: entries.slice(0, MAX_ENTRIES), total: entries.length };
  }
  if (!info.isFile()) return { ...out, kind: 'none', reason: '这不是普通文件' };
  const ext = path.extname(file).slice(1).toLowerCase();
  const makeImage = () => { try { return imageOf(file, info, ext); } catch { return null; } };
  if ((SHOWN.has(ext) && ext !== 'svg') || CONVERTED.has(ext)) {
    const image = makeImage();
    return image ? { ...out, kind: 'image', image } : { ...out, kind: 'none', reason: '这张图片读不出来' };
  }
  let body = null;
  try { body = ext === 'pdf' ? null : readText(file, info.size); } catch (error) { return { ...out, kind: 'none', reason: `读不了这个文件：${error.code ?? error.message}` }; }
  if (body) {
    const lang = LANG[ext] ?? (ext || 'txt');
    const text = { text: body.text, cut: body.cut, lang };
    if (ext === 'csv' || ext === 'tsv') return { ...out, kind: 'table', ...text, table: parseTable(body.text, ext) };
    if (['md', 'markdown', 'mdx'].includes(ext)) return { ...out, kind: 'markdown', ...text };
    if (ext === 'svg' || ext === 'html' || ext === 'htm') {
      const image = makeImage();
      if (image) return { ...out, kind: 'image', image, ...text, ...(ext === 'svg' ? {} : { note: '网页的静态快照，按钮和链接点不了；要操作就用浏览器打开。' }) };
    }
    return { ...out, kind: 'code', ...text };
  }
  const image = makeImage();
  if (image) return { ...out, kind: 'image', image, note: ext === 'pdf' ? '只显示第一页；看全部就用默认程序打开。' : '这是系统给的缩略图；看完整内容就用默认程序打开。' };
  return { ...out, kind: 'none', reason: '这种文件没法在这里预览' };
}
