#!/usr/bin/env node
/**
 * hb：Herdr Bots 的命令行。三类调用者：
 * - bot（在自己的终端会话里，环境变量 HB_SESSION 说明是谁）：team / assign / say / ask / present / tasks / stop / note / reply / brief
 * - 面板（Herdr app 里的 mod，带 --json）：snapshot / trace / preview / send / answer / ticket / need / topic / config / tick …
 * - CLI agent 的钩子：hook session-start | prompt | stop | tool | session-end | codex-notify
 */
import fs from 'node:fs';
import path from 'node:path';
import { mutate, load, writeActivity, readActivity, log, dataDir, runDir, workspaceDir } from './lib/store.mjs';
import { TEAMS, roster, findBot } from './lib/teams.mjs';
import { clip, headerIds } from './lib/prompt.mjs';
import * as core from './lib/core.mjs';
import { flush, flushLater, tick, doctor, shutdown, settle, screenOf } from './lib/runtime.mjs';
import { snapshot } from './lib/view.mjs';
import { describeTool, saveRun, readRun } from './lib/trace.mjs';
import { preview } from './lib/preview.mjs';

const VALUED = new Set(['title', 'need', 'option', 'note', 'scope', 'cwd', 'space', 'chat', 'tail', 'trace', 'bot', 'desc', 'report-to', 'to', 'name', 'run', 'line']);
const MULTI = new Set(['option']);

function parse(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { rest.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--') && a.length > 2) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      let value = true;
      if (eq > 0) value = a.slice(eq + 1);
      else if (VALUED.has(key)) value = argv[++i] ?? '';
      if (MULTI.has(key)) (flags[key] ??= []).push(value);
      else flags[key] = value;
      continue;
    }
    rest.push(a);
  }
  return { flags, rest };
}

