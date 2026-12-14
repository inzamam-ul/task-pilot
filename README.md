# TaskPilot — AI Task Assistant with Tool Calling

An **AI agent that acts, not just chats**. Ask TaskPilot to plan your day, manage your to-do list, schedule a meeting, or check the weather — it decides which tools to call, calls them, and explains what it did, with every tool step visible live in the UI.

![App overview](docs/screenshots/app.jpg)

![NestJS](https://img.shields.io/badge/NestJS-12-e0234e?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?style=flat-square)
![Prisma](https://img.shields.io/badge/Prisma-7-2d3748?style=flat-square)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169e1?style=flat-square)
![LangGraph](https://img.shields.io/badge/LangGraph-1.x-1c3c3c?style=flat-square)
![SSE](https://img.shields.io/badge/Streaming-SSE-009688?style=flat-square)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ed?style=flat-square)
![Ollama](https://img.shields.io/badge/LLM-Ollama%20%7C%20Gemini%20%7C%20OpenAI-000000?style=flat-square)

**100% free to run locally** — works offline with [Ollama](https://ollama.com) (no API key), or swap in Gemini's free tier / OpenAI via `.env` only. One env switch flips the whole stack between providers.

---

## Why this project stands out

- **Hand-rolled LLM agent loop** (~100 lines, `agent.service.ts`) — model emits structured function calls, code executes them, results feed back, repeat until a final answer. Safety-capped at 5 iterations so a confused model can never loop forever.
- **Two interchangeable agent engines, comparable by construction** — the exact same system prompt and tool dispatcher run on both my hand-rolled loop and LangGraph's prebuilt ReAct agent. Flip `AGENT_ENGINE` in `.env` to A/B the frameworks; any behavioural difference is purely the loop machinery.
- **Streaming with live tool visibility** — every LLM round is requested as an SSE stream. Answer tokens render as they arrive, fragmented tool calls are reassembled by index between rounds, and each tool step reaches the UI as it happens — not in a lump at the end.
- **Tools are ordinary functions behind a dispatcher** — the model never touches the DB or network directly; it *requests*, the code *decides*. Tool errors are returned to the model as data, so a failing tool never crashes the loop.
- **Timezone-correct by design** — the agent accepts local wall-clock times from the model and converts them via the user's IANA timezone (`Intl`), so "10am tomorrow" is stored and reported correctly regardless of server location. Relative dates are resolved through a `getCurrentDateTime` tool, never guessed.
- **Proactive, not just reactive** — a `@Cron` job composes a morning briefing from open tasks + weather + calendar every day at 08:00, with an on-demand fallback that regenerates it at any hour.
- **Real auth & multi-tenancy** — Google OAuth sign-in, one-time `state` tokens, HttpOnly session cookies, SHA-256-hashed session tokens in Postgres, and full per-user data isolation (conversations, tasks, plans, calendar).
- **Private calendar engine** — month/week/day views, manual CRUD, and idempotent `.ics` import with recurrence expansion (`ical.js`), all per-user. Re-importing the same file updates events instead of duplicating them.
- **Zero-dependency, XSS-safe markdown rendering** — a custom renderer builds real DOM nodes (no `innerHTML`) for the model's markdown: bold, lists, task-list checkboxes, code, and sanitized links only.

## Screenshots

| Tool-calling chat | Private calendar |
|---|---|
| ![Chat](docs/screenshots/chat.png) | ![Calendar](docs/screenshots/calendar.jpg) |

The agent's daily briefing, composed proactively from tasks + weather + calendar:

![Daily briefing](docs/screenshots/daily-briefing.png)

Every tool call appears as a chip under the answer — the agent's "thinking made visible". Expand a chip to inspect the exact arguments the model sent and the result it got back.

## Tech stack

| Layer | Choice |
|---|---|
| Framework | NestJS 12 (Node.js 24, TypeScript) |
| Agent orchestration | Hand-rolled loop **and** LangGraph prebuilt ReAct agent |
| LLM providers | Ollama (local) · Gemini · OpenAI — OpenAI-compatible API |
| Database | PostgreSQL 16 via Prisma 7 |
| Real-time | Server-Sent Events (SSE) streaming |
| Auth | Google OAuth 2.0 + HttpOnly session cookies |
| Calendar parsing | `ical.js` (recurrence expansion, idempotent upserts) |
| Frontend | Vanilla ES2024 — no build step, no framework |
| Infra | Docker Compose (Postgres + Ollama) |

## Architecture

```
User message
    ↓
Agent loop (max 5 iterations, safety-capped)
    ↓
LLM decides: answer directly, or call a tool?
    ↓ tool call
┌─────────────────┬──────────────────┬─────────────────────┬──────────────────────┐
│ manageTasks     │ getWeather       │ getCurrentDateTime  │ Calendar tools       │
│ (Postgres CRUD) │ (Open-Meteo API, │ (resolves           │ listCalendarEvents + │
│                 │  free, no key)   │  "tomorrow" etc.)   │ manageCalendarEvents │
└─────────────────┴──────────────────┴─────────────────────┴──────────────────────┘
    ↓ tool results fed back to the LLM
Final answer in plain language — streamed token-by-token (SSE),
tool steps shown live in the UI
```

## Key design decisions

- **History strategy:** user/assistant turns persist and feed LLM context (last 20); tool exchanges persist for the UI timeline but stay out of LLM context (they're verbose — fresh data is one tool call away).
- **Relative-date correctness:** the system prompt forces `getCurrentDateTime` before creating dated tasks or events — LLMs guess dates; agents should *ask*.
- **Session security:** random session tokens are stored as SHA-256 hashes only, delivered through HttpOnly cookies, expiring after 30 days. OAuth `state` is a one-time random value with a 10-minute TTL.
- **Proactive beats reactive:** the morning briefing is pre-computed by cron; an on-demand fallback (`getToday`) means the feature demos at any hour, not just at 8 AM.
- **Framework comparison by construction (A4):** both engines share the same system prompt, tool dispatcher, and persistence — a controlled experiment, not a toy demo.

## Quick start (free AI defaults)

**Prerequisites:** Node.js 24.15+ (`nvm install 24` if older), Docker.

```bash
# 1. install (Prisma Client auto-generates via postinstall)
npm install

# 2. environment (works as-is with the free defaults)
cp .env.example .env

# 3. start PostgreSQL + Ollama
npm run db:up

# 4. pull the free model (one time) — tool calling needs a capable model
docker exec taskpilot-ollama ollama pull llama3.1:8b

# 5. create tables
npm run db:migrate

# 6. run
npm run start:dev
```

Open **http://localhost:3100**. Sign in with the built-in development demo account (always disabled in production), or wire up Google sign-in (below).

> **Low RAM?** Use `llama3.2:3b` (pull it, set `CHAT_MODEL` in `.env`) — tool calling works, slightly less reliable.
> **No GPU / weak machine?** Use Gemini's free tier — uncomment Option B in `.env`. Ollama isn't needed: `docker compose up -d db` is enough.

## Try these prompts

- `Plan my day` — gathers tasks, calendar, and weather, then builds a plan
- `Create a new event named Collect groceries at 10am tomorrow` — schedules it on your calendar
- `Add a task: submit the quarterly report by next Friday` — watch it resolve the date first
- `What's the weather in Dhaka today?`
- `What meetings do I have today?`
- `Mark the report task as done`

## API reference

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/agent/chat` | `{ "message": "...", "conversationId"?: "..." }` → `{ answer, steps, conversationId }` |
| `POST` | `/api/agent/chat/stream` | Same, but **SSE**: streams `{type:'delta'}` / `{type:'step'}` / `{type:'done'}` events |
| `GET` | `/api/agent/daily-plan` | Today's proactive plan (generated on the fly if the cron hasn't run) |
| `POST` | `/api/agent/daily-plan/refresh` | Force-regenerate today's plan |
| `GET` | `/api/agent/conversations` | List conversations |
| `GET` | `/api/agent/conversations/:id` | Full conversation incl. tool steps |
| `GET` | `/api/auth/google/login` | Sign in with Google |
| `GET` | `/api/auth/google/callback` | OAuth redirect target |
| `GET` | `/api/auth/google/status` | Check sign-in status |
| `POST` | `/api/auth/google/logout` | Sign out |
| `GET` | `/api/auth/demo` | Get development demo credentials when enabled |
| `POST` | `/api/auth/demo` | Sign in to the shared development demo account |
| `GET` | `/api/calendar/events?from=YYYY-MM-DD&to=YYYY-MM-DD` | List private calendar events in a date range |
| `POST` | `/api/calendar/events` | Create an event |
| `PATCH` | `/api/calendar/events/:id` | Update a manually created event |
| `DELETE` | `/api/calendar/events/:id` | Delete an event |
| `POST` | `/api/calendar/import` | Import an iCalendar file with `{ "ics": "..." }` |
| `GET` | `/api/health` | Health check (for future AWS deploy) |

Agent and user-data endpoints require a sign-in session. Each account gets its own conversations, tasks, daily plans, and private calendar events.

In non-production environments the login page offers a shared demo account (`demo@taskpilot.local` / `taskpilot-demo`). Demo sign-in is always disabled when `NODE_ENV=production`; override credentials with `DEMO_ACCOUNT_EMAIL` / `DEMO_ACCOUNT_PASSWORD`.

## Google sign-in (one-time setup)

Google sign-in keeps each person's workspace private; TaskPilot's built-in calendar does not request Google Calendar access.

1. [Google Cloud Console](https://console.cloud.google.com) → create a project (free).
2. **OAuth consent screen** → External → fill app name + your email → add your Gmail as a **test user**.
3. **Credentials → Create Credentials → OAuth client ID** → type **Web application** → authorized redirect URI: `http://localhost:3100/api/auth/google/callback`.
4. Copy the client ID/secret into `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), restart.
5. In the UI choose **Continue with Google** to sign in.
6. Open **My calendar** to create events or import a calendar export (`.ics`) — re-importing the same file updates matching events instead of duplicating them, and recurring events are expanded from one year in the past through two years in the future.

## Comparing the two engines

```bash
# .env
AGENT_ENGINE=handrolled   # default: my own loop in agent.service.ts
AGENT_ENGINE=langgraph    # LangGraph prebuilt ReAct agent (same tools + prompt)
```

Same requests, same tools, same DB — only the loop machinery differs. Streaming (`/chat/stream`) is implemented for the hand-rolled engine; LangGraph mode uses the regular endpoint.

## Roadmap

- [x] **A1** — Agent loop + tool dispatcher + persistence + UI
- [x] **A2** — Google OAuth sign-in with hashed session tokens
- [x] **A3** — Streaming responses (SSE) with live tool-step events
- [x] **A4** — LangGraph engine side-by-side, switchable via `AGENT_ENGINE`
- [x] **A5** — Proactive mode — `@Cron` daily briefing: tasks + weather + calendar
- [x] **A6** — Private calendar + `.ics` import — per-user events and iCalendar import
- [ ] Deployment — AWS (health check already in place)

---

Built by [Inzamamul Haque](https://github.com/inzamam-ul). Sibling project: **DocMind** — a RAG chatbot on the same stack family.
