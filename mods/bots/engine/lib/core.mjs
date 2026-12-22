/**
 * 领域逻辑：聊天、话题、任务（ticket）、需求（看板卡片）、提问、记忆。
 * 这里的函数只改状态（和追加聊天记录），不碰终端；要发给终端的消息进会话的 outbox，
 * 由 runtime.mjs 的 flush() 真正启动终端、发送。
 */
import os from 'node:os';
import path from 'node:path';
import { appendChat } from './store.mjs';
import { roster, findBot, teamOf, leadOf, namesBot } from './teams.mjs';
import { header, headerIds, clip, isNoReply } from './prompt.mjs';
import { agentOf, registerAgent, BUILTIN } from './agents.mjs';

/** 给调用者（bot 或用户）看的错误：原样打印，不带堆栈。 */
export class UserError extends Error {}

const now = () => Date.now();
const botById = (id) => roster().find((b) => b.id === id) ?? null;
const STALL_MS = 10 * 60 * 1000;
/** 不上报状态的 CLI：这么久没有任何动静（没交答复、没用过 hb），就当这一轮已经停了。 */
const QUIET_MS = 15 * 60 * 1000;

// ---------- 基础 ----------

function addMessage(st, botId, msg) {
  const m = { id: `m${++st.seq.m}`, at: now(), ...msg };
  appendChat(botId, m);
  return m;
}

function patchMessage(botId, id, set) {
  appendChat(botId, { patch: id, set });
}

function newSession(st, fields) {
  const id = `s${++st.seq.s}`;
  st.sessions[id] = { id, createdAt: now(), terminal: null, ready: false, busy: false, turns: 0, outbox: [], notes: [], presented: [], ...fields };
  return st.sessions[id];
}

function enqueue(st, s, item) {
  s.outbox.push({ at: now(), sentAt: null, deliveredAt: null, ...item });
  const done = s.outbox.filter((i) => i.deliveredAt);
  if (done.length > 20) s.outbox = s.outbox.filter((i) => !i.deliveredAt || done.indexOf(i) >= done.length - 20);
}

/** 一个会话往上追到的那个聊天会话（home）。 */
export function rootHome(st, s) {
  let cur = s;
  for (let i = 0; cur && i < 12; i++) {
    if (cur.kind === 'home') return cur;
    cur = st.sessions[cur.parentSession];
  }
  return null;
}

const rootOfTicket = (st, t) => rootHome(st, st.sessions[t.session]);

/** 被 CLI 的确认拦住的聊天会话。 */
export const blockedHomes = (st) => Object.values(st.sessions).filter((s) => s.kind === 'home' && s.blocked && !s.ended);
export const pendingAsks = (st) => Object.values(st.asks).filter((a) => !a.answeredAt && !a.dropped);
export const childrenOf = (st, t) => Object.values(st.tickets).filter((c) => c.parent === t.id);

function descendants(st, t) {
  const out = [];
  const walk = (x) => { for (const c of childrenOf(st, x)) { out.push(c); walk(c); } };
  walk(t);
  return out;
}

// ---------- 项目（= Herdr 空间的目录） ----------

function projectKey(name, taken) {
  const words = String(name).split(/[^A-Za-z0-9]+/).filter(Boolean);
  let key = (words.length >= 2 ? words.map((w) => w[0]).join('') : (words[0] ?? '').slice(0, 3)).toUpperCase().replace(/^[^A-Z]+/, '').slice(0, 5);
  if (key.length < 2) key = `${key}PJ`.slice(0, 2);
  let out = key;
  for (let n = 2; taken.has(out); n++) out = `${key}${n}`;
  return out;
}

export function ensureProject(st, dir, name) {
  const clean = path.resolve(String(dir || os.homedir())).replace(/\/+$/, '') || '/';
  const found = Object.values(st.projects).find((p) => p.dir === clean);
  if (found) {
    if (name && found.name !== name && !found.named) found.name = name;
    return found;
  }
  const id = `p${++st.seq.p}`;
  const label = name || path.basename(clean) || 'home';
  st.projects[id] = { id, key: projectKey(label, new Set(Object.values(st.projects).map((p) => p.key))), name: label, dir: clean, last: 0 };
  return st.projects[id];
}

// ---------- 需求（看板卡片） ----------

export const needRef = (st, n) => `${st.projects[n.project]?.key ?? 'N'}-${n.number}`;

function createNeed(st, { title, auto, bot, project, ask, todo, description }) {
  const id = `n${++st.seq.n}`;
  project.last += 1;
  st.needs[id] = {
    id, number: project.last, project: project.id, title: clip(title, 80) || '未命名', auto: Boolean(auto), bot,
    asks: ask ? [{ at: now(), text: ask }] : [], tickets: [], todo: Boolean(todo), description: description ?? '',
    createdAt: now(), updatedAt: now(), closed: null, archivedAt: null,
  };
  return st.needs[id];
}

export function findNeed(st, ref) {
  const key = String(ref ?? '').trim();
  if (!key) return null;
  if (st.needs[key]) return st.needs[key];
  return Object.values(st.needs).find((n) => needRef(st, n).toLowerCase() === key.toLowerCase()) ?? null;
}

/** 任务阶段：done | stopped | failed | question | approval | stalled | queued | working。 */
export function ticketStage(st, t) {
  if (t.ended) return t.ended.outcome;
  if (pendingAsks(st).some((a) => a.ticket === t.id)) return 'question';
  const s = st.sessions[t.session];
  if (s?.blocked) return 'approval';
  if (t.stalledAt) return 'stalled';
  if (!t.startedAt) return 'queued';
  return 'working';
}