function stdinText() {
  if (process.stdin.isTTY) return '';
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

const textOf = (parts) => {
  const joined = parts.join(' ').trim();
  return joined || stdinText().trim();
};

const SESSION = process.env.HB_SESSION || null;

function out(json, value, human) {
  if (json) process.stdout.write(`${JSON.stringify({ ok: true, ...value })}\n`);
  else if (human) process.stdout.write(`${human}\n`);
}

const fmtTime = (ms) => new Date(ms).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

function teamText(st) {
  const lines = ['团队：'];
  for (const b of roster().filter((x) => !x.team)) lines.push(`- @${b.handle} — ${b.name}（调度员）：${b.bio}`);
  for (const team of TEAMS) {
    lines.push(`- ${team.name}，负责人 @${team.lead}：`);
    for (const b of roster().filter((x) => x.team === team.id)) lines.push(`  - @${b.handle} — ${b.name}${b.lead ? '（负责人）' : ''}：${b.bio}`);
  }
  const mine = Object.values(st.tickets).filter((t) => !t.ended && (t.requester.session === SESSION || t.session === SESSION));
  if (mine.length) {
    lines.push('', '和你有关的进行中任务：');
    for (const t of mine) lines.push(`- ${t.id} @${t.bot}「${clip(t.title, 50)}」${core.stageText(core.ticketStage(st, t))}${t.session === SESSION ? '（这个会话）' : ''}`);
  }
  return lines.join('\n');
}

function tasksText(st, id) {
  if (id) {
    const t = st.tickets[id];
    if (!t) throw new core.UserError(`没有任务 ${id}`);
    const lines = [`任务 ${t.id}「${t.title}」 @${t.bot} · ${core.stageText(core.ticketStage(st, t))}`, `发起：@${t.requester.bot}${t.parent ? `（任务 ${t.parent}）` : ''} · ${fmtTime(t.createdAt)}`];
    if (t.text) lines.push('', '交代的内容：', clip(t.text, 1500));
    const kids = core.childrenOf(st, t);
    if (kids.length) { lines.push('', '子任务：'); for (const c of kids) lines.push(`- ${c.id} @${c.bot}「${clip(c.title, 50)}」${core.stageText(core.ticketStage(st, c))}`); }
    if (t.reports.length) { lines.push('', '汇报（新的在后）：'); for (const r of t.reports.slice(-6)) lines.push(`- [${fmtTime(r.at)} ${r.status}] ${clip(r.text, 2000)}`); }
    else lines.push('', '还没有汇报。');
    return lines.join('\n');
  }
  const s = st.sessions[SESSION];
  const list = Object.values(st.tickets)
    .filter((t) => !s || t.requester.session === s.id || t.session === s.id || t.requester.bot === s.bot || s.kind === 'home')
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
  if (!list.length) return '没有任务。';
  return list.map((t) => {
    const need = st.needs[t.need];
    const last = t.reports.at(-1);
    return `- ${t.id} @${t.bot}「${clip(t.title, 50)}」${core.stageText(core.ticketStage(st, t))}${need ? ` · ${core.needRef(st, need)}` : ''}${last ? ` · 最近汇报：${clip(last.text, 80)}` : ''}`;
  }).join('\n');
}

/** 一轮结束时把过程存一份。存不下来不影响交话。 */
function keepRun(reply, { auto = false, thread = null } = {}) {
  try {
    const st = load();
    const s = st.sessions[SESSION];
    if (!s || (auto && core.alreadyReplied(s))) return null;
    if (thread) s.agentSession = thread;
    return saveRun(st, s, reply);
  } catch (error) {
    log('keepRun failed', SESSION, String(error.stack ?? error));
    return null;
  }
}

/** 钩子没给最后一段话时，从 Claude Code 的会话记录里找。 */
function lastAssistantText(transcript) {
  try {
    const lines = fs.readFileSync(transcript, 'utf8').trimEnd().split('\n');
    for (let i = lines.length - 1; i >= 0 && i > lines.length - 400; i--) {
      const row = JSON.parse(lines[i]);
      if (row.type !== 'assistant') continue;
      const text = (row.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
      if (text) return text;
    }
  } catch {}
  return '';
}

function hook(event, argv) {
  if (!SESSION) return;
  let p = {};
  if (event === 'codex-notify') {
    try { p = JSON.parse(argv.at(-1) ?? '{}'); } catch {}
    if (p.type && p.type !== 'agent-turn-complete') return;
    const inputs = (p['input-messages'] ?? []).join('\n');
    const thread = String(p['thread-id'] ?? p.thread_id ?? '');
    const run = keepRun(p['last-assistant-message'] ?? '', { auto: true, thread: headerIds(inputs).length ? thread : null });
    mutate((st) => {
      const s = st.sessions[SESSION];
      if (!s) return;
      // Codex 自己的后台小任务（比如给会话起标题）是另一条对话，也会触发 notify：只认这个会话的那一条。
      // 带着我们消息头的就是它；记下它的 id，终端重启时用 codex resume 接着原来的对话。
      if (thread) {
        if (headerIds(inputs).length) s.agentSession = thread;
        else if (s.agentSession !== thread) return;
      }
      if (!s.busy) core.onPrompt(st, { session: SESSION, prompt: inputs || '[hb:none]' });
      core.onSessionStart(st, { session: SESSION });
      core.onStop(st, { session: SESSION, text: p['last-assistant-message'] ?? '', auto: true, run });
    });
    flushLater();
    return;
  }
  try { p = JSON.parse(stdinText() || '{}'); } catch {}
  if (event === 'tool') {
    const text = p.tool_name ? clip(describeTool(p.tool_name, p.tool_input).text ?? '', 120) : '';
    const prev = readActivity(SESSION);
    writeActivity(SESSION, { text, at: Date.now(), steps: (prev?.steps ?? 0) + 1 });
    return;
  }
  if (event === 'session-start') {
    mutate((st) => core.onSessionStart(st, { session: SESSION, claudeId: p.session_id, transcript: p.transcript_path }));
    flushLater();
    return;
  }
  if (event === 'prompt') {
    if (!load().sessions[SESSION]?.busy) writeActivity(SESSION, { text: '', at: Date.now(), steps: 0 });
    mutate((st) => {
      core.onSessionStart(st, { session: SESSION, claudeId: p.session_id, transcript: p.transcript_path });
      core.onPrompt(st, { session: SESSION, prompt: p.prompt ?? '' });
    });
    flushLater();
    return;
  }
  if (event === 'stop') {
    const text = p.last_assistant_message ?? lastAssistantText(p.transcript_path);
    const run = keepRun(text, { auto: true });
    mutate((st) => core.onStop(st, { session: SESSION, text, auto: true, run }));
    flushLater();
    return;
  }
  if (event === 'session-end') {
    mutate((st) => core.onSessionEnd(st, { session: SESSION }));
  }
}

/** 用户又在面板里操作了：解除 hb shutdown 留下的暂停。 */
function resume() {
  if (load().paused) mutate((st) => { delete st.paused; });
}

/** 取出还没提醒过的事并记下：没有新东西时不写状态文件（写了会让界面白刷新一次）。 */
function notices() {
  fs.mkdirSync(dataDir(), { recursive: true });
  const seen = core.notices(load());
  return seen.changed ? mutate((st) => core.notices(st, { mark: true })) : seen;
}

function main() {
  const [cmd, ...argv] = process.argv.slice(2);
  const { flags, rest } = parse(argv);
  const json = Boolean(flags.json);

  switch (cmd) {
    case 'hook':
      try { hook(rest[0], argv); } catch (error) { log('hook failed', rest[0], String(error.stack ?? error)); }
      return;

    // ---- bot 用 ----
    case 'team':
      return out(json, {}, teamText(load()));
    case 'assign': {
      const [to, ...parts] = rest;
      if (!to) throw new core.UserError('用法：hb assign <handle> --title "标题" [--need "一句话需求"] [--report-to me]，正文走 heredoc');
      const r = mutate((st) => { core.touch(st, SESSION); return core.assign(st, { from: SESSION, to, title: flags.title, text: textOf(parts), need: flags.need, relay: flags['report-to'] === 'me' }); });
      flush();
      return out(json, r, `已开任务 ${r.ticket} → @${r.bot}${r.need ? `（需求 ${r.need}）` : ''}。它在自己的会话里做；${r.relay ? '汇报会作为新消息回到这里' : '做完会直接答复用户，你会收到一条通知'}。不要等待或轮询：${SESSION && load().sessions[SESSION]?.kind === 'ticket' ? '把你这一轮收尾，最后一句话简短说明在等谁' : '用一句话告诉用户接下来会怎样，然后结束这一轮'}。`);
    }
    case 'say': {
      const [ticket, ...parts] = rest;
      const r = mutate((st) => { core.touch(st, SESSION); return core.say(st, { from: SESSION, ticket, text: textOf(parts), byUser: Boolean(flags.user) }); });
      flush();
      return out(json, r, `已补充给任务 ${r.ticket}。`);
    }
    case 'ask': {
      const r = mutate((st) => { core.touch(st, SESSION); return core.ask(st, { session: SESSION, text: textOf(rest), options: flags.option }); });
      return out(json, r, `问题已发给用户（${r.ask}）。现在结束这一轮：最后一句话简短说明在等用户回答什么。答案会作为新消息到达。`);
    }
    case 'present': {
      const files = rest.map((f) => path.resolve(f));
      const missing = files.filter((f) => !fs.existsSync(f));
      if (!files.length) throw new core.UserError('用法：hb present <文件路径>... [--note "说明"]');
      if (missing.length) throw new core.UserError(`文件不存在：${missing.join('，')}`);
      const r = mutate((st) => { core.touch(st, SESSION); return core.present(st, { session: SESSION, files, note: flags.note }); });
      return out(json, r, `已登记 ${files.length} 个文件，它们会跟着你这一轮的${load().sessions[SESSION]?.kind === 'ticket' ? '汇报' : '答复'}交给用户。`);
    }
    case 'tasks':
      return out(json, {}, tasksText(load(), rest[0]));
    case 'reply': {
      // 不会自动把最后一段话交回来的 CLI 用它交答复 / 汇报。
      const text = textOf(rest);
      const run = text ? keepRun(text) : null;
      const r = mutate((st) => core.onReply(st, { session: SESSION, text, run }));
      flushLater();
      return out(json, r, `已交上去。现在结束这一轮：不要再做别的，新消息会自己到达。`);
    }
    case 'brief': {
      if (!SESSION || !load().sessions[SESSION]) throw new core.UserError('这个命令要在 bot 的会话里运行（没有 HB_SESSION）。');
      let text = '';
      try { text = fs.readFileSync(path.join(runDir(SESSION), 'prompt.md'), 'utf8'); } catch {}
      if (!text) throw new core.UserError('这个会话还没有说明文件。');
      mutate((st) => core.touch(st, SESSION));
      return out(json, { brief: text }, text);
    }
    case 'stop': {
      const r = mutate((st) => core.ticketAction(st, { ticket: rest[0], action: 'stop', from: SESSION }));
      flush();
      return out(json, r, `任务 ${rest[0]} 已停止。`);
    }
    case 'note': {
      if (rest[0] === 'forget') { const r = mutate((st) => core.noteForget(st, { id: rest[1] })); return out(json, r, '已删除。'); }
      const parts = rest[0] === 'add' ? rest.slice(1) : rest;
      const r = mutate((st) => core.noteAdd(st, { session: SESSION, scope: flags.scope, text: textOf(parts), bot: flags.bot, dir: flags.cwd }));
      return out(json, r, `已记下（${r.note}）。`);
    }

    // ---- 面板用 ----
    case 'snapshot': {
      const told = flags.notices ? notices() : null;
      const snap = snapshot({ chat: flags.chat || null, tail: Number(flags.tail) || 200, trace: String(flags.trace ?? '').split(',').filter(Boolean), screenOf });
      return out(true, told ? { ...snap, notices: told.list } : snap);
    }
    case 'notices': {
      const told = notices();
      return out(true, { ok: true, data: dataDir(), notices: told.list, waiting: told.waiting });
    }
    case 'trace': {
      // 一轮做完以后的过程：消息里的 run.id。
      const r = readRun(rest[0]);
      if (!r) throw new core.UserError('这一轮的过程记录已经不在了。');
      return out(true, { trace: r });
    }
    case 'preview': {
      // 面板的文件预览：判断是什么文件，读成能直接画出来的样子。
      if (!rest[0]) throw new core.UserError('用法：hb preview <文件>');
      return out(true, { preview: preview(rest[0]) });
    }
    case 'send': {
      resume();
      const [bot, ...parts] = rest;
      const r = mutate((st) => core.userSend(st, { bot, text: textOf(parts), dir: flags.cwd, space: flags.space, fresh: Boolean(flags.new) }));
      const f = flush();
      return out(json, { ...r, flush: f }, `已发送（${r.message}）。`);
    }
    case 'answer': {
      resume();
      const [id, ...parts] = rest;
      const r = mutate((st) => core.answer(st, { ask: id, text: textOf(parts) }));
      flush();
      return out(json, r, '已回答。');
    }
    case 'ticket': {
      resume();
      const [id, action] = rest;
      const r = mutate((st) => core.ticketAction(st, { ticket: id, action }));
      flush();
      return out(json, r, '好了。');
    }
    case 'need': {
      resume();
      const [action, ref, ...parts] = rest;
      const r = mutate((st) => core.needAction(st, action === 'new'
        ? { action, title: flags.title || textOf([ref, ...parts].filter(Boolean)), description: flags.desc, dir: flags.cwd, space: flags.space }
        : { action, need: ref, title: flags.title, description: flags.desc, bot: flags.bot, text: action === 'say' ? textOf(parts) : undefined }));
      flush();
      return out(json, r, '好了。');
    }
    case 'topic': {
      resume();
      const r = mutate((st) => core.newTopic(st, { bot: rest[0], dir: flags.cwd }));
      flush();
      return out(json, r, '下一条消息会开一个新话题。');
    }
    case 'seen':
      mutate((st) => core.markSeen(st, { bot: rest[0], message: rest[1] }));
      return out(json, {}, '');
    case 'config': {
      // hb config <global|bot> <key> [值]；换 CLI 时可以带启动命令：
      //   hb config global agent --line "gemini --yolo"          自己写一行命令（名字取第一个词，或 --name）
      //   hb config builder agent cursor --name Cursor --run '["agent"]'   面板用：Herdr 认识的 agent
      //   hb config agent-forget <id>                            把自己加的 CLI 从设置里拿掉
      if (rest[0] === 'agent-forget') { const r = mutate((st) => core.agentForget(st, { id: rest[1] })); return out(json, r, '已拿掉。'); }
      const [target, key, value] = rest;
      let run;
      if (flags.run !== undefined) { try { run = JSON.parse(flags.run); } catch { throw new core.UserError('--run 要是 JSON 数组，例如 \'["gemini"]\''); } }
      const r = mutate((st) => core.configSet(st, { target, key, value, name: flags.name, run, line: flags.line }));
      return out(json, r, '已保存，下一个新会话生效。');
    }
    case 'settle':
      return out(json, settle(rest[0]), '');
    case 'workspace': {
      const dir = workspaceDir(load());
      return out(json, { workspace: dir }, dir);
    }
    case 'tick':
      return out(json, { flush: tick() }, '');
    case 'flush':
      return out(json, { flush: flush() }, '');
    case 'shutdown': {
      const r = shutdown();
      return out(json, r, `关掉了 ${r.closed} 个 bot 终端。`);
    }
    case 'doctor': {
      const d = doctor();
      return out(json, { doctor: d }, [
        `node ${d.node}`,
        `hc ${d.hc ?? '没找到'}${d.core ? `（core ${d.core}）` : ''}`,
        ...d.agents.map((a) => `${a.id} ${a.path ?? '没找到'}${a.id === d.default ? '（默认）' : ''}`),
        d.home === 'project' ? '终端开在各自的项目目录里' : `工作空间 ${d.workspace}`,
        `数据 ${d.data}`,
        ...d.problems.map((p) => `! ${p}`),
      ].join('\n'));
    }
    default:
      process.stdout.write([
        'hb — Herdr Bots',
        '',
        'bot 用（在自己的会话里）：',
        '  hb team                         团队和与你有关的任务',
        '  hb assign <handle> --title "…"  给队友开一个任务（正文走 heredoc）；--need "一句话需求" | --need ABC-3；--report-to me',
        '  hb say <任务id> <内容>          给你派出去的任务补充内容',
        '  hb ask "问题" [--option A]...   向用户提问，然后结束这一轮',
        '  hb present <文件>...            把文件交给用户（跟着这一轮的答复或汇报）',
        '  hb tasks [任务id]               看任务和汇报',
        '  hb stop <任务id>                停掉你派出去的任务',
        '  hb note [--scope self|squad|team|project] "内容"   记一条记忆',
        '  hb reply                        把这一轮的答复 / 汇报交上来（正文走 heredoc）。不会自动交话的 CLI 每一轮都要用',
        '  hb brief                        重新打印这个会话的角色和协作规则',
        '',
        '设置：hb config <global|bot> <agent|model|permission|maxWorking|home|workspace> [值]',
        '  换 CLI：hb config global agent codex；别的 CLI 给出启动命令：hb config global agent --line "gemini"',
        '  model 是 CLI 自己的模型名：global 的只给用默认 CLI 的 bot，单独换了 CLI 的 bot 单独设（hb config review model …）',
        '工作空间在哪：hb workspace',
        '排查：hb doctor；关掉所有 bot 终端：hb shutdown',
      ].join('\n') + '\n');
  }
}

try {
  main();
} catch (error) {
  const json = process.argv.includes('--json');
  const message = error instanceof core.UserError ? error.message : String(error.stack ?? error);
  if (!(error instanceof core.UserError)) log('command failed', process.argv.slice(2, 4).join(' '), message);
  if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: error instanceof core.UserError ? error.message : String(error.message ?? error) })}\n`);
  else process.stderr.write(`hb: ${message}\n`);
  process.exitCode = 1;
}
