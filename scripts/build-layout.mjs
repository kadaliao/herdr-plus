#!/usr/bin/env node
/**
 * 从 Herdr 自带的 main 布局生成 layouts/bots.json：原生的侧边栏、标签页、分屏、Files / Changes
 * 一点不动，只加两处——标签栏右端的 Bots 按钮，和面板区最右边的 Bots 面板。
 * Herdr 更新了 main 布局以后重新运行一次（install.sh 会做），新布局就跟上了。
 *
 *   node scripts/build-layout.mjs [Herdr app 目录，默认 ~/.config/herdr-app]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = path.resolve(process.argv[2] || process.env.HERDR_APP_HOME || path.join(os.homedir(), '.config', 'herdr-app'));
const source = path.join(home, 'layouts', 'main.json');
const target = path.join(home, 'layouts', 'bots.json');
const layout = JSON.parse(fs.readFileSync(source, 'utf8'));

function find(node, id, parent = null) {
  if (node.id === id) return { node, parent };
  for (const child of node.children ?? []) {
    const hit = find(child, id, node);
    if (hit) return hit;
  }
  return null;
}
function need(id) {
  const hit = find(layout, id);
  if (!hit) throw new Error(`main 布局里找不到「${id}」：Herdr 的布局结构变了，这个脚本要跟着改。`);
  return hit;
}

// 1. 标签栏：原来的标签条放进一行，右边加一个 Bots 按钮。
const tabs = need('tabs');
const row = { id: 'tabs-row', type: 'row', size: tabs.node.size, resizable: false, children: [] };
const strip = { ...tabs.node };
delete strip.size;
row.children.push(strip, { id: 'bots-button', type: 'block', size: { px: 100 }, window_drag: true, content: { mod: 'bots', props: { part: 'button' } } });
tabs.parent.children[tabs.parent.children.indexOf(tabs.node)] = row;

// 2. 面板区：Files / Changes 面板右边加 Bots 面板，可以拖宽。
const panel = need('panel');
const siblings = panel.parent.children;
siblings.splice(siblings.indexOf(panel.node) + 1, 0, {
  id: 'bots-panel', type: 'block', size: { px: 420 }, min: 320, max: 1200, padding: [1, 0], content: { mod: 'bots' },
});

// 3. 现有的 bots 布局里换上或加上的别的 mod，只要还装着，重新生成时就保留：
//    Files / Changes 面板（比如 herdr-mods 的 explorer），标签栏那一行里多出来的块（比如 status-bar），
//    和浮动块（比如 auto-name）。
if (fs.existsSync(target)) {
  const current = JSON.parse(fs.readFileSync(target, 'utf8'));
  const installed = (content) => Boolean(content?.mod) && fs.existsSync(path.join(home, 'mods', content.mod));
  for (const id of ['files', 'changes']) {
    const block = find(layout, id)?.node, content = find(current, id)?.node.content;
    if (block && content?.mod !== block.content.mod && installed(content)) block.content = content;
  }
  for (const extra of find(current, 'tabs-row')?.node.children ?? []) {
    if (!find(layout, extra.id) && installed(extra.content)) row.children.push(extra);
  }
  const floating = layout.floating ?? [];
  const extras = (current.floating ?? []).filter((block) => !floating.some((own) => own.id === block.id) && installed(block.content));
  if (extras.length) layout.floating = [...floating, ...extras];
}

layout.title = 'Herdr + Bots';
fs.writeFileSync(target, `${JSON.stringify(layout, null, 2)}\n`);
console.log(`wrote ${target}`);