/** 需求状态：todo | working | waiting | done | failed | stopped。 */
export function needStatus(st, n) {
  if (n.closed) return n.closed.outcome === 'done' ? 'done' : 'stopped';
  const top = n.tickets.map((id) => st.tickets[id]).filter(Boolean);
  if (!top.length) return n.todo ? 'todo' : 'working';
  const all = top.flatMap((t) => [t, ...descendants(st, t)]);
  if (all.some((t) => ['question', 'approval', 'stalled'].includes(ticketStage(st, t)))) return 'waiting';
  const stages = top.map((t) => ticketStage(st, t));
  if (stages.some((x) => x === 'working' || x === 'queued')) return 'working';
  if (stages.some((x) => x === 'done')) return 'done';
  if (stages.some((x) => x === 'failed')) return 'failed';
  return 'stopped';
}

const STATUS_ZH = { todo: '待办', working: '进行中', waiting: '等你处理', done: '已完成', failed: '没做成', stopped: '已取消' };
const STAGE_ZH = { queued: '排队中', working: '进行中', question: '等你回答', approval: '等你批准', stalled: '卡住了', done: '已完成', stopped: '已停止', failed: '失败' };
export const statusText = (s) => STATUS_ZH[s] ?? s;
export const stageText = (s) => STAGE_ZH[s] ?? s;

/** 调度员每条用户消息后面附带的背景：进行中的需求和它们的任务。 */
function contextBlock(st) {
  const open = Object.values(st.needs)
    .filter((n) => !n.archivedAt && ['working', 'waiting', 'todo'].includes(needStatus(st, n)))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8);
  if (!open.length) return '';
  const lines = open.map((n) => {
    const tasks = n.tickets.map((id) => st.tickets[id]).filter((t) => t && !t.ended).map((t) => `${t.id} @${t.bot}（${stageText(ticketStage(st, t))}）`);
    return `- ${needRef(st, n)}「${n.title}」${statusText(needStatus(st, n))}${tasks.length ? ` · 任务 ${tasks.join('，')}` : ''}`;
  });
  return `\n\n[hb context] 进行中的需求：\n${lines.join('\n')}`;
}

// ---------- 提醒 ----------

/**
 * 该提醒用户的新事情：有 bot 在问、任务等批准或卡住、需求完成。
 * 面板、标签页和标签栏按钮是几份独立的界面，记在状态里才能保证每件事只提醒一次。
 * mark 为 false 时只看不记（没有新东西就不用写状态文件）。
 */
export function notices(st, { mark = false } = {}) {
  const told = st.told ?? { asks: {}, tickets: {}, needs: {} };
  const next = { asks: {}, tickets: {}, needs: {} };
  const list = [];
  const asks = pendingAsks(st);
  for (const a of asks) {
    next.asks[a.id] = told.asks[a.id] ?? now();
    if (!told.asks[a.id]) list.push({ kind: 'ask', level: 'warning', title: `${botById(a.bot)?.name ?? a.bot} 在问你`, body: clip(a.text, 140) });
  }
  let stuck = 0;
  for (const t of Object.values(st.tickets)) {
    const stage = ticketStage(st, t);
    if (stage !== 'approval' && stage !== 'stalled') continue;
    stuck += 1;
    next.tickets[t.id] = stage;
    if (told.tickets[t.id] === stage) continue;
    const name = botById(t.bot)?.name ?? t.bot;
    list.push({ kind: stage, level: 'warning', title: stage === 'approval' ? `${name} 在等你批准` : `${name} 的任务卡住了`, body: stage === 'approval' ? `${clip(t.title, 80)}：${st.sessions[t.session]?.blocked?.msg ?? ''}，打开它的终端处理` : clip(t.title, 140) });
  }
  // 聊天会话也会被 CLI 的确认拦住（比如第一次进一个目录时问是否信任它）。
  for (const s of blockedHomes(st)) {
    stuck += 1;
    next.tickets[s.id] = 'approval';
    if (told.tickets[s.id] === 'approval') continue;
    list.push({ kind: 'approval', level: 'warning', title: `${botById(s.bot)?.name ?? s.bot} 在等你批准`, body: `${s.blocked.msg}，打开它的终端处理` });
  }
  for (const n of Object.values(st.needs)) {
    if (needStatus(st, n) !== 'done') continue;
    next.needs[n.id] = told.needs[n.id] ?? now();
    if (told.needs[n.id] || n.closed || n.archivedAt) continue;
    // 很久以前完成的（比如第一次打开面板）不再提醒。
    const at = Math.max(0, ...n.tickets.map((id) => st.tickets[id]?.ended?.at ?? 0));
    if (now() - at < 15 * 60 * 1000) list.push({ kind: 'done', level: 'success', title: `${needRef(st, n)} 完成了`, body: clip(n.title, 140) });
  }
  const flat = (x) => JSON.stringify(['asks', 'tickets', 'needs'].map((k) => Object.entries(x[k] ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))));
  const changed = flat(next) !== flat(told);
  if (mark) st.told = next;
  return { list, changed, waiting: asks.length + stuck };
}

// ---------- 聊天 ----------

function homeSession(st, bot, project, { fresh } = {}) {
  const key = bot.role === 'primary' ? '*' : project.id;
  st.homes[bot.id] ??= {};
  let s = st.sessions[st.homes[bot.id][key]];
  if (s && (fresh || s.ended)) {
    if (!s.ended) endSession(st, s, 'user');
    s = null;
  }
  if (!s) {
    s = newSession(st, { kind: 'home', bot: bot.id, project: project.id, cwd: project.dir });
    st.homes[bot.id][key] = s.id;
    addMessage(st, bot.id, { kind: 'topic', session: s.id, project: project.id });
  }
  return s;
}

function endSession(st, s, by) {
  s.ended = { at: now(), by };
  s.busy = false;
  if (s.terminal) (st.fx ??= []).push({ type: 'kill', terminal: s.terminal });
  for (const a of pendingAsks(st)) if (a.session === s.id) a.dropped = now();
}

