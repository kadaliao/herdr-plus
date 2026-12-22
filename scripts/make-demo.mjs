#!/usr/bin/env node
/**
 * 用引擎跑一遍示例场景（不启动真实终端），生成 mods/bots/demo.js。
 * `herdr-app check` 检查 mod 时用这份数据把所有视图画一遍。
 *
 *   node scripts/make-demo.mjs                 只更新 demo.js
 *   node scripts/make-demo.mjs --keep <目录>   另外把示例数据留在这个目录（截图、试界面用；
 *                                              目录里的 frozen 文件让引擎不去和真实终端对账）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = path.join(ROOT, 'mods/bots/engine');
const keepAt = process.argv.indexOf('--keep');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-demo-'));
const HOME = keepAt > 0 ? path.resolve(process.argv[keepAt + 1]) : path.join(tmp, 'data');
const PROJECT = '/Users/demo/orbit-app';
fs.rmSync(HOME, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });

const counter = path.join(tmp, 'n');
const fakeHc = path.join(tmp, 'hc');
fs.writeFileSync(counter, '10');
fs.writeFileSync(fakeHc, `#!/bin/sh
case "$1" in
  run) n=$(($(cat ${JSON.stringify(counter)}) + 1)); echo "$n" > ${JSON.stringify(counter)}; echo "{\\"address\\":\\"t$n\\"}" ;;
  *) echo '{}' ;;
esac
`, { mode: 0o755 });
const fakeClaude = path.join(tmp, 'claude');
fs.writeFileSync(fakeClaude, '#!/bin/sh\nexit 0\n', { mode: 0o755 });

function hb(args, { session, input } = {}) {
  const env = { ...process.env, HB_HOME: HOME, HB_HC: fakeHc, HB_CLAUDE: fakeClaude, HB_SYNC_FLUSH: '1' };
  delete env.HB_SESSION;
  if (session) env.HB_SESSION = session;
  const r = spawnSync(process.execPath, [path.join(ENGINE, 'cli.mjs'), ...args], { encoding: 'utf8', env, input: input ?? '' });
  if (r.status !== 0 && !args.includes('--json')) throw new Error(`hb ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
const state = () => JSON.parse(fs.readFileSync(path.join(HOME, 'state.json'), 'utf8'));
const hook = (session, event, payload) => hb(['hook', event], { session, input: JSON.stringify(payload) });
/** 假的 Claude Code 会话记录：面板里的「过程」从这里读。 */
const transcript = (session) => path.join(HOME, 'transcripts', `${session}.jsonl`);
fs.mkdirSync(path.join(HOME, 'transcripts'));
let uid = 0;
const row = (session, type, content) => fs.appendFileSync(transcript(session), `${JSON.stringify({ type, uuid: `u${++uid}`, timestamp: new Date().toISOString(), message: { role: type, content } })}\n`);
const say = (session, text) => row(session, 'assistant', [{ type: 'text', text }]);
const think = (session, thinking) => row(session, 'assistant', [{ type: 'thinking', thinking }]);
/** 用一次工具；out 不给就是还在跑。 */
function use(session, name, input, out, failed = false) {
  hook(session, 'tool', { tool_name: name, tool_input: input });
  const id = `tool-${++uid}`;
  row(session, 'assistant', [{ type: 'tool_use', id, name, input }]);
  if (out !== undefined) row(session, 'user', [{ type: 'tool_result', tool_use_id: id, content: out, is_error: failed }]);
}
const prompt = (session) => hook(session, 'prompt', { session_id: `demo-${session}`, transcript_path: transcript(session), prompt: state().sessions[session].outbox.filter((i) => !i.deliveredAt).map((i) => i.text).join('\n') });
const stop = (session, text) => hook(session, 'stop', { last_assistant_message: text });
const sessionOf = (ticket) => state().tickets[ticket].session;

// 1. 修封面：Atlas → Builder → Tester（在问用户）+ Review（已完成）
const atlas = JSON.parse(hb(['send', 'atlas', '--cwd', PROJECT, '--space', 'orbit-app', '--json', '--', '手机端首页的封面被裁掉了，修一下'])).session;
prompt(atlas);
hb(['assign', 'builder', '--title', '修复手机端封面裁切', '--need', '手机端封面完整显示'], { session: atlas, input: '手机端首页封面在窄屏上被裁掉，找到原因并修好，带上测试。' });
stop(atlas, 'Builder 在看了，修好后它会直接告诉你。');
const builder = sessionOf('t1');
prompt(builder);
hb(['assign', 'tester', '--title', '在窄屏上验证封面'], { session: builder, input: '改动在 cover.css。请在 375px 和 414px 宽度下检查首页封面是否完整。' });
hb(['assign', 'review', '--title', '审查 cover.css 的改动'], { session: builder, input: '审查 cover.css 里 object-fit 的改动。' });
stop(builder, '已经改了 cover.css，请 Tester 和 Review 检查，等他们的结果。');
const tester = sessionOf('t2');
prompt(tester);
hb(['ask', '封面在窄屏上有两种处理方式，你想要哪种？', '--option', '保留完整画面', '--option', '铺满首屏'], { session: tester });
stop(tester, '等用户确认裁切方式后继续验证。');
const review = sessionOf('t3');
prompt(review);
stop(review, '**批准。** `cover.css:42` 的 `object-fit: contain` 改动没有引入正确性或安全问题。');

