-- ============================================================================
-- LogTriage: PostgreSQL schema
-- ============================================================================
-- Single fact table holding one row per API request/response. Kept
-- deliberately denormalized (no separate "endpoints" or "errors" table)
-- because at this scale (thousands to low millions of rows) a flat,
-- well-indexed table is simpler to query and reason about than a
-- normalized schema would be, and every analysis query below reads
-- straight off this table.
-- ============================================================================

DROP TABLE IF EXISTS logs;

CREATE TABLE logs (
    id                  BIGSERIAL PRIMARY KEY,

    -- External correlation id from the originating request. Unique per
    -- request; useful for tying a row back to upstream logs/traces if this
    -- were a real system. Not used as the primary key because it's a
    -- string and the app-facing queries don't filter on it directly.
    request_id          TEXT NOT NULL,

    -- When the request was handled. This is the primary axis almost every
    -- triage question is asked along ("did things get worse over time?").
    timestamp           TIMESTAMPTZ NOT NULL,

    endpoint             TEXT NOT NULL,
    http_status_code     INTEGER NOT NULL,
    response_time_ms     INTEGER NOT NULL,

    -- Only populated for http_status_code >= 400. NULL for successful
    -- requests, which is what lets "WHERE error_message IS NOT NULL" double
    -- as a cheap failure filter in some queries.
    error_message        TEXT,

    CONSTRAINT logs_request_id_unique UNIQUE (request_id)
);

-- ----------------------------------------------------------------------------
-- Indexes
-- ----------------------------------------------------------------------------

-- Supports every time-bucketed query (errors-per-hour, spike detection,
-- repeat-offenders-by-window) since they all range-scan or GROUP BY on
-- timestamp. Also supports simple "give me the last N hours" lookups.
CREATE INDEX idx_logs_timestamp ON logs (timestamp);

-- Supports "error frequency by endpoint" and any query that filters or
-- groups by endpoint first (e.g. "show me everything for /api/checkout").
CREATE INDEX idx_logs_endpoint ON logs (endpoint);

-- Supports filtering to just the failures (http_status_code >= 400), which
-- almost every analysis query does before grouping by something else.
-- A plain btree index on the status code lets Postgres use a range scan
-- for ">= 400" instead of a sequential scan.
CREATE INDEX idx_logs_status_code ON logs (http_status_code);

-- Composite index tuned for the actual access pattern of the dashboard
-- queries: "for this endpoint, over this time range, which requests
-- failed?" Column order is (endpoint, timestamp) because endpoint is the
-- higher-selectivity, typically-equality-filtered column, and timestamp
-- is then range-scanned within each endpoint. This is what backs the
-- repeat-offenders and spike-detection queries, which both group by
-- (endpoint, time bucket).
CREATE INDEX idx_logs_endpoint_timestamp ON logs (endpoint, timestamp);