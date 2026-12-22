/**
 * 界面的测试：在 Node 里加载 mod 本身（main.js 和各个视图），"herdr" 和 gpui 换成 test/stubs 里的假模块，
 * 引擎是真的（配一个假的 hc）。测试按 id 找到按钮来点、往输入框里填字，再看引擎的状态和界面上的文字。
 * 它查不出写错的 gpui 方法名——那由 `herdr-app check mods/bots` 负责。
 * 运行：node --import ./test/stubs/register.mjs --test test/
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { find, text } from './stubs/element.mjs';
import { world } from './stubs/herdr.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = path.join(ROOT, 'mods/bots/engine');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-ui-'));
const HOME = path.join(tmp, 'data');
const CALLS = path.join(tmp, 'hc-calls.jsonl');
const PROJECT = path.join(tmp, 'orbit-app');

fs.mkdirSync(PROJECT, { recursive: true });
fs.writeFileSync(path.join(tmp, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
// 别的 CLI：假的可执行文件放进 PATH，不依赖这台机器上装了什么。
const BIN = path.join(tmp, 'bin');
fs.mkdirSync(BIN, { recursive: true });
for (const name of ['codex', 'pi', 'gemini', 'aider']) fs.writeFileSync(path.join(BIN, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
process.env.PATH = `${BIN}:${process.env.PATH}`;fs.writeFileSync(path.join(tmp, 'hc'), `#!/bin/sh
calls=${JSON.stringify(CALLS)}
n=$(grep -c '"run"' "$calls" 2>/dev/null || true)
printf '%s\\n' "$(printf '%s\\037' "$@")" >> "$calls.raw"
case "$1" in
  run) echo '["run"]' >> "$calls"; echo "{\\"address\\":\\"t$((n + 1))\\"}" ;;
  ls) echo '{"terminals":[]}' ; exit 1 ;;
  *) echo '{}' ;;
esac
`, { mode: 0o755 });
Object.assign(process.env, { HB_HOME: HOME, HB_HC: path.join(tmp, 'hc'), HB_CLAUDE: path.join(tmp, 'claude'), HB_SYNC_FLUSH: '1', HB_SETTLE_MS: '0', HB_NODE: process.execPath });
delete process.env.HB_SESSION;
delete process.env.HB_WORKSPACE;

world.appHome = ROOT;
world.home = tmp;
world.spaces = [{ id: 'sp1', name: 'orbit-app', folder: PROJECT, active: true, machine: null }];
world.layout = { id: 'root', children: [{ id: 'bots-panel', hidden: false }] };
// Herdr 认识的 agent：装了的才列出来；专门适配的不重复列。
world.known = [
  { key: 'claude', name: 'Claude Code', run: ['claude'], installed: true },
  { key: 'gemini', name: 'Gemini CLI', run: ['gemini'], installed: true },
  { key: 'amp', name: 'Amp', run: ['amp'], installed: false },
];

// ---- 假的 cx 和等待 ----
const failures = [];
let inFlight = 0;
const cx = {
  spawn(fn) {
    inFlight += 1;
    const job = Promise.resolve().then(() => fn(cx)).catch((error) => { failures.push(error); }).finally(() => { inFlight -= 1; });
    return job;
  },
  notify() {},
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))),
  timer: { every() {} },
  stop_propagation() {},
};
/** 等界面安静下来：除了几个一直挂着的循环，没有别的活在跑，也没有还没返回的引擎命令（机器忙的时候一条命令要好几秒）。 */
async function settle(parked) {
  for (let quiet = 0; quiet < 4;) {
    await new Promise((resolve) => setTimeout(resolve, 15));
    quiet = inFlight <= parked && !world.running ? quiet + 1 : 0;
  }
  assert.deepEqual(failures.map((e) => String(e.stack ?? e)), []);
}