// 2. 发布说明：Atlas → Quill → Scout（正在工作）
hb(['send', 'atlas', '--cwd', PROJECT, '--space', 'orbit-app', '--json', '--', '给 1.0 写一篇发布说明，先看看大家最近在讨论什么']);
prompt(atlas);
hb(['assign', 'quill', '--title', '写 1.0 发布说明', '--need', '1.0 发布说明'], { session: atlas, input: '为 Orbit 1.0 写一篇发布说明。先让 Scout 看看用户最近在讨论什么，再定角度。' });
stop(atlas, '交给内容工作室了，Quill 会带着 Scout 的调研来写。');
const quill = sessionOf('t4');
prompt(quill);
hb(['assign', 'scout', '--title', '调研用户最近的讨论'], { session: quill, input: '找出过去 30 天用户对 Orbit 讨论最多的三个话题，附链接。' });
stop(quill, '已请 Scout 调研，等资料。');
const scout = sessionOf('t5');
prompt(scout);
think(scout, '先看论坛和社交平台上讨论最多的是什么，再按话题归类，每个话题留两三个链接。');
use(scout, 'WebSearch', { query: 'Orbit app 用户反馈 最近 30 天' }, '找到 42 条结果');
use(scout, 'WebFetch', { url: 'https://forum.example.com/orbit/latest' }, '最近 30 天的主题 118 个');
say(scout, '讨论集中在三个话题上：离线同步、快捷键、价格。接下来统计每个话题的热度。');
use(scout, 'Bash', { command: 'python3 count.py threads.json --by topic', description: '按话题统计帖子数' }, "Traceback (most recent call last):\nFileNotFoundError: 'threads.json'", true);
use(scout, 'Write', { file_path: '/Users/demo/herdr-bots/scout/threads.json', content: '[\n  { "topic": "离线同步", "posts": 41 }\n]' }, '已写入');
use(scout, 'Bash', { command: 'python3 count.py threads.json --by topic', description: '再统计一次' });

// 3. 一张待办卡片
hb(['need', 'new', '--cwd', PROJECT, '--space', 'orbit-app', '--title', '给落地页加价格表', '--json']);

// 4. 一个已完成的需求，带交付文件
hb(['send', 'atlas', '--cwd', PROJECT, '--space', 'orbit-app', '--json', '--', '整理三家竞品的定价对比']);
prompt(atlas);
hb(['assign', 'quill', '--title', '竞品定价对比', '--need', '三家竞品的定价对比'], { session: atlas, input: '整理三家主要竞品的定价，做成一页对比。' });
stop(atlas, 'Quill 在整理了。');
const quill2 = sessionOf('t6');
prompt(quill2);
use(quill2, 'WebFetch', { url: 'https://aster.example.com/pricing' }, '免费版；专业版每席 $8/月');
use(quill2, 'Write', { file_path: `${PROJECT}/docs/pricing-comparison.md`, content: '# 三家竞品的定价对比\n' }, '已写入');
use(quill2, 'Bash', { command: `hb present ${PROJECT}/docs/pricing-comparison.md --note "一页对比"` }, '已登记 1 个文件');
const st0 = state();
st0.sessions[quill2].presented = [{ path: `${PROJECT}/docs/pricing-comparison.md`, name: 'pricing-comparison.md', note: '一页对比' }];
fs.writeFileSync(path.join(HOME, 'state.json'), JSON.stringify(st0));
stop(quill2, '三家竞品的定价对比整理好了：\n\n- **Aster**：免费版 + 每席 $8/月\n- **Nimbus**：只有团队版，$12/月起\n- **Lumen**：按用量计费\n\n我们的定价落在中间，详细对比见文件。');

// 5. 记忆
hb(['note', '--scope', 'team', '--json', '--', '用户喜欢简短的中文汇报，先说结论']);
hb(['note', '--scope', 'squad', '--bot', 'builder', '--json', '--', 'orbit-app 的测试用 pnpm test 跑']);

// 6. 不同的 bot 用不同的 CLI：专门适配的直接选，别的带上启动命令
hb(['config', 'review', 'agent', 'codex', '--json']);
hb(['config', 'scout', 'agent', 'gemini', '--name', 'Gemini CLI', '--run', '["gemini"]', '--json']);

const snap = JSON.parse(hb(['snapshot', '--chat', 'atlas', '--trace', scout]));
// 做完的那一轮：面板点开消息上的「过程」才去读，这里一起带上。
const run = snap.chat.messages.find((m) => m.run)?.run;
snap.run = JSON.parse(hb(['trace', run.id])).trace;
// 和这台机器有关的部分换成固定的样子。
snap.data = '~/.config/herdr-app/.bots';
snap.workspace = '~/herdr-bots';
snap.agents = snap.agents.map((a) => ({ ...a, installed: true }));
const out = path.join(ROOT, 'mods/bots/demo.js');
fs.writeFileSync(out, `// 示例数据：由 scripts/make-demo.mjs 生成，只在 \`herdr-app check\` 检查这个 mod 时使用。\nexport const DEMO = ${JSON.stringify(snap, null, 1)};\n`);
console.log(`wrote ${path.relative(ROOT, out)}: ${snap.needs.length} needs, ${snap.tickets.length} tickets, ${snap.asks.length} asks, ${snap.chat.messages.length} messages`);
if (keepAt > 0) {
  fs.writeFileSync(path.join(HOME, 'frozen'), '示例数据：有这个文件时引擎不和真实终端对账。删掉它恢复正常。\n');
  console.log(`kept demo data in ${HOME}`);
}