/** 用户在面板里给一个 bot 发消息。 */
export function userSend(st, { bot: ref, text, dir, space, fresh }) {
  const bot = findBot(ref);
  if (!bot) throw new UserError(`没有叫 ${ref} 的 bot`);
  const body = String(text ?? '').trim();
  if (!body) throw new UserError('消息是空的');
  const project = ensureProject(st, dir, space);
  const s = homeSession(st, bot, project, { fresh });
  const m = addMessage(st, bot.id, { kind: 'user', text: body, session: s.id, project: project.id, pending: true });
  s.ctx = { msg: m.id, text: body, project: project.id, need: null, at: now() };
  const head = header(m.id, { from: 'user', project: project.key, dir: bot.role === 'primary' ? project.dir : undefined });
  enqueue(st, s, { id: m.id, chat: bot.id, text: `${head}\n${body}${bot.role === 'primary' ? contextBlock(st) : ''}` });
  st.seen[bot.id] = m.id;
  return { message: m.id, session: s.id, project: project.key };
}

/** 新话题：结束这个 bot 当前（这个项目）的聊天会话，下一条消息开新的。 */
export function newTopic(st, { bot: ref, dir }) {
  const bot = findBot(ref);
  if (!bot) throw new UserError(`没有叫 ${ref} 的 bot`);
  const project = ensureProject(st, dir);
  const key = bot.role === 'primary' ? '*' : project.id;
  const s = st.sessions[st.homes[bot.id]?.[key]];
  if (s && !s.ended) endSession(st, s, 'user');
  if (st.homes[bot.id]) delete st.homes[bot.id][key];
  return { ok: true };
}

export function markSeen(st, { bot: ref, message }) {
  const bot = findBot(ref);
  if (bot && message) st.seen[bot.id] = message;
}

// ---------- 派工 ----------

export function assign(st, { from, to, title, text, need: needArg, relay }) {
  const s = st.sessions[from];
  if (!s) throw new UserError('这个命令要在 bot 的会话里运行（没有 HB_SESSION）。');
  const caller = botById(s.bot);
  const target = findBot(to);
  if (!target) throw new UserError(`没有叫 ${to} 的 bot。团队：${roster().map((b) => `@${b.handle}`).join(' ')}`);
  if (target.id === caller.id) throw new UserError('不能把任务派给自己：这部分你自己做。');
  if (target.role === 'primary') throw new UserError('@atlas 是调度员，不接任务。要让用户知道的事，写进你的答复或汇报。');
  const body = String(text ?? '').trim();
  if (!body && !title) throw new UserError('任务内容是空的：用 heredoc 或参数写清楚要做什么。');
  const lead = leadOf(target.team);
  if (caller.role === 'primary' && lead && lead.id !== target.id && !namesBot(s.ctx?.text, target)) {
    throw new UserError(`${teamOf(target.team).name}由 @${lead.handle} 负责：把活交给 @${lead.handle}，它会找 @${target.handle}。只有用户点名 @${target.handle} 时才能直接派给它。`);
  }
  const recent = Object.values(st.tickets).filter((t) => t.requester.session === s.id && now() - t.createdAt < 600000).length;
  if (recent >= 12) throw new UserError('10 分钟内派出的任务太多了：先等已有任务的汇报。');

  const parent = s.ticket ? st.tickets[s.ticket] : null;
  const project = st.projects[parent?.project ?? s.ctx?.project ?? s.project];
  let need = null;
  if (parent) {
    need = st.needs[parent.need] ?? null;
  } else {
    const named = needArg ? findNeed(st, needArg) : null;
    need = named ?? (s.ctx?.need ? st.needs[s.ctx.need] : null);
    if (!need) need = createNeed(st, { title: needArg || s.ctx?.text || title || body, auto: !needArg, bot: caller.id, project, ask: s.ctx?.text });
    else if (named && s.ctx?.text && !need.asks.some((a) => a.text === s.ctx.text)) need.asks.push({ at: now(), text: s.ctx.text });
    if (need.asks.length > 20) need.asks = [need.asks[0], ...need.asks.slice(-19)];
    if (s.ctx) s.ctx.need = need.id;
    need.closed = null;
    need.todo = false;
    need.archivedAt = null;
    need.updatedAt = now();
  }

  const id = `t${++st.seq.t}`;
  const ts = newSession(st, { kind: 'ticket', bot: target.id, ticket: id, project: project.id, cwd: project.dir, parentSession: s.id });
  const sameTeamLead = caller.lead && target.team === caller.team;
  const t = (st.tickets[id] = {
    id, title: clip(title || body, 120), text: body, bot: target.id, session: ts.id,
    requester: { session: s.id, bot: caller.id, ticket: s.ticket ?? null },
    parent: s.ticket ?? null, need: need?.id ?? null, project: project.id,
    relay: Boolean(relay) || Boolean(parent) || Boolean(sameTeamLead),
    reports: [], createdAt: now(), startedAt: null, lastEventAt: now(), ended: null,
  });
  if (need && !parent) need.tickets.push(id);
  const mid = `m${++st.seq.m}`;
  const said = !parent && s.ctx?.text ? `\n\n用户的原话：\n${s.ctx.text}` : '';
  // 任务里的 bot 看不到用户的聊天：告诉它用户说什么语言，免得它用英文向说中文的用户汇报、提问。
  const words = [s.ctx?.text, ...(need?.asks ?? []).map((a) => a.text)].filter(Boolean).join(' ');
  const tongue = !words ? '' : /[\u3400-\u9fff]/.test(words)
    ? '\n\n（用户用中文交流：给用户看的汇报和提问都用中文写。）'
    : '\n\n(The user writes in English: write anything the user will read in English.)';
  enqueue(st, ts, { id: mid, text: `${header(mid, { from: `@${caller.handle}`, ticket: id, need: need ? needRef(st, need) : undefined })}\n任务：${t.title}${body ? `\n\n${body}` : ''}${said}${tongue}` });
  const root = rootHome(st, s);
  if (root) addMessage(st, root.bot, { kind: 'delegate', from: caller.id, to: target.id, ticket: id, title: t.title, session: root.id });
  return { ticket: id, need: need ? needRef(st, need) : null, bot: target.handle, relay: t.relay };
}

