/**
 * 过程：一轮里 bot 做过的每一步（用了什么工具、中途说了什么、结果如何）。
 * 不自己记录：各家 CLI 都把会话写在自己的记录里，这里按时间段去读，换成同一种格式。
 *   claude    ~/.claude/projects/<目录>/<会话>.jsonl（钩子告诉我们是哪个文件）
 *   codex     ~/.codex/sessions/年/月/日/rollout-*-<对话 id>.jsonl
 *   pi        ~/.pi/agent/sessions/<目录>/*_<会话 id>.jsonl
 *   opencode  ~/.local/share/opencode/opencode.db（SQLite）
 * 按通用方式接的 CLI 没有我们认识的记录：正在做的时候只能看它的屏幕（见 runtime 的 screenOf）。
 *
 * 一步：{ id, kind: 'tool' | 'say' | 'think' | 'error', at, icon, text, detail, out, status: 'run' | 'ok' | 'error', ms }
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { dataDir } from './store.mjs';
import { agentOf } from './agents.mjs';
import { clip } from './prompt.mjs';

const MAX_STEPS = 150;
const KEEP_RUNS = 400;

// ---------- 一步怎么说 ----------

const base = (f) => path.basename(String(f ?? ''));
const firstLine = (text) => String(text ?? '').split('\n').find((l) => l.trim()) ?? '';

/** 太长的内容留开头和结尾：报错多半在结尾。 */
function clipMiddle(text, max) {
  const s = String(text ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '').trimEnd();
  if (s.length <= max) return s;
  const head = Math.round(max * 0.6);
  return `${s.slice(0, head)}\n…（省略 ${s.length - max} 个字符）…\n${s.slice(s.length - (max - head))}`;
}

/** `hb` 命令换成人话；不是单纯的 hb 命令返回 null。 */
function hbStep(command) {
  const m = /^(?:cd\s+\S+\s*&&\s*)?(?:"?\$\{?HB_BIN\}?\/hb"?|\/\S*\/hb|hb)\s+([a-z-]+)([^\n]*)/.exec(command.trim());
  if (!m) return null;
  const [, verb, tail] = m;
  const args = tail.replace(/<<.*$/, '').trim();
  const words = args.split(/\s+/).filter(Boolean);
  const title = /--title[= ]+(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(args);
  const named = title ? title[1] ?? title[2] ?? title[3] : '';
  if (verb === 'assign') return { icon: 'send', text: `派任务给 @${String(words[0] ?? '').replace(/^@/, '')}${named ? `：${named}` : ''}` };
  if (verb === 'say') return { icon: 'send', text: `补充任务 ${words[0] ?? ''}` };
  if (verb === 'ask') return { icon: 'chat', text: '向你提问' };
  if (verb === 'present') {
    const files = args.replace(/\s--note[= ]+(?:"[^"]*"|'[^']*'|\S+)/, '').split(/\s+/).filter((w) => w && !w.startsWith('-')).map((w) => base(w.replace(/^["']|["']$/g, '')));
    return { icon: 'file', text: `交付文件 ${files.join('、')}` };
  }
  if (verb === 'tasks') return { icon: 'tasks', text: words[0] ? `看任务 ${words[0]}` : '看任务列表' };
  if (verb === 'team') return { icon: 'team', text: '看团队成员' };
  if (verb === 'note') return { icon: 'memory', text: '记一条记忆' };
  if (verb === 'brief') return { icon: 'file', text: '读角色和协作规则' };
  if (verb === 'stop') return { icon: 'stop', text: `停掉任务 ${words[0] ?? ''}` };
  // 交答复：内容就是接下来那条消息，不用当成一步。
  if (verb === 'reply') return { skip: true };
  return null;
}

function shellStep(command, description) {
  const full = String(command ?? '').trim();
  const hb = hbStep(full);
  if (hb) return { ...hb, detail: full };
  const line = firstLine(full.replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*&&\s*/, ''));
  return { icon: 'terminal', text: description ? clip(description, 120) : `运行 \`${clip(line, 110)}\``, detail: full };
}