// ---- 扮演 bot 的那一边 ----
function hb(args, { session, input } = {}) {
  const env = { ...process.env };
  if (session) env.HB_SESSION = session;
  const r = spawnSync(process.execPath, [path.join(ENGINE, 'cli.mjs'), ...args], { encoding: 'utf8', env, input: input ?? '' });
  assert.equal(r.status, 0, `hb ${args.join(' ')}: ${r.stderr}${r.stdout}`);
  return r.stdout;
}
const state = () => JSON.parse(fs.readFileSync(path.join(HOME, 'state.json'), 'utf8'));
const hook = (session, event, payload) => hb(['hook', event], { session, input: JSON.stringify(payload) });
const receive = (session) => hook(session, 'prompt', { session_id: `claude-${session}`, prompt: state().sessions[session].outbox.filter((i) => !i.deliveredAt).map((i) => i.text).join('\n') });
const finish = (session, reply) => hook(session, 'stop', { last_assistant_message: reply });

let v;
// 面板一直挂着的三个循环：等文件变化、等命令、等按钮转来的命令。
let PARKED = 3;
const draw = (width = 420) => {
  const first = v.render();
  first.handlers.on_size_change?.({ width, height: 900 }, cx);
  return v.render();
};
async function click(id, width) {
  const node = find(draw(width), id);
  assert.ok(node, `界面上没有 ${id}`);
  assert.ok(node.handlers.on_click, `${id} 点不了`);
  node.handlers.on_click({}, cx);
  await settle(PARKED);
}
async function reload() { await v.reload(cx); await settle(PARKED); }
const shows = (pattern, width) => assert.match(text(draw(width)), pattern);

before(async () => {
  const { default: Bots } = await import('../mods/bots/main.js');
  v = new Bots();
  v.init({}, cx);
  await settle(PARKED);
});

test('空白状态：四个视图都画得出来', async () => {
  assert.equal(v.snap.ok, true);
  for (const tab of ['chat', 'board', 'tasks', 'team']) {
    await click(`bots-tab-${tab}`);
    for (const width of [360, 420, 900, 1300]) draw(width);
  }
  await click('bots-tab-team');
  shows(/研发小队[\s\S]*Builder 开发[\s\S]*Tester 测试[\s\S]*Review 审查[\s\S]*内容工作室[\s\S]*Quill 主编[\s\S]*Scout 研究员[\s\S]*Pixel 设计/);
  assert.equal(v.snap.teams.length, 2);
  assert.equal(v.snap.bots.length, 7);
});

test('发消息给调度员，它派活，队友提问，在界面上回答', async () => {
  // 上一个测试把面板拉宽过：宽的时候会自动选中调度员。窄面板里先回到列表再点进去。
  await click('bots-tab-chat');
  assert.equal(v.bot, 'atlas');
  await click('chat-back');
  assert.equal(v.bot, null);
  shows(/调度员[\s\S]*研发小队[\s\S]*内容工作室/);
  await click('bot-atlas');
  assert.equal(v.bot, 'atlas');
  v.composer.set_value('手机端首页的封面被裁掉了，修一下');
  v.composer.emit('submit', { shift: false }, cx);
  await settle(PARKED);
  let st = state();
  const atlas = st.homes.atlas['*'];
  assert.equal(st.sessions[atlas].terminal, 't1');
  assert.equal(st.sessions[atlas].cwd, PROJECT);
  assert.equal(v.composer.value(), '');
  shows(/手机端首页的封面被裁掉了，修一下[\s\S]*排队中/);

  // Shift+Enter 只换行，不发送。
  v.composer.set_value('第一行');
  v.composer.emit('submit', { shift: true }, cx);
  await settle(PARKED);
  assert.equal(v.composer.value(), '第一行\n');
  v.composer.set_value('');

  receive(atlas);
  hb(['assign', 'builder', '--title', '修复手机端封面裁切', '--need', '手机端封面完整显示'], { session: atlas, input: '找到原因并修好，带上测试。' });
  finish(atlas, 'Builder 在看了。');
  const builder = state().tickets.t1.session;
  receive(builder);
  hb(['assign', 'tester', '--title', '在窄屏上验证封面'], { session: builder, input: '在 375px 下检查封面。' });
  finish(builder, '已请 Tester 验证。');
  const tester = state().tickets.t2.session;
  receive(tester);
  hb(['ask', '封面在窄屏上有两种处理方式，你想要哪种？', '--option', '保留完整画面', '--option', '铺满首屏'], { session: tester });
  finish(tester, '等用户确认。');
  await reload();

  // 引擎说有一件新事要提醒：只提醒一次。
  assert.deepEqual(world.notices.map((n) => n.title), ['Tester 测试 在问你']);
  assert.deepEqual(world.notices[0].action, { name: 'layout.show', args: { id: 'bots-panel' } });
  await reload();
  assert.equal(world.notices.length, 1);

  shows(/Builder 在看了。[\s\S]*封面在窄屏上有两种处理方式/);
  for (const width of [360, 900]) draw(width);
  await click('bots-tab-tasks');
  shows(/等你回答[\s\S]*Tester 测试 在问你[\s\S]*保留完整画面[\s\S]*铺满首屏/);
  await click('askcard-a1-o0');
  st = state();
  assert.equal(st.asks.a1.answer, '保留完整画面');
  assert.match(st.sessions[tester].outbox.at(-1).text, /保留完整画面/);
  assert.equal(v.snap.asks.length, 0);
});

