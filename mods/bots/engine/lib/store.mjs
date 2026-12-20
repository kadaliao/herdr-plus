/**
 * 状态存储：一个 state.json（所有会话、任务、需求）加每个 bot 一份聊天记录（追加写）。
 * 没有常驻进程：每条命令拿锁、读、改、原子写回。数据放在 mod 目录之外，免得触发 mod 重载。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ENGINE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Herdr app 的目录：引擎装在 <appHome>/mods/bots/engine 时由位置推出，否则看环境变量。 */
export function appHome() {
  if (process.env.HERDR_APP_HOME) return process.env.HERDR_APP_HOME;
  const candidate = path.resolve(ENGINE_DIR, '../../..');
  if (fs.existsSync(path.join(candidate, 'layouts')) && fs.existsSync(path.join(candidate, 'herdr.d.ts'))) return candidate;
  return path.join(os.homedir(), '.config', 'herdr-app');
}

export function dataDir() {
  return process.env.HB_HOME || path.join(appHome(), '.bots');
}

export const engineDir = () => ENGINE_DIR;
export const binDir = () => path.join(ENGINE_DIR, 'bin');

const statePath = () => path.join(dataDir(), 'state.json');
const lockPath = () => path.join(dataDir(), 'lock');
const chatPath = (bot) => path.join(dataDir(), 'chat', `${bot}.jsonl`);

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function lock() {
  fs.mkdirSync(dataDir(), { recursive: true });
  const started = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lockPath());
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        if (Date.now() - fs.statSync(lockPath()).mtimeMs > 15000) fs.rmSync(lockPath(), { recursive: true, force: true });
      } catch {}
      if (Date.now() - started > 20000) throw new Error('状态文件被占用太久，稍后再试');
      sleep(15 + Math.floor(Math.random() * 25));
    }
  }
}

function unlock() {
  try { fs.rmdirSync(lockPath()); } catch {}
}

export function emptyState() {
  return {
    v: 1,
    seq: { m: 0, t: 0, s: 0, n: 0, a: 0, k: 0, p: 0 },
    config: { maxWorking: 4, agent: 'claude', model: '', permission: 'default', bots: {} },
    homes: {},
    sessions: {},
    tickets: {},
    needs: {},
    projects: {},
    asks: {},
    notes: [],
    seen: {},
  };
}

export function load() {
  let text;
  try {
    text = fs.readFileSync(statePath(), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return emptyState();
    throw error;
  }
  try {
    const st = JSON.parse(text);
    const base = emptyState();
    return { ...base, ...st, seq: { ...base.seq, ...st.seq }, config: { ...base.config, ...st.config } };
  } catch {
    // 读不懂的文件挪到一边，不覆盖。
    fs.renameSync(statePath(), `${statePath()}.corrupt-${Date.now()}`);
    return emptyState();
  }
}

function save(st) {
  const tmp = `${statePath()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(st));
  fs.renameSync(tmp, statePath());
}

/** 拿锁改状态。fn 返回的值原样返回。 */
export function mutate(fn) {
  lock();
  try {
    const st = load();
    const out = fn(st);
    save(st);
    return out;
  } finally {
    unlock();
  }
}

/** 追加一条聊天消息（在 mutate 里调用）。 */
export function appendChat(bot, message) {
  fs.mkdirSync(path.dirname(chatPath(bot)), { recursive: true });
  fs.appendFileSync(chatPath(bot), `${JSON.stringify(message)}\n`);
}

/** 读一个 bot 的聊天记录，补丁行并回原消息。 */
export function readChat(bot, { tail = 0 } = {}) {
  let text;
  try {
    text = fs.readFileSync(chatPath(bot), 'utf8');
  } catch {
    return [];
  }
  const byId = new Map();
  const list = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.patch) {
      const target = byId.get(m.patch);
      if (target) Object.assign(target, m.set);
      continue;
    }
    byId.set(m.id, m);
    list.push(m);
  }
  return tail > 0 ? list.slice(-tail) : list;
}

export function runDir(sessionId) {
  const dir = path.join(dataDir(), 'run', sessionId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const activityPath = (sessionId) => path.join(dataDir(), 'act', `${sessionId}.json`);

/** 会话正在做什么（工具调用），不进 state.json，免得每次工具调用都抢锁。 */
export function writeActivity(sessionId, activity) {
  const file = activityPath(sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(activity));
  fs.renameSync(tmp, file);
}

export function readActivity(sessionId) {
  try { return JSON.parse(fs.readFileSync(activityPath(sessionId), 'utf8')); } catch { return null; }
}

export function log(...parts) {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.appendFileSync(path.join(dataDir(), 'engine.log'), `${new Date().toISOString()} ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`);
  } catch {}
}