/** 改动的内容：新旧对照，或者新写的内容。 */
function editDetail(input) {
  const edits = Array.isArray(input.edits) ? input.edits : [input];
  const parts = edits.map((e) => {
    const before = e.old_string ?? e.oldText ?? e.oldString;
    const after = e.new_string ?? e.newText ?? e.newString;
    if (before === undefined && after === undefined) return '';
    const mark = (text, sign) => (text ? String(text).split('\n').map((l) => `${sign} ${l}`).join('\n') : '');
    return [mark(before, '-'), mark(after, '+')].filter(Boolean).join('\n');
  }).filter(Boolean);
  return parts.length ? parts.join('\n\n') : String(input.content ?? input.patchText ?? input.new_source ?? '');
}

/** 一次工具调用：各家的工具名和参数名不一样，换成同一种说法。 */
export function describeTool(name, input = {}) {
  const key = String(name ?? '').toLowerCase();
  const arg = input && typeof input === 'object' ? input : {};
  const file = arg.file_path ?? arg.filePath ?? arg.notebook_path ?? arg.path;
  if (['bash', 'shell', 'exec_command', 'run_command', 'local_shell'].includes(key)) {
    const command = arg.command ?? arg.cmd ?? '';
    return shellStep(Array.isArray(command) ? command.at(-1) : command, arg.description);
  }
  if (['read', 'view', 'read_file'].includes(key)) return { icon: 'file', text: `读 ${base(file)}`, detail: String(file ?? '') };
  if (['edit', 'multiedit', 'notebookedit'].includes(key)) return { icon: 'edit', text: `改 ${base(file)}`, detail: [file, editDetail(arg)].filter(Boolean).join('\n\n') };
  if (key === 'write') return { icon: 'edit', text: `写 ${base(file)}`, detail: [file, editDetail(arg)].filter(Boolean).join('\n\n') };
  if (key === 'apply_patch') {
    const patch = String(arg.patchText ?? arg.patch ?? arg.input ?? '');
    const files = [...patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)].map((m) => base(m[1]));
    return { icon: 'edit', text: `改 ${files.slice(0, 3).join('、') || '文件'}${files.length > 3 ? ` 等 ${files.length} 个文件` : ''}`, detail: patch };
  }
  if (['grep', 'glob', 'find', 'ls', 'list'].includes(key)) {
    const what = arg.pattern ?? arg.query ?? '';
    return { icon: 'search', text: what ? `搜索 ${clip(what, 80)}` : `列出 ${base(file) || '目录'}`, detail: [what, file].filter(Boolean).join('\n') };
  }
  if (key === 'websearch' || key === 'web_search') return { icon: 'web', text: `搜索网页：${clip(arg.query ?? '', 90)}`, detail: String(arg.query ?? '') };
  if (key === 'webfetch' || key === 'web_fetch') return { icon: 'web', text: `读网页 ${clip(String(arg.url ?? '').replace(/^https?:\/\//, ''), 90)}`, detail: String(arg.url ?? '') };
  if (key === 'task' || key === 'agent') return { icon: 'bots', text: `启动子代理：${clip(arg.description ?? '', 80)}`, detail: String(arg.prompt ?? '') };
  if (key === 'todowrite') return { icon: 'tasks', text: '更新待办清单', detail: (arg.todos ?? []).map((x) => `${x.status === 'completed' ? '✓' : x.status === 'in_progress' ? '▸' : '·'} ${x.content ?? ''}`).join('\n') };
  if (key === 'skill') return { icon: 'file', text: `使用技能 ${arg.name ?? arg.skill ?? ''}`, detail: '' };
  const mcp = /^mcp__(.+?)__(.+)$/.exec(String(name ?? ''));
  let detail = '';
  try { detail = Object.keys(arg).length ? JSON.stringify(arg, null, 1) : ''; } catch {}
  return { icon: 'tool', text: mcp ? `使用 ${mcp[2]}（${mcp[1]}）` : `使用 ${name || '工具'}`, detail };
}

