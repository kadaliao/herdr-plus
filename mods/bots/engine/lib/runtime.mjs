/**
 * 和外面打交道的部分：在 herdr-core（hc）里启动 bot 的终端、把排队的消息发进去、定期对账。
 * 每个 bot 会话是一个真实终端里的 CLI agent；启动参数写在会话目录的脚本里，终端的命令行保持干净。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { mutate, runDir, dataDir, binDir, engineDir, log } from './store.mjs';
import { roster } from './teams.mjs';
import { systemPrompt } from './prompt.mjs';
import { reconcile, memoryFor, botConfig, needRef } from './core.mjs';

const now = () => Date.now();
const LEASE_MS = 45000;
const KEEP_DONE_MS = 12 * 60 * 60 * 1000;

/** 找一个程序：环境变量指定的、PATH 里的、常见安装位置。 */
export function which(name) {
  const override = process.env[`HB_${name.toUpperCase()}`];
  if (override && fs.existsSync(override)) return override;
  const dirs = [...String(process.env.PATH ?? '').split(':'), path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.claude/local'), path.join(os.homedir(), 'bin')];
  for (const dir of dirs) {
    if (!dir) continue;
    const file = path.join(dir, name);
    try { fs.accessSync(file, fs.constants.X_OK); if (fs.statSync(file).isFile()) return file; } catch {}
  }
  return null;
}

function hc(args, { timeout = 20000 } = {}) {
  const bin = which('hc');
  if (!bin) return { code: 127, stdout: '', stderr: '找不到 hc（herdr-core）' };
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  const r = spawnSync(bin, args, { encoding: 'utf8', env, timeout });
  return { code: r.error ? 1 : r.status, stdout: r.stdout ?? '', stderr: r.error ? String(r.error.message) : r.stderr ?? '' };
}

export function hcList() {
  const r = hc(['ls', '--json']);
  if (r.code !== 0) return null;
  let list;
  try { list = JSON.parse(r.stdout).terminals ?? []; } catch { return null; }
  // 列表里的状态只是一个词；等批准的终端再问一次，拿到它在等什么。
  for (const t of list) {
    if (t.status !== 'blocked' || !String(t.name ?? '').startsWith('hb-')) continue;
    try { const full = JSON.parse(hc(['get', t.address, '--json'], { timeout: 6000 }).stdout); if (full.status) t.status = full.status; } catch {}
  }
  return list;
}

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

function claudeSettings() {
  const hb = `/bin/sh ${q(path.join(binDir(), 'hb'))}`;
  const hook = (name) => [{ hooks: [{ type: 'command', command: `${hb} hook ${name}` }] }];
  return {
    permissions: { allow: ['Bash(hb:*)', 'Bash(hb *)'] },
    hooks: {
      SessionStart: hook('session-start'),
      UserPromptSubmit: hook('prompt'),
      Stop: hook('stop'),
      SessionEnd: hook('session-end'),
      PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `${hb} hook tool` }] }],
    },
  };
}

