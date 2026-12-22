// 假的 "herdr" 模块：exec 真的运行命令（引擎是真的），其余记录调用或返回测试设好的值。
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export const world = globalThis.__herdr ??= {
  appHome: '', home: '', spaces: [], terminals: [], layout: { id: 'root', children: [] }, props: {},
  running: 0, runs: [], notices: [], overlays: [], closed: [], shared: {}, commands: [], waiters: [], known: [], picked: null,
};

export function exec(cmd, args = [], options = {}) {
  world.running += 1;
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: options.cwd, env: process.env });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  }).finally(() => { world.running -= 1; });
}
export const appHome = () => world.appHome;
export const home = () => world.home;
export const checking = () => false;
export const spaces = () => world.spaces;
export const terminals = () => world.terminals;
export const layout = () => world.layout;
export const props = () => world.props;
export const window = () => ({ visible: true, active: true });
export const theme = () => new Proxy({}, { get: (_t, name) => (typeof name === 'string' ? '#808080' : undefined) });
export const run = (name, args) => { world.runs.push({ name, args }); return Promise.resolve(null); };
export const notify = (n) => { world.notices.push(n); return 'n1'; };
export const settings = () => ({ font_family: 'Mono', font_size: 13 });
export const openOverlay = (spec) => { world.overlays.push(spec); return `o${world.overlays.length}`; };
export const closeOverlay = (id) => { world.closed.push(id); return null; };
export const setBadge = () => null;
export const shared = (key) => world.shared[key];
export const setShared = (key, value) => { world.shared[key] = value; return null; };
export const knownAgents = async () => world.known;
export const pickFolder = async () => world.picked;
export const readTextFile = async (path) => { try { return fs.readFileSync(path, 'utf8'); } catch { return null; } };
/** 测试里不等文件变化：界面每次操作后自己会刷新。 */
export const watchFolder = () => new Promise(() => {});
export const nextCommand = () => new Promise((resolve) => {
  if (world.commands.length) resolve(world.commands.shift());
  else world.waiters.push(resolve);
});