const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((c) => (typeof c === 'string' ? c : c?.text ?? (c?.type === 'image' ? '（图片）' : ''))).filter(Boolean).join('\n') : '');

/** 收集步骤：工具调用先登记，结果到了再补上。 */
function collector(from, to) {
  const list = [];
  const byId = new Map();
  const inside = (at) => at >= from && at <= to;
  return {
    list,
    tool(id, at, name, input, more = {}) {
      if (!inside(at) || byId.has(id)) return;
      const d = describeTool(name, input);
      const step = { id: String(id), kind: 'tool', at, icon: d.icon, text: d.text, detail: d.detail ?? '', out: '', status: 'run', ms: null, skip: d.skip, ...more };
      byId.set(id, step);
      list.push(step);
    },
    result(id, at, out, failed, ms = null) {
      const step = byId.get(id);
      if (!step) return;
      step.out = out;
      step.status = failed ? 'error' : 'ok';
      step.ms = ms ?? Math.max(0, at - step.at);
    },
    say(id, at, text, kind = 'say') {
      const body = String(text ?? '').trim();
      if (!body || !inside(at) || byId.has(id)) return;
      const step = { id: String(id), kind, at, text: body };
      byId.set(id, step);
      list.push(step);
    },
  };
}

// ---------- 各家的记录 ----------

const timeOf = (row) => Date.parse(row.timestamp ?? '') || 0;

/**
 * 读一份只追加的 JSONL 记录里 from 之后的行。记录可能有几十 MB，而要看的总在末尾：
 * 从尾巴读起，不够再往前要。
 */
function tailRows(file, from, keep) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    for (let want = 1 << 20; ; want *= 4) {
      const start = Math.max(0, size - want);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString('utf8').split('\n');
      if (start > 0) lines.shift();
      const first = lines.map((l) => /"timestamp":"(\d{4}-[^"]+)"/.exec(l)?.[1]).find(Boolean);
      if (start > 0 && want < 1 << 26 && !(first && Date.parse(first) < from)) continue;
      const rows = [];
      for (const line of lines) {
        if (!line || !keep(line)) continue;
        // 最后一行可能正写到一半。
        try { rows.push(JSON.parse(line)); } catch {}
      }
      return rows;
    }
  } finally {
    fs.closeSync(fd);
  }
}

function claudeSteps(file, from, to) {
  const c = collector(from, to);
  for (const row of tailRows(file, from, (l) => l.includes('"assistant"') || l.includes('"tool_result"'))) {
    if (row.isSidechain || !Array.isArray(row.message?.content)) continue;
    const at = timeOf(row);
    row.message.content.forEach((part, i) => {
      if (row.type === 'assistant') {
        if (part.type === 'tool_use') c.tool(part.id, at, part.name, part.input);
        else if (part.type === 'text') c.say(`${row.uuid ?? at}-${i}`, at, part.text);
        else if (part.type === 'thinking') c.say(`${row.uuid ?? at}-${i}`, at, part.thinking, 'think');
      } else if (row.type === 'user' && part.type === 'tool_result') {
        c.result(part.tool_use_id, at, textOf(part.content), part.is_error === true);
      }
    });
  }
  return c.list;
}

function piSteps(file, from, to) {
  const c = collector(from, to);
  for (const row of tailRows(file, from, (l) => l.includes('"message"'))) {
    const m = row.message;
    if (row.type !== 'message' || !m) continue;
    const at = timeOf(row);
    if (m.role === 'assistant') {
      (Array.isArray(m.content) ? m.content : []).forEach((part, i) => {
        if (part.type === 'toolCall') c.tool(part.id, at, part.name, part.arguments);
        else if (part.type === 'text') c.say(`${row.id ?? at}-${i}`, at, part.text);
        else if (part.type === 'thinking') c.say(`${row.id ?? at}-${i}`, at, part.thinking, 'think');
      });
      if (m.errorMessage) c.say(`${row.id ?? at}-e`, at, m.errorMessage, 'error');
    } else if (m.role === 'toolResult') {
      c.result(m.toolCallId, at, textOf(m.content), m.isError === true, m.durationMs ?? null);
    }
  }
  return c.list;
}

