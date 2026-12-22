/**
 * 面板读的快照：bot 列表、需求看板、任务、待处理的问题，以及一个 bot 的聊天记录。
 * 只读文件；终端的实时状态由面板自己从 Herdr 读。唯一的例外是展开看过程、而这个 CLI 又没有
 * 我们认识的记录时，用 hc 读一眼它的屏幕（screenOf，由 cli.mjs 传进来）。
 */
import fs from 'node:fs';
import { load, readChat, readActivity, dataDir, workspaceDir } from './store.mjs';
import { listAgents, agentOf } from './agents.mjs';
import { TEAMS, roster } from './teams.mjs';
import { clip } from './prompt.mjs';
import { runStart, stepsOf } from './trace.mjs';
import { ticketStage, needStatus, needRef, pendingAsks, blockedHomes, childrenOf, rootHome, botConfig, stageText, statusText } from './core.mjs';

const COLUMN = { todo: 'todo', working: 'working', waiting: 'waiting', failed: 'waiting', done: 'done', stopped: 'stopped' };

function activityOf(s) {
  if (!s?.busy) return null;
  const a = readActivity(s.id);
  const since = s.runAt ?? s.lastPromptAt ?? null;
  if (!a || a.at < (since ?? 0)) return { text: '', steps: 0, since };
  return { text: a.text, steps: a.steps ?? 0, since };
}

/** 收起时显示的最近几步。 */
const RECENT = 3;

/** 正在做的这一轮：full 给全部步骤，否则只给最近几步。没有结构化记录时给屏幕上的内容。 */
function traceOf(st, s, { full, screenOf }) {
  const trace = stepsOf(st, s, { from: runStart(s) });
  if (trace) {
    if (full) return { total: trace.total, cut: trace.cut, steps: trace.steps };
    const brief = trace.steps.filter((x) => x.kind !== 'think').slice(-RECENT);
    return { total: trace.total, cut: 0, steps: brief.map((x) => ({ id: x.id, kind: x.kind, at: x.at, icon: x.icon, text: clip(x.text, 160), status: x.status, ms: x.ms })) };
  }
  if (full && s.terminal && screenOf) return { total: 0, cut: 0, steps: [], screen: screenOf(s.terminal) };
  return { total: 0, cut: 0, steps: [], opaque: true };
}

function lastOf(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.kind === 'topic' || m.quiet) continue;
    return m;
  }
  return null;
}

const plainText = (text) => String(text ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>]+/g, '').replace(/^\s*[-+]\s+/gm, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');

function preview(m) {
  if (!m) return '';
  if (m.kind === 'delegate') return `派给 @${m.to}：${m.title}`;
  if (m.kind === 'ask') return `问你：${m.text}`;
  if (m.kind === 'user') return `你：${m.text}`;
  return plainText(m.text) || (m.files?.length ? `交付了 ${m.files.length} 个文件` : '');
}

/**
 * chat：要看哪个 bot 的聊天；trace：展开着过程的会话 id。
 */
export function snapshot({ chat, tail = 200, trace = [], screenOf = null } = {}) {
  fs.mkdirSync(dataDir(), { recursive: true });
  const st = load();
  const asks = pendingAsks(st);
  const sessionView = (s) => s && {
    id: s.id, kind: s.kind, bot: s.bot, ticket: s.ticket ?? null, terminal: s.terminal, cwd: s.cwd, project: s.project, agent: s.agent ?? null,
    busy: Boolean(s.busy), blocked: s.blocked?.msg ?? null, error: s.error ?? null, ended: Boolean(s.ended), turns: s.turns,
    queued: s.outbox.filter((i) => !i.deliveredAt).length, activity: activityOf(s), started: Boolean(s.terminal || s.turns),
  };

  const tickets = Object.values(st.tickets).map((t) => {
    const s = st.sessions[t.session];
    const stage = ticketStage(st, t);
    const need = st.needs[t.need];
    return {
      id: t.id, title: t.title, text: t.text, bot: t.bot, stage, stageText: stageText(stage),
      need: t.need, ref: need ? needRef(st, need) : null, parent: t.parent, children: childrenOf(st, t).map((c) => c.id),
      requester: t.requester.bot, direct: !t.relay, session: sessionView(s), reason: stage === 'stalled' ? t.stallReason ?? '' : stage === 'approval' ? s?.blocked?.msg ?? '' : '',
      reports: t.reports.slice(-12), createdAt: t.createdAt, startedAt: t.startedAt, endedAt: t.ended?.at ?? null, endedBy: t.ended?.by ?? null,
      updatedAt: Math.max(t.lastEventAt ?? 0, t.ended?.at ?? 0, t.createdAt),
    };
  });
  const ticketById = new Map(tickets.map((t) => [t.id, t]));

  const needs = Object.values(st.needs).map((n) => {
    const status = needStatus(st, n);
    const top = n.tickets.map((id) => ticketById.get(id)).filter(Boolean);
    const all = [];
    const walk = (t) => { all.push(t); for (const id of t.children) { const c = ticketById.get(id); if (c) walk(c); } };
    top.forEach(walk);
    const results = top.flatMap((t) => t.reports.filter((r) => r.status === 'done').slice(-1).map((r) => ({ ...r, bot: t.bot, ticket: t.id })));
    return {
      id: n.id, ref: needRef(st, n), title: n.title, description: n.description ?? '', status, statusText: statusText(status), column: COLUMN[status],
      project: n.project, projectKey: st.projects[n.project]?.key ?? '', projectName: st.projects[n.project]?.name ?? '', bot: n.bot, auto: n.auto,
      tickets: n.tickets, allTickets: all.map((t) => t.id), progress: { done: all.filter((t) => t.stage === 'done').length, total: all.length },
      asks: n.asks, waiting: asks.filter((a) => all.some((t) => t.id === a.ticket)).map((a) => a.id), results,
      bots: [...new Set(all.map((t) => t.bot))], createdAt: n.createdAt, updatedAt: n.updatedAt, finishedAt: n.closed?.at ?? null, archived: Boolean(n.archivedAt),
    };
  }).sort((a, b) => b.updatedAt - a.updatedAt);

  const bots = roster().map((b) => {
    const homes = Object.values(st.homes[b.id] ?? {}).map((id) => st.sessions[id]).filter((s) => s && !s.ended);
    const home = homes.sort((a, b2) => (b2.lastPromptAt ?? b2.createdAt) - (a.lastPromptAt ?? a.createdAt))[0] ?? null;
    const work = Object.values(st.sessions).filter((s) => s.bot === b.id && !s.ended && s.kind === 'ticket' && st.tickets[s.ticket] && !st.tickets[s.ticket].ended);
    const live = [home, ...work].filter(Boolean);
    const busy = live.filter((s) => s.busy);
    const messages = readChat(b.id);
    const seen = st.seen[b.id];
    const seenAt = seen ? messages.findIndex((m) => m.id === seen) : -1;
    const unread = messages.slice(seenAt + 1).filter((m) => !m.quiet && ['reply', 'report', 'ask'].includes(m.kind)).length;
    const last = lastOf(messages);
    return {
      id: b.id, handle: b.handle, name: b.name, role: b.role, team: b.team, lead: b.lead, color: b.color, bio: b.bio, persona: b.persona,
      config: botConfig(st, b.id), agentName: agentOf(st, botConfig(st, b.id).agent)?.name ?? '', own: st.config.bots?.[b.id] ?? {},
      home: sessionView(home), homes: homes.map(sessionView), sessions: live.map((s) => s.id),
      state: live.some((s) => s.blocked) ? 'blocked' : busy.length ? 'working' : 'idle',
      activity: busy.map(activityOf).find((a) => a?.text) ?? (busy.length ? activityOf(busy[0]) : null),
      working: work.filter((s) => s.busy).length, openTickets: work.length,
      asks: asks.filter((a) => a.bot === b.id).length, unread, last: last ? { at: last.at, text: clip(preview(last), 80), kind: last.kind } : null,
    };
  });

  const out = {
    ok: true, at: Date.now(), data: dataDir(), config: st.config,
    // 可选的 CLI（专门适配的和设置里加的），以及 bot 的终端开在哪。
    agents: listAgents(st), home: st.config.home === 'project' ? 'project' : 'workspace', workspace: workspaceDir(st),
    teams: TEAMS.map((t) => ({ id: t.id, name: t.name, color: t.color, lead: t.lead, tagline: t.tagline, description: t.description, kickoff: t.kickoff, members: t.bots.map((b) => b.id) })),
    bots, needs, tickets: tickets.sort((a, b) => b.updatedAt - a.updatedAt),
    asks: asks.map((a) => {
      const t = st.tickets[a.ticket];
      const need = t ? st.needs[t.need] : null;
      return { id: a.id, bot: a.bot, ticket: a.ticket, need: need?.id ?? null, ref: need ? needRef(st, need) : null, title: t?.title ?? '', root: a.root, text: a.text, options: a.options, at: a.at };
    }).sort((a, b) => a.at - b.at),
    projects: Object.values(st.projects),
    notes: st.notes,
    counts: {
      waiting: asks.length + tickets.filter((t) => ['approval', 'stalled'].includes(t.stage)).length + blockedHomes(st).length,
      working: tickets.filter((t) => ['working', 'queued'].includes(t.stage)).length,
      busy: Object.values(st.sessions).filter((s) => s.busy && !s.ended).length,
    },
  };
  // 展开着的会话给完整过程；聊天里正在做的会话只给最近几步。
  const active = (s) => Boolean(s && !s.ended && (s.busy || s.blocked));
  out.traces = {};
  for (const id of trace) if (active(st.sessions[id])) out.traces[id] = traceOf(st, st.sessions[id], { full: true, screenOf });
  if (chat) {
    const messages = readChat(chat, { tail });
    const root = roster().find((b) => b.id === chat);
    out.chat = {
      bot: chat,
      messages: messages.map((m) => (m.ticket && ticketById.has(m.ticket) ? { ...m, stage: ticketById.get(m.ticket).stage, stageText: ticketById.get(m.ticket).stageText } : m)),
      sessions: Object.values(st.sessions).filter((s) => !s.ended && root && rootHome(st, s)?.bot === root.id && active(s)).map((s) => ({ ...sessionView(s), trace: out.traces[s.id] ?? traceOf(st, s, { full: false }) })),
    };
  }
  return out;
}
