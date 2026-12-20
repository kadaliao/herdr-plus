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

before(() => {
  fs.mkdirSync(PROJECT, { recursive: true });
  fs.writeFileSync(FAKE_CLAUDE, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // 假 hc：run 返回递增的终端地址，send/keys/kill 成功，ls 报告所有启动过的终端都在工作。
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
    for (const r of rows) if (r[0] === "run") terminals.push({ address: "t" + (++n), name: "hb-x", state: "live", status: "working" });
    console.log(JSON.stringify({ terminals }));' "$calls" ;;
  *) echo '{}' ;;
esac
`, { mode: 0o755 });
});

function hb(args, { session, input } = {}) {
  const env = { ...process.env, HB_HOME: HOME, HB_HC: FAKE_HC, HB_CLAUDE: FAKE_CLAUDE, HB_SYNC_FLUSH: '1' };
  delete env.HB_SESSION;
  if (session) env.HB_SESSION = session;
  const r = spawnSync(process.execPath, [path.join(ENGINE, 'cli.mjs'), ...args], { encoding: 'utf8', env, input: input ?? '' });
  return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) };
}

const state = () => JSON.parse(fs.readFileSync(path.join(HOME, 'state.json'), 'utf8'));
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
