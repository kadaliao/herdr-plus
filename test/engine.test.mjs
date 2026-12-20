/**
 * 整条协作链路的测试：不启动真实终端，用一个假的 hc 记录调用，钩子由测试直接触发。
 * 运行：node --test test/
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ENGINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../mods/bots/engine');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-test-'));
const HOME = path.join(tmp, 'data');
const CALLS = path.join(tmp, 'hc-calls.jsonl');
const FAKE_HC = path.join(tmp, 'hc');
const FAKE_CLAUDE = path.join(tmp, 'claude');
const PROJECT = path.join(tmp, 'orbit-app');
// 固定工作空间：数据目录不在标准位置时，跟在数据目录旁边。
const WORKSPACE = `${HOME}-workspace`;
// 不读真实用户目录里的设置；别的 CLI 用假的可执行文件。
const USER_HOME = path.join(tmp, 'home');
const BIN = path.join(tmp, 'bin');
const LS = path.join(tmp, 'ls.json');
const SCREEN = path.join(tmp, 'screen.txt');

before(() => {
  fs.mkdirSync(PROJECT, { recursive: true });
  fs.mkdirSync(USER_HOME, { recursive: true });
  fs.mkdirSync(BIN, { recursive: true });
  fs.writeFileSync(FAKE_CLAUDE, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  for (const name of ['codex', 'pi', 'opencode', 'gemini']) fs.writeFileSync(path.join(BIN, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // 假 hc：run 返回递增的终端地址，send/keys/kill 成功，ls 报告所有启动过的终端都在工作
  //（ls.json 里可以给某个终端指定别的状态，"gone" 表示它已经没了），read 打印 screen.txt。
  fs.writeFileSync(FAKE_HC, `#!/bin/sh
calls=${JSON.stringify(CALLS)}
n=$(grep -c '"run"' "$calls" 2>/dev/null || true)
node -e 'require("fs").appendFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)) + "\\n")' "$calls" "$@"
case "$1" in
  run) echo "{\\"address\\":\\"t$((n + 1))\\",\\"state\\":\\"live\\"}" ;;
  ls) node -e '
    const fs = require("fs");
    const rows = fs.readFileSync(process.argv[1], "utf8").trim().split("\\n").map((l) => JSON.parse(l));
    let n = 0; const terminals = [];
    let status = {}; try { status = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); } catch {}
    for (const r of rows) if (r[0] === "run") { const address = "t" + (++n); if (status[address] !== "gone") terminals.push({ address, name: "hb-x", state: "live", status: address in status ? status[address] : "working" }); }
    console.log(JSON.stringify({ terminals }));' "$calls" ${JSON.stringify(LS)} ;;
  read) cat ${JSON.stringify(SCREEN)} 2>/dev/null ;;
  *) echo '{}' ;;
esac
`, { mode: 0o755 });
});

function hb(args, { session, input } = {}) {
  const env = { ...process.env, HOME: USER_HOME, PATH: `${BIN}:${process.env.PATH}`, HB_HOME: HOME, HB_HC: FAKE_HC, HB_CLAUDE: FAKE_CLAUDE, HB_SYNC_FLUSH: '1', HB_SETTLE_MS: '0' };
  delete env.HB_SESSION;
  delete env.HB_WORKSPACE;
  if (session) env.HB_SESSION = session;
  const r = spawnSync(process.execPath, [path.join(ENGINE, 'cli.mjs'), ...args], { encoding: 'utf8', env, input: input ?? '' });
  return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) };
}

const state = () => JSON.parse(fs.readFileSync(path.join(HOME, 'state.json'), 'utf8'));
/** 直接改状态文件（把时间拨回去之类）。 */
const patchState = (fn) => { const st = state(); fn(st); fs.writeFileSync(path.join(HOME, 'state.json'), JSON.stringify(st)); };
const runFile = (session, name) => fs.readFileSync(path.join(HOME, 'run', session, name), 'utf8');
const snap = (chat) => hb(['snapshot', ...(chat ? ['--chat', chat] : [])]).json();
const calls = () => fs.readFileSync(CALLS, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const hook = (session, event, payload) => hb(['hook', event], { session, input: JSON.stringify(payload) });
/** 模拟 CLI 收到了排队的消息并跑完一轮。 */
function turn(session, reply) {
  const s = state().sessions[session];
  const pending = s.outbox.filter((i) => !i.deliveredAt).map((i) => i.text).join('\n');
  hook(session, 'prompt', { session_id: `claude-${session}`, prompt: pending });
  hook(session, 'stop', { last_assistant_message: reply });
}

test('用户 → 调度员 → 负责人 → 队友 → 汇报回流', () => {
  // 用户给调度员发消息：启动 Atlas 的终端，消息显示为排队中。
  const sent = hb(['send', 'atlas', '--cwd', PROJECT, '--space', 'orbit-app', '--json', '--', '修复手机端封面裁切']).json();
  assert.equal(sent.ok, true);
  assert.equal(sent.project, 'OA');
  const atlas = sent.session;
  let st = state();
  assert.equal(st.sessions[atlas].terminal, 't1');
  const run = calls().find((c) => c[0] === 'run');
  assert.ok(run.includes('--no-parent'));
  assert.deepEqual(run.slice(-2), ['/bin/sh', path.join(HOME, 'run', atlas, 'launch.sh')]);
  const first = fs.readFileSync(path.join(HOME, 'run', atlas, 'first.txt'), 'utf8');
  assert.match(first, /^\[hb:m\d+ from=user project=OA /);
  assert.match(fs.readFileSync(path.join(HOME, 'run', atlas, 'prompt.md'), 'utf8'), /你是调度员/);
  assert.equal(snap('atlas').chat.messages.at(-1).pending, true);
  // 终端开在固定的工作空间里，不在项目目录里；工作空间里有一份给 CLI 读的说明。
  assert.equal(run[run.indexOf('--cwd') + 1], WORKSPACE);
  assert.ok(runFile(atlas, 'launch.sh').includes(`cd '${WORKSPACE}'`));
  assert.match(fs.readFileSync(path.join(WORKSPACE, 'AGENTS.md'), 'utf8'), /Herdr Bots 的工作空间/);
  assert.equal(snap().workspace, WORKSPACE);

  // 调度员收到消息：排队中消失。
  hook(atlas, 'prompt', { session_id: 'c-atlas', prompt: first });
  assert.equal(snap('atlas').chat.messages.at(-1).pending, false);

  // 调度员绕过负责人直接派给成员：被拒绝。
  const refused = hb(['assign', 'tester', '--title', '测试封面'], { session: atlas, input: '测一下' });
  assert.equal(refused.code, 1);
  assert.match(refused.err, /由 @builder 负责/);

  // 派给负责人：开任务、建需求卡片。
  const a1 = hb(['assign', 'builder', '--title', '修复封面裁切', '--need', '手机端封面完整显示'], { session: atlas, input: '手机端首页封面被裁掉了，修好它。' });
  assert.equal(a1.code, 0, a1.err);
  assert.match(a1.out, /已开任务 t1 → @builder（需求 OA-1）/);
  hook(atlas, 'stop', { last_assistant_message: 'Builder 在看了，修好后直接告诉你。' });
  st = state();
  const t1 = st.tickets.t1;
  assert.equal(t1.relay, false);
  assert.equal(st.sessions[t1.session].terminal, 't2');
  assert.ok(calls().filter((c) => c[0] === 'run')[1].includes('--parent'));
  let s = snap('atlas');
  assert.equal(s.needs[0].ref, 'OA-1');
  assert.equal(s.needs[0].column, 'working');
  assert.deepEqual(s.chat.messages.map((m) => m.kind), ['topic', 'user', 'delegate', 'reply']);
  assert.match(fs.readFileSync(path.join(HOME, 'run', t1.session, 'first.txt'), 'utf8'), /用户的原话：\n修复手机端封面裁切/);
  // 干活的会话：项目用绝对路径访问。读项目文件不用问；没开「自动接受编辑」时改文件照常要批准。
  const rules = JSON.parse(runFile(t1.session, 'settings.json')).permissions.allow;
  assert.ok(rules.includes(`Read(/${PROJECT}/**)`));
  assert.equal(rules.some((r) => r.startsWith('Edit(')), false);
  assert.equal(JSON.parse(runFile(atlas, 'settings.json')).permissions.allow.some((r) => r.startsWith('Read(')), false);
  const rulesText = runFile(t1.session, 'prompt.md');
  assert.match(rulesText, /## 工作空间和项目/);
  assert.ok(rulesText.includes(`cd ${PROJECT} && …`));
  assert.ok(runFile(t1.session, 'launch.sh').includes(`export HB_PROJECT_DIR='${PROJECT}'`));

  // 负责人在任务里找两个队友：子任务不单独算进卡片，汇报回到负责人。
  const builder = t1.session;
  hook(builder, 'prompt', { session_id: 'c-builder', prompt: fs.readFileSync(path.join(HOME, 'run', builder, 'first.txt'), 'utf8') });
  assert.equal(hb(['assign', 'tester', '--title', '测试封面裁切'], { session: builder, input: '在 375px 宽度下检查封面。' }).code, 0);
  assert.equal(hb(['assign', 'review', '--title', '审查 diff'], { session: builder, input: '审查 cover.css 的改动。' }).code, 0);
  hook(builder, 'stop', { last_assistant_message: '已请 Tester 和 Review 检查，等结果。' });
  st = state();
  assert.equal(st.tickets.t1.ended, null);
  assert.equal(st.tickets.t1.reports.at(-1).status, 'progress');
  assert.equal(st.tickets.t2.parent, 't1');
  assert.deepEqual(st.needs.n1.tickets, ['t1']);
  assert.equal(snap().needs[0].progress.total, 3);

  // 队友提问：卡片进「等你处理」，回答后回到进行中。
  const tester = st.tickets.t2.session;
  hook(tester, 'prompt', { session_id: 'c-tester', prompt: fs.readFileSync(path.join(HOME, 'run', tester, 'first.txt'), 'utf8') });
  assert.equal(hb(['ask', '封面要保留完整画面还是铺满首屏？', '--option', '保留完整画面', '--option', '铺满首屏'], { session: tester }).code, 0);
  hook(tester, 'stop', { last_assistant_message: '等用户确认裁切方式。' });
  s = snap('atlas');
  assert.equal(s.needs[0].column, 'waiting');
  assert.equal(s.asks.length, 1);
  assert.equal(s.asks[0].ref, 'OA-1');
  assert.equal(s.tickets.find((t) => t.id === 't2').stage, 'question');
  assert.equal(hb(['answer', s.asks[0].id, '--json', '--', '保留完整画面']).json().ok, true);
  assert.equal(snap().needs[0].column, 'working');
  const answerSend = calls().filter((c) => c[0] === 'send').at(-1);
  assert.equal(answerSend[1], 't3');
  assert.match(answerSend[2], /from=user re=a1\]\n保留完整画面/);

  // 两个子任务完成：各自的汇报发进负责人的终端。
  turn(tester, '通过：375px 下封面完整显示，检查了 3 种机型。');
  const review = state().tickets.t3.session;
  turn(review, '批准：没有发现正确性或安全问题。');
  st = state();
  assert.equal(st.tickets.t2.ended.outcome, 'done');
  assert.equal(st.tickets.t3.ended.outcome, 'done');
  const toBuilder = calls().filter((c) => c[0] === 'send' && c[1] === 't2').map((c) => c[2]);
  assert.equal(toBuilder.length, 2);
  assert.match(toBuilder[0], /from=@tester ticket=t2 status=done/);
  assert.match(toBuilder[1], /from=@review ticket=t3 status=done/);

  // 负责人汇总一次：结果直接显示在用户和调度员的聊天里，调度员只收到一条不叫醒它的通知。
  turn(builder, '封面裁切已修复：改了 cover.css 的 object-fit，Tester 在 3 种机型上验证通过。');
  st = state();
  assert.equal(st.tickets.t1.ended.outcome, 'done');
  s = snap('atlas');
  assert.equal(s.needs[0].column, 'done');
  assert.deepEqual(s.needs[0].progress, { done: 3, total: 3 });
  const report = s.chat.messages.filter((m) => m.kind === 'report' && !m.quiet).at(-1);
  assert.equal(report.from, 'builder');
  assert.match(report.text, /封面裁切已修复/);
  assert.equal(st.sessions[atlas].notes.length, 1);
  assert.equal(calls().filter((c) => c[0] === 'send' && c[1] === 't1').length, 0);
  assert.equal(s.bots.find((b) => b.id === 'atlas').unread > 0, true);

  // 用户接着说：通知跟着下一条消息一起发给调度员。
  hb(['send', 'atlas', '--cwd', PROJECT, '--json', '--', '谢谢']);
  const toAtlas = calls().filter((c) => c[0] === 'send' && c[1] === 't1').at(-1)[2];
  assert.match(toAtlas, /^\[hb note\] @builder 已把任务 t1/);
  assert.match(toAtlas, /\[hb:m\d+ from=user project=OA [^\]]*\]\n谢谢/);
});

test('看板卡片、停止任务、话题和记忆', () => {
  const made = hb(['need', 'new', '--cwd', PROJECT, '--title', '写一篇发布说明', '--json']).json();
  assert.equal(made.ref, 'OA-2');
  assert.equal(snap().needs.find((n) => n.ref === 'OA-2').column, 'todo');
  assert.equal(hb(['need', 'start', 'OA-2', '--json']).json().ok, true);
  let st = state();
  const atlas = st.homes.atlas['*'];
  assert.equal(st.sessions[atlas].ctx.need, made.need);

  // 调度员为这张卡片派活：任务算在这张卡片上，不新建卡片。
  hook(atlas, 'prompt', { session_id: 'c-atlas', prompt: st.sessions[atlas].outbox.at(-1).text });
  assert.equal(hb(['assign', 'quill', '--title', '写发布说明'], { session: atlas, input: '为 1.0 写发布说明。' }).code, 0);
  st = state();
  assert.deepEqual(st.needs[made.need].tickets, ['t4']);
  assert.equal(Object.keys(st.needs).length, 2);

  // 用户停掉任务：卡片变成已取消。
  assert.equal(hb(['ticket', 't4', 'stop', '--json']).json().ok, true);
  assert.equal(snap().needs.find((n) => n.ref === 'OA-2').column, 'stopped');

  // 直接和成员聊天：每个项目一个会话；新话题会结束旧会话。
  const b1 = hb(['send', 'builder', '--cwd', PROJECT, '--json', '--', '看看测试为什么挂了']).json();
  const b2 = hb(['send', 'builder', '--cwd', PROJECT, '--json', '--', '另外更新 README']).json();
  assert.equal(b1.session, b2.session);
  hb(['topic', 'builder', '--cwd', PROJECT, '--json']);
  const b3 = hb(['send', 'builder', '--cwd', PROJECT, '--json', '--', '新的问题']).json();
  assert.notEqual(b3.session, b1.session);
  assert.equal(state().sessions[b1.session].ended.by, 'user');

  // 记忆：写进下一个会话的系统提示；像密钥的内容不记。
  assert.equal(hb(['note', '--scope', 'team', '--json', '--', '用户喜欢简短的中文汇报']).json().ok, true);
  assert.equal(hb(['note', '--scope', 'team', '--json', '--', 'sk-abcdefghijklmnopqrstuvwxyz123456']).json().ok, false);
  hb(['topic', 'builder', '--cwd', PROJECT, '--json']);
  const b4 = hb(['send', 'builder', '--cwd', PROJECT, '--json', '--', '你好']).json();
  assert.match(fs.readFileSync(path.join(HOME, 'run', b4.session, 'prompt.md'), 'utf8'), /用户喜欢简短的中文汇报/);
});

test('对账：终端没了的任务标记为卡住，重试会恢复原来的会话', () => {
  const a = hb(['send', 'atlas', '--cwd', PROJECT, '--json', '--', '调研竞品定价']).json();
  hook(a.session, 'prompt', { session_id: 'c-atlas', prompt: state().sessions[a.session].outbox.at(-1).text });
  assert.equal(hb(['assign', 'quill', '--title', '竞品定价调研'], { session: a.session, input: '整理三家竞品的定价。' }).code, 0);
  let st = state();
  const id = Object.keys(st.tickets).at(-1);
  const sid = st.tickets[id].session;
  hook(sid, 'prompt', { session_id: 'claude-quill', prompt: fs.readFileSync(path.join(HOME, 'run', sid, 'first.txt'), 'utf8') });
  // 把这个终端从假 hc 的列表里拿掉：重写调用记录，去掉它的 run。
  const address = state().sessions[sid].terminal;
  const rows = calls();
  let n = 0;
  fs.writeFileSync(CALLS, rows.filter((r) => !(r[0] === 'run' && `t${++n}` === address)).map((r) => JSON.stringify(r)).join('\n') + '\n');
  hb(['tick', '--json']);
  st = state();
  assert.equal(st.sessions[sid].terminal, null);
  assert.equal(snap().tickets.find((t) => t.id === id).stage, 'stalled');
  assert.equal(snap().needs[0].column, 'waiting');
  assert.equal(hb(['ticket', id, 'retry', '--json']).json().ok, true);
  st = state();
  assert.ok(st.sessions[sid].terminal);
  assert.match(fs.readFileSync(path.join(HOME, 'run', sid, 'launch.sh'), 'utf8'), /--resume 'claude-quill'/);
  assert.equal(snap().tickets.find((t) => t.id === id).stage, 'working');
});

test('shutdown：关掉所有终端后不会自己重启，用户再操作才继续', () => {
  // 上一个测试留下了开着的终端；再给 Builder 发一条还没送到的消息。
  const sent = hb(['send', 'builder', '--cwd', PROJECT, '--json', '--', '还在吗']).json();
  const before = calls().filter((c) => c[0] === 'run').length;
  const closed = hb(['shutdown', '--json']).json().closed;
  assert.ok(closed >= 1);
  assert.equal(Object.values(state().sessions).filter((s) => s.terminal).length, 0);
  hb(['tick', '--json']);
  hb(['flush', '--json']);
  assert.equal(calls().filter((c) => c[0] === 'run').length, before);
  // 用户再发一条：暂停解除，没送到的消息和新消息一起送。
  hb(['send', 'builder', '--cwd', PROJECT, '--json', '--', '继续吧']);
  assert.equal(calls().filter((c) => c[0] === 'run').length > before, true);
  assert.ok(state().sessions[sent.session].terminal);
  assert.equal(state().paused, undefined);
});

test('固定工作空间：自动接受编辑时放行项目目录的修改；也可以改回开在项目目录里', () => {
  hb(['config', 'global', 'permission', 'acceptEdits']);
  hb(['topic', 'tester', '--cwd', PROJECT, '--json']);
  const a = hb(['send', 'tester', '--cwd', PROJECT, '--json', '--', '跑一下测试']).json();
  assert.ok(JSON.parse(runFile(a.session, 'settings.json')).permissions.allow.includes(`Edit(/${PROJECT}/**)`));
  assert.match(runFile(a.session, 'launch.sh'), /--permission-mode acceptEdits/);
  hb(['config', 'global', 'permission', 'default']);

  // 「跟随 CLI」时看用户自己的 Claude Code 默认模式。
  fs.mkdirSync(path.join(USER_HOME, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(USER_HOME, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } }));
  hb(['topic', 'tester', '--cwd', PROJECT, '--json']);
  const b = hb(['send', 'tester', '--cwd', PROJECT, '--json', '--', '再跑一次']).json();
  assert.ok(JSON.parse(runFile(b.session, 'settings.json')).permissions.allow.includes(`Edit(/${PROJECT}/**)`));
  assert.doesNotMatch(runFile(b.session, 'launch.sh'), /--permission-mode/);
  fs.rmSync(path.join(USER_HOME, '.claude'), { recursive: true });

  // 换一个工作空间；相对路径不收。
  const other = path.join(tmp, 'office');
  assert.equal(hb(['config', 'global', 'workspace', 'office']).code, 1);
  assert.equal(hb(['config', 'global', 'workspace', other, '--json']).json().ok, true);
  hb(['topic', 'tester', '--cwd', PROJECT, '--json']);
  const c = hb(['send', 'tester', '--cwd', PROJECT, '--json', '--', '换地方了']).json();
  assert.equal(state().sessions[c.session].launchDir, other);
  assert.ok(fs.existsSync(path.join(other, 'AGENTS.md')));
  hb(['config', 'global', 'workspace', '']);

  // 开在项目目录里：和以前一样，不需要额外放行，提示词也按项目目录写。
  hb(['config', 'global', 'home', 'project']);
  hb(['topic', 'tester', '--cwd', PROJECT, '--json']);
  const d = hb(['send', 'tester', '--cwd', PROJECT, '--json', '--', '回项目目录']).json();
  const run = calls().filter((r) => r[0] === 'run').at(-1);
  assert.equal(run[run.indexOf('--cwd') + 1], PROJECT);
  assert.equal(JSON.parse(runFile(d.session, 'settings.json')).permissions.allow.some((r) => r.startsWith('Read(')), false);
  assert.match(runFile(d.session, 'prompt.md'), /这个会话在项目 OA（orbit-app）的目录里工作/);
  hb(['config', 'global', 'home', 'workspace']);

  // 设置改回工作空间以后，这个会话下一次启动终端就搬过去；目录变了，原来的对话接不上，从头开始并说明。
  hook(d.session, 'prompt', { session_id: 'claude-tester', prompt: runFile(d.session, 'first.txt') });
  hook(d.session, 'stop', { last_assistant_message: '在。' });
  hb(['shutdown', '--json']);
  hb(['send', 'tester', '--cwd', PROJECT, '--json', '--', '继续']);
  assert.equal(state().sessions[d.session].launchDir, WORKSPACE);
  assert.doesNotMatch(runFile(d.session, 'launch.sh'), /--resume/);
  assert.match(runFile(d.session, 'first.txt'), /^\[hb note\] 这个会话的终端重新启动过，之前的对话已经不在了/);
});