/** 给一个任务补充内容：发起方（bot）或用户。 */
export function say(st, { from, ticket: id, text, byUser }) {
  const t = st.tickets[id];
  if (!t) throw new UserError(`没有任务 ${id}`);
  const body = String(text ?? '').trim();
  if (!body) throw new UserError('内容是空的');
  const ts = st.sessions[t.session];
  let fromField = 'user';
  let caller = null;
  if (!byUser) {
    const s = st.sessions[from];
    if (!s) throw new UserError('这个命令要在 bot 的会话里运行。');
    if (t.requester.session !== s.id) throw new UserError('只能补充你自己派出去的任务。');
    caller = botById(s.bot);
    fromField = `@${caller.handle}`;
    if (t.ended?.outcome === 'stopped' && t.ended.by === 'user') throw new UserError('用户已经停掉了这个任务。');
    t.lastRequesterAt = now();
  } else {
    t.lastHumanAt = now();
  }
  t.ended = null;
  t.stalledAt = null;
  t.lastEventAt = now();
  const need = st.needs[t.need];
  if (need) { need.closed = null; need.updatedAt = now(); }
  const root = rootOfTicket(st, t);
  const chatBot = root?.bot ?? t.requester.bot;
  const m = addMessage(st, chatBot, byUser
    ? { kind: 'user', text: body, to: t.bot, ticket: id, pending: true, session: root?.id }
    : { kind: 'followup', from: caller.id, to: t.bot, ticket: id, text: body, session: root?.id });
  enqueue(st, ts, { id: m.id, chat: byUser ? chatBot : undefined, text: `${header(m.id, { from: fromField, ticket: id })}\n${body}` });
  return { ticket: id, message: m.id };
}

// ---------- 提问 ----------

export function ask(st, { session, text, options }) {
  const s = st.sessions[session];
  if (!s) throw new UserError('这个命令要在 bot 的会话里运行。');
  const body = String(text ?? '').trim();
  if (!body) throw new UserError('问题是空的');
  const bot = botById(s.bot);
  if (bot.role === 'primary') throw new UserError('调度员不发问题卡片：在答复里用一句话问用户，然后结束这一轮。');
  const root = rootHome(st, s) ?? s;
  const id = `a${++st.seq.a}`;
  st.asks[id] = { id, session: s.id, bot: s.bot, ticket: s.ticket ?? null, root: root.bot, text: body, options: (options ?? []).slice(0, 6), at: now(), answeredAt: null, answer: null };
  addMessage(st, root.bot, { kind: 'ask', from: s.bot, ask: id, ticket: s.ticket ?? null, text: body, options: st.asks[id].options, session: root.id });
  const t = st.tickets[s.ticket];
  if (t) { t.lastEventAt = now(); t.stalledAt = null; const need = st.needs[t.need]; if (need) need.updatedAt = now(); }
  return { ask: id };
}

export function answer(st, { ask: id, text }) {
  const a = st.asks[id];
  if (!a) throw new UserError(`没有问题 ${id}`);
  if (a.answeredAt) throw new UserError('这个问题已经回答过了');
  const body = String(text ?? '').trim();
  if (!body) throw new UserError('回答是空的');
  const s = st.sessions[a.session];
  a.answeredAt = now();
  a.answer = body;
  const m = addMessage(st, a.root, { kind: 'user', text: body, re: id, to: a.bot, ticket: a.ticket, pending: true });
  if (s && !s.ended) enqueue(st, s, { id: m.id, chat: a.root, text: `${header(m.id, { from: 'user', re: id })}\n${body}` });
  const t = st.tickets[a.ticket];
  if (t) { t.lastHumanAt = now(); t.lastEventAt = now(); const need = st.needs[t.need]; if (need) need.updatedAt = now(); }
  return { ok: true };
}

// ---------- 文件交付 ----------

export function present(st, { session, files, note }) {
  const s = st.sessions[session];
  if (!s) throw new UserError('这个命令要在 bot 的会话里运行。');
  for (const file of files) {
    if (s.presented.some((f) => f.path === file)) continue;
    s.presented.push({ path: file, name: path.basename(file), note: note ?? '' });
  }
  if (s.presented.length > 10) s.presented = s.presented.slice(-10);
  return { files: s.presented.length };
}

// ---------- 钩子：会话里发生的事 ----------

export function onSessionStart(st, { session, claudeId, transcript }) {
  const s = st.sessions[session];
  if (!s) return;
  s.ready = true;
  s.crashedAt = null;
  if (claudeId) s.claudeId = claudeId;
  if (transcript) s.transcript = transcript;
}

export function onPrompt(st, { session, prompt }) {
  const s = st.sessions[session];
  if (!s) return;
  // 这一轮从现在开始。忙的时候又送到一条、或者只是提醒它把话交回来，都还是原来那一轮。
  if (!s.runAt || (!s.busy && !s.nudged)) s.runAt = now();
  s.busy = true;
  s.ready = true;
  s.turns += 1;
  s.lastPromptAt = now();
  s.blocked = null;
  const ids = headerIds(prompt);
  for (const item of s.outbox) {
    if (!ids.includes(item.id) || item.deliveredAt) continue;
    item.deliveredAt = now();
    item.sentAt ??= now();
    if (item.chat) patchMessage(item.chat, item.id, { pending: false });
  }
  const t = s.kind === 'ticket' ? st.tickets[s.ticket] : null;
  if (t) { t.lastEventAt = now(); t.startedAt ??= now(); }
  if (ids.length) return;
  const typed = String(prompt ?? '').trim();
  if (!typed || typed.startsWith('/')) return;
  // 用户直接在终端里打的字：聊天会话记进聊天记录，任务会话算作用户的补充。
  if (s.kind === 'home') {
    const m = addMessage(st, s.bot, { kind: 'user', text: typed, via: 'terminal', session: s.id, project: s.project });
    s.ctx = { msg: m.id, text: typed, project: s.project, need: null, at: now() };
  } else if (t) {
    t.lastHumanAt = now();
    t.stalledAt = null;
    if (t.ended) t.ended = null;
  }
}

