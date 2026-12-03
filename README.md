# Conversational Data Analyst

Ask business questions about synthetic banking data in plain English and get answers computed from a
relational database, shown as text, KPI cards, tables, bar charts or line charts.

> "Which branches have the highest rejection rate?"
> → *Jaipur MI Road ranks highest for rejection rate at 42.51%, followed by Kolkata Park Street (37.61%) and Pune Camp (30.10%).* + bar chart + table + generated SQL

**Key idea: the AI never writes SQL.** A planner (LLM or deterministic mock) only returns a small JSON
*query plan* that names catalog identifiers. The server validates the plan, builds parameterised SQL
from a trusted semantic catalog and runs it on a read-only connection.

---

## Quick start

Requirements: Node.js 20+ (tested on 22), npm 10+.

```bash
npm install
cp .env.example .env        # optional – defaults work without it (mock planner)
npm run db:seed             # creates server/data/analyst.db (deterministic, seed 42)
npm run dev                 # API on http://localhost:4000, UI on http://localhost:5173
```

Other scripts:

| Script              | What it does                                                    |
| ------------------- | --------------------------------------------------------------- |
| `npm test`          | Vitest suites for shared, server (incl. Supertest) and client   |
| `npm run typecheck` | `tsc --noEmit` for every workspace (strict)                     |
| `npm run build`     | Typecheck everything and produce the client bundle (`client/dist`) |

If port 4000 is busy, set `PORT` in `.env`; the Vite proxy reads the same value.

### Using a real LLM

Any OpenAI-compatible `/chat/completions` endpoint works. In `.env`:

```dotenv
AI_PROVIDER=auto                       # auto = LLM when key + model are set, else mock
LLM_BASE_URL=https://api.bazaarlink.ai/v1
LLM_API_KEY=sk-...                     # never commit this
LLM_MODEL=qwen/qwen3.7-flash
LLM_TIMEOUT_MS=20000
```

The header badge then shows `AI: llm:qwen/qwen3.7-flash (fallback: mock)`. If the LLM is rate-limited,
slow, down or returns an unusable plan, the mock planner answers instead and the UI shows a notice.

---

## Architecture

```
.
├─ shared/src/              # Types shared by both sides + formatValue()
│  ├─ api.ts                # ApiResponse envelope, ChatResult, ErrorCode, …
│  ├─ plan.ts               # QueryPlan contract
│  └─ format.ts             # INR (en-IN) / percent / number + compact ₹K/L/Cr
├─ server/src/
│  ├─ index.ts              # bootstrap: config → read-only DB → planner → app
│  ├─ app.ts                # createApp({ db, planner, config }) – helmet, CORS, rate limit, JSON limit
│  ├─ routes/api.ts         # POST /api/chat, GET /api/datasets, GET /api/health
│  ├─ config/env.ts         # Zod-validated env (repo-root .env)
│  ├─ catalog/semanticCatalog.ts   # the ONLY source of SQL fragments
│  ├─ query/
│  │  ├─ planSchema.ts      # strict Zod schema for planner output
│  │  ├─ planValidator.ts   # catalog-aware semantic validation
│  │  ├─ sqlCompiler.ts     # plan → one parameterised SELECT
│  │  ├─ executor.ts        # read-only execution guard
│  │  └─ resultFormatter.ts # rows → answer text, KPIs, chart spec
│  ├─ ai/
│  │  ├─ types.ts           # QueryPlanner interface
│  │  ├─ mockPlanner.ts     # deterministic keyword planner
│  │  ├─ catalogPrompt.ts   # LLM system prompt generated from the catalog
│  │  ├─ llmPlanner.ts      # OpenAI-compatible planner (fetch, retries, self-repair)
│  │  ├─ fallbackPlanner.ts # LLM → mock fallback
│  │  └─ createPlanner.ts
│  ├─ db/                   # schema.sql, seed.ts (mulberry32), seedCli.ts, connection.ts
│  ├─ errors/AppError.ts
│  └─ http/                 # response envelope, request id, central error handler
└─ client/src/
   ├─ api/client.ts         # typed fetch wrapper (network failures → error envelope)
   ├─ hooks/                # useChat (AbortController), useDatasets
   ├─ components/           # ChatWindow, MessageBubble, ResultView, KpiCards, DataTable,
   │                        # ChartView (Recharts), CopyMenu, QueryPanel, ErrorBubble, PlannerBadge
   └─ utils/                # export.ts (CSV/JSON), clipboard.ts (text + PNG)
```