/** 生成一个会话的启动文件，返回 hc run 的参数。 */
function buildLaunch(st, s, firstText) {
  const bot = roster().find((b) => b.id === s.bot);
  const cfg = botConfig(st, s.bot);
  const dir = runDir(s.id);
  const ticket = s.ticket ? st.tickets[s.ticket] : null;
  const project = st.projects[s.project] ?? null;
  const need = ticket?.need ? st.needs[ticket.need] : null;
  const prompt = systemPrompt(bot, {
    ticket,
    requester: ticket ? roster().find((b) => b.id === ticket.requester.bot) : null,
    direct: ticket ? !ticket.relay : false,
    need: need ? { ref: needRef(st, need), title: need.title } : null,
    project: bot.role === 'primary' ? null : project,
    memory: memoryFor(st, bot, s.project),
  });
  fs.writeFileSync(path.join(dir, 'prompt.md'), prompt);
  fs.writeFileSync(path.join(dir, 'first.txt'), firstText);
  const lines = [
    '#!/bin/sh',
    `# Herdr Bots：${bot.name} 的会话 ${s.id}${ticket ? `（任务 ${ticket.id}）` : ''}`,
    'if [ -z "$HB_LOGIN" ]; then',
    '  case "$(basename "${SHELL:-}")" in',
    '    zsh|bash|fish)',
    '      export HB_LOGIN=1 HB_LAUNCH="$0"',
    `      exec "$SHELL" -l -c 'exec /bin/sh "$HB_LAUNCH"' ;;`,
    '  esac',
    'fi',
    `export HB_SESSION=${q(s.id)} HB_HOME=${q(dataDir())} HB_BIN=${q(binDir())}`,
    ...(process.env.HC_SESSION ? [`export HC_SESSION=${q(process.env.HC_SESSION)}`] : []),
    'export PATH="$HB_BIN:$PATH"',
    `cd ${q(s.cwd)} 2>/dev/null || true`,
  ];
  if (cfg.agent === 'codex') {
    const codex = which('codex');
    if (!codex) throw new Error('找不到 codex 命令');
    const notify = JSON.stringify(['/bin/sh', path.join(binDir(), 'hb'), 'hook', 'codex-notify']);
    fs.writeFileSync(path.join(dir, 'first.txt'), `下面是你在这个会话里的角色和协作规则，先读完再处理后面的消息。\n\n${prompt}\n\n---\n\n${firstText}`);
    const args = ['--no-daemon', '-c', q(`notify=${notify}`)];
    if (cfg.model) args.push('-m', q(cfg.model));
    if (cfg.permission === 'bypass') args.push('--dangerously-bypass-approvals-and-sandbox');
    lines.push(`exec ${q(codex)} ${args.join(' ')} "$(cat ${q(path.join(dir, 'first.txt'))})"`);
  } else {
    const claude = which('claude');
    if (!claude) throw new Error('找不到 claude 命令（Claude Code）');
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(claudeSettings(), null, 1));
    const args = ['--settings', q(path.join(dir, 'settings.json')), '--append-system-prompt', `"$(cat ${q(path.join(dir, 'prompt.md'))})"`];
    if (cfg.model) args.push('--model', q(cfg.model));
    if (cfg.permission === 'acceptEdits') args.push('--permission-mode', 'acceptEdits');
    if (cfg.permission === 'bypass') args.push('--dangerously-skip-permissions');
    if (s.claudeId && s.turns > 0) args.push('--resume', q(s.claudeId));
    lines.push(`exec ${q(claude)} ${args.join(' ')} "$(cat ${q(path.join(dir, 'first.txt'))})"`);
  }
  const script = path.join(dir, 'launch.sh');
  fs.writeFileSync(script, `${lines.join('\n')}\n`, { mode: 0o755 });
  const parent = st.sessions[s.parentSession]?.terminal ?? null;
  const argv = ['run', '--bg', '--json', '--name', `hb-${s.bot}-${s.id}`.slice(0, 32), '--cwd', s.cwd, '--no-notify',
    '--label', 'hb=1', '--label', `hb.session=${s.id}`, '--label', `hb.bot=${s.bot}`, '--label', `hb.kind=${s.kind}`];
  if (ticket) argv.push('--label', `hb.ticket=${ticket.id}`);
  if (parent) argv.push('--parent', parent, '--outlive-parent');
  else argv.push('--no-parent');
  argv.push('--', '/bin/sh', script);
  return argv;
}

const noteText = (notes) => (notes.length ? `${notes.map((n) => `[hb note] ${n}`).join('\n')}\n\n` : '');

/**
 * 把该做的事做掉：启动还没有终端的会话、发送排队的消息、收尾。可以重复调用。
 * 做完一批再看一遍：别的进程在我们持有会话期间排进来的消息，由我们接着发。
 */
export function flush() {
  const total = { jobs: 0, errors: [] };
  for (let round = 0; round < 6; round++) {
    const r = flushOnce();
    total.jobs += r.jobs;
    total.errors.push(...(r.errors ?? []));
    if (!r.jobs || r.errors?.length) break;
  }
  return total;
}