/** Codex 正在跑的一次调用：命令写在一小段代码里，取得出来就显示它。 */
function codexCall(p) {
  const raw = p.input ?? p.arguments ?? '';
  try {
    const arg = JSON.parse(raw);
    if (arg && typeof arg === 'object') return [p.name, arg];
  } catch {}
  if (p.name === 'apply_patch') return [p.name, { input: raw }];
  const cmd = /\bcmd\s*:\s*("(?:[^"\\]|\\.)*")/.exec(raw);
  if (cmd) { try { return ['bash', { command: JSON.parse(cmd[1]) }]; } catch {} }
  return ['bash', { command: raw, description: '运行命令' }];
}

function codexSteps(file, from, to) {
  const rows = tailRows(file, from, (l) => l.includes('"item_completed"') || l.includes('_call') || l.includes('"message"'));
  const items = rows.filter((r) => r.payload?.type === 'item_completed').map((r) => ({ at: r.payload.started_at_ms ?? timeOf(r), end: r.payload.completed_at_ms ?? timeOf(r), item: r.payload.item ?? {} }));
  const calls = rows.filter((r) => r.type === 'response_item');
  const answered = new Set(calls.filter((r) => /_call_output$/.test(r.payload.type)).map((r) => r.payload.call_id));
  const c = collector(from, to);
  for (const { at, end, item } of items) {
    const id = item.id ?? `${at}-${item.type}`;
    const took = item.duration ? item.duration.secs * 1000 + Math.round(item.duration.nanos / 1e6) : end - at;
    if (item.type === 'AgentMessage') c.say(id, at, textOf(item.content));
    else if (item.type === 'Reasoning') c.say(id, at, textOf(item.summary_text), 'think');
    else if (item.type === 'CommandExecution') {
      c.tool(id, at, 'bash', { command: item.command });
      c.result(id, end, item.aggregated_output, typeof item.exit_code === 'number' && item.exit_code !== 0, took);
    } else if (item.type === 'FileChange') {
      const files = Object.keys(item.changes ?? {});
      c.tool(id, at, 'edit', {}, { text: `改 ${files.slice(0, 3).map(base).join('、')}${files.length > 3 ? ` 等 ${files.length} 个文件` : ''}`, detail: files.map((f) => `${f}\n${item.changes[f]?.unified_diff ?? item.changes[f]?.content ?? ''}`).join('\n') });
      c.result(id, end, item.stderr || '', item.status === 'failed', took);
    } else if (item.type === 'McpToolCall') {
      c.tool(id, at, `mcp__${item.server}__${item.tool}`, item.arguments ?? {});
      c.result(id, end, textOf(item.result?.content), item.status === 'failed', took);
    } else if (item.type === 'ImageView') {
      c.tool(id, at, 'read', { path: item.path });
      c.result(id, end, '', false, took);
    } else if (item.type === 'WebSearch') {
      c.tool(id, at, 'websearch', { query: item.query ?? '' });
      c.result(id, end, '', false, took);
    }
  }
  // 有整理好的条目时，原始调用里只看还没跑完的；老版本的 Codex 没有那些条目，就看原始调用。
  const rich = items.some((x) => !['UserMessage', 'AgentMessage', 'Reasoning', 'ContextCompaction'].includes(x.item.type));
  const spoke = items.some((x) => x.item.type === 'AgentMessage');
  for (const r of calls) {
    const p = r.payload;
    const at = timeOf(r);
    if (/_call$/.test(p.type) && p.call_id) { if (!rich || !answered.has(p.call_id)) c.tool(p.call_id, at, ...codexCall(p)); }
    else if (/_call_output$/.test(p.type)) c.result(p.call_id, at, textOf(p.output), false);
    else if (!spoke && p.type === 'message' && p.role === 'assistant') c.say(p.id ?? `${at}-say`, at, textOf(p.content));
  }
  return c.list;
}