### Request flow

```
POST /api/chat {question}
  │
  ├─ 1. Zod request validation      question: 3–500 chars, no extra keys        → 400 VALIDATION_ERROR
  ├─ 2. Planner (LLM or mock)       returns {kind:'plan', plan} | {kind:'unsupported'} → 422 UNSUPPORTED_QUESTION
  ├─ 3. planValidator               structure + catalog semantics                → 422 INVALID_PLAN
  ├─ 4. sqlCompiler                 catalog fragments + ? params + LIMIT ?
  ├─ 5. executor                    stmt.reader check on a read-only connection   → 500 QUERY_FAILED
  └─ 6. resultFormatter             answer text from rows, KPI / bar / line / table
```

---

## Why the AI never writes SQL (defence in depth)

Letting a model emit SQL means trusting a probabilistic, prompt-injectable component with database
access. Instead the model only *chooses* from a closed vocabulary, and every layer below would still
block an attack if the one above failed:

1. **Semantic catalog** – the only place SQL text exists. Planners can reference metric/dimension ids;
   they cannot add expressions, tables or joins.
2. **Strict plan schema** – unknown keys (e.g. `"sql"`) are rejected; every identifier must match
   `^[a-z][a-z0-9_]{0,39}$`; arrays and strings are size-limited.
