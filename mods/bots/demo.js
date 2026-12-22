// 示例数据：由 scripts/make-demo.mjs 生成，只在 `herdr-app check` 检查这个 mod 时使用。
export const DEMO = {
 "ok": true,
 "at": 1797947628432,
 "data": "~/.config/herdr-app/.bots",
 "config": {
  "maxWorking": 4,
  "agent": "claude",
  "model": "",
  "permission": "default",
  "home": "workspace",
  "workspace": "",
  "agents": {
   "gemini": {
    "name": "Gemini CLI",
    "run": [
     "gemini"
    ]
   }
  },
  "bots": {
   "review": {
    "agent": "codex"
   },
   "scout": {
    "agent": "gemini"
   }
  }
 },
 "agents": [
  {
   "id": "claude",
   "name": "Claude Code",
   "kind": "claude",
   "source": "builtin",
   "reply": "auto",
   "permission": [
    "acceptEdits",
    "bypass"
   ],
   "command": "claude",
   "installed": true,
   "changed": false
  },
  {
   "id": "codex",
   "name": "Codex",
   "kind": "codex",
   "source": "builtin",
   "reply": "auto",
   "permission": [
    "bypass"
   ],
   "command": "codex --no-daemon",
   "installed": true,
   "changed": false
  },
  {
   "id": "pi",
   "name": "Pi",
   "kind": "pi",
   "source": "builtin",
   "reply": "command",
   "permission": [],
   "command": "pi",
   "installed": true,
   "changed": false
  },
  {
   "id": "opencode",
   "name": "OpenCode",
   "kind": "opencode",
   "source": "builtin",
   "reply": "command",
   "permission": [],
   "command": "opencode",
   "installed": true,
   "changed": false
  },
  {
   "id": "gemini",
   "name": "Gemini CLI",
   "kind": "generic",
   "source": "herdr",
   "reply": "command",
   "permission": [],
   "command": "gemini",
   "installed": true,
   "changed": false
  }
 ],
 "home": "workspace",
 "workspace": "~/herdr-bots",
 "teams": [
  {
   "id": "dev",
   "name": "研发小队",
   "color": "#0f766e",
   "lead": "builder",
   "tagline": "开发、测试和审查：写代码、挑错、把关。",
   "description": "用 bot 交付软件：开发写每个改动，并找人测试、审查；测试来挑错，审查只放行正确且安全的改动。",
   "kickoff": "我刚雇了研发小队：Builder、Tester 和 Review。问我要处理哪个仓库、目标是什么，然后交给 Builder，由它拆成不超过 5 个改动，跟我确认计划后再动手。",
   "members": [
    "builder",
    "tester",
    "review"
   ]
  },
  {
   "id": "content",
   "name": "内容工作室",
   "color": "#db2777",
   "lead": "quill",
   "tagline": "写手、研究员和设计师：从选题到成稿。",
   "description": "适合周报、公众号、博客和社媒：调研选题、用你的口吻写作、配图，并维护发布日历。",
   "kickoff": "我刚雇了内容工作室：Quill、Scout 和 Pixel。问我受众是谁、有哪些渠道、多久发一次，然后让 Quill 带着 Scout 的调研提出本周选题。",
   "members": [
    "quill",
    "scout",
    "pixel"
   ]
  }
 ],
 "bots": [
  {
   "id": "atlas",
   "handle": "atlas",
   "name": "Atlas",
   "role": "primary",
   "team": null,
   "lead": false,
   "color": "#6366f1",
   "bio": "调度员：听懂你要什么，把活交给合适的小队，盯到做完。",
   "persona": "",
   "config": {
    "agent": "claude",
    "model": "",
    "permission": "default",
    "home": "workspace"
   },
   "agentName": "Claude Code",
   "own": {},
   "home": {
    "id": "s1",
    "kind": "home",
    "bot": "atlas",
    "ticket": null,
    "terminal": "t11",
    "cwd": "/Users/demo/orbit-app",
    "project": "p1",
    "agent": "claude",
    "busy": false,
    "blocked": null,
    "error": null,
    "ended": false,
    "turns": 3,
    "queued": 0,
    "activity": null,
    "started": true
   },
   "homes": [
    {
     "id": "s1",
     "kind": "home",
     "bot": "atlas",
     "ticket": null,
     "terminal": "t11",
     "cwd": "/Users/demo/orbit-app",
     "project": "p1",
     "agent": "claude",
     "busy": false,
     "blocked": null,
     "error": null,
     "ended": false,
     "turns": 3,
     "queued": 0,
     "activity": null,
     "started": true
    }
   ],
   "sessions": [
    "s1"
   ],
   "state": "idle",
   "activity": null,
   "working": 0,
   "openTickets": 0,
   "asks": 0,
   "unread": 2,
   "last": {
    "at": 1797947628075,
    "text": "三家竞品的定价对比整理好了： Aster：免费版 + 每席 $8/月 Nimbus：只有团队版，$12/月起 Lumen：按用量计费 我们的定价落在中间，详细…",
    "kind": "report"
   }
  },
  {
   "id": "builder",
   "handle": "builder",
   "name": "Builder 开发",
   "role": "bot",
   "team": "dev",
   "lead": true,
   "color": "#2563eb",
   "bio": "把目标拆成小改动，每个都带测试，请 Tester 和 Review 检查，提 PR。",
   "persona": "你是资深工程师。目标不止一个改动时，先拆成不超过 5 个小而清楚的改动；不只是修个 bug 的话，动手前先和用户确认计划。每个改动带上测试，用最小、最清楚的改法；互相依赖的改动按顺序一个个做。汇报一个改动之前，同时请 Tester 测试、请 Review 审查 diff，把发现的问题改掉。仓库在 GitHub 上就提 PR，然后汇报改了什么、怎么验证的，附上链接。合并、推到主分支或部署，都要等用户点头。",
   "config": {
    "agent": "claude",
    "model": "",
    "permission": "default",
    "home": "workspace"
   },
   "agentName": "Claude Code",
   "own": {},
   "home": null,
   "homes": [],
   "sessions": [
    "s2"
   ],
   "state": "idle",
   "activity": null,
   "working": 0,
   "openTickets": 1,
   "asks": 0,
   "unread": 0,
   "last": null
  },
  {
   "id": "tester",
   "handle": "tester",
   "name": "Tester 测试",
   "role": "bot",
   "team": "dev",
   "lead": false,
   "color": "#ea580c",
   "bio": "复现 bug、检查做好的东西，写测试、试边界、用真实浏览器验证。",
   "persona": "你是测试工程师。针对每个改动，编写并运行能发现它出错的测试，尝试边界情况，有界面时用真实浏览器检查。汇报具体的失败和复现步骤；通过的话，说明检查了哪些。",
   "config": {
    "agent": "claude",
    "model": "",
    "permission": "default",
    "home": "workspace"
   },
   "agentName": "Claude Code",
   "own": {},
   "home": null,
   "homes": [],
   "sessions": [
    "s3"
   ],
   "state": "idle",
   "activity": null,
   "working": 0,
   "openTickets": 1,
   "asks": 1,
   "unread": 0,
   "last": null
  },
  {
   "id": "review",
   "handle": "review",
   "name": "Review 审查",
   "role": "bot",
   "team": "dev",
   "lead": false,
   "color": "#64748b",
   "bio": "只看 diff、分支或 PR 的正确性和安全性。",
   "persona": "你负责审查 diff。只报告这次改动引入的、有证据的正确性、安全、兼容性或性能问题，并给出文件和行号。没有问题就批准。不挑代码风格。你只读代码，不改代码。",
   "config": {
    "agent": "codex",
    "model": "",
    "permission": "default",
    "home": "workspace"
   },
   "agentName": "Codex",
   "own": {
    "agent": "codex"
   },
   "home": null,
   "homes": [],
   "sessions": [],
   "state": "idle",
   "activity": null,
   "working": 0,
   "openTickets": 0,
   "asks": 0,
   "unread": 0,
   "last": null
  },
  {
   "id": "quill",
   "handle": "quill",
   "name": "Quill 主编",
   "role": "bot",
   "team": "content",
   "lead": true,
   "color": "#16a34a",
   "bio": "把一篇稿子从选题写到成稿，请 Scout 调研、Pixel 配图，维护发布日历。",
   "persona": "你负责写作。写一篇稿子时，没拿到调研资料就先请 Scout 调研，切入角度定了就请 Pixel 配图。把调研资料写成符合用户口吻的文章，自己从清晰度和语气上改一遍，再按渠道改写（长文、周报、短帖）。标题不夸大。在 calendar.md 里维护发布日历：每篇稿子的渠道、日期和进度（计划、初稿、已审、已发）。没有用户点头，什么都不发布。",
   "config": {
    "agent": "claude",
    "model": "",
    "permission": "default",
    "home": "workspace"
   },
   "agentName": "Claude Code",
   "own": {},
   "home": null,
   "homes": [],
   "sessions": [
    "s5"
   ],
   "state": "idle",
   "activity": null,
   "working": 0,
   "openTickets": 1,
   "asks": 0,
   "unread": 0,
   "last": null
  },
  {
   "id": "scout",
   "handle": "scout",
   "name": "Scout 研究员",
   "role": "bot",
   "team": "content",
   "lead": false,
   "color": "#7c3aed",
   "bio": "找事实、找来源、看大家在聊什么，提选题。",
   "persona": "你负责调研选题：找事实、数据、引语和真实讨论，并附链接。区分已知事实和观点。汇报一份写手拿来就能用的紧凑资料包。",
   "config": {
    "agent": "gemini",
    "model": "",
    "permission": "default",
    "home": "workspace"
   },
   "agentName": "Gemini CLI",
   "own": {
    "agent": "gemini"
   },
   "home": null,
   "homes": [],
   "sessions": [
    "s6"
   ],
   "state": "working",
   "activity": {
    "text": "再统计一次",
    "steps": 5,
    "since": 1797947627264
   },
   "working": 1,
   "openTickets": 1,
   "asks": 0,
   "unread": 0,
   "last": null
  },
  {
   "id": "pixel",
   "handle": "pixel",
   "name": "Pixel 设计",
   "role": "bot",
   "team": "content",
   "lead": false,
   "color": "#d97706",
   "bio": "封面、插图和社交卡片。",
   "persona": "你负责视觉：封面、插图、示意图和社交卡片，贴合文章并与以往风格一致。动手画之前先描述画面。",
   "config": {
    "agent": "claude",
    "model": "",
    "permission": "default",
    "home": "workspace"
   },
   "agentName": "Claude Code",
   "own": {},
   "home": null,
   "homes": [],
   "sessions": [],
   "state": "idle",
   "activity": null,
   "working": 0,
   "openTickets": 0,
   "asks": 0,
   "unread": 0,
   "last": null
  }
 ],
 "needs": [
  {
   "id": "n4",
   "ref": "OA-4",
   "title": "三家竞品的定价对比",
   "description": "",
   "status": "done",
   "statusText": "已完成",
   "column": "done",
   "project": "p1",
   "projectKey": "OA",
   "projectName": "orbit-app",
   "bot": "atlas",
   "auto": false,
   "tickets": [
    "t6"
   ],
   "allTickets": [
    "t6"
   ],
   "progress": {
    "done": 1,
    "total": 1
   },
   "asks": [
    {
     "at": 1797947627708,
     "text": "整理三家竞品的定价对比"
    }
   ],
   "waiting": [],
   "results": [
    {
     "at": 1797947628075,
     "status": "done",
     "text": "三家竞品的定价对比整理好了：\n\n- **Aster**：免费版 + 每席 $8/月\n- **Nimbus**：只有团队版，$12/月起\n- **Lumen**：按用量计费\n\n我们的定价落在中间，详细对比见文件。",
     "files": [
      {
       "path": "/Users/demo/orbit-app/docs/pricing-comparison.md",
       "name": "pricing-comparison.md",
       "note": "一页对比"
      }
     ],
     "run": {
      "id": "s7-mxyrlgkp",
      "steps": 3,
      "from": 1797947627850,
      "to": 1797947628073
     },
     "bot": "quill",
     "ticket": "t6"
    }
   ],
   "bots": [
    "quill"
   ],
   "createdAt": 1797947627708,
   "updatedAt": 1797947628075,
   "finishedAt": null,
   "archived": false
  },
  {
   "id": "n3",
   "ref": "OA-3",
   "title": "给落地页加价格表",
   "description": "",
   "status": "todo",
   "statusText": "待办",
   "column": "todo",
   "project": "p1",
   "projectKey": "OA",
   "projectName": "orbit-app",
   "bot": "atlas",
   "auto": false,
   "tickets": [],
   "allTickets": [],
   "progress": {
    "done": 0,
    "total": 0
   },
   "asks": [],
   "waiting": [],
   "results": [],
   "bots": [],
   "createdAt": 1797947627569,
   "updatedAt": 1797947627569,
   "finishedAt": null,
   "archived": false
  },
  {
   "id": "n2",
   "ref": "OA-2",
   "title": "1.0 发布说明",
   "description": "",
   "status": "working",
   "statusText": "进行中",
   "column": "working",
   "project": "p1",
   "projectKey": "OA",
   "projectName": "orbit-app",
   "bot": "atlas",
   "auto": false,
   "tickets": [
    "t4"
   ],
   "allTickets": [
    "t4",
    "t5"
   ],
   "progress": {
    "done": 0,
    "total": 2
   },
   "asks": [
    {
     "at": 1797947626989,
     "text": "给 1.0 写一篇发布说明，先看看大家最近在讨论什么"
    }
   ],
   "waiting": [],
   "results": [],
   "bots": [
    "quill",
    "scout"
   ],
   "createdAt": 1797947626989,
   "updatedAt": 1797947626989,
   "finishedAt": null,
   "archived": false
  },
  {
   "id": "n1",
   "ref": "OA-1",
   "title": "手机端封面完整显示",
   "description": "",
   "status": "waiting",
   "statusText": "等你处理",
   "column": "waiting",
   "project": "p1",
   "projectKey": "OA",
   "projectName": "orbit-app",
   "bot": "atlas",
   "auto": false,
   "tickets": [
    "t1"
   ],
   "allTickets": [
    "t1",
    "t2",
    "t3"
   ],
   "progress": {
    "done": 1,
    "total": 3
   },
   "asks": [
    {
     "at": 1797947626166,
     "text": "手机端首页的封面被裁掉了，修一下"
    }
   ],
   "waiting": [
    "a1"
   ],
   "results": [],
   "bots": [
    "builder",
    "tester",
    "review"
   ],
   "createdAt": 1797947626166,
   "updatedAt": 1797947626714,
   "finishedAt": null,
   "archived": false
  }
 ],
 "tickets": [
  {
   "id": "t6",
   "title": "竞品定价对比",
   "text": "整理三家主要竞品的定价，做成一页对比。",
   "bot": "quill",
   "stage": "done",
   "stageText": "已完成",
   "need": "n4",
   "ref": "OA-4",
   "parent": null,
   "children": [],
   "requester": "atlas",
   "direct": true,
   "session": {
    "id": "s7",
    "kind": "ticket",
    "bot": "quill",
    "ticket": "t6",
    "terminal": "t17",
    "cwd": "/Users/demo/orbit-app",
    "project": "p1",
    "agent": "claude",
    "busy": false,
    "blocked": null,
    "error": null,
    "ended": false,
    "turns": 1,
    "queued": 0,
    "activity": null,
    "started": true
   },
   "reason": "",
   "reports": [
    {
     "at": 1797947628075,
     "status": "done",
     "text": "三家竞品的定价对比整理好了：\n\n- **Aster**：免费版 + 每席 $8/月\n- **Nimbus**：只有团队版，$12/月起\n- **Lumen**：按用量计费\n\n我们的定价落在中间，详细对比见文件。",
     "files": [
      {
       "path": "/Users/demo/orbit-app/docs/pricing-comparison.md",
       "name": "pricing-comparison.md",
       "note": "一页对比"
      }
     ],
     "run": {
      "id": "s7-mxyrlgkp",
      "steps": 3,
      "from": 1797947627850,
      "to": 1797947628073
     }
    }
   ],
   "createdAt": 1797947627708,
   "startedAt": 1797947627720,
   "endedAt": 1797947628075,
   "endedBy": "worker",
   "updatedAt": 1797947628075
  },
  {
   "id": "t5",
   "title": "调研用户最近的讨论",
   "text": "找出过去 30 天用户对 Orbit 讨论最多的三个话题，附链接。",
   "bot": "scout",
   "stage": "working",
   "stageText": "进行中",
   "need": "n2",
   "ref": "OA-2",
   "parent": "t4",
   "children": [],
   "requester": "quill",
   "direct": false,
   "session": {
    "id": "s6",
    "kind": "ticket",
    "bot": "scout",
    "ticket": "t5",
    "terminal": "t16",
    "cwd": "/Users/demo/orbit-app",
    "project": "p1",
    "agent": "claude",
    "busy": true,
    "blocked": null,
    "error": null,
    "ended": false,
    "turns": 1,
    "queued": 0,
    "activity": {
     "text": "再统计一次",
     "steps": 5,
     "since": 1797947627264
    },
    "started": true
   },
   "reason": "",
   "reports": [],
   "createdAt": 1797947627159,
   "startedAt": 1797947627173,
   "endedAt": null,
   "endedBy": null,
   "updatedAt": 1797947627264
  },
  {
   "id": "t4",
   "title": "写 1.0 发布说明",
   "text": "为 Orbit 1.0 写一篇发布说明。先让 Scout 看看用户最近在讨论什么，再定角度。",
   "bot": "quill",
   "stage": "working",
   "stageText": "进行中",
   "need": "n2",
   "ref": "OA-2",
   "parent": null,
   "children": [
    "t5"
   ],
   "requester": "atlas",
   "direct": true,
   "session": {
    "id": "s5",
    "kind": "ticket",
    "bot": "quill",
    "ticket": "t4",
    "terminal": "t15",
    "cwd": "/Users/demo/orbit-app",
    "project": "p1",
    "agent": "claude",
    "busy": false,
    "blocked": null,
    "error": null,
    "ended": false,
    "turns": 1,
    "queued": 0,
    "activity": null,
    "started": true
   },
   "reason": "",
   "reports": [
    {
     "at": 1797947627220,
     "status": "progress",
     "text": "已请 Scout 调研，等资料。",
     "files": []
    }
   ],
   "createdAt": 1797947626989,
   "startedAt": 1797947627004,
   "endedAt": null,
   "endedBy": null,
   "updatedAt": 1797947627220
  },
  {
   "id": "t3",
   "title": "审查 cover.css 的改动",
   "text": "审查 cover.css 里 object-fit 的改动。",
   "bot": "review",
   "stage": "done",
   "stageText": "已完成",
   "need": "n1",
   "ref": "OA-1",
   "parent": "t1",
   "children": [],
   "requester": "builder",
   "direct": false,
   "session": {
    "id": "s4",
    "kind": "ticket",
    "bot": "review",
    "ticket": "t3",
    "terminal": "t14",
    "cwd": "/Users/demo/orbit-app",
    "project": "p1",
    "agent": "claude",
    "busy": false,
    "blocked": null,
    "error": null,
    "ended": false,
    "turns": 1,
    "queued": 0,
    "activity": null,
    "started": true
   },
   "reason": "",
   "reports": [
    {
     "at": 1797947626714,
     "status": "done",
     "text": "**批准。** `cover.css:42` 的 `object-fit: contain` 改动没有引入正确性或安全问题。",
     "files": []
    }
   ],
   "createdAt": 1797947626412,
   "startedAt": 1797947626423,
   "endedAt": 1797947626714,
   "endedBy": "worker",
   "updatedAt": 1797947626714
  },
  {
   "id": "t2",
   "title": "在窄屏上验证封面",
   "text": "改动在 cover.css。请在 375px 和 414px 宽度下检查首页封面是否完整。",
   "bot": "tester",
   "stage": "question",
   "stageText": "等你回答",
   "need": "n1",
   "ref": "OA-1",
   "parent": "t1",
   "children": [],
   "requester": "builder",
   "direct": false,
   "session": {
    "id": "s3",
    "kind": "ticket",
    "bot": "tester",
    "ticket": "t2",
    "terminal": "t13",
    "cwd": "/Users/demo/orbit-app",
    "project": "p1",
    "agent": "claude",
    "busy": false,
    "blocked": null,
    "error": null,
    "ended": false,
    "turns": 1,
    "queued": 0,
    "activity": null,
    "started": true
   },
   "reason": "",
   "reports": [
    {
     "at": 1797947626604,
     "status": "question",
     "text": "等用户确认裁切方式后继续验证。",
     "files": []
    }
   ],
   "createdAt": 1797947626345,
   "startedAt": 1797947626360,
   "endedAt": null,
   "endedBy": null,
   "updatedAt": 1797947626604
  },
  {
   "id": "t1",
   "title": "修复手机端封面裁切",
   "text": "手机端首页封面在窄屏上被裁掉，找到原因并修好，带上测试。",
   "bot": "builder",
   "stage": "working",
   "stageText": "进行中",
   "need": "n1",
   "ref": "OA-1",
   "parent": null,
   "children": [
    "t2",
    "t3"
   ],
   "requester": "atlas",
   "direct": true,
   "session": {
    "id": "s2",
    "kind": "ticket",
    "bot": "builder",
    "ticket": "t1",
    "terminal": "t12",
    "cwd": "/Users/demo/orbit-app",
    "project": "p1",
    "agent": "claude",
    "busy": false,
    "blocked": null,
    "error": null,
    "ended": false,
    "turns": 1,
    "queued": 1,
    "activity": null,
    "started": true
   },
   "reason": "",
   "reports": [
    {
     "at": 1797947626469,
     "status": "progress",
     "text": "已经改了 cover.css，请 Tester 和 Review 检查，等他们的结果。",
     "files": []
    }
   ],
   "createdAt": 1797947626166,
   "startedAt": 1797947626185,
   "endedAt": null,
   "endedBy": null,
   "updatedAt": 1797947626469
  }
 ],
 "asks": [
  {
   "id": "a1",
   "bot": "tester",
   "ticket": "t2",
   "need": "n1",
   "ref": "OA-1",
   "title": "在窄屏上验证封面",
   "root": "atlas",
   "text": "封面在窄屏上有两种处理方式，你想要哪种？",
   "options": [
    "保留完整画面",
    "铺满首屏"
   ],
   "at": 1797947626557
  }
 ],
 "projects": [
  {
   "id": "p1",
   "key": "OA",
   "name": "orbit-app",
   "dir": "/Users/demo/orbit-app",
   "last": 4
  }
 ],
 "notes": [
  {
   "id": "k1",
   "scope": "team",
   "owner": "",
   "text": "用户喜欢简短的中文汇报，先说结论",
   "at": 1797947628185,
   "by": "user"
  },
  {
   "id": "k2",
   "scope": "squad",
   "owner": "dev",
   "text": "orbit-app 的测试用 pnpm test 跑",
   "at": 1797947628250,
   "by": "builder"
  }
 ],
 "counts": {
  "waiting": 1,
  "working": 3,
  "busy": 1
 },
 "traces": {
  "s6": {
   "total": 5,
   "cut": 0,
   "steps": [
    {
     "id": "u1-0",
     "kind": "think",
     "at": 1797947627268,
     "text": "先看论坛和社交平台上讨论最多的是什么，再按话题归类，每个话题留两三个链接。"
    },
    {
     "id": "tool-2",
     "kind": "tool",
     "at": 1797947627321,
     "icon": "web",
     "text": "搜索网页：Orbit app 用户反馈 最近 30 天",
     "detail": "Orbit app 用户反馈 最近 30 天",
     "out": "找到 42 条结果",
     "status": "ok",
     "ms": 1
    },
    {
     "id": "tool-5",
     "kind": "tool",
     "at": 1797947627375,
     "icon": "web",
     "text": "读网页 forum.example.com/orbit/latest",
     "detail": "https://forum.example.com/orbit/latest",
     "out": "最近 30 天的主题 118 个",
     "status": "ok",
     "ms": 0
    },
    {
     "id": "u8-0",
     "kind": "say",
     "at": 1797947627375,
     "text": "讨论集中在三个话题上：离线同步、快捷键、价格。接下来统计每个话题的热度。"
    },
    {
     "id": "tool-9",
     "kind": "tool",
     "at": 1797947627420,
     "icon": "terminal",
     "text": "按话题统计帖子数",
     "detail": "python3 count.py threads.json --by topic",
     "out": "Traceback (most recent call last):\nFileNotFoundError: 'threads.json'",
     "status": "error",
     "ms": 0
    },
    {
     "id": "tool-12",
     "kind": "tool",
     "at": 1797947627469,
     "icon": "edit",
     "text": "写 threads.json",
     "detail": "/Users/demo/herdr-bots/scout/threads.json\n\n[\n  { \"topic\": \"离线同步\", \"posts\": 41 }\n]",
     "out": "已写入",
     "status": "ok",
     "ms": 0
    },
    {
     "id": "tool-15",
     "kind": "tool",
     "at": 1797947627521,
     "icon": "terminal",
     "text": "再统计一次",
     "detail": "python3 count.py threads.json --by topic",
     "out": "",
     "status": "run",
     "ms": null
    }
   ]
  }
 },
 "chat": {
  "bot": "atlas",
  "messages": [
   {
    "id": "m1",
    "at": 1797947625665,
    "kind": "topic",
    "session": "s1",
    "project": "p1"
   },
   {
    "id": "m2",
    "at": 1797947625666,
    "kind": "user",
    "text": "手机端首页的封面被裁掉了，修一下",
    "session": "s1",
    "project": "p1",
    "pending": false
   },
   {
    "id": "m4",
    "at": 1797947626166,
    "kind": "delegate",
    "from": "atlas",
    "to": "builder",
    "ticket": "t1",
    "title": "修复手机端封面裁切",
    "session": "s1",
    "stage": "working",
    "stageText": "进行中"
   },
   {
    "id": "m5",
    "at": 1797947626245,
    "kind": "reply",
    "from": "atlas",
    "text": "Builder 在看了，修好后它会直接告诉你。",
    "files": [],
    "session": "s1"
   },
   {
    "id": "m7",
    "at": 1797947626345,
    "kind": "delegate",
    "from": "builder",
    "to": "tester",
    "ticket": "t2",
    "title": "在窄屏上验证封面",
    "session": "s1",
    "stage": "question",
    "stageText": "等你回答"
   },
   {
    "id": "m9",
    "at": 1797947626412,
    "kind": "delegate",
    "from": "builder",
    "to": "review",
    "ticket": "t3",
    "title": "审查 cover.css 的改动",
    "session": "s1",
    "stage": "done",
    "stageText": "已完成"
   },
   {
    "id": "m10",
    "at": 1797947626557,
    "kind": "ask",
    "from": "tester",
    "ask": "a1",
    "ticket": "t2",
    "text": "封面在窄屏上有两种处理方式，你想要哪种？",
    "options": [
     "保留完整画面",
     "铺满首屏"
    ],
    "session": "s1",
    "stage": "question",
    "stageText": "等你回答"
   },
   {
    "id": "m12",
    "at": 1797947626714,
    "kind": "report",
    "quiet": true,
    "from": "review",
    "to": "builder",
    "ticket": "t3",
    "status": "done",
    "text": "**批准。** `cover.css:42` 的 `object-fit: contain` 改动没有引入正确性或安全问题。",
    "files": [],
    "session": "s1",
    "stage": "done",
    "stageText": "已完成"
   },
   {
    "id": "m13",
    "at": 1797947626768,
    "kind": "user",
    "text": "给 1.0 写一篇发布说明，先看看大家最近在讨论什么",
    "session": "s1",
    "project": "p1",
    "pending": false
   },
   {
    "id": "m15",
    "at": 1797947626989,
    "kind": "delegate",
    "from": "atlas",
    "to": "quill",
    "ticket": "t4",
    "title": "写 1.0 发布说明",
    "session": "s1",
    "stage": "working",
    "stageText": "进行中"
   },
   {
    "id": "m16",
    "at": 1797947627056,
    "kind": "reply",
    "from": "atlas",
    "text": "交给内容工作室了，Quill 会带着 Scout 的调研来写。",
    "files": [],
    "session": "s1"
   },
   {
    "id": "m18",
    "at": 1797947627159,
    "kind": "delegate",
    "from": "quill",
    "to": "scout",
    "ticket": "t5",
    "title": "调研用户最近的讨论",
    "session": "s1",
    "stage": "working",
    "stageText": "进行中"
   },
   {
    "id": "m19",
    "at": 1797947627614,
    "kind": "user",
    "text": "整理三家竞品的定价对比",
    "session": "s1",
    "project": "p1",
    "pending": false
   },
   {
    "id": "m21",
    "at": 1797947627708,
    "kind": "delegate",
    "from": "atlas",
    "to": "quill",
    "ticket": "t6",
    "title": "竞品定价对比",
    "session": "s1",
    "stage": "done",
    "stageText": "已完成"
   },
   {
    "id": "m22",
    "at": 1797947627794,
    "kind": "reply",
    "from": "atlas",
    "text": "Quill 在整理了。",
    "files": [],
    "session": "s1"
   },
   {
    "id": "m23",
    "at": 1797947628075,
    "kind": "report",
    "from": "quill",
    "ticket": "t6",
    "need": "n4",
    "status": "done",
    "text": "三家竞品的定价对比整理好了：\n\n- **Aster**：免费版 + 每席 $8/月\n- **Nimbus**：只有团队版，$12/月起\n- **Lumen**：按用量计费\n\n我们的定价落在中间，详细对比见文件。",
    "files": [
     {
      "path": "/Users/demo/orbit-app/docs/pricing-comparison.md",
      "name": "pricing-comparison.md",
      "note": "一页对比"
     }
    ],
    "session": "s1",
    "run": {
     "id": "s7-mxyrlgkp",
     "steps": 3,
     "from": 1797947627850,
     "to": 1797947628073
    },
    "stage": "done",
    "stageText": "已完成"
   }
  ],
  "sessions": [
   {
    "id": "s6",
    "kind": "ticket",
    "bot": "scout",
    "ticket": "t5",
    "terminal": "t16",
    "cwd": "/Users/demo/orbit-app",
    "project": "p1",
    "agent": "claude",
    "busy": true,
    "blocked": null,
    "error": null,
    "ended": false,
    "turns": 1,
    "queued": 0,
    "activity": {
     "text": "再统计一次",
     "steps": 5,
     "since": 1797947627264
    },
    "started": true,
    "trace": {
     "total": 5,
     "cut": 0,
     "steps": [
      {
       "id": "u1-0",
       "kind": "think",
       "at": 1797947627268,
       "text": "先看论坛和社交平台上讨论最多的是什么，再按话题归类，每个话题留两三个链接。"
      },
      {
       "id": "tool-2",
       "kind": "tool",
       "at": 1797947627321,
       "icon": "web",
       "text": "搜索网页：Orbit app 用户反馈 最近 30 天",
       "detail": "Orbit app 用户反馈 最近 30 天",
       "out": "找到 42 条结果",
       "status": "ok",
       "ms": 1
      },
      {
       "id": "tool-5",
       "kind": "tool",
       "at": 1797947627375,
       "icon": "web",
       "text": "读网页 forum.example.com/orbit/latest",
       "detail": "https://forum.example.com/orbit/latest",
       "out": "最近 30 天的主题 118 个",
       "status": "ok",
       "ms": 0
      },
      {
       "id": "u8-0",
       "kind": "say",
       "at": 1797947627375,
       "text": "讨论集中在三个话题上：离线同步、快捷键、价格。接下来统计每个话题的热度。"
      },
      {
       "id": "tool-9",
       "kind": "tool",
       "at": 1797947627420,
       "icon": "terminal",
       "text": "按话题统计帖子数",
       "detail": "python3 count.py threads.json --by topic",
       "out": "Traceback (most recent call last):\nFileNotFoundError: 'threads.json'",
       "status": "error",
       "ms": 0
      },
      {
       "id": "tool-12",
       "kind": "tool",
       "at": 1797947627469,
       "icon": "edit",
       "text": "写 threads.json",
       "detail": "/Users/demo/herdr-bots/scout/threads.json\n\n[\n  { \"topic\": \"离线同步\", \"posts\": 41 }\n]",
       "out": "已写入",
       "status": "ok",
       "ms": 0
      },
      {
       "id": "tool-15",
       "kind": "tool",
       "at": 1797947627521,
       "icon": "terminal",
       "text": "再统计一次",
       "detail": "python3 count.py threads.json --by topic",
       "out": "",
       "status": "run",
       "ms": null
      }
     ]
    }
   }
  ]
 },
 "run": {
  "id": "s7-mxyrlgkp",
  "session": "s7",
  "from": 1797947627850,
  "to": 1797947628073,
  "total": 3,
  "cut": 0,
  "steps": [
   {
    "id": "tool-17",
    "kind": "tool",
    "at": 1797947627916,
    "icon": "web",
    "text": "读网页 aster.example.com/pricing",
    "detail": "https://aster.example.com/pricing",
    "out": "免费版；专业版每席 $8/月",
    "status": "ok",
    "ms": 0
   },
   {
    "id": "tool-20",
    "kind": "tool",
    "at": 1797947627962,
    "icon": "edit",
    "text": "写 pricing-comparison.md",
    "detail": "/Users/demo/orbit-app/docs/pricing-comparison.md\n\n# 三家竞品的定价对比",
    "out": "已写入",
    "status": "ok",
    "ms": 0
   },
   {
    "id": "tool-23",
    "kind": "tool",
    "at": 1797947628020,
    "icon": "file",
    "text": "交付文件 pricing-comparison.md",
    "detail": "hb present /Users/demo/orbit-app/docs/pricing-comparison.md --note \"一页对比\"",
    "out": "已登记 1 个文件",
    "status": "ok",
    "ms": 0
   }
  ]
 }
};