function sqlite(db, sql) {
  const r = spawnSync('sqlite3', ['-readonly', '-json', '-cmd', '.timeout 1500', db, sql], { encoding: 'utf8', timeout: 6000, maxBuffer: 1 << 27 });
  if (r.status !== 0) return [];
  try { return JSON.parse(r.stdout || '[]'); } catch { return []; }
}

function opencodeSteps({ db, id }, from, to) {
  const c = collector(from, to);
  // 早于 from 的消息不用取；留一分钟余量，具体的一步按它自己的时间筛。
  const rows = sqlite(db, `select p.id as id, p.time_created as at, p.data as data from part p join message m on m.id = p.message_id
    where p.session_id = '${id}' and m.time_created >= ${Math.max(0, Math.floor(from - 60000))} and json_extract(m.data, '$.role') = 'assistant' order by p.time_created, p.id`);
  for (const row of rows) {
    let p;
    try { p = JSON.parse(row.data); } catch { continue; }
    if (p.type === 'text') c.say(row.id, row.at, p.text);
    else if (p.type === 'reasoning') c.say(row.id, row.at, p.text, 'think');
    else if (p.type === 'tool') {
      const time = p.state?.time ?? {};
      const at = time.start ?? row.at;
      c.tool(row.id, at, p.tool, p.state?.input ?? {});
      if (p.state?.status === 'completed' || p.state?.status === 'error') c.result(row.id, time.end ?? at, textOf(p.state.output ?? p.state.error), p.state.status === 'error');
    }
  }
  return c.list;
}

// ---------- 找到这个会话的记录 ----------

const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const under = (env, ...fallback) => process.env[env] || path.join(os.homedir(), ...fallback);
/** 我们发给这个会话的消息头，用来认出哪份记录是它的。 */
const headersOf = (s) => s.outbox.filter((i) => i.sentAt || i.deliveredAt).map((i) => i.id).filter((id) => /^m\d+$/.test(id));

function codexFile(s) {
  const root = path.join(under('CODEX_HOME', '.codex'), 'sessions');
  const days = [];
  for (const y of list(root)) for (const m of list(path.join(root, y))) for (const d of list(path.join(root, y, m))) days.push(path.join(root, y, m, d));
  days.sort().reverse();
  if (s.agentSession) {
    for (const day of days) { const name = list(day).find((f) => f.endsWith(`-${s.agentSession}.jsonl`)); if (name) return path.join(day, name); }
    return null;
  }
  // 第一轮还没结束时不知道对话 id：在启动之后新建的记录里找带着我们消息头的那一份。
  const heads = headersOf(s).map((id) => `[hb:${id} `);
  if (!heads.length || !s.startedAt) return null;
  for (const day of days.slice(0, 2)) {
    for (const name of list(day).sort().reverse()) {
      const file = path.join(day, name);
      try {
        const info = fs.statSync(file);
        if (!name.endsWith('.jsonl') || info.birthtimeMs < s.startedAt - 5000) continue;
        const fd = fs.openSync(file, 'r');
        const buf = Buffer.alloc(Math.min(info.size, 1 << 20));
        try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
        const text = buf.toString('utf8');
        if (heads.some((h) => text.includes(h)) && (!s.launchDir || text.includes(JSON.stringify(s.launchDir).slice(1, -1)))) return file;
      } catch {}
    }
  }
  return null;
}

function piFile(s) {
  if (!s.agentSession) return null;
  const root = path.join(under('PI_CODING_AGENT_DIR', '.pi', 'agent'), 'sessions');
  const near = s.launchDir ? `--${s.launchDir.replace(/^\//, '').replace(/[/:]/g, '-')}--` : '';
  for (const dir of [...new Set([near, ...list(root)])]) {
    if (!dir) continue;
    const name = list(path.join(root, dir)).filter((f) => f.endsWith(`_${s.agentSession}.jsonl`)).sort().at(-1);
    if (name) return path.join(root, dir, name);
  }
  return null;
}