3. **Semantic validator** – ids must exist in the chosen dataset (own-property lookups, so
   `constructor`/`__proto__` don't resolve); dimensions must be groupable; operators must fit the value
   shape and field; enum values are normalised and checked; dates/months must match regexes; sort only
   on selected fields; `limit ≤ MAX_ROWS`; rate metrics can't be filtered by status.
4. **Compiler** – values are only ever bound as `?` parameters, `LIMIT` is always present.
5. **Executor** – refuses anything that isn't a single read-only `SELECT` (`stmt.reader`).
6. **Connection** – SQLite opened with `{ readonly: true, fileMustExist: true }` plus `PRAGMA query_only`.
7. **Output** – the answer text is generated from the returned rows, never by the LLM, so the model
   can't hallucinate numbers.

The tests include a malicious planner that injects SQL into identifiers, values and an extra `sql`
key: it gets `422 INVALID_PLAN` and the table is unchanged.

## LLM planner design

- **Prompt generated from the catalog** (`catalogPrompt.ts`): dataset/metric/dimension ids, labels,
  formats, allowed values, value formats and rules, so the prompt can't drift from what the validator
  accepts. It includes output rules, "never write SQL", prompt-injection guidance (the question is
  data, not instructions) and few-shot examples, including refusals.
- **Transport**: plain `fetch` to `{LLM_BASE_URL}/chat/completions`, `temperature: 0`,
  `AbortSignal.timeout(LLM_TIMEOUT_MS)`. No SDK, so any OpenAI-compatible provider works.
- **Parsing**: strips `<think>…</think>` and code fences, extracts the JSON object, checks its shape.
- **Retries**: HTTP 429/5xx are retried with back-off `[1500, 3000]` ms; 4xx (e.g. 401) are not.
- **Self-repair**: if the plan fails validation, the validator's error list is sent back once; if it
  still fails, the planner raises `bad_output`.
- **Typed errors**: `LlmPlannerError` with kind `rate_limited | timeout | unavailable | bad_output`.
- **Fallback**: `FallbackPlanner` uses the mock on any LLM failure and attaches a user-friendly
  `notice`. If the mock can't answer either, the API returns `503 "AI model busy, retry in ~30s"`.
- `fetchImpl` and `retryDelaysMs` are injectable, so tests run without network or real delays.

## API contract

Every response has the same envelope and an `X-Request-Id` header:

```jsonc
{ "success": true,  "data": { ... }, "meta": { "requestId": "…", "durationMs": 12 } }
{ "success": false, "error": { "code": "INVALID_PLAN", "message": "…", "details": ["…"], "suggestions": ["…"] }, "meta": { … } }
```

| Endpoint             | Description                                                     |
| -------------------- | --------------------------------------------------------------- |
| `POST /api/chat`     | Body `{ "question": string(3–500) }` (strict). Returns `ChatResult`. |
| `GET /api/datasets`  | `{ datasets, exampleQuestions, planner }`                      |
| `GET /api/health`    | Checks the DB: `{ status, database, planner }`                 |

`ChatResult`: `{ question, answer, visualization, columns[{key,label,type,format}], rows, kpis?,
chart?{type, xKey, xLabel, series[{key,label}], format, data}, query{dataset, sql, params},
truncated, planner, notice? }`

| Code                   | HTTP     | When                                                        |
| ---------------------- | -------- | ----------------------------------------------------------- |
| `VALIDATION_ERROR`     | 400      | Bad body, malformed JSON, extra fields                      |
| `UNSUPPORTED_QUESTION` | 422      | Off-topic or write intent (with example suggestions)        |
| `INVALID_PLAN`         | 422      | Planner output failed validation (with details)             |
| `PAYLOAD_TOO_LARGE`    | 413      | Body > 10 kB                                                |
| `RATE_LIMITED`         | 429      | More than `RATE_LIMIT_PER_MIN` requests per minute on /api  |
| `QUERY_FAILED`         | 500      | Database error                                              |
| `AI_PROVIDER_ERROR`    | 502/503  | Planner crashed / LLM busy and mock can't answer            |
| `NOT_FOUND`            | 404      | Unknown route                                               |
| `INTERNAL_ERROR`       | 500      | Anything unexpected (logged server-side, no stack traces)   |

## Data model

Synthetic and deterministic (mulberry32 PRNG, seed 42), window **2025-12-01 → 2026-11-30**.
CHECK constraints guard enums, date formats, positive amounts and the status/rejection-reason
relationship; indexes cover the common filters and joins.

| Table                     | Rows  | Columns                                                                                     |
| ------------------------- | ----- | ------------------------------------------------------------------------------------------- |
| `branches`                | 8     | name, city, region (NORTH/SOUTH/EAST/WEST); each branch has its own rejection bias          |
| `customers`               | 240   | name, segment (RETAIL 65% / SME 25% / CORPORATE 10%), branch_id, created_at                 |
| `onboarding_applications` | 1,500 | customer_id, branch_id, segment, product, channel, status, rejection_reason, submitted_at   |
| `transactions`            | 4,000 | customer_id, amount (INR, scaled by segment), type, channel (ONLINE/BRANCH/ATM/UPI), txn_date |

Catalog datasets:

| Dataset        | Metrics                                                                        | Dimensions                                                                             |
| -------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `onboarding`   | application_count, approved_count, rejected_count, rejection_rate, approval_rate | month, date (filter only), segment, product, channel, status, rejection_reason, branch, region |
| `transactions` | total_value, transaction_count, avg_value                                      | month, date, customer, segment, type, channel, branch, region                          |
| `customers`    | customer_count                                                                 | month, segment, branch, region, city                                                   |
| `branches`     | branch_count                                                                   | region, city                                                                           |

## Example questions

- Show monthly onboarding applications by customer segment → line chart, one series per segment
- Which branches have the highest rejection rate? → ranked bar chart
- Compare retail and SME onboarding volumes → bar chart + "RETAIL is 2.7× SME"
- Show the top five customers by transaction value → top-5 bar chart
- What is the overall approval rate? → KPI card
- Monthly transaction value for SME customers in 2026 → filtered line chart
- Top rejection reasons · Customers by region · Total UPI transaction value in 2026

## Assumptions

- **Rejection/approval rate** = rejected (approved) ÷ *decided* applications (approved + rejected);
  pending applications are excluded. Rates are percentages 0–100 rounded to 2 decimals.
- **Transaction value** = sum of all transaction amounts (credits and debits) in INR.
- Onboarding applications come from existing customers; the application's segment is the customer's.
- Transactions are attributed to the customer's home branch; applications can be submitted at
  another branch (about 15%).
- Branch/customer/city filter values are matched exactly (case-sensitive); enum values are
  case-insensitive.
- Single-user demo: no authentication.

## Completed functionality

- Chat UI with suggestions, loading dots, auto-scroll, clear conversation, API-unreachable banner and
  an active-planner badge.
- Natural language → validated plan → parameterised SQL → result, for 4 datasets.
- Text answers, KPI cards, tables (numbers right-aligned), bar and line charts (compact ₹ axis,
  angled long labels, legends for multiple series), tabs to switch views, truncation note, and a
  "Show generated query" panel (planner, dataset, SQL, params).
- Copy the answer, CSV (formula-injection safe), JSON, or the visual as PNG (clipboard, with a download
  fallback); success shows in green, failure in red.
- Mock planner plus an optional real LLM with retries, self-repair and graceful fallback.
- Consistent error envelopes with details and clickable suggestions.
- 83 automated tests (validator, compiler/executor, formatter, mock planner, LLM planner with stubbed
  fetch, Supertest API, seed, shared formatting, client exporters).

## Known limitations

- The mock planner is keyword-based: it handles the common phrasings above but not arbitrary
  language, negation or multi-step questions.
- One query per question: no joins across datasets (e.g. rejection rate vs transaction value), no
  derived metrics, no follow-up questions that reuse earlier context.
- Filters are AND-only, with no free-text fuzzy matching of branch or customer names.
- SQLite file DB with synthetic data; there is no pagination beyond `MAX_ROWS` (results are flagged
  as truncated).
- The rate limiter is in-memory per process.
- Copying images needs a secure context (localhost or HTTPS) and browser support; otherwise the PNG
  is downloaded.

## Productionisation

- **Database**: Postgres (or the warehouse) behind a **read replica**, connecting with a dedicated
  **read-only role** limited to analytics views; statement timeouts and row limits enforced in the DB.
- **Identity & access**: SSO (OIDC/SAML) with **RBAC** for which datasets/metrics a role may use,
  enforced in the catalog and validator; **row-level security** (e.g. branch managers only see their
  branch) in the database.
- **Audit trail**: persist question → planner → plan → validated plan → SQL + params → row count →
  user/request id, for compliance and debugging.
- **Observability**: OpenTelemetry traces across planner/validator/compiler/DB, metrics for LLM latency,
  fallback rate and validation failures, and structured JSON logs with request ids.
- **LLM quality**: an **eval suite** of question → expected plan pairs run in CI against each prompt or
  model change; track validation-failure and self-repair rates; cache plans for repeated questions;
  keep secrets in a secret manager.
- **Delivery**: Docker images for the API and static client, CI (typecheck, test, build, dependency
  and secret scanning), HTTPS behind a gateway, shared rate limiting (Redis), CSP for the client,
  and blue/green deploys.

## AI tools used and personal decisions

**AI tools used**: Cursor (agent mode, Claude) generated most of the code, tests and this README from
a detailed specification that I wrote. I reviewed the output, ran the tests, typecheck and build,
and checked the app manually in the browser.

**Decisions I made myself** (written into that specification before any code was generated):

- The core safety architecture: the AI returns a constrained JSON plan rather than SQL, with a semantic
  catalog as the only source of SQL, plus a strict schema, semantic validator, parameterised compiler,
  read-only executor and read-only connection as independent layers.
- Generating answer text from the rows instead of the LLM, so numbers can't be hallucinated.
- A deterministic mock planner as both the zero-config default and the LLM fallback, an
  OpenAI-compatible LLM over plain fetch, self-repair from validator errors, and typed errors with
  user-facing fallback notices.
- The data model, deterministic seeding with fixed seed and date window, and the metric definitions
  (for example excluding pending applications from rates).
- The stack (npm workspaces with shared types, Express 5 + better-sqlite3, React 19 + Vite + Recharts),
  the error/response envelope and error codes, dependency injection via `createApp` for testing, and
  the required test coverage (including malicious-planner and no-leak tests).
- Security choices: helmet, origin-restricted CORS, rate limiting, body-size limits, no stack traces,
  and CSV formula-injection protection.