function routeReport(st, t, report) {
  const rs = st.sessions[t.requester.session];
  const worker = botById(t.bot);
  const root = rootOfTicket(st, t);
  const need = st.needs[t.need];
  if (need) need.updatedAt = now();
  const parent = st.tickets[t.parent];
  const reachable = rs && !rs.ended && !(parent?.ended && parent.ended.outcome === 'stopped');
  if (t.relay && reachable) {
    const mid = `m${++st.seq.m}`;
    const files = report.files?.length ? `\n\n交付的文件：\n${report.files.map((f) => `- ${f.path}${f.note ? `（${f.note}）` : ''}`).join('\n')}` : '';
    enqueue(st, rs, { id: mid, text: `${header(mid, { from: `@${worker.handle}`, ticket: t.id, status: report.status, title: clip(t.title, 60) })}\n${report.text}${files}` });
    if (parent?.ended?.outcome === 'done') parent.ended = null;
    if (root) addMessage(st, root.bot, { kind: 'report', quiet: true, from: t.bot, to: t.requester.bot, ticket: t.id, status: report.status, text: report.text, files: report.files, session: root.id });
    return;
  }
  const chatBot = root?.bot ?? t.requester.bot;
  addMessage(st, chatBot, { kind: 'report', from: t.bot, ticket: t.id, need: t.need, status: report.status, text: report.text, files: report.files, session: root?.id, ...(report.run ? { run: report.run } : {}) });
  if (rs && !rs.ended) rs.notes.push(`@${worker.handle} 已把任务 ${t.id}「${clip(t.title, 40)}」的结果直接答复给用户：${clip(report.text, 300)}`);
}

/** 这一轮已经用 hb reply 交过话了。 */
export const alreadyReplied = (s) => (s.repliedAt ?? 0) > 0 && s.repliedAt >= (s.lastPromptAt ?? 0);

/**
 * 一轮结束：聊天会话的最后一段话是答复，任务会话的最后一段话是汇报。
 * auto：CLI 自己报告的（钩子、notify）。这一轮 bot 已经用 hb reply 交过话时，不再重复一遍。
 * run：这一轮过程的摘要（见 trace.mjs），跟着消息走，面板凭它展开看每一步。
 */
export function onStop(st, { session, text, auto = false, run = null }) {
  const s = st.sessions[session];
  if (!s) return;
  const replied = auto && alreadyReplied(s);
  s.crashedAt = null;
  s.busy = false;
  s.lastStopAt = now();
  s.blocked = null;
  if (replied) return;
  const files = s.presented.splice(0);
  const body = String(text ?? '').trim();
  const quiet = !body || isNoReply(body);
  if (s.kind === 'home') {
    if (!quiet || files.length) addMessage(st, s.bot, { kind: 'reply', from: s.bot, text: quiet ? '' : body, files, session: s.id, ...(run ? { run } : {}) });
    return;
  }
  const t = st.tickets[s.ticket];
  if (!t) return;
  t.lastEventAt = now();
  t.stalledAt = null;
  t.startedAt ??= now();
  if (quiet && !files.length) return;
  if (t.ended && t.ended.outcome !== 'done') {
    t.reports.push({ at: now(), status: 'progress', text: quiet ? '' : body, files, ...(run ? { run } : {}) });
    return;
  }
  const asking = pendingAsks(st).some((a) => a.session === s.id);
  const open = childrenOf(st, t).some((c) => !c.ended);
  const status = asking ? 'question' : open ? 'progress' : 'done';
  const report = { at: now(), status, text: quiet ? '' : body, files, ...(run ? { run } : {}) };
  t.reports.push(report);
  if (t.reports.length > 60) t.reports = t.reports.slice(-60);
  if (status !== 'done') return;
  t.ended = { at: now(), by: 'worker', outcome: 'done' };
  routeReport(st, t, report);
}

/** bot 用 `hb reply` 交上来的话：任何 CLI 都可以用，不会自动交话的 CLI 必须用。 */
export function onReply(st, { session, text, run = null }) {
  const s = st.sessions[session];
  if (!s) throw new UserError('这个命令要在 bot 的会话里运行（没有 HB_SESSION）。');
  const body = String(text ?? '').trim();
  if (!body) throw new UserError(`答复是空的：正文走 heredoc（hb reply <<'EOF' … EOF）；没什么可说时用 hb reply NO_REPLY。`);
  s.ready = true;
  s.nudged = false;
  s.lastSeenAt = now();
  onStop(st, { session, text: body, run });
  s.repliedAt = now();
  return { ok: true, kind: s.kind };
}

/** bot 在自己的会话里用了 hb：说明它还活着、在干活。 */
export function touch(st, session) {
  const s = st.sessions[session];
  if (s) s.lastSeenAt = now();
}

export function onSessionEnd(st, { session }) {
  const s = st.sessions[session];
  if (!s) return;
  s.busy = false;
  s.ready = false;
}

// ---------- 用户对任务和卡片的操作 ----------