test('任务详情：补充说明、停止、重新打开；看板：新建卡片、交给调度员、补充、标记完成', async () => {
  await click('bots-tab-tasks');
  await click('ticket-t1-0');
  assert.equal(v.ticket, 't1');
  shows(/修复手机端封面裁切[\s\S]*交代的内容[\s\S]*找到原因并修好，带上测试。[\s\S]*子任务[\s\S]*在窄屏上验证封面/);
  for (const width of [360, 900]) draw(width);
  v.detailInput.set_value('顺便看看平板');
  v.detailInput.emit('submit', { shift: false }, cx);
  await settle(PARKED);
  let st = state();
  assert.match(st.sessions[st.tickets.t1.session].outbox.at(-1).text, /from=user[\s\S]*顺便看看平板/);

  await click('ticket-stop');
  assert.equal(state().tickets.t1.ended.outcome, 'stopped');
  assert.equal(state().tickets.t2.ended.outcome, 'stopped');
  shows(/已停止/);
  await click('ticket-retry');
  assert.equal(state().tickets.t1.ended, null);

  await click('bots-tab-board');
  shows(/手机端封面完整显示/);
  await click('board-new');
  v.cardInput.set_value('给落地页加价格表');
  v.cardInput.emit('submit', {}, cx);
  await settle(PARKED);
  const card = Object.values(state().needs).find((n) => n.title === '给落地页加价格表');
  assert.ok(card?.todo);
  for (const width of [420, 900, 1300]) shows(/待办[\s\S]*给落地页加价格表/, width);

  await click(`need-${card.id}`);
  assert.equal(v.need, card.id);
  await click('need-start');
  st = state();
  const atlas = st.homes.atlas['*'];
  assert.equal(st.sessions[atlas].ctx.need, card.id);
  assert.match(st.sessions[atlas].outbox.at(-1).text, /给落地页加价格表/);
  receive(atlas);
  hb(['assign', 'quill', '--title', '写价格表文案'], { session: atlas, input: '写三档价格的文案。' });
  hb(['assign', 'builder', '--title', '实现价格表'], { session: atlas, input: '按文案实现价格表。' });
  finish(atlas, '两边都安排了。');
  await reload();
  assert.equal(state().needs[card.id].tickets.length, 2);

  // 卡片上有两个任务在做：补充说明交给调度员，带着这张卡片。
  v.detailInput.set_value('价格用人民币');
  v.detailInput.emit('submit', { shift: false }, cx);
  await settle(PARKED);
  st = state();
  assert.match(st.sessions[atlas].outbox.at(-1).text, /价格用人民币[\s\S]*--need OA-2/);
  assert.equal(st.sessions[atlas].ctx.need, card.id);

  await click('need-done');
  assert.equal(state().needs[card.id].closed.outcome, 'done');
  shows(/已完成/);
  await click('need-archive');
  assert.equal(v.need, null);
  assert.ok(state().needs[card.id].archivedAt);
});