function opencodeSession(s) {
  const db = path.join(under('XDG_DATA_HOME', '.local', 'share'), 'opencode', 'opencode.db');
  const heads = headersOf(s);
  if (!heads.length || !s.startedAt || !fs.existsSync(db)) return null;
  const match = heads.slice(-6).map((id) => `p.data like '%[hb:${id} %'`).join(' or ');
  const rows = sqlite(db, `select s.id as id, s.directory as directory from session s join part p on p.session_id = s.id
    where s.time_created >= ${Math.floor(s.startedAt - 5000)} and s.parent_id is null and (${match}) order by s.time_created desc limit 5`);
  const row = rows.find((r) => !s.launchDir || base(r.directory) === base(s.launchDir));
  return row && /^[\w-]+$/.test(row.id) ? { db, id: row.id } : null;
}

const READERS = {
  claude: { find: (s) => s.transcript ?? null, read: claudeSteps },
  codex: { find: codexFile, read: codexSteps },
  pi: { find: piFile, read: piSteps },
  opencode: { find: opencodeSession, read: opencodeSteps },
};

/** 这一轮从什么时候开始；已经交过话的，从上次交话之后算。 */
export function runStart(s) {
  const at = s.runAt ?? s.lastPromptAt ?? 0;
  return at && at >= (s.lastStopAt ?? 0) ? at : s.lastStopAt ?? s.startedAt ?? s.createdAt;
}

/**
 * 一个会话在 [from, to] 之间的步骤。找不到记录（通用方式接的 CLI、记录被清掉了）返回 null。
 * reply：这一轮交出去的答复；它会单独显示成一条消息，步骤里不再重复。
 */
export function stepsOf(st, s, { from = runStart(s), to = Infinity, reply = null, max = MAX_STEPS } = {}) {
  const reader = READERS[agentOf(st, s.agent ?? 'claude')?.kind];
  if (!reader) return null;
  let steps;
  try {
    const source = reader.find(s);
    if (!source) return null;
    steps = reader.read(source, from, to);
  } catch {
    return null;
  }
  steps = steps.filter((x) => !x.skip).sort((a, b) => a.at - b.at);
  const said = reply === null ? '' : String(reply).trim();
  const last = steps.findLastIndex((x) => x.kind === 'say');
  if (said && last >= 0 && steps[last].text === said) steps.splice(last, 1);
  const total = steps.filter((x) => x.kind === 'tool').length;
  return {
    total,
    cut: Math.max(0, steps.length - max),
    steps: steps.slice(-max).map(({ skip, ...x }) => (x.kind === 'tool'
      ? { ...x, text: clip(x.text, 160), detail: clipMiddle(x.detail, 1200), out: clipMiddle(x.out, 900) }
      : { ...x, text: clipMiddle(x.text, 900) })),
  };
}

// ---------- 做完以后留一份 ----------

const runsDir = () => path.join(dataDir(), 'trace');
const validRun = (id) => /^s\d+-[a-z0-9]+$/.test(String(id ?? ''));

/**
 * 一轮结束时把过程存下来（各家 CLI 会清理自己的旧记录），返回消息里带的摘要。
 * 里面有命令的输出，所以和 CLI 自己的记录一样只有用户本人能读。
 */
export function saveRun(st, s, reply) {
  const from = runStart(s);
  const to = Date.now();
  const trace = stepsOf(st, s, { from, reply });
  if (!trace?.steps.length) return null;
  const id = `${s.id}-${to.toString(36)}`;
  const dir = runsDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, session: s.id, from, to, ...trace }), { mode: 0o600 });
  const files = list(dir).filter((f) => f.endsWith('.json'));
  if (files.length > KEEP_RUNS + 50) {
    const old = files.map((f) => ({ f, at: parseInt(f.split('-')[1], 36) || 0 })).sort((a, b) => a.at - b.at).slice(0, files.length - KEEP_RUNS);
    for (const { f } of old) fs.rmSync(path.join(dir, f), { force: true });
  }
  return { id, steps: trace.total, from, to };
}

export function readRun(id) {
  if (!validRun(id)) return null;
  try { return JSON.parse(fs.readFileSync(path.join(runsDir(), `${id}.json`), 'utf8')); } catch { return null; }
}