function stopTicket(st, t, by) {
  if (t.ended) return;
  t.ended = { at: now(), by, outcome: 'stopped' };
  const s = st.sessions[t.session];
  if (s?.terminal && s.busy) (st.fx ??= []).push({ type: 'interrupt', terminal: s.terminal });
  for (const a of pendingAsks(st)) if (a.ticket === t.id) a.dropped = now();
  for (const c of childrenOf(st, t)) stopTicket(st, c, by);
}

export function ticketAction(st, { ticket: id, action, from }) {
  const t = st.tickets[id];
  if (!t) throw new UserError(`没有任务 ${id}`);
  const byUser = !from;
  if (!byUser && t.requester.session !== from) throw new UserError('只能操作你自己派出去的任务。');
  const need = st.needs[t.need];
  if (need) need.updatedAt = now();
  if (action === 'stop') {
    stopTicket(st, t, byUser ? 'user' : 'requester');
    const rs = st.sessions[t.requester.session];
    if (byUser && rs && !rs.ended) rs.notes.push(`用户停掉了任务 ${t.id}「${clip(t.title, 40)}」。`);
    return { ok: true };
  }
  if (action === 'done') {
    if (!t.ended) t.ended = { at: now(), by: byUser ? 'user' : 'requester', outcome: 'done' };
    for (const a of pendingAsks(st)) if (a.ticket === t.id) a.dropped = now();
    return { ok: true };
  }
  if (action === 'retry') {
    return say(st, { ticket: id, text: '请检查你已经做到哪一步（不要重复已完成的部分），然后继续完成这个任务并汇报。', byUser: true });
  }
  throw new UserError(`不认识的操作 ${action}`);
}

export function needAction(st, { need: ref, action, title, description, dir, space, bot: botRef, text }) {
  if (action === 'new') {
    const project = ensureProject(st, dir, space);
    const n = createNeed(st, { title, bot: 'atlas', project, todo: true, description });
    return { need: n.id, ref: needRef(st, n) };
  }
  const n = findNeed(st, ref);
  if (!n) throw new UserError(`没有卡片 ${ref}`);
  n.updatedAt = now();
  if (action === 'rename') { n.title = clip(title, 80) || n.title; if (description !== undefined) n.description = description; return { ok: true }; }
  if (action === 'done') {
    n.closed = { at: now(), by: 'user', outcome: 'done' };
    for (const id of n.tickets) { const t = st.tickets[id]; if (t && !t.ended) { t.ended = { at: now(), by: 'user', outcome: 'done' }; for (const c of childrenOf(st, t)) stopTicket(st, c, 'user'); } }
    return { ok: true };
  }
  if (action === 'drop') {
    n.closed = { at: now(), by: 'user', outcome: 'stopped' };
    for (const id of n.tickets) { const t = st.tickets[id]; if (t) stopTicket(st, t, 'user'); }
    return { ok: true };
  }
  if (action === 'archive') { n.archivedAt = now(); return { ok: true }; }
  if (action === 'restore') { n.archivedAt = null; return { ok: true }; }
  if (action === 'say') {
    // 补充一张卡片：只有一个任务在做就直接发给它，否则交给发起它的 bot（通常是调度员）。
    const body = String(text ?? '').trim();
    if (!body) throw new UserError('内容是空的');
    const open = n.tickets.map((id) => st.tickets[id]).filter((t) => t && !t.ended);
    if (open.length === 1) return say(st, { ticket: open[0].id, text: body, byUser: true });
    const bot = findBot(n.bot) ?? findBot('atlas');
    const project = st.projects[n.project];
    const s = homeSession(st, bot, project, {});
    const shown = `[卡片 ${needRef(st, n)}] ${body}`;
    const m = addMessage(st, bot.id, { kind: 'user', text: shown, session: s.id, project: project.id, pending: true, need: n.id });
    s.ctx = { msg: m.id, text: shown, project: project.id, need: n.id, at: now() };
    n.asks.push({ at: now(), text: body });
    if (n.asks.length > 20) n.asks = [n.asks[0], ...n.asks.slice(-19)];
    n.closed = null;
    n.todo = false;
    enqueue(st, s, { id: m.id, chat: bot.id, text: `${header(m.id, { from: 'user', project: project.key, dir: project.dir, need: needRef(st, n) })}\n${shown}\n\n这是用户对卡片 ${needRef(st, n)}「${n.title}」的补充：为它派活时传 --need ${needRef(st, n)}。${bot.role === 'primary' ? contextBlock(st) : ''}` });
    return { ok: true, session: s.id };
  }
  if (action === 'start') {
    // 把卡片交给调度员（或指定的 bot）：它的任务算在这张卡片上。
    const bot = findBot(botRef || 'atlas');
    const project = st.projects[n.project];
    const s = homeSession(st, bot, project, {});
    const text = `[卡片 ${needRef(st, n)}] ${n.title}${n.description ? `\n\n${n.description}` : ''}`;
    const m = addMessage(st, bot.id, { kind: 'user', text, session: s.id, project: project.id, pending: true, need: n.id });
    s.ctx = { msg: m.id, text, project: project.id, need: n.id, at: now() };
    n.todo = false;
    n.closed = null;
    if (!n.asks.length) n.asks.push({ at: now(), text: n.description || n.title });
    enqueue(st, s, { id: m.id, chat: bot.id, text: `${header(m.id, { from: 'user', project: project.key, dir: project.dir, need: needRef(st, n) })}\n${text}\n\n这是用户在看板上建的卡片，交给你处理：为它派活时传 --need ${needRef(st, n)}。${bot.role === 'primary' ? contextBlock(st) : ''}` });
    return { ok: true, session: s.id };
  }
  throw new UserError(`不认识的操作 ${action}`);
}

// ---------- 记忆 ----------

