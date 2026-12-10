# TaskPilot — AI Task Assistant (Agent)

An **AI agent** that doesn't just chat — it *acts*. Ask it to manage your tasks, check the weather before planning your day, or resolve "next Friday" into a real date — it decides which tools to call, calls them, and explains what it did.

**100% free by default:** runs on [Ollama](https://ollama.com) locally — no API key, no billing. Swap in Gemini's free tier or OpenAI anytime via `.env` only.

Built with **NestJS 12 + Prisma 7 + PostgreSQL** — same stack family as its sibling project, DocMind (RAG chatbot).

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

**Two interchangeable engines** — the default loop is hand-written (~100 lines, zero magic). Set `AGENT_ENGINE=langgraph` and the exact same prompt + tools run on LangGraph's prebuilt ReAct agent instead (see `langgraph-agent.service.ts` for a side-by-side comparison).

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

Open **http://localhost:3100** — note the port: **3100**, so it can run side-by-side with DocMind (3000).

Google account sign-in requires `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`; configure the OAuth client using the steps in **A2**. Calendar events themselves use TaskPilot's private calendar and do not require Google Calendar API access.

> **Low RAM?** Use `llama3.2:3b` (pull it, set `CHAT_MODEL` in `.env`). Tool calling works, just a bit less reliably.
> **No GPU / weak machine?** Use Gemini's free tier — uncomment Option B in `.env` (key from aistudio.google.com, no card needed). Ollama then isn't needed at all: `docker compose up -d db` is enough.

## Try these prompts

- `Add a task: submit the quarterly report by next Friday` (watch it resolve the date first)
- `What's on my list?`
- `Mark the report task as done`
- `Weather in Dhaka tomorrow — good day for the field visit?`
- `What meetings do I have today?` (after adding or importing calendar events)

Every tool call shows up as a 🔧 chip under the answer — the agent's "thinking made visible".

## API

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

Agent and user-data endpoints require a Google sign-in session. Each Google account gets its own conversations, tasks, daily plans, and private calendar events. Sessions use an HttpOnly cookie; only a hash of the session token is stored in the database.

In non-production environments, the login page also offers a shared demo account (`demo@taskpilot.local` / `taskpilot-demo`). Everyone using it shares the same conversations, tasks, and calendar, so do not put private information in the demo workspace. Demo sign-in is always disabled when `NODE_ENV=production`; set `DEMO_LOGIN_ENABLED=false` to turn it off in other environments. You can override the default credentials with `DEMO_ACCOUNT_EMAIL` and `DEMO_ACCOUNT_PASSWORD`.

## A2: Google sign-in (one-time setup)

Google sign-in is used to keep each person's TaskPilot workspace private. This setup is only for authentication; TaskPilot's built-in calendar does not request Google Calendar access.

1. [Google Cloud Console](https://console.cloud.google.com) → create a project (free).
2. **OAuth consent screen** → External → fill app name + your email → add your Gmail as a **test user**.
3. **Credentials → Create Credentials → OAuth client ID** → type **Web application** → authorized redirect URI:
   `http://localhost:3100/api/auth/google/callback`
4. Copy the client ID/secret into `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), restart.
5. In the UI choose **Continue with Google** to sign in. The OAuth `state` is a one-time random value that expires after 10 minutes.
6. Open **My calendar** to create events or import a calendar export (`.ics`). Export events from Google Calendar using **Settings → Import & export → Export**, then select the downloaded `.ics` file in TaskPilot.

Imported and manually created events are private to the signed-in TaskPilot account. Re-importing the same `.ics` file updates matching events instead of duplicating them. Recurring events are expanded from one year in the past through two years in the future.

## A4: comparing the two engines

```bash
# .env
AGENT_ENGINE=handrolled   # default: my own loop in agent.service.ts
AGENT_ENGINE=langgraph    # LangGraph prebuilt ReAct agent (same tools + prompt)
```

Same requests, same tools, same DB — only the loop machinery differs. Streaming (`/chat/stream`) is implemented for the hand-rolled engine; LangGraph mode uses the regular endpoint.

## A5: proactive daily plan

Every morning at **08:00 server time** (`DAILY_PLAN_CRON` to change), TaskPilot gathers each user's open tasks + weather (`DAILY_PLAN_CITY`, default Dhaka) + today's calendar events, asks the LLM for a short briefing, and stores it. Open the UI and the plan is already waiting at the top — the assistant acts *before* being asked. Try it instantly: `POST /api/agent/daily-plan/refresh`.

## Design decisions worth asking me about

- **Hand-rolled agent loop** — model emits structured tool calls, my code executes them, results go back, repeat until a final answer. Capped at 5 iterations so a confused model can never loop forever.
- **Tools are ordinary functions** behind a dispatcher (`tools.ts`) — the model never touches the DB or network directly; it *requests*, the code *decides*. Tool errors are returned to the model as data, so a failing tool never crashes the loop.
- **History strategy:** user/assistant turns persist and feed context (last 20); tool exchanges are persisted for the UI timeline but kept out of LLM context (they're verbose, and fresh data is one tool call away).
- **Relative-date correctness:** the system prompt forces `getCurrentDateTime` before creating dated tasks — LLMs guess dates; agents should *ask*.
- **Streaming with tool calls (A3):** every LLM round is requested as a stream; answer deltas are forwarded live, while tool-call fragments are reassembled by index and executed between rounds. Tool steps reach the UI as SSE events *as they happen* — not in one lump at the end.
- **Google sign-in:** Google identity IDs map to separate TaskPilot accounts. Random session tokens are stored as SHA-256 hashes, delivered only through HttpOnly cookies, and expire after 30 days.
- **Framework comparison by construction (A4):** both engines share the same system prompt (`prompt.ts`), the same tool dispatcher (`tools.ts`) and the same persistence — so any behavioural difference is purely the loop machinery, not the setup.
- **Proactive beats reactive (A5):** a `@Cron` job composes the morning briefing from tasks + weather + calendar; the on-demand fallback (`getToday`) means the feature demos at any hour, not just at 8 AM.

## Roadmap

- [x] **A1** — Agent loop + 3 tools + persistence + UI
- [x] **A2** — Optional Google Calendar OAuth integration — `google-calendar.service.ts`, tokens in Postgres, auto-refresh
- [x] **A3** — Streaming responses (SSE) — `chatStream()` async generator + fetch/ReadableStream UI
- [x] **A4** — LangGraph engine side-by-side — `langgraph-agent.service.ts`, switch with `AGENT_ENGINE`
- [x] **A5** — Proactive mode — `@Cron` daily plan: tasks + weather + calendar → morning briefing in the UI
- [x] **A6** — Private calendar + `.ics` import — per-user events, event management, and iCalendar import