test('想用什么 CLI 用什么：Codex、Pi、OpenCode 和自己写的命令', () => {
  // 不认识的名字要给出启动命令。
  const bad = hb(['config', 'global', 'agent', 'nonsense']);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /--line/);
  assert.deepEqual(snap().agents.filter((a) => a.source === 'builtin').map((a) => a.id), ['claude', 'codex', 'pi', 'opencode']);

  // Codex：角色和规则放在第一条消息前面；一轮结束由它的 notify 交回来；重启终端用 codex resume 接上。
  assert.equal(hb(['config', 'builder', 'agent', 'codex', '--json']).json().ok, true);
  assert.equal(snap().bots.find((b) => b.id === 'builder').config.agent, 'codex');
  // 换了启动命令也还是带着 --no-daemon。
  hb(['config', 'builder', 'agent', '--line', 'codex --search']);
  assert.deepEqual(state().config.agents.codex, { run: ['codex', '--search'] });
  hb(['topic', 'builder', '--cwd', PROJECT, '--json']);
  const c2 = hb(['send', 'builder', '--cwd', PROJECT, '--json', '--', '换了参数']).json();
  assert.ok(runFile(c2.session, 'launch.sh').includes(`exec '${path.join(BIN, 'codex')}' '--search' '--no-daemon' -c `));
  assert.equal(snap().agents.find((a) => a.id === 'codex').changed, true);
  hb(['config', 'agent-forget', 'codex']);
  assert.equal(snap().bots.find((b) => b.id === 'builder').config.agent, 'codex');
  hb(['topic', 'builder', '--cwd', PROJECT, '--json']);
  const c = hb(['send', 'builder', '--cwd', PROJECT, '--json', '--', '用 codex 看看']).json();
  let launch = runFile(c.session, 'launch.sh');
  assert.ok(launch.includes(`exec '${path.join(BIN, 'codex')}' '--no-daemon' -c 'notify=["/bin/sh",`));
  assert.ok(launch.includes(`--add-dir '${PROJECT}' --add-dir '${HOME}'`));
  assert.match(runFile(c.session, 'first.txt'), /^下面是你在这个会话里的角色和协作规则[\s\S]*---\n\n\[hb:m\d+ from=user/);
  let s = state().sessions[c.session];
  assert.equal(s.agent, 'codex');
  assert.equal(s.busy, true);
  assert.equal(s.outbox.at(-1).deliveredAt > 0, true);
  assert.equal(snap('builder').chat.messages.at(-1).pending, false);
  // Codex 给会话起标题是另一条对话，也会触发 notify：不算这个会话的答复。
  const shown = snap('builder').chat.messages.length;
  hb(['hook', 'codex-notify', JSON.stringify({ type: 'agent-turn-complete', 'thread-id': 'thread-title', 'input-messages': ['Generate a concise title'], 'last-assistant-message': '{"title":"看看"}' })], { session: c.session });
  assert.equal(snap('builder').chat.messages.length, shown);
  assert.equal(state().sessions[c.session].busy, true);
  hb(['hook', 'codex-notify', JSON.stringify({ type: 'agent-turn-complete', 'thread-id': 'thread-1', 'input-messages': [runFile(c.session, 'first.txt')], 'last-assistant-message': '看过了，没问题。' })], { session: c.session });
  assert.match(snap('builder').chat.messages.at(-1).text, /看过了，没问题/);
  assert.equal(state().sessions[c.session].turns, 1);
  assert.equal(state().sessions[c.session].agentSession, 'thread-1');
  hb(['shutdown', '--json']);
  hb(['send', 'builder', '--cwd', PROJECT, '--json', '--', '接着说']);
  launch = runFile(c.session, 'launch.sh');
  assert.match(launch, /'--no-daemon' resume -c 'notify=.*'thread-1' "\$\(cat /);
  assert.match(runFile(c.session, 'first.txt'), /^\[hb:m\d+ from=user/);

  // Pi：规则走系统提示参数；答复要它自己用 hb reply 交；忙的时候新消息先排队，交了话再发。
  hb(['config', 'tester', 'agent', 'pi']);
  hb(['topic', 'tester', '--cwd', PROJECT, '--json']);
  const p = hb(['send', 'tester', '--cwd', PROJECT, '--json', '--', '用 pi 测一下']).json();
  launch = runFile(p.session, 'launch.sh');
  const sessionId = state().sessions[p.session].agentSession;
  assert.ok(launch.includes(`exec '${path.join(BIN, 'pi')}' --append-system-prompt '${path.join(HOME, 'run', p.session, 'prompt.md')}' --session-id '${sessionId}'`));
  assert.match(runFile(p.session, 'prompt.md'), /## 怎么把话交出去（最重要）[\s\S]*hb reply <<'EOF'/);
  assert.match(runFile(p.session, 'first.txt'), /^\[hb:m\d+ from=user/);
  const sends = () => calls().filter((r) => r[0] === 'send' && r[1] === state().sessions[p.session].terminal);
  hb(['send', 'tester', '--cwd', PROJECT, '--json', '--', '顺便看看覆盖率']);
  assert.equal(sends().length, 0);
  assert.equal(hb(['reply'], { session: p.session, input: '' }).code, 1);
  const replied = hb(['reply'], { session: p.session, input: '测过了：42 个用例全部通过。' });
  assert.equal(replied.code, 0, replied.err);
  assert.match(snap('tester').chat.messages.filter((m) => m.kind === 'reply').at(-1).text, /42 个用例全部通过/);
  assert.equal(sends().length, 1);
  assert.match(sends()[0][2], /^\[hb:m\d+ from=user[^\]]*\]\n顺便看看覆盖率/);
  // 没什么可说：不显示。
  const before = snap('tester').chat.messages.length;
  assert.equal(hb(['reply', 'NO_REPLY'], { session: p.session }).code, 0);
  assert.equal(snap('tester').chat.messages.length, before);
  assert.equal(state().sessions[p.session].busy, false);
  // hb brief 把规则再打印一遍。
  assert.match(hb(['brief'], { session: p.session }).out, /你是 Tester[\s\S]*怎么把话交出去/);
  // 重启终端：用同一个会话 id 接上。
  hb(['shutdown', '--json']);
  hb(['send', 'tester', '--cwd', PROJECT, '--json', '--', '还在吗']);
  assert.ok(runFile(p.session, 'launch.sh').includes(`--session-id '${sessionId}'`));
  assert.doesNotMatch(runFile(p.session, 'first.txt'), /之前的对话已经不在了/);

  // OpenCode：规则放在第一条消息前面，用 --prompt 交进去。
  hb(['config', 'review', 'agent', 'opencode']);
  const o = hb(['send', 'review', '--cwd', PROJECT, '--json', '--', '审一下这个改动']).json();
  assert.ok(runFile(o.session, 'launch.sh').includes(`exec '${path.join(BIN, 'opencode')}'  --prompt "$(cat `));
  // 它访问启动目录以外的地方要问：给这个会话放行项目目录。
  const exported = runFile(o.session, 'launch.sh').match(/export OPENCODE_CONFIG_CONTENT='(.*)'\n/)[1];
  assert.equal(JSON.parse(exported).permission.external_directory[`${PROJECT}/*`], 'allow');
  assert.match(runFile(o.session, 'first.txt'), /怎么把话交出去[\s\S]*---\n\n\[hb:m\d+ from=user/);
});

test('通用方式：任意命令，消息打字进终端；屏幕上在等确认时不打字', () => {
  // 自己写一行命令：名字取第一个词，记进设置并选中。
  const added = hb(['config', 'global', 'agent', '--line', 'gemini --yolo', '--json']).json();
  assert.equal(added.value, 'gemini');
  assert.deepEqual(state().config.agents.gemini, { name: 'gemini', line: 'gemini --yolo' });
  const listed = snap().agents.find((a) => a.id === 'gemini');
  assert.deepEqual([listed.kind, listed.source, listed.installed, listed.command], ['generic', 'custom', true, 'gemini --yolo']);
  // 面板加进来的（Herdr 认识的 agent）：带名字和参数数组。
  assert.equal(hb(['config', 'pixel', 'agent', 'cursor', '--name', 'Cursor', '--run', '["cursor-agent"]', '--json']).json().value, 'cursor');
  assert.equal(snap().agents.find((a) => a.id === 'cursor').installed, false);
  assert.match(hb(['doctor']).out, /! 找不到 Cursor 的命令，但这些 bot 设成了用它：@pixel/);
  hb(['config', 'pixel', 'agent', '']);

  // 启动：命令原样运行。屏幕上像是在等确认：不打字，显示成等你处理。
  fs.writeFileSync(LS, JSON.stringify({}));
  fs.writeFileSync(SCREEN, 'Do you trust the files in this folder?\n> 1. Yes  2. No\n');
  hb(['topic', 'scout', '--cwd', PROJECT, '--json']);
  const g = hb(['send', 'scout', '--cwd', PROJECT, '--json', '--', '查一下竞品']).json();
  let s = state().sessions[g.session];
  const terminal = s.terminal;
  fs.writeFileSync(LS, JSON.stringify({ [terminal]: null }));
  assert.match(runFile(g.session, 'launch.sh'), new RegExp(`\\nexec '${path.join(BIN, 'gemini')}' '--yolo'\\n$`));
  assert.equal(s.ready, false);
  assert.match(s.blocked.msg, /等你确认/);
  const sends = () => calls().filter((r) => r[0] === 'send' && r[1] === terminal);
  assert.equal(sends().length, 0);
  assert.equal(snap('scout').chat.messages.at(-1).pending, true);

  // 用户在终端里确认以后：下一次对账把消息打字进去，前面带一句「先运行 hb brief」。
  fs.writeFileSync(SCREEN, 'Gemini CLI\n> Type your message\n');
  patchState((st) => { st.sessions[g.session].startedAt -= 60000; });
  hb(['tick', '--json']);
  s = state().sessions[g.session];
  assert.equal(s.ready, true);
  assert.equal(s.blocked, null);
  assert.equal(sends().length, 1);
  assert.match(sends()[0][2], /^先运行 `hb brief`[\s\S]*\n\n\[hb:m\d+ from=user[^\]]*\]\n查一下竞品/);
  assert.equal(snap('scout').chat.messages.at(-1).pending, false);
  // 第二条消息不再带那句话。
  hb(['reply'], { session: g.session, input: '查到了三家。' });
  hb(['send', 'scout', '--cwd', PROJECT, '--json', '--', '列个表']);
  assert.match(sends().at(-1)[2], /^\[hb:m\d+ from=user/);

  // 停下来了却没交话（终端报告空闲）：提醒一次；还是没有就不再等。
  fs.writeFileSync(LS, JSON.stringify({ [terminal]: 'idle' }));
  patchState((st) => { const x = st.sessions[g.session]; x.lastPromptAt -= 60000; x.lastStopAt -= 120000; x.repliedAt -= 120000; });
  hb(['tick', '--json']);
  assert.match(sends().at(-1)[2], /你上一轮结束了，但没有把话交回来[\s\S]*hb reply/);
  const count = sends().length;
  patchState((st) => { st.sessions[g.session].lastPromptAt -= 60000; });
  hb(['tick', '--json']);
  assert.equal(sends().length, count);
  assert.equal(state().sessions[g.session].busy, false);

  // 一启动就退出（命令写错、没登录）：记下错误，消息放回队列，不会一遍遍重启；来了新消息才再试。
  hb(['config', 'pixel', 'agent', '--line', 'gemini --bad-flag']);
  fs.writeFileSync(LS, JSON.stringify({}));
  const x = hb(['send', 'pixel', '--cwd', PROJECT, '--json', '--', '画个图标']).json();
  const dead = state().sessions[x.session].terminal;
  fs.writeFileSync(LS, JSON.stringify({ [dead]: 'gone' }));
  const runs = () => calls().filter((r) => r[0] === 'run').length;
  const started = runs();
  hb(['tick', '--json']);
  hb(['tick', '--json']);
  s = state().sessions[x.session];
  assert.equal(s.terminal, null);
  assert.match(s.error, /gemini 一启动就退出了/);
  assert.equal(runs(), started);
  assert.equal(snap('pixel').chat.messages.at(-1).pending, true);
  assert.match(snap('pixel').bots.find((b) => b.id === 'pixel').home.error, /一启动就退出了/);
  hb(['send', 'pixel', '--cwd', PROJECT, '--json', '--', '再试一次']);
  assert.equal(runs(), started + 1);
  hb(['config', 'pixel', 'agent', '']);

  // 拿掉自己加的 CLI：用它的回到默认。
  assert.equal(hb(['config', 'agent-forget', 'gemini', '--json']).json().ok, true);
  assert.equal(state().config.agent, 'claude');
  assert.equal(snap().agents.some((a) => a.id === 'gemini'), false);
  fs.rmSync(LS);
  fs.rmSync(SCREEN);
});