export function noteAdd(st, { session, scope, text, bot: botRef, dir }) {
  const body = String(text ?? '').trim();
  if (!body) throw new UserError('内容是空的');
  if (/(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY)/.test(body)) throw new UserError('这看起来像密钥，不会记下来。');
  const s = st.sessions[session];
  const bot = s ? botById(s.bot) : findBot(botRef);
  const kind = ['self', 'squad', 'team', 'project'].includes(scope) ? scope : 'self';
  let owner = '';
  if (kind === 'self') { if (!bot) throw new UserError('个人记忆要指定 bot'); owner = bot.id; }
  if (kind === 'squad') { if (!bot?.team) throw new UserError('这个 bot 不属于任何小队'); owner = bot.team; }
  if (kind === 'project') { const p = s ? st.projects[s.project] : ensureProject(st, dir); if (!p) throw new UserError('没有项目'); owner = p.id; }
  const id = `k${++st.seq.k}`;
  st.notes.push({ id, scope: kind, owner, text: clip(body, 600), at: now(), by: bot?.id ?? 'user' });
  const cap = { self: 150, team: 100, squad: 60, project: 60 }[kind];
  const mine = st.notes.filter((n) => n.scope === kind && n.owner === owner);
  if (mine.length > cap) st.notes.splice(st.notes.indexOf(mine[0]), 1);
  return { note: id };
}

export function noteForget(st, { id }) {
  const i = st.notes.findIndex((n) => n.id === id);
  if (i < 0) throw new UserError(`没有记忆 ${id}`);
  st.notes.splice(i, 1);
  return { ok: true };
}

/** 一个会话开场时读到的记忆，按范围分组。 */
export function memoryFor(st, bot, projectId) {
  const groups = [
    { title: '你自己的', notes: st.notes.filter((n) => n.scope === 'self' && n.owner === bot.id) },
    { title: '全体 bot 共享', notes: st.notes.filter((n) => n.scope === 'team') },
    { title: `${teamOf(bot.team)?.name ?? '小队'}共享`, notes: bot.team ? st.notes.filter((n) => n.scope === 'squad' && n.owner === bot.team) : [] },
    { title: '这个项目', notes: st.notes.filter((n) => n.scope === 'project' && n.owner === projectId) },
  ];
  return groups.filter((g) => g.notes.length).map((g) => ({ ...g, notes: g.notes.slice(-40) }));
}

// ---------- 设置 ----------

/**
 * 改设置。target 是 global 或某个 bot。
 * agent：任何 CLI 都行。专门适配的（claude / codex / pi / opencode）直接写名字；别的带上启动命令
 * （run：参数数组，面板从 Herdr 的 knownAgents() 拿；line：自己写的一行命令），会记进设置里。
 */
export function configSet(st, { target, key, value, name, run, line }) {
  const allowed = { permission: ['default', 'acceptEdits', 'bypass'], home: ['workspace', 'project'] };
  const global = ['maxWorking', 'home', 'workspace'];
  if (!['agent', 'model', 'permission', ...global].includes(key)) throw new UserError(`不认识的设置 ${key}`);
  if (allowed[key] && value && !allowed[key].includes(value)) throw new UserError(`${key} 只能是 ${allowed[key].join(' / ')}`);
  const forAll = target === 'global' || !target;
  const bot = forAll ? null : findBot(target);
  if (!forAll && !bot) throw new UserError(`没有叫 ${target} 的 bot`);
  if (!forAll && global.includes(key)) throw new UserError(`${key} 是整个团队的设置：hb config global ${key} …`);
  let val = value;
  if (key === 'agent') {
    if (run !== undefined || line !== undefined) {
      try { val = registerAgent(st, { id: value, name, run, line }); } catch (error) { throw new UserError(String(error.message)); }
    } else if (val && !agentOf(st, val)) {
      throw new UserError(`不认识的 CLI「${val}」。专门适配的有 ${Object.keys(BUILTIN).join(' / ')}；别的用 --line 给出启动命令，例如：hb config global agent --line "gemini"`);
    }
  }
  if (key === 'workspace' && val) {
    const dir = String(val).startsWith('~/') ? path.join(os.homedir(), String(val).slice(2)) : String(val);
    if (!path.isAbsolute(dir)) throw new UserError('工作空间要写绝对路径');
    val = path.resolve(dir);
  }
  if (forAll) {
    if (key === 'maxWorking') st.config.maxWorking = Math.max(1, Math.min(8, Number(val) || 4));
    else if (key === 'agent') st.config.agent = val || 'claude';
    else if (key === 'home') st.config.home = val || 'workspace';
    else st.config[key] = val ?? '';
    return { ok: true, value: st.config[key] };
  }
  st.config.bots[bot.id] ??= {};
  if (val === '' || val === undefined || val === null) delete st.config.bots[bot.id][key];
  else st.config.bots[bot.id][key] = val;
  return { ok: true, value: st.config.bots[bot.id][key] ?? '' };
}

/** 从设置里拿掉一个自己加的 CLI；正在用它的 bot 回到默认。 */
export function agentForget(st, { id }) {
  const key = String(id ?? '');
  if (!st.config.agents?.[key]) throw new UserError(`设置里没有「${key}」`);
  delete st.config.agents[key];
  if (!agentOf(st, key)) {
    if (st.config.agent === key) st.config.agent = 'claude';
    for (const own of Object.values(st.config.bots ?? {})) if (own.agent === key) delete own.agent;
  }
  return { ok: true };
}

export function botConfig(st, botId) {
  const own = st.config.bots?.[botId] ?? {};
  const fallback = agentOf(st, st.config.agent) ? st.config.agent : 'claude';
  const agent = own.agent && agentOf(st, own.agent) ? own.agent : fallback;
  // 模型名是各家 CLI 自己的：团队的默认模型只给用默认 CLI 的 bot，单独换了 CLI 的 bot 要单独设。
  const model = own.model ?? (agent === fallback ? st.config.model : '') ?? '';
  return { agent, model, permission: own.permission || st.config.permission || 'default', home: st.config.home === 'project' ? 'project' : 'workspace' };
}