test('团队：开场白、设置、记忆；聊天：新话题、打开终端', async () => {
  await click('bots-tab-team');
  await click('cfg-permission-acceptEdits');
  await click('cfg-maxWorking-6');
  assert.equal(state().config.permission, 'acceptEdits');
  assert.equal(state().config.maxWorking, 6);
  v.noteInput.set_value('用户喜欢简短的中文汇报');
  v.noteInput.emit('submit', {}, cx);
  await settle(PARKED);
  const note = state().notes.at(-1);
  assert.equal(note.text, '用户喜欢简短的中文汇报');
  shows(/团队记忆[\s\S]*用户喜欢简短的中文汇报/);
  await click(`note-del-${note.id}`);
  assert.equal(state().notes.length, 0);

  // 用哪个 CLI：专门适配的、Herdr 认识并且装了的，都能直接选；没装的不列。
  shows(/用哪个 CLI[\s\S]*Claude Code[\s\S]*Codex[\s\S]*Pi[\s\S]*Gemini CLI/);
  assert.equal(find(draw(), 'cfg-agent-global-amp'), null);
  await click('cfg-agent-global-codex');
  assert.equal(state().config.agent, 'codex');
  await click('cfg-agent-global-gemini');
  assert.equal(state().config.agent, 'gemini');
  assert.deepEqual(state().config.agents.gemini, { name: 'Gemini CLI', run: ['gemini'] });
  // 自己写一行命令：加进列表并选中；能再拿掉。
  v.agentInput.set_value('aider --no-auto-commits');
  v.agentInput.emit('submit', {}, cx);
  await settle(PARKED);
  assert.equal(state().config.agent, 'aider');
  assert.equal(state().config.agents.aider.line, 'aider --no-auto-commits');
  assert.ok(find(draw(), 'cfg-agent-global-aider'));
  await click('cfg-agent-forget-aider');
  assert.equal(state().config.agent, 'claude');
  assert.equal(find(draw(), 'cfg-agent-global-aider'), null);
  // 第一个词是专门适配的 CLI：当作给它换启动命令；可以恢复默认。
  v.agentInput.set_value('codex -m gpt-x');
  v.agentInput.emit('submit', {}, cx);
  await settle(PARKED);
  assert.deepEqual(state().config.agents.codex, { run: ['codex', '-m', 'gpt-x'] });
  assert.equal(state().config.agent, 'codex');
  shows(/Codex（改过启动命令）/);
  await click('cfg-agent-forget-codex');
  assert.equal(state().config.agents.codex, undefined);
  assert.equal(state().config.agent, 'codex');
  await click('cfg-agent-global-claude');
  // 给某个 bot 单独指定，再改回默认。
  await click('cfg-perbot');
  await click('cfg-agent-builder-pi');
  assert.equal(state().config.bots.builder.agent, 'pi');
  shows(/Builder 开发[\s\S]*负责人[\s\S]*Pi/);
  await click('cfg-agent-builder-default');
  assert.equal(state().config.bots.builder.agent, undefined);
  await click('cfg-perbot');

  // 终端开在哪：默认是固定工作空间；可以换目录，也可以改回项目目录。
  shows(new RegExp(`终端开在哪[\\s\\S]*固定工作空间[\\s\\S]*${HOME}-workspace`));
  world.picked = path.join(tmp, 'office');
  await click('cfg-workspace-pick');
  assert.equal(state().config.workspace, path.join(tmp, 'office'));
  assert.equal(v.snap.workspace, path.join(tmp, 'office'));
  world.picked = null;
  await click('cfg-workspace-pick');
  assert.equal(state().config.workspace, path.join(tmp, 'office'));
  await click('cfg-home-project');
  assert.equal(state().config.home, 'project');
  assert.equal(find(draw(), 'cfg-workspace-pick'), null);
  await click('cfg-home-workspace');
  assert.equal(state().config.home, 'workspace');

  await click('team-kick-content');
  assert.equal(v.tab, 'chat');
  assert.equal(v.bot, 'atlas');
  let st = state();
  const atlas = st.homes.atlas['*'];
  assert.equal(st.sessions[atlas].outbox.at(-1).text.includes(v.snap.teams.find((t) => t.id === 'content').kickoff), true);

  // 直接找成员聊天，再开新话题：旧会话结束。
  await click('bots-tab-team');
  await click('member-quill');
  assert.equal(v.bot, 'quill');
  v.composer.set_value('帮我想三个标题');
  v.composer.emit('submit', { shift: false }, cx);
  await settle(PARKED);
  st = state();
  const quill = st.homes.quill[Object.values(st.projects)[0].id];
  assert.ok(st.sessions[quill].terminal);
  world.runs.length = 0;
  await click('chat-term');
  await click('chat-pin');
  assert.deepEqual(world.runs, [
    { name: 'terminal.peek', args: { terminal: st.sessions[quill].terminal } },
    { name: 'terminal.keep', args: { terminal: st.sessions[quill].terminal } },
  ]);
  await click('chat-topic');
  assert.equal(state().sessions[quill].ended.by, 'user');
});

