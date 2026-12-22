/**
 * 过程和文件预览的测试：直接喂各家 CLI 格式的会话记录、各种文件，看读出来的是什么。
 * 运行：node --test test/trace.test.mjs
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-trace-'));
Object.assign(process.env, {
  HB_HOME: path.join(tmp, 'data'), HERDR_APP_HOME: path.join(tmp, 'app'), CODEX_HOME: path.join(tmp, 'codex'),
  PI_CODING_AGENT_DIR: path.join(tmp, 'pi'), XDG_DATA_HOME: path.join(tmp, 'share'),
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const { describeTool, stepsOf, saveRun, readRun, runStart } = await import('../mods/bots/engine/lib/trace.mjs');
const { preview, parseTable } = await import('../mods/bots/engine/lib/preview.mjs');
const { emptyState } = await import('../mods/bots/engine/lib/store.mjs');
const { onPrompt, onStop } = await import('../mods/bots/engine/lib/core.mjs');

const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const iso = (s) => new Date(T0 + s * 1000).toISOString();
const write = (file, rows) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`); return file; };
const st = emptyState();
const session = (more) => ({ id: 's1', outbox: [], busy: true, runAt: T0, launchDir: '/w', startedAt: T0, ...more });
const brief = (r) => r.steps.map((x) => [x.kind, x.status ?? '', x.text]);

test('一步怎么说：各家的工具名换成同一种说法，hb 命令换成人话', () => {
  const say = (name, input) => describeTool(name, input).text;
  assert.equal(say('Bash', { command: 'cd /w/app && pnpm test' }), '运行 `pnpm test`');
  assert.equal(say('Bash', { command: 'pnpm test', description: '跑测试' }), '跑测试');
  assert.equal(say('Read', { file_path: '/w/a.js' }), '读 a.js');
  assert.equal(say('read', { filePath: '/w/a.js' }), '读 a.js');
  assert.equal(say('bash', { command: 'hb present /w/moves.csv /w/README.md --note "一份 清单"' }), '交付文件 moves.csv、README.md');
  assert.equal(say('Bash', { command: 'hb assign builder --title "修 封面" <<\'EOF\'\n内容\nEOF' }), '派任务给 @builder：修 封面');
  assert.equal(say('Bash', { command: '"$HB_BIN/hb" tasks t3' }), '看任务 t3');
  assert.equal(describeTool('Bash', { command: "hb reply <<'EOF'\n好了\nEOF" }).skip, true);
  // 不是单纯的 hb 命令：照原样说。
  assert.equal(say('Bash', { command: 'python3 x.py && hb present y' }), '运行 `python3 x.py && hb present y`');
  assert.equal(say('apply_patch', { patchText: '*** Begin Patch\n*** Update File: src/a.js\n*** Add File: b.js\n' }), '改 a.js、b.js');
  assert.equal(say('mcp__docs__search', { q: 1 }), '使用 search（docs）');
  assert.match(describeTool('Edit', { file_path: '/w/a.js', old_string: 'a', new_string: 'b' }).detail, /- a\n\+ b/);
});

test('Claude Code：按时间段取，配上结果，子代理和最后的答复不算', () => {
  const file = write(path.join(tmp, 'c.jsonl'), [
    { type: 'assistant', uuid: 'old', timestamp: iso(-60), message: { content: [{ type: 'text', text: '上一轮的话' }] } },
    { type: 'user', uuid: 'q', timestamp: iso(0), message: { content: '做点事' } },
    { type: 'assistant', uuid: 'a', timestamp: iso(1), message: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '先看看。' }] } },
    { type: 'assistant', uuid: 'b', timestamp: iso(2), message: { content: [{ type: 'tool_use', id: 'x1', name: 'Bash', input: { command: 'false' } }] } },
    { type: 'user', uuid: 'c', timestamp: iso(5), message: { content: [{ type: 'tool_result', tool_use_id: 'x1', is_error: true, content: [{ type: 'text', text: '\u001b[31m失败\u001b[0m' }] }] } },
    { type: 'assistant', isSidechain: true, uuid: 'd', timestamp: iso(6), message: { content: [{ type: 'text', text: '子代理' }] } },
    { type: 'assistant', uuid: 'e', timestamp: iso(7), message: { content: [{ type: 'tool_use', id: 'x2', name: 'Read', input: { file_path: '/w/long.txt' } }] } },
    { type: 'assistant', uuid: 'f', timestamp: iso(9), message: { content: [{ type: 'text', text: '做好了。' }] } },
  ]);
  fs.appendFileSync(file, '{"type":"assistant","timestamp":"2026-12-22T10:00:1');
  const s = session({ agent: 'claude', transcript: file });
  const r = stepsOf(st, s, { reply: '做好了。\n' });
  assert.deepEqual(brief(r), [['say', '', '先看看。'], ['tool', 'error', '运行 `false`'], ['tool', 'run', '读 long.txt']]);
  assert.equal(r.total, 2);
  assert.equal(r.steps[1].out, '失败');
  assert.equal(r.steps[1].ms, 3000);
  // 正在做的时候：最后那句话还不是答复，照常显示。
  assert.equal(stepsOf(st, s).steps.at(-1).text, '做好了。');
  assert.equal(stepsOf(st, session({ agent: 'claude', transcript: '/no/such' })), null);
  assert.equal(stepsOf(st, session({ agent: 'claude' })), null);
});

test('记录很大：从尾部读，也能取到这一轮的开头；步骤太多只留后面的', () => {
  const rows = Array.from({ length: 6 }, (_x, i) => ({ type: 'assistant', uuid: `pad${i}`, timestamp: iso(-600 + i), message: { content: [{ type: 'text', text: 'x'.repeat(400000) }] } }));
  for (let i = 0; i < 200; i++) {
    rows.push({ type: 'assistant', uuid: `u${i}`, timestamp: iso(i + 1), message: { content: [{ type: 'tool_use', id: `k${i}`, name: 'Bash', input: { command: `echo ${i}` } }] } });
    rows.push({ type: 'user', timestamp: iso(i + 1.5), message: { content: [{ type: 'tool_result', tool_use_id: `k${i}`, content: 'y'.repeat(9000) }] } });
  }
  const r = stepsOf(st, session({ agent: 'claude', transcript: write(path.join(tmp, 'big.jsonl'), rows) }));
  assert.equal(r.total, 200);
  assert.equal(r.steps.length, 150);
  assert.equal(r.cut, 50);
  assert.ok(r.steps[0].out.length < 1000);
  assert.match(r.steps[0].out, /省略 \d+ 个字符/);
});

test('Pi、Codex、OpenCode：各自的记录都读得出来', (t) => {
  write(path.join(tmp, 'pi/sessions/--w--/2026_abc-1.jsonl'), [
    { type: 'message', id: '1', timestamp: iso(1), message: { role: 'assistant', content: [{ type: 'thinking', thinking: '想一下' }, { type: 'toolCall', id: 'p1', name: 'bash', arguments: { command: 'ls' } }] } },
    { type: 'message', id: '2', timestamp: iso(2), message: { role: 'toolResult', toolCallId: 'p1', isError: false, durationMs: 40, content: [{ type: 'text', text: 'a.txt' }] } },
    { type: 'message', id: '3', timestamp: iso(3), message: { role: 'assistant', content: [{ type: 'toolCall', id: 'p2', name: 'bash', arguments: { command: "hb reply <<'EOF'\n好\nEOF" } }] } },
  ]);
  let r = stepsOf(st, session({ agent: 'pi', agentSession: 'abc-1' }));
  assert.deepEqual(brief(r), [['think', '', '想一下'], ['tool', 'ok', '运行 `ls`']]);
  assert.equal(r.steps[1].ms, 40);

  // Codex：第一轮还不知道对话 id 时，靠消息头和目录认出自己的那份记录。
  const now = Date.now();
  const at = (s) => new Date(now + s * 1000).toISOString();
  const item = (s, x) => ({ type: 'event_msg', timestamp: at(s), payload: { type: 'item_completed', started_at_ms: now + s * 1000, completed_at_ms: now + s * 1000 + 500, item: x } });
  const day = path.join(tmp, 'codex/sessions/2026/12/22');
  write(path.join(day, 'rollout-1-other.jsonl'), [{ type: 'session_meta', payload: { cwd: '/elsewhere' } }, { type: 'response_item', payload: { type: 'message', role: 'user', content: '[hb:m7 from=user]' } }]);
  write(path.join(day, 'rollout-0-mine.jsonl'), [
    { type: 'session_meta', timestamp: at(0), payload: { cwd: '/w' } },
    { type: 'response_item', timestamp: at(0), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '[hb:m7 from=user]\n做' }] } },
    item(1, { type: 'AgentMessage', id: 'm', content: [{ type: 'Text', text: '开始。' }] }),
    item(2, { type: 'CommandExecution', id: 'c1', command: ['/bin/zsh', '-lc', 'pnpm test'], exit_code: 1, aggregated_output: '红了', duration: { secs: 2, nanos: 0 } }),
    item(3, { type: 'FileChange', id: 'f1', status: 'completed', changes: { '/w/a.js': { unified_diff: '-a\n+b' } } }),
    { type: 'response_item', timestamp: at(4), payload: { type: 'custom_tool_call', call_id: 'z', name: 'exec', input: 'await run({cmd: "pnpm lint", x: 1})' } },
  ]);
  const cs = session({ agent: 'codex', startedAt: now - 1000, runAt: now, outbox: [{ id: 'm7', sentAt: 1 }] });
  r = stepsOf(st, cs);
  assert.deepEqual(brief(r), [['say', '', '开始。'], ['tool', 'error', '运行 `pnpm test`'], ['tool', 'ok', '改 a.js'], ['tool', 'run', '运行 `pnpm lint`']]);
  assert.equal(r.steps[1].ms, 2000);
  assert.equal(stepsOf(st, { ...cs, agentSession: 'mine' }).total, 3);

  if (spawnSync('sqlite3', ['--version']).status !== 0) { t.diagnostic('没有 sqlite3，跳过 OpenCode'); return; }
  const db = path.join(tmp, 'share/opencode/opencode.db');
  fs.mkdirSync(path.dirname(db), { recursive: true });
  const j = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'`;
  const made = spawnSync('sqlite3', [db, `create table session(id text, directory text, parent_id text, time_created integer);
    create table message(id text, session_id text, time_created integer, data text);
    create table part(id text, message_id text, session_id text, time_created integer, data text);
    insert into session values('ses_1','/w',null,${now}),('ses_2','/elsewhere',null,${now + 5});
    insert into message values('u','ses_1',${now},${j({ role: 'user' })}),('a','ses_1',${now + 10},${j({ role: 'assistant' })});
    insert into part values('p0','u','ses_1',${now},${j({ type: 'text', text: '[hb:m7 from=user]\n做' })}),
      ('p1','a','ses_1',${now + 20},${j({ type: 'tool', tool: 'read', state: { status: 'completed', input: { filePath: '/w/it\'s.txt' }, output: '内容', time: { start: now + 20, end: now + 60 } } })}),
      ('p2','a','ses_1',${now + 70},${j({ type: 'tool', tool: 'bash', state: { status: 'running', input: { command: 'sleep 9' }, time: { start: now + 70 } } })});`], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  r = stepsOf(st, session({ agent: 'opencode', startedAt: now, runAt: now, outbox: [{ id: 'm7', sentAt: 1 }] }));
  assert.deepEqual(brief(r), [['tool', 'ok', "读 it's.txt"], ['tool', 'run', '运行 `sleep 9`']]);
});

test('一轮的起点：忙的时候又来消息、提醒交话，都还算原来那一轮；做完存一份，只有自己能读', () => {
  const state = emptyState();
  const file = path.join(tmp, 'run.jsonl');
  const s = (state.sessions.s1 = { id: 's1', bot: 'builder', kind: 'home', agent: 'claude', transcript: file, createdAt: 1, outbox: [], notes: [], presented: [], turns: 0, busy: false });
  onPrompt(state, { session: 's1', prompt: '[hb:none]' });
  s.runAt -= 5000;
  const first = s.runAt;
  onPrompt(state, { session: 's1', prompt: '[hb:none]' });
  assert.equal(s.runAt, first);
  s.busy = false; s.nudged = true;
  onPrompt(state, { session: 's1', prompt: '[hb:none]' });
  assert.equal(s.runAt, first);
  assert.equal(runStart(s), first);
  write(file, [{ type: 'assistant', uuid: 'a', timestamp: new Date(first + 1000).toISOString(), message: { content: [{ type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'ls' } }] } }]);
  const run = saveRun(state, s, '好了');
  assert.deepEqual([run.steps, run.from], [1, first]);
  assert.equal(readRun(run.id).steps[0].text, '运行 `ls`');
  assert.equal(fs.statSync(path.join(process.env.HB_HOME, 'trace', `${run.id}.json`)).mode & 0o777, 0o600);
  assert.equal(readRun('../state'), null);
  onStop(state, { session: 's1', text: '好了', auto: true, run });
  s.nudged = false;
  assert.equal(runStart(s), s.lastStopAt);
  // 什么都没做、直接回答的一轮不留过程。
  s.runAt = Date.now() + 1000;
  assert.equal(saveRun(state, s, '你好'), null);
});

test('文件预览：表格、Markdown、代码、文件夹、图片、读不了的', () => {
  const put = (name, data) => { const f = path.join(tmp, 'files', name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); return f; };
  let p = preview(put('a.csv', '名字,备注\n甲,"带,逗号\n和换行"\n乙,"说""好"""\n'));
  assert.equal(p.kind, 'table');
  assert.deepEqual(p.table.head, ['名字', '备注']);
  assert.deepEqual(p.table.rows, [['甲', '带,逗号 和换行'], ['乙', '说"好"']]);
  // 没有表头的清单：第一行也是数据。
  p = preview(put('moves.csv', '2026-12-22 21:25:15,1.png,图片/1.png\n2026-12-22 21:25:16,2.png,图片/2.png\n'));
  assert.equal(p.table.head, null);
  assert.equal(p.table.total, 2);
  assert.equal(parseTable('a;b\n1;2\n', 'csv').rows[0][1], '2');
  const many = parseTable(`n\n${Array.from({ length: 900 }, (_x, i) => i).join('\n')}\n`, 'csv');
  assert.deepEqual([many.total, many.rows.length], [900, 499]);
  // Windows 上导出的 GBK 表格不乱码。
  assert.deepEqual(preview(put('gbk.csv', Buffer.from([0xd0, 0xd5, 0xc3, 0xfb, 0x0a, 0xd5, 0xc5, 0xc8, 0xfd, 0x0a]))).table.rows, [['张三']]);

  assert.equal(preview(put('r.md', '# 你好')).kind, 'markdown');
  p = preview(put('x.ts', 'const a = 1'));
  assert.deepEqual([p.kind, p.lang, p.text], ['code', 'js', 'const a = 1']);
  p = preview(put('long.log', '字'.repeat(500000)));
  assert.equal(p.cut, true);
  assert.ok(!p.text.includes('\ufffd'));
  assert.equal(preview(put('b.bin', Buffer.from([1, 0, 2]))).kind, 'none');
  assert.equal(preview(path.join(tmp, 'files', 'nope')).kind, 'missing');
  fs.mkdirSync(path.join(tmp, 'files', 'sub'));
  p = preview(path.join(tmp, 'files'));
  assert.equal(p.kind, 'folder');
  assert.deepEqual(p.entries[0], { name: 'sub', path: path.join(tmp, 'files', 'sub'), dir: true, size: null });

  // SVG：既能看画面也能看源码；图放进 Herdr app 目录里的缓存。
  p = preview(put('i.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 12"></svg>'));
  assert.deepEqual([p.kind, p.image.width, p.image.height], ['image', 24, 12]);
  assert.match(p.text, /viewBox/);
  assert.match(p.image.src, /^data\/bots\/preview\/[0-9a-f]+\.svg$/);
  assert.ok(fs.existsSync(path.join(process.env.HERDR_APP_HOME, p.image.src)));
});
