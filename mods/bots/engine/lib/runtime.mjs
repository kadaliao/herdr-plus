/**
 * 和外面打交道的部分：在 herdr-core（hc）里启动 bot 的终端、把排队的消息发进去、定期对账。
 * 每个 bot 会话是一个真实终端里的 CLI agent；启动参数写在会话目录的脚本里，终端的命令行保持干净。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { mutate, load, runDir, dataDir, binDir, engineDir, log, workspaceDir, ensureWorkspace } from './store.mjs';
import { roster } from './teams.mjs';
import { systemPrompt } from './prompt.mjs';
import { reconcile, memoryFor, botConfig, needRef, onPrompt } from './core.mjs';
import { which, agentOf, agentProgram, listAgents, needsShell, splitLine } from './agents.mjs';

export { which };

const now = () => Date.now();
const LEASE_MS = 45000;
/** 终端一启动就退出的会话：隔这么久才自己再试；期间有新消息进来会马上再试。 */
const RETRY_MS = 10 * 60 * 1000;
const KEEP_DONE_MS = 12 * 60 * 60 * 1000;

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

/** 一个终端现在的屏幕：没有结构化记录的 CLI 靠它看在做什么。去掉空行和只有边框的行。 */
export function screenOf(terminal) {
  const r = hc(['read', terminal, '--lines', '60'], { timeout: 6000 });
  if (r.code !== 0) return '';
  const lines = r.stdout.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').split('\n').map((l) => l.trimEnd()).filter((l) => /[^\s\u2500-\u259f|+_=-]/.test(l));
  return lines.slice(-30).join('\n');
}

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** hc 出错时打印的是一段 JSON：取出里面那句话，以及是不是「现在不行、等会儿再试」。 */
function hcError(r, fallback) {
  const raw = r.stderr.trim() || r.stdout.trim();
  try {
    const e = JSON.parse(raw).error;
    if (e?.message) return { message: String(e.message).slice(0, 300), transient: e.kind === 'unavailable' };
  } catch {}
  return { message: (raw || fallback).slice(0, 300), transient: false };
}

/**
 * OpenCode 访问启动目录以外的地方要问一次。终端开在工作空间里时，给这个会话放行它要处理的项目目录
 * （只这一个目录，只这一个会话；用户自己在环境变量里给的配置保留）。
 */
function opencodeConfig(projectDir) {
  let base = {};
  try { base = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || '{}') ?? {}; } catch {}
  const permission = base.permission && typeof base.permission === 'object' ? base.permission : {};
  const current = permission.external_directory;
  if (current === 'allow') return null;
  const rules = current && typeof current === 'object' ? { ...current } : current ? { '*': current } : {};
  const dirs = new Set([projectDir]);
  try { dirs.add(fs.realpathSync(projectDir)); } catch {}
  for (const dir of dirs) { rules[`${dir}/*`] = 'allow'; rules[dir] = 'allow'; }
  return JSON.stringify({ ...base, permission: { ...permission, external_directory: rules } });
}

/** 用户自己的 Claude Code 平时用哪种权限模式（「跟随 CLI」时要知道）。只读这一个字段。 */
function claudeDefaultMode() {
  try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8')).permissions?.defaultMode ?? null; } catch { return null; }
}

/**
 * 这个会话的 Claude Code 设置：钩子，和不用问的几件事。
 * 终端开在工作空间里时，项目目录要另外放行：读不用问；自动接受编辑的模式下，改也不用问。
 * 只放行文件读写，不把项目加成工作目录，所以项目里的 .claude 设置、钩子、技能都不会被加载。
 */
function claudeSettings({ projectDir = null, edits = false } = {}) {
  const hb = `/bin/sh ${q(path.join(binDir(), 'hb'))}`;
  const hook = (name) => [{ hooks: [{ type: 'command', command: `${hb} hook ${name}` }] }];
  const files = projectDir && projectDir !== '/' ? [`Read(/${projectDir}/**)`, ...(edits ? [`Edit(/${projectDir}/**)`] : [])] : [];
  return {
    permissions: { allow: ['Bash(hb:*)', 'Bash(hb *)', ...files] },
    hooks: {
      SessionStart: hook('session-start'),
      UserPromptSubmit: hook('prompt'),
      Stop: hook('stop'),
      SessionEnd: hook('session-end'),
      PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `${hb} hook tool` }] }],
    },
  };
}