test('标签栏按钮：显示等你处理的数量，点一下开关面板；命令面板的命令会切换视图', async () => {
  const { default: Bots } = await import('../mods/bots/main.js');
  const panelWaiters = new Set(world.waiters);
  world.props = { part: 'button' };
  const b = new Bots();
  b.init({}, cx);
  PARKED += 2; // 按钮那份拷贝自己也有两个一直挂着的循环
  await settle(PARKED);
  world.props = {};
  assert.equal(b.waiting, 0);
  assert.match(text(b.render()), /Bots/);
  world.runs.length = 0;
  find(b.render(), 'panel-bots').handlers.on_click({}, cx);
  assert.deepEqual(world.runs, [{ name: 'layout.toggle', args: { id: 'bots-panel' } }]);

  // 面板收着：命令只到按钮。它打开面板，面板一画出来就切到那个视图。
  world.runs.length = 0;
  world.layout.children[0].hidden = true;
  await click('bots-tab-chat');
  const toButton = world.waiters.findIndex((w) => !panelWaiters.has(w));
  world.waiters.splice(toButton, 1)[0]('tasks');
  await settle(PARKED);
  assert.deepEqual(world.runs, [{ name: 'layout.show', args: { id: 'bots-panel' } }]);
  assert.equal(v.tab, 'chat');
  world.layout.children[0].hidden = false;
  draw();
  await settle(PARKED);
  assert.equal(v.tab, 'tasks');

  // 面板开着：面板自己接，按钮不再多事。
  world.runs.length = 0;
  world.waiters.splice(0).forEach((resolve) => resolve('board'));
  await settle(PARKED);
  assert.equal(v.tab, 'board');
  assert.deepEqual(world.runs, []);
});

test('过程：正在做的显示最近几步，展开看全部；做完的收在消息上，点开才读', async () => {
  world.props = {};
  await click('bots-tab-chat');
  v.selectBot('builder', cx);
  await settle(PARKED);
  v.composer.set_value('看看测试为什么失败');
  v.composer.emit('submit', { shift: false }, cx);
  await settle(PARKED);
  const session = Object.values(state().sessions).filter((s) => s.bot === 'builder' && s.kind === 'home').at(-1).id;
  const file = path.join(tmp, 'transcript.jsonl');
  let n = 0;
  const row = (type, content) => fs.appendFileSync(file, `${JSON.stringify({ type, uuid: `u${++n}`, timestamp: new Date().toISOString(), message: { role: type, content } })}\n`);
  hook(session, 'prompt', { session_id: 'c', transcript_path: file, prompt: state().sessions[session].outbox.map((i) => i.text).join('\n') });
  for (let i = 1; i <= 4; i++) {
    row('assistant', [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: `echo step-${i}` } }]);
    if (i < 4) row('user', [{ type: 'tool_result', tool_use_id: `t${i}`, content: `output-${i}` }]);
  }
  await reload();
  // 收起：只有最近三步，没有输出。
  shows(/第 4 步/);
  shows(/echo step-4/);
  assert.doesNotMatch(text(draw()), /echo step-1/);
  // 展开：四步都在；点开一步看到命令和输出。
  await click(`steps-toggle-${session}`);
  shows(/echo step-1/);
  assert.doesNotMatch(text(draw()), /output-2/);
  await click(`step-live-${session}-t2`);
  shows(/output-2/);
  await click(`steps-toggle-${session}`);
  assert.doesNotMatch(text(draw()), /echo step-1/);

  // 做完：消息上有一行摘要，点开读出这一轮的步骤。
  row('user', [{ type: 'tool_result', tool_use_id: 't4', content: 'boom', is_error: true }]);
  finish(session, '是路径写错了，已经修好。');
  await reload();
  const m = v.chat.messages.at(-1);
  assert.equal(m.run.steps, 4);
  shows(/过程 · 4 步 · 用时/);
  assert.doesNotMatch(text(draw()), /echo step-4/);
  await click(`run-${m.id}`);
  shows(/echo step-4/);
  shows(/出错/);
  await click(`run-${m.id}`);
  assert.doesNotMatch(text(draw()), /echo step-4/);
});