// ---------- 和 herdr-core 对账 ----------

/** terminals：`hc ls --json` 的列表；null 表示没查到，这次不对账。 */
/** hc 报告的几种常见等待，换成用户看得懂的话。 */
const BLOCKED_ZH = { 'trust this folder': '要你确认是否信任这个目录' };

export function reconcile(st, terminals) {
  if (!terminals) return;
  const by = new Map(terminals.map((t) => [t.address, t]));
  for (const s of Object.values(st.sessions)) {
    if (!s.terminal) continue;
    const term = by.get(s.terminal);
    if (!term || term.state !== 'live') {
      s.terminal = null;
      s.ready = false;
      s.busy = false;
      s.blocked = null;
      s.lostAt = now();
      s.briefed = false;
      s.nudged = false;
      // 一启动就退出了：多半是命令写错、没登录，或者这个 CLI 不接受给它的参数。记下来，不要一遍遍重启。
      // hc 记得它活了多久的话按那个算；不记得就看离启动过了多久。
      const life = term?.created_ms && term?.finished_ms ? term.finished_ms - term.created_ms : null;
      const young = !s.ended && (life !== null ? life < 30000 : Boolean(s.startedAt) && now() - s.startedAt < 90000);
      if (young) {
        s.crashedAt = now();
        const code = typeof term?.exit_code === 'number' ? `（退出码 ${term.exit_code}）` : '';
        s.error = `${agentOf(st, s.agent)?.name ?? 'CLI'} 一启动就退出了${code}。在终端里手动运行一次看看它报什么（命令和参数在团队页的设置里）。`;
        // 没有钩子的 CLI 在启动时就算消息送到了：其实没人看到，放回队列。
        if (s.hooks === false && (s.lastStopAt ?? 0) < (s.lastPromptAt ?? 0)) {
          for (const item of s.outbox) {
            if (!item.deliveredAt || item.deliveredAt < s.startedAt) continue;
            item.deliveredAt = null;
            if (item.chat) patchMessage(item.chat, item.id, { pending: true });
          }
          s.turns = Math.max(0, s.turns - 1);
        }
      }
      for (const item of s.outbox) if (!item.deliveredAt) { item.sentAt = null; item.launch = false; }
      const t = s.kind === 'ticket' ? st.tickets[s.ticket] : null;
      if (t && !t.ended && t.startedAt && !s.ended && !s.outbox.some((i) => !i.deliveredAt)) { t.stalledAt = now(); t.stallReason = '终端已经退出'; }
      continue;
    }
    const state = (typeof term.status === 'string' ? term.status : term.status?.state) ?? null;
    if (state === 'blocked') s.blocked = { msg: BLOCKED_ZH[term.status?.msg] ?? (term.status?.msg || term.status?.kind || '需要你处理'), at: s.blocked?.at ?? now() };
    else if (!s.blocked?.screen || s.ready) s.blocked = null;
    const stopped = state === 'done' || state === 'idle';
    if (s.hooks === false) {
      // 没有钩子的 CLI：启动后什么时候能收消息、一轮什么时候结束，只能看 hc 报的状态和 bot 自己交的话。
      // 不上报状态的，由 settle 看过屏幕以后放行（见 runtime）。
      if (!s.ready && stopped) s.ready = true;
      const since = Math.max(s.lastPromptAt ?? 0, s.lastSeenAt ?? 0);
      if (s.busy && stopped && now() - (s.lastPromptAt ?? 0) > 20000) {
        // 停下来了，但这一轮没有把话交回来：提醒一次；还是没有就不再等。
        s.busy = false;
        if (!s.nudged && (s.lastStopAt ?? 0) < (s.lastPromptAt ?? 0)) {
          s.nudged = true;
          const mid = `m${++st.seq.m}`;
          enqueue(st, s, { id: mid, nudge: true, text: `${header(mid, { from: 'system' })}\n你上一轮结束了，但没有把话交回来，所以谁也没看到。现在用 \`hb reply\` 把这一轮的${s.kind === 'ticket' ? '汇报' : '答复'}交上来（正文走 heredoc：hb reply <<'EOF' … EOF）；确实没什么可说就运行 hb reply NO_REPLY。` });
        }
      } else if (s.busy && !state && now() - since > QUIET_MS) {
        s.busy = false;
        const t = s.kind === 'ticket' ? st.tickets[s.ticket] : null;
        if (t && !t.ended && !t.stalledAt) { t.stalledAt = now(); t.stallReason = '很久没有动静，也没有交汇报'; }
      } else if (state === 'working') s.busy = true;
    } else if (state === 'working') s.busy = true;
    else if (stopped && s.busy && now() - (s.lastPromptAt ?? 0) > 20000) s.busy = false;
    // 钩子没来得及确认的消息：终端已经在正常工作或空闲，就当送到了。
    if (state && state !== 'blocked') {
      for (const item of s.outbox) {
        if (item.deliveredAt || !item.sentAt || now() - item.sentAt < 45000) continue;
        item.deliveredAt = now();
        s.ready = true;
        if (item.chat) patchMessage(item.chat, item.id, { pending: false });
      }
    }
  }
  for (const t of Object.values(st.tickets)) {
    if (t.ended || !t.startedAt || t.stalledAt) continue;
    const s = st.sessions[t.session];
    if (!s || !s.terminal || s.busy || s.blocked) continue;
    if (childrenOf(st, t).some((c) => !c.ended) || pendingAsks(st).some((a) => a.ticket === t.id)) continue;
    if (s.outbox.some((i) => !i.deliveredAt)) continue;
    if (now() - Math.max(t.lastEventAt ?? 0, s.lastStopAt ?? 0, s.lastPromptAt ?? 0) > STALL_MS) { t.stalledAt = now(); t.stallReason = '停下来了，但没有汇报'; }
  }
}
