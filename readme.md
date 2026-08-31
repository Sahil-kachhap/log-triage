# LogTriage
API error log analysis & root-cause dashboard.


https://github.com/user-attachments/assets/357a1c05-41f6-4e8e-acd9-2acf12f96769


<img width="1507" height="867" alt="image" src="https://github.com/user-attachments/assets/0a2cb39c-b299-4edc-90ad-40aadae02f07" />


## Problem statement

When an API starts throwing errors, the first question is never "is
something broken" — it's "what, specifically, and is it one thing or
several." A raw error count doesn't answer that: a spike on one endpoint
can be a one-off vendor outage, a recurring pattern can hide behind a
low overall error rate, and neither shows up by staring at logs
line-by-line. LogTriage ingests API error logs into PostgreSQL and runs a
small set of hand-written SQL queries — frequency by endpoint, error
volume over time, latency-vs-failure correlation, and two purpose-built
queries that separate systemic recurring problems from isolated
incidents — then serves the results through a thin API and a dashboard,
so triage starts from "here's what's actually happening" instead of a
wall of log lines.

This is a portfolio project: the SQL is the deliverable, written by hand
and commented to explain not just what each query does but what a support
engineer would do next with the answer. The dashboard and API exist to
make that SQL runnable and visible, not to be the point of the project.

## Architecture

```
generate_logs.js → logs.csv → ingest.js → PostgreSQL → analysis_queries.sql
                                                │
                                        api/server.js (Express)
                                                │
                                     frontend/ (React + Recharts)
```

- **PostgreSQL** — a single `logs` table (id, request_id, timestamp,
  endpoint, http_status_code, response_time_ms, error_message), indexed
  for the access patterns the analysis queries actually use. Schema in
  `db/schema.sql`.
- **Data generation** — `scripts/generate_logs.js` produces a seeded,
  reproducible synthetic dataset (~8,000 rows over 7 days) with three
  deliberate patterns baked in: a recurring nightly failure window, a
  latency/failure correlation across the whole dataset, and one sharp
  single-incident spike. See `ROOT_CAUSE_ANALYSIS.md` for what those
  patterns actually are.
- **Ingestion** — `scripts/ingest.js` bulk-loads the CSV into Postgres
  using batched, parameterized multi-row `INSERT`s inside a single
  transaction — no ORM, no row-by-row inserts.
- **Analysis queries** — `db/analysis_queries.sql` is the core
  deliverable: five standalone, commented queries, meant to be read and
  run on their own (`psql -f db/analysis_queries.sql`), not just called
  from application code.
- **API** — `api/server.js`, a thin Express app with one route per query
  (`api/queries.js` holds the executable SQL, mirrored from
  `db/analysis_queries.sql`). No ORM, no business logic beyond running
  the query and returning JSON.
- **Dashboard** — `frontend/`, a single-page Vite + React + Recharts app,
  no auth, no routing, styled with Tailwind CSS v4.

Tech stack: PostgreSQL, Node.js + Express, React + Recharts + Tailwind,
Docker Compose for local Postgres.

## Running it locally

**Prerequisites:** Docker Desktop, Node.js 18+.

```bash
# 1. Install root dependencies (scripts + API)
npm install

# 2. Set up environment variables
cp .env.example .env

# 3. Start Postgres (auto-applies db/schema.sql on first boot)
docker compose up -d
docker compose logs postgres --tail 20   # confirm it started cleanly

# 4. Generate the synthetic dataset (already included, but regenerate anytime)
node scripts/generate_logs.js 8000 data/logs.csv

# 5. Load it into Postgres
node scripts/ingest.js --truncate

# 6. Start the API
npm run api   # http://localhost:4000 — check with curl http://localhost:4000/health

# 7. In a separate terminal, start the dashboard
cd frontend
npm install
npm run dev   # http://localhost:5174
```

### Troubleshooting

- **`password authentication failed` from `ingest.js` or the API, even
  with correct `.env` credentials:** almost always means something else
  on your machine is also listening on port 5432 — commonly a native
  Postgres install running as a background service, intercepting the
  connection before it reaches the Docker container. Check with
  `netstat -ano | findstr :5432` (Windows) or `lsof -i :5432`
  (macOS/Linux); if more than one process is listed, stop the non-Docker
  one, or remap `docker-compose.yml` to a different host port (e.g.
  `"5433:5432"`) and update `PGPORT` in `.env` to match.
- **Schema changes not taking effect:** Postgres only runs
  `docker-entrypoint-initdb.d/01-schema.sql` the first time a volume is
  created. After editing `db/schema.sql`, force a re-init with
  `docker compose down -v && docker compose up -d` (the `-v` deletes the
  volume — you'll need to re-run `ingest.js` afterward).
- **Dashboard shows "Couldn't load data from the API":** confirm the API
  is actually running (`npm run api`) and reachable at the URL the
  frontend expects (`VITE_API_BASE_URL`, defaults to
  `http://localhost:4000`).

## Findings

Two distinct root causes are hiding inside one aggregate error rate:
`/api/checkout` has a **recurring** nightly failure window (2–4am,
33.3% failure rate vs. 2.3% baseline, same error signature four nights
running), while `/api/payments` had a **single isolated incident** (a
step-change spike from 0 to 84 errors in one hour, tied to one downstream
timeout). Failed requests also run ~7x slower than successful ones across
the board, which is itself a diagnostic clue, not just a symptom.

Full write-up, including the investigation steps an engineer would
actually take for each pattern: **[ROOT_CAUSE_ANALYSIS.md](./ROOT_CAUSE_ANALYSIS.md)**.

## Project structure

```
logtriage/
├── README.md
├── ROOT_CAUSE_ANALYSIS.md
├── docker-compose.yml
├── package.json
├── .env.example
├── db/
│   ├── schema.sql
│   └── analysis_queries.sql
├── data/
│   └── logs.csv
├── scripts/
│   ├── generate_logs.js
│   └── ingest.js
├── api/
│   ├── db.js
│   ├── queries.js
│   └── server.js
└── frontend/
    ├── package.json
    ├── vite.config.js
    └── src/
        ├── App.jsx
        ├── api.js
        ├── format.js
        ├── styles.css
        └── components/
```
