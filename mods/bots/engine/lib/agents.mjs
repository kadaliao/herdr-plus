/**
 * bot 背后用哪个 CLI agent：想用什么用什么。
 * - 专门适配的（claude、codex、pi、opencode）：知道怎么传角色说明和第一条消息、怎么恢复会话、有哪些权限参数；
 * - 其余的一律按「通用」方式跑：Herdr 认识的其他 agent（面板从 knownAgents() 拿到启动命令存进设置），
 *   或者用户自己写的一行命令。启动命令原样运行，消息打字进终端，答复由 bot 用 `hb reply` 交回来。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BUILTIN = {
  claude: { name: 'Claude Code', run: ['claude'] },
  codex: { name: 'Codex', run: ['codex', '--no-daemon'] },
  pi: { name: 'Pi', run: ['pi'] },
  opencode: { name: 'OpenCode', run: ['opencode'] },
};

/**
 * 每一类 agent 的做法：
 * - hooks：CLI 自己有钩子告诉我们消息送到了、在用什么工具（只有 Claude Code）；没有的在发送时就算送到。
 * - reply：auto = 一轮的最后一段话自动交回来；command = bot 必须用 `hb reply` 交。
 * - first：arg = 第一条消息作为启动参数；type = 启动后打字进去。
 * - brief：角色和协作规则怎么给。system = CLI 的系统提示参数；first = 放在第一条消息前面；
 *   pointer = 第一条消息里让它先运行 `hb brief`。
 * - permission：面板的「权限」设置里它认哪几档（其余的档位对它不起作用，跟随 CLI 自己的设置）。
 */
const TRAITS = {
  claude: { hooks: true, reply: 'auto', first: 'arg', brief: 'system', permission: ['acceptEdits', 'bypass'] },
  codex: { hooks: false, reply: 'auto', first: 'arg', brief: 'first', permission: ['bypass'] },
  pi: { hooks: false, reply: 'command', first: 'arg', brief: 'system', permission: [] },
  opencode: { hooks: false, reply: 'command', first: 'arg', brief: 'first', permission: [] },
  generic: { hooks: false, reply: 'command', first: 'type', brief: 'pointer', permission: [] },
};

/** 找一个程序：环境变量指定的、PATH 里的、常见安装位置。给的是路径就只看它本身。 */
export function which(name) {
  const key = String(name ?? '');
  if (!key) return null;
  const runnable = (file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } };
  if (key.includes('/')) {
    const file = key.startsWith('~/') ? path.join(os.homedir(), key.slice(2)) : key;
    return runnable(file) ? file : null;
  }
  const override = process.env[`HB_${key.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`];
  if (override && fs.existsSync(override)) return override;
  const dirs = [...String(process.env.PATH ?? '').split(':'), path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.claude/local'), path.join(os.homedir(), 'bin')];
  for (const dir of dirs) {
    if (dir && runnable(path.join(dir, key))) return path.join(dir, key);
  }
  return null;
}

/** 把一行命令拆成参数：认单引号、双引号和反斜杠，不做别的 shell 展开。 */
export function splitLine(line) {
  const out = [];
  let cur = '';
  let quote = null;
  let open = false;
  const text = String(line ?? '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < text.length) cur += text[++i];
      else cur += c;
    } else if (c === '"' || c === "'") { quote = c; open = true; }
    else if (c === '\\' && i + 1 < text.length) { cur += text[++i]; open = true; }
    else if (/\s/.test(c)) { if (open || cur) out.push(cur); cur = ''; open = false; }
    else { cur += c; open = true; }
  }
  if (open || cur) out.push(cur);
  return out;
}

/** 这一行要不要交给 shell 解释（管道、变量、分号之类）。 */
export const needsShell = (line) => /[|&;<>()$`*?~#]/.test(String(line ?? ''));

const slug = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);

/** 按 id 取一个 agent 的定义；不认识返回 null。 */
export function agentOf(st, id) {
  const key = String(id || 'claude');
  const own = st?.config?.agents?.[key] ?? null;
  const base = BUILTIN[key] ?? null;
  if (!own && !base) return null;
  const kind = base ? key : 'generic';
  const run = own?.run?.length ? own.run : base?.run ?? null;
  const line = !run && own?.line ? own.line : null;
  return { id: key, kind, name: own?.name || base?.name || key, run, line, source: base ? 'builtin' : line ? 'custom' : 'herdr', ...TRAITS[kind] };
}

/** 启动命令里的程序名。 */
export function agentProgram(agent) {
  return agent.run?.[0] ?? splitLine(agent.line ?? '')[0] ?? '';
}

/** 面板里可选的 agent：专门适配的在前，然后是存进设置的。 */
export function listAgents(st) {
  const ids = [...new Set([...Object.keys(BUILTIN), ...Object.keys(st?.config?.agents ?? {})])];
  return ids.map((id) => {
    const a = agentOf(st, id);
    const program = agentProgram(a);
    return {
      id, name: a.name, kind: a.kind, source: a.source, reply: a.reply, permission: a.permission, command: a.line ?? a.run.join(' '),
      installed: Boolean(program && (needsShell(program) || which(program))),
      // 专门适配的 agent 被换过启动命令（可以恢复默认）。
      changed: Boolean(BUILTIN[id] && st?.config?.agents?.[id]),
    };
  });
}

/**
 * 把一个 agent 记进设置，返回它的 id。
 * - run：参数数组（Herdr 的 knownAgents() 给的，或专门适配的 agent 换了启动命令）；
 * - line：用户写的一行命令。第一个词是专门适配的 agent 时，当作给它换启动参数。
 */
export function registerAgent(st, { id, name, run, line }) {
  st.config.agents ??= {};
  let key = slug(id);
  if (line !== undefined && line !== null) {
    const text = String(line).trim();
    const argv = splitLine(text);
    if (!argv.length) throw new Error('命令是空的');
    key ||= slug(path.basename(argv[0]));
    if (!key) throw new Error('从这行命令里看不出名字：用 --name 给它起一个');
    if (BUILTIN[key]) {
      if (needsShell(text)) throw new Error(`${BUILTIN[key].name} 的启动命令里不能有管道、变量这类 shell 写法`);
      st.config.agents[key] = { ...(name ? { name } : {}), run: argv };
    } else {
      st.config.agents[key] = { name: name || path.basename(argv[0]), line: text };
    }
    return key;
  }
  if (!key) throw new Error('缺少 agent 的名字');
  const argv = Array.isArray(run) ? run.map(String).filter(Boolean) : [];
  if (!argv.length) throw new Error('缺少启动命令');
  const same = BUILTIN[key] && JSON.stringify(BUILTIN[key].run) === JSON.stringify(argv);
  if (same) delete st.config.agents[key];
  else st.config.agents[key] = { ...(name && !BUILTIN[key] ? { name } : {}), run: argv };
  return key;
}