function flushOnce() {
  const jobs = mutate((st) => {
    const out = [];
    for (const fx of (st.fx ?? []).splice(0)) out.push(fx);
    // hb shutdown 之后先不启动、不发送：等用户下一次在面板里操作再继续。
    if (st.paused) return out;
    const busy = Object.values(st.tickets).filter((t) => !t.ended && t.startedAt && st.sessions[t.session]?.busy).length;
    let slots = Math.max(0, (st.config.maxWorking || 4) - busy);
    const sessions = Object.values(st.sessions).filter((s) => !s.ended).sort((a, b) => a.createdAt - b.createdAt);
    for (const s of sessions) {
      const unsent = s.outbox.filter((i) => !i.sentAt);
      if (!unsent.length) continue;
      if (s.lease && now() - s.lease < LEASE_MS) continue;
      if (!s.terminal) {
        if (s.kind === 'ticket') {
          const t = st.tickets[s.ticket];
          if (!t || t.ended) continue;
          if (!t.startedAt) { if (slots <= 0) continue; slots -= 1; }
        }
        const notes = s.notes.splice(0);
        try {
          const argv = buildLaunch(st, s, noteText(notes) + unsent[0].text);
          s.lease = now();
          out.push({ type: 'start', session: s.id, item: unsent[0].id, argv, notes });
        } catch (error) {
          s.notes.unshift(...notes);
          s.error = String(error.message);
          log('launch failed', s.id, s.error);
        }
      } else if (s.ready && !s.outbox.some((i) => i.launch && i.sentAt && !i.deliveredAt)) {
        s.lease = now();
        out.push({ type: 'send', session: s.id, terminal: s.terminal, items: unsent.map((i) => ({ id: i.id, text: i.text })), notes: s.notes.splice(0) });
      }
    }
    return out;
  });
  if (!jobs.length) return { jobs: 0 };

  const results = [];
  for (const job of jobs) {
    if (job.type === 'kill') { hc(['kill', job.terminal]); hc(['rm', job.terminal]); continue; }
    if (job.type === 'interrupt') { hc(['keys', job.terminal, 'escape']); continue; }
    if (job.type === 'start') {
      const r = hc(job.argv);
      let address = null;
      try { address = JSON.parse(r.stdout).address ?? null; } catch {}
      if (!address) log('hc run failed', job.session, r.stderr.trim() || r.stdout.trim());
      results.push({ ...job, address, error: address ? null : (r.stderr.trim() || r.stdout.trim() || 'hc run 失败').slice(0, 300) });
      continue;
    }
    if (job.type === 'send') {
      const sent = [];
      let error = null;
      for (const [i, item] of job.items.entries()) {
        const r = hc(['send', job.terminal, (i === 0 ? noteText(job.notes) : '') + item.text], { timeout: 12000 });
        if (r.code !== 0) { error = (r.stderr.trim() || r.stdout.trim() || 'hc send 失败').slice(0, 300); break; }
        sent.push(item.id);
      }
      if (error) log('hc send failed', job.session, error);
      results.push({ ...job, sent, error });
    }
  }

  mutate((st) => {
    for (const r of results) {
      const s = st.sessions[r.session];
      if (!s) continue;
      s.lease = null;
      if (r.type === 'start') {
        if (!r.address) { s.error = r.error; s.notes.unshift(...r.notes); continue; }
        s.error = null;
        s.terminal = r.address;
        s.ready = false;
        s.startedAt = now();
        s.lostAt = null;
        const item = s.outbox.find((i) => i.id === r.item);
        if (item) { item.sentAt = now(); item.launch = true; }
        const t = s.kind === 'ticket' ? st.tickets[s.ticket] : null;
        if (t) { t.startedAt ??= now(); t.lastEventAt = now(); t.stalledAt = null; }
      } else if (r.type === 'send') {
        for (const item of s.outbox) if (r.sent.includes(item.id)) item.sentAt = now();
        if (!r.sent.length) s.notes.unshift(...r.notes);
        s.error = r.error ?? null;
      }
    }
  });
  return { jobs: jobs.length, errors: results.filter((r) => r.error).map((r) => r.error) };
}

/** 定期对账：终端还在不在、是不是在等批准、有没有任务停下来没汇报；然后把能做的做掉。 */
export function tick() {
  // 示例数据（scripts/make-demo.mjs --keep）里没有真实终端：不对账。
  if (fs.existsSync(path.join(dataDir(), 'frozen'))) return { jobs: 0, frozen: true };
  const terminals = hcList();
  mutate((st) => {
    reconcile(st, terminals);
    for (const t of Object.values(st.tickets)) {
      if (!t.ended || now() - t.ended.at < KEEP_DONE_MS) continue;
      const s = st.sessions[t.session];
      if (s?.terminal && !s.busy) { (st.fx ??= []).push({ type: 'kill', terminal: s.terminal }); s.terminal = null; s.ready = false; }
    }
  });
  return flush();
}

/** 钩子里用：不让 CLI 等我们，另起一个进程去发消息。 */
/**
 * 关掉所有 bot 的终端（卸载前用）。会话记录还在：没送到的消息留在队列里，
 * 用户下一次在面板里发消息、回答或操作任务时，会接着原来的对话恢复。
 */
export function shutdown() {
  const closed = [];
  mutate((st) => {
    st.paused = Date.now();
    for (const s of Object.values(st.sessions)) {
      if (!s.terminal) continue;
      closed.push(s.terminal);
      s.terminal = null;
      s.ready = false;
      s.busy = false;
      s.blocked = null;
      for (const item of s.outbox) if (!item.deliveredAt) { item.sentAt = null; item.launch = false; }
    }
  });
  for (const terminal of closed) { hc(['kill', terminal]); hc(['rm', terminal]); }
  return { closed: closed.length };
}

export function flushLater() {
  if (process.env.HB_SYNC_FLUSH) { flush(); return; }
  try {
    spawn(process.execPath, [path.join(engineDir(), 'cli.mjs'), 'flush'], { detached: true, stdio: 'ignore' }).unref();
  } catch (error) {
    log('flushLater failed', String(error.message));
  }
}

export function doctor() {
  const problems = [];
  const hcBin = which('hc');
  const claude = which('claude');
  const codex = which('codex');
  if (!hcBin) problems.push('找不到 hc（herdr-core）：Herdr app 会自带，确认它在 ~/.local/bin。');
  if (!claude) problems.push('找不到 claude（Claude Code）：bot 默认用它。');
  let core = null;
  if (hcBin) {
    const r = hc(['server', 'status', '--json'], { timeout: 8000 });
    try { core = JSON.parse(r.stdout).version ?? null; } catch {}
    if (!core) problems.push('herdr-core 没有响应。');
  }
  return { ok: problems.length === 0, problems, node: process.version, hc: hcBin, core, claude, codex, data: dataDir() };
}