test('交付的文件：点开是 Herdr 里的预览弹窗，可以切源码、进文件夹、留成标签页', async () => {
  const session = Object.values(state().sessions).filter((s) => s.bot === 'builder' && s.kind === 'home').at(-1).id;
  const dir = path.join(tmp, '交付');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'moves.csv'), '文件,去处\n1.png,图片\n');
  fs.writeFileSync(path.join(dir, 'README.md'), '# 怎么退回\n\n运行 undo。\n');
  receive(session);
  hb(['present', path.join(dir, 'moves.csv'), dir], { session });
  finish(session, '整理好了。');
  await reload();
  const m = v.chat.messages.at(-1);
  world.overlays.length = 0;
  await click(`file-${m.id}-0`);
  assert.equal(world.overlays[0].mod, 'bots');
  assert.equal(world.overlays[0].kind, 'dialog');
  assert.deepEqual(world.overlays[0].props, { part: 'preview', path: path.join(dir, 'moves.csv') });

  // 弹窗是同一个 mod 的另一份拷贝。
  const { default: Bots } = await import('../mods/bots/main.js');
  const open = async (props) => { world.props = { overlay: 'o9', ...props }; const p = new Bots(); p.init({}, cx); await settle(PARKED); return p; };
  const press = async (p, id) => { const node = find(p.render(), id); assert.ok(node, `预览里没有 ${id}`); node.handlers.on_click({}, cx); await settle(PARKED); };
  let p = await open(world.overlays[0].props);
  assert.match(text(p.render()), /moves\.csv/);
  assert.match(text(p.render()), /文件 去处/);
  assert.match(text(p.render()), /1 行 × 2 列/);
  await press(p, 'preview-source');
  assert.match(text(p.render()), /文件,去处\n1\.png,图片/);
  await press(p, 'preview-look');
  assert.match(text(p.render()), /1 行 × 2 列/);
  world.runs.length = 0;
  world.closed.length = 0;
  await press(p, 'preview-pin');
  assert.deepEqual(world.runs, [{ name: 'tab.new', args: { mod: 'bots', props: { part: 'preview', path: path.join(dir, 'moves.csv') }, name: '预览：moves.csv' } }]);
  assert.deepEqual(world.closed, ['o9']);

  // 文件夹：点进去看里面的文件，再返回。
  p = await open({ part: 'preview', path: dir });
  assert.match(text(p.render()), /README\.md/);
  await press(p, `entry-${p.file.entries.findIndex((e) => e.name === 'README.md')}`);
  assert.match(text(p.render()), /运行 undo/);
  await press(p, 'preview-back');
  assert.equal(p.file.kind, 'folder');
  assert.equal(p.trail.length, 0);
  // 文件没了：说清楚，不报错。
  p = await open({ part: 'preview', path: path.join(dir, 'gone.txt') });
  assert.match(text(p.render()), /已经不在这个位置/);
  world.props = {};
});