/**
 * 终端开在哪：固定工作空间（默认）或项目目录。每次启动终端时按当时的设置来。
 * 目录或 CLI 和上一次启动不一样时，原来的对话接不上（CLI 按目录存对话），这次从头开始。
 */
function launchPlace(st, s, cfg, agent) {
  const workspace = cfg.home === 'project' ? null : ensureWorkspace(st);
  const dir = workspace ?? s.cwd;
  // 升级前启动过的会话没有记目录：那时都开在项目目录里。
  const before = s.launchDir ?? (s.startedAt ? s.cwd : null);
  const moved = Boolean(before && before !== dir) || Boolean(s.agent && s.agent !== agent.id);
  if (moved) { s.claudeId = null; s.agentSession = null; }
  s.launchDir = dir;
  s.agent = agent.id;
  return { dir, workspace };
}

/** 生成一个会话的启动文件，返回 hc run 的参数；typed 表示第一条消息要等它启动后再打字进去。 */
function buildLaunch(st, s, firstText) {
  const bot = roster().find((b) => b.id === s.bot);
  const cfg = botConfig(st, s.bot);
  // 用哪个 CLI 也是每次启动终端时按当时的设置来；已经开着的终端不受影响。
  const agent = agentOf(st, cfg.agent) ?? agentOf(st, 'claude');
  const place = launchPlace(st, s, cfg, agent);
  s.hooks = agent.hooks;
  s.reply = agent.reply;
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
    workspace: place.workspace,
    reply: agent.reply,
  });
  const promptFile = path.join(dir, 'prompt.md');
  const firstFile = path.join(dir, 'first.txt');
  fs.writeFileSync(promptFile, prompt);
  const projectDir = bot.role !== 'primary' && project?.dir ? project.dir : null;
  const lines = [
    '#!/bin/sh',
    `# Herdr Bots：${bot.name} 的会话 ${s.id}${ticket ? `（任务 ${ticket.id}）` : ''}，CLI：${agent.name}`,
    'if [ -z "$HB_LOGIN" ]; then',
    '  case "$(basename "${SHELL:-}")" in',
    '    zsh|bash|fish)',
    '      export HB_LOGIN=1 HB_LAUNCH="$0"',
    `      exec "$SHELL" -l -c 'exec /bin/sh "$HB_LAUNCH"' ;;`,
    '  esac',
    'fi',
    `export HB_SESSION=${q(s.id)} HB_HOME=${q(dataDir())} HB_BIN=${q(binDir())} HB_AGENT=${q(agent.id)}`,
    ...(place.workspace ? [`export HB_WORKSPACE=${q(place.workspace)}`] : []),
    ...(projectDir ? [`export HB_PROJECT_DIR=${q(projectDir)}`] : []),
    'export PATH="$HB_BIN:$PATH"',
    `cd ${q(place.dir)} 2>/dev/null || true`,
  ];

  // 启动命令：程序用绝对路径（终端里的 PATH 未必和这里一样），后面跟着设置里给它配的参数。
  let command;
  if (agent.line && needsShell(agent.line)) {
    command = agent.line;
  } else {
    const argv = [...(agent.run ?? splitLine(agent.line))];
    // Codex 在 Herdr 的终端里要自己占着这个终端跑，不交给后台进程。
    if (agent.kind === 'codex' && !argv.includes('--no-daemon')) argv.push('--no-daemon');
    const program = which(argv[0]);
    if (!program) throw new Error(`找不到 ${argv[0]} 命令（${agent.name}）`);
    command = `exec ${[program, ...argv.slice(1)].map(q).join(' ')}`;
  }
  const first = `"$(cat ${q(firstFile)})"`;
  const withRules = `下面是你在这个会话里的角色和协作规则，先读完再处理后面的消息。\n\n${prompt}\n\n---\n\n${firstText}`;
  // 接不上原来的对话时（终端重启过，而这个 CLI 没法恢复）：告诉它从哪里捡起来。
  const lost = (resumed) => (s.turns > 0 && !resumed
    ? `[hb note] 这个会话的终端重新启动过，之前的对话已经不在了。${ticket ? `先用 \`hb tasks ${ticket.id}\` 看这个任务和已有的汇报，再` : '请'}接着处理下面的消息。\n\n`
    : '');
  let typed = false;
  if (agent.kind === 'claude') {
    const edits = cfg.permission === 'acceptEdits' || (cfg.permission === 'default' && claudeDefaultMode() === 'acceptEdits');
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(claudeSettings({ projectDir: place.workspace ? projectDir : null, edits }), null, 1));
    const args = ['--settings', q(path.join(dir, 'settings.json')), '--append-system-prompt', `"$(cat ${q(promptFile)})"`];
    if (cfg.model) args.push('--model', q(cfg.model));
    if (cfg.permission === 'acceptEdits') args.push('--permission-mode', 'acceptEdits');
    if (cfg.permission === 'bypass') args.push('--dangerously-skip-permissions');
    const resumed = Boolean(s.claudeId && s.turns > 0);
    if (resumed) args.push('--resume', q(s.claudeId));
    fs.writeFileSync(firstFile, lost(resumed) + firstText);
    lines.push(`${command} ${args.join(' ')} ${first}`);
  } else if (agent.kind === 'codex') {
    const notify = JSON.stringify(['/bin/sh', path.join(binDir(), 'hb'), 'hook', 'codex-notify']);
    const args = ['-c', q(`notify=${notify}`)];
    if (cfg.model) args.push('-m', q(cfg.model));
    if (cfg.permission === 'bypass') args.push('--dangerously-bypass-approvals-and-sandbox');
    const resumed = Boolean(s.agentSession && s.turns > 0);
    // 沙箱模式下也要能写项目目录，hb 要能写自己的数据目录。恢复对话时不能再给（codex resume 不收），原来给过的还在。
    if (!resumed) for (const extra of [place.workspace ? projectDir : null, dataDir()]) if (extra && extra !== '/') args.push('--add-dir', q(extra));
    fs.writeFileSync(firstFile, resumed ? firstText : lost(false) + withRules);
    lines.push(resumed ? `${command} resume ${args.join(' ')} ${q(s.agentSession)} ${first}` : `${command} ${args.join(' ')} ${first}`);
  } else if (agent.kind === 'pi') {
    // pi 的会话按目录存：自己定一个会话 id，重启终端时用同一个 id 就接上了。
    const resumed = Boolean(s.agentSession && s.turns > 0);
    s.agentSession ??= randomUUID();
    const args = ['--append-system-prompt', q(promptFile), '--session-id', q(s.agentSession)];
    if (cfg.model) args.push('--model', q(cfg.model));
    fs.writeFileSync(firstFile, lost(resumed) + firstText);
    lines.push(`${command} ${args.join(' ')} ${first}`);
  } else if (agent.kind === 'opencode') {
    const args = [];
    if (cfg.model) args.push('-m', q(cfg.model));
    const config = place.workspace && projectDir && projectDir !== '/' ? opencodeConfig(projectDir) : null;
    if (config) lines.push(`export OPENCODE_CONFIG_CONTENT=${q(config)}`);
    fs.writeFileSync(firstFile, lost(false) + withRules);
    lines.push(`${command} ${args.join(' ')} --prompt ${first}`);
  } else {
    // 通用：启动命令原样运行，等它起来以后再把第一条消息打字进去（见 settle）。
    typed = true;
    fs.writeFileSync(firstFile, firstText);
    lines.push(command);
  }
  // 打字送第一条消息的 CLI：发的时候在前面加一句，让它先读角色和规则。
  s.briefed = !typed;
  s.relaunched = typed && s.turns > 0;
  const script = path.join(dir, 'launch.sh');
  fs.writeFileSync(script, `${lines.join('\n')}\n`, { mode: 0o755 });
  const parent = st.sessions[s.parentSession]?.terminal ?? null;
  const argv = ['run', '--bg', '--json', '--name', `hb-${s.bot}-${s.id}`.slice(0, 32), '--cwd', place.dir, '--no-notify',
    '--label', 'hb=1', '--label', `hb.session=${s.id}`, '--label', `hb.bot=${s.bot}`, '--label', `hb.kind=${s.kind}`, '--label', `hb.agent=${agent.id}`];
  if (ticket) argv.push('--label', `hb.ticket=${ticket.id}`);
  if (parent) argv.push('--parent', parent, '--outlive-parent');
  else argv.push('--no-parent');
  argv.push('--', '/bin/sh', script);
  return { argv, typed };
}

/** 通用 CLI 的第一条消息前面加的话：角色和规则太长，不适合打字进去，让它自己读。 */
const POINTER = '先运行 `hb brief`，读完你在这个会话里的角色和协作规则（必须先读；找不到 hb 时用 "$HB_BIN/hb"），然后处理下面的消息。\n\n';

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
    if (!r.jobs || r.errors?.length || r.retry) break;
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
        if (s.crashedAt && now() - s.crashedAt < RETRY_MS && !unsent.some((i) => i.at > s.crashedAt)) continue;
        if (s.kind === 'ticket') {
          const t = st.tickets[s.ticket];
          if (!t || t.ended) continue;
          if (!t.startedAt) { if (slots <= 0) continue; slots -= 1; }
        }
        const notes = s.notes.splice(0);
        try {
          const text = noteText(notes) + unsent[0].text;
          const { argv, typed } = buildLaunch(st, s, text);
          s.lease = now();
          out.push({ type: 'start', session: s.id, item: unsent[0].id, argv, notes, typed, hooks: s.hooks !== false, text });
        } catch (error) {
          s.notes.unshift(...notes);
          s.error = String(error.message);
          log('launch failed', s.id, s.error);
        }
      } else if (s.ready && (s.hooks !== false || !s.busy) && !s.outbox.some((i) => i.launch && i.sentAt && !i.deliveredAt)) {
        // 没有钩子的 CLI 忙的时候先不打字进去（不知道它会不会排队）：等它这一轮交了话再发。
        s.lease = now();
        const lead = s.hooks === false && s.briefed === false
          ? POINTER + (s.relaunched ? '[hb note] 这个会话的终端重新启动过，之前的对话已经不在了：先用 `hb tasks` 看看做到哪一步，再接着处理。\n\n' : '')
          : '';
        out.push({ type: 'send', session: s.id, terminal: s.terminal, items: unsent.map((i) => ({ id: i.id, text: i.text })), notes: s.notes.splice(0), hooks: s.hooks !== false, lead });
      }
    }
    return out;
  });
  if (!jobs.length) return { jobs: 0 };

  const results = [];
  for (const job of jobs) {
    if (job.type === 'kill') { hc(['kill', job.terminal]); hc(['rm', job.terminal]); continue; }
    if (job.type === 'interrupt') { hc(['interrupt', job.terminal, '--timeout', '2'], { timeout: 8000 }); continue; }
    if (job.type === 'start') {
      const r = hc(job.argv);
      let address = null;
      try { address = JSON.parse(r.stdout).address ?? null; } catch {}
      const failed = address ? null : hcError(r, 'hc run 失败').message;
      if (failed) log('hc run failed', job.session, failed);
      results.push({ ...job, address, error: failed });
      continue;
    }
    if (job.type === 'send') {
      const sent = [];
      let error = null;
      for (const [i, item] of job.items.entries()) {
        const text = (i === 0 ? job.lead + noteText(job.notes) : '') + item.text;
        const r = hc(['send', job.terminal, text], { timeout: 12000 });
        if (r.code !== 0) { error = hcError(r, 'hc send 失败'); break; }
        sent.push(item.id);
        (job.texts ??= []).push(text);
      }
      if (error) log('hc send failed', job.session, error.message);
      // 终端还在启动之类的「现在不行」：不算错误，下一次再发。
      results.push({ ...job, sent, error: error && !error.transient ? error.message : null, retry: Boolean(error?.transient) });
    }
  }

  const settling = [];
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
        s.nudged = false;
        const t = s.kind === 'ticket' ? st.tickets[s.ticket] : null;
        if (t) { t.startedAt ??= now(); t.lastEventAt = now(); t.stalledAt = null; }
        if (r.typed) {
          // 第一条消息还没发：等 CLI 起来（settle），再走普通的发送。
          s.notes.unshift(...r.notes);
          settling.push(s.id);
          continue;
        }
        const item = s.outbox.find((i) => i.id === r.item);
        if (item) { item.sentAt = now(); item.launch = true; }
        // 没有钩子告诉我们消息送到了：作为启动参数交出去就算送到，这一轮开始。
        if (!r.hooks) { s.ready = true; onPrompt(st, { session: s.id, prompt: r.text }); }
      } else if (r.type === 'send') {
        for (const item of s.outbox) {
          if (!r.sent.includes(item.id)) continue;
          item.sentAt = now();
          // 新的一轮（不是提醒本身）：忘了交话的提醒可以再发一次。
          if (!item.nudge) s.nudged = false;
        }
        if (!r.sent.length) s.notes.unshift(...r.notes);
        s.error = r.error ?? null;
        if (!r.hooks && r.sent.length) { s.briefed = true; onPrompt(st, { session: s.id, prompt: (r.texts ?? []).join('\n') }); }
      }
    }
  });
  for (const id of settling) settleLater(id);
  return { jobs: jobs.length, errors: results.filter((r) => r.error).map((r) => r.error), retry: results.some((r) => r.retry) };
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** 屏幕上像是在等人确认（信任目录、登录、同意条款）：这时候不能往里打字，回车会替用户做了选择。 */
const CONFIRM = /trust|信任|do you want|allow|permission|\(y\/n\)|\[y\/n\]|yes\/no|press enter|continue\?|sign in|log ?in|登录|授权|同意|accept|agree/i;

/**
 * 打字送第一条消息的 CLI 启动后，等它能收消息了再把排队的消息发进去：
 * 上报状态的（hc 看得到 idle）等到空闲；不上报的等几秒，再看一眼屏幕。
 * 屏幕上像是在等人确认时不发，会话显示成「等你处理」，用户在终端里处理完，下一次对账接着来。
 */
export function settle(sessionId) {
  const wait = Number(process.env.HB_SETTLE_MS ?? 8000);
  const began = now();
  let waiting = null;
  for (;;) {
    const s = load().sessions[sessionId];
    if (!s || !s.terminal || s.ended) return { ready: false };
    if (s.ready) break;
    let info = null;
    try { info = JSON.parse(hc(['get', s.terminal, '--json'], { timeout: 6000 }).stdout); } catch {}
    if (info?.state === 'finished') return { ready: false };
    const state = (typeof info?.status === 'string' ? info.status : info?.status?.state) ?? null;
    if (state === 'idle' || state === 'done') break;
    if (state === 'blocked') return { ready: false };
    if (!state && now() - (s.startedAt ?? began) >= wait) {
      const screen = hc(['read', s.terminal, '--lines', '40'], { timeout: 6000 }).stdout;
      if (CONFIRM.test(screen)) waiting = '终端里像是在等你确认：打开终端看一下';
      break;
    }
    if (now() - began > 60000) return { ready: false };
    pause(wait > 0 ? 700 : 5);
  }
  mutate((st) => {
    const s = st.sessions[sessionId];
    if (!s?.terminal) return;
    if (waiting) s.blocked = { msg: waiting, at: s.blocked?.at ?? now(), screen: true };
    else { s.ready = true; if (s.blocked?.screen) s.blocked = null; }
  });
  if (waiting) return { ready: false, waiting };
  // hc 自己也会拦：终端的输出还没稳定时不让打字。隔一会儿再试，最多半分钟。
  for (let tries = 0; ; tries++) {
    flush();
    const s = load().sessions[sessionId];
    if (!s?.terminal || !s.outbox.some((i) => !i.sentAt) || tries >= 12) break;
    pause(wait > 0 ? 2500 : 5);
  }
  return { ready: true };
}

function settleLater(sessionId) {
  if (process.env.HB_SYNC_FLUSH) { settle(sessionId); return; }
  try {
    spawn(process.execPath, [path.join(engineDir(), 'cli.mjs'), 'settle', sessionId], { detached: true, stdio: 'ignore' }).unref();
  } catch (error) {
    log('settleLater failed', String(error.message));
  }
}

/** 定期对账：终端还在不在、是不是在等批准、有没有任务停下来没汇报；然后把能做的做掉。 */
export function tick() {
  // 示例数据（scripts/make-demo.mjs --keep）里没有真实终端：不对账。
  if (fs.existsSync(path.join(dataDir(), 'frozen'))) return { jobs: 0, frozen: true };
  const terminals = hcList();
  if (terminals) {
    // 列表里只有活着的终端。会话的终端不在里面时再单独问一次：它是怎么退出的、活了多久。
    const listed = new Set(terminals.map((t) => t.address));
    for (const s of Object.values(load().sessions)) {
      if (!s.terminal || listed.has(s.terminal)) continue;
      try {
        const info = JSON.parse(hc(['get', s.terminal, '--json'], { timeout: 6000 }).stdout);
        if (info?.address) terminals.push({ address: info.address, state: info.state, status: info.status, exit_code: info.exit_code, created_ms: info.created_ms, finished_ms: info.finished_ms });
      } catch {}
    }
  }
  const unsettled = mutate((st) => {
    // 工作空间先建好：面板里能打开它，用户也可以提前在里面把 CLI 的信任确认做掉。
    if (st.config.home !== 'project') { try { ensureWorkspace(st); } catch (error) { log('workspace failed', String(error.message)); } }
    reconcile(st, terminals);
    for (const t of Object.values(st.tickets)) {
      if (!t.ended || now() - t.ended.at < KEEP_DONE_MS) continue;
      const s = st.sessions[t.session];
      if (s?.terminal && !s.busy) { (st.fx ??= []).push({ type: 'kill', terminal: s.terminal }); s.terminal = null; s.ready = false; }
    }
    // 启动了但第一条消息还没发进去的（等确认，或者负责等它的进程没了）：再看一次。
    return Object.values(st.sessions).filter((s) => s.terminal && !s.ended && s.hooks === false && !s.ready && now() - (s.startedAt ?? 0) > 15000).map((s) => s.id);
  });
  for (const id of unsettled) settle(id);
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
      s.briefed = false;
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
  const st = load();
  const hcBin = which('hc');
  if (!hcBin) problems.push('找不到 hc（herdr-core）：Herdr app 会自带，确认它在 ~/.local/bin。');
  const agents = listAgents(st).map((a) => {
    const def = agentOf(st, a.id);
    const program = agentProgram(def);
    return { id: a.id, name: a.name, path: needsShell(program) ? program : which(program), users: roster().filter((b) => botConfig(st, b.id).agent === a.id).map((b) => b.handle) };
  });
  for (const a of agents) if (!a.path && a.users.length) problems.push(`找不到 ${a.name} 的命令，但这些 bot 设成了用它：${a.users.map((h) => `@${h}`).join(' ')}。`);
  let core = null;
  if (hcBin) {
    const r = hc(['server', 'status', '--json'], { timeout: 8000 });
    try { core = JSON.parse(r.stdout).version ?? null; } catch {}
    if (!core) problems.push('herdr-core 没有响应。');
  }
  const home = st.config.home === 'project' ? 'project' : 'workspace';
  return { ok: problems.length === 0, problems, node: process.version, hc: hcBin, core, agents, default: botConfig(st, 'atlas').agent, home, workspace: workspaceDir(st), data: dataDir() };
}
