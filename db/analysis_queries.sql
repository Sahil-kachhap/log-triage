-- ============================================================================
-- LogTriage: Analysis queries
-- ============================================================================
-- Five standalone queries for triaging production API errors. Each is
-- commented with the question it answers and what a support engineer
-- would actually do next with the result — these are meant to be read and
-- run on their own (e.g. via psql), not just imported by application code.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. ERROR FREQUENCY BY ENDPOINT
-- ----------------------------------------------------------------------------
-- Question: which endpoints are generating the most failures, in absolute
-- terms and as a share of their own traffic?
--
-- Next step for an engineer: total error count alone is misleading — a
-- high-traffic endpoint will naturally produce more raw errors than a
-- low-traffic one even if it's healthier. error_rate_pct is what actually
-- tells you where to look first. Start triage at the top of this list,
-- but sanity-check total_requests before assuming a high count means
-- something is on fire.

SELECT
    endpoint,
    COUNT(*) FILTER (WHERE http_status_code >= 400) AS error_count,
    COUNT(*) AS total_requests,
    ROUND(
        100.0 * COUNT(*) FILTER (WHERE http_status_code >= 400) / COUNT(*),
        2
    ) AS error_rate_pct
FROM logs
GROUP BY endpoint
ORDER BY error_count DESC;


-- ----------------------------------------------------------------------------
-- 2. ERRORS PER HOUR OVER TIME
-- ----------------------------------------------------------------------------
-- Question: is the overall error volume flat over the week, or does it
-- cluster around specific times (time-of-day pattern, or a one-time
-- spike)?
--
-- Next step for an engineer: eyeball this as a line chart (see the
-- /api/errors/by-hour endpoint + dashboard). A sawtooth pattern repeating
-- at the same hour each day points to a scheduled job, cron contention,
-- or a traffic-pattern-triggered bug. A single tall isolated bar points to
-- a one-off incident (deploy, upstream outage) — cross-reference that
-- timestamp against your deploy log / incident channel.

SELECT
    DATE_TRUNC('hour', timestamp) AS hour_bucket,
    COUNT(*) FILTER (WHERE http_status_code >= 400) AS error_count,
    COUNT(*) AS total_requests
FROM logs
GROUP BY hour_bucket
ORDER BY hour_bucket;


-- ----------------------------------------------------------------------------
-- 3. LATENCY VS FAILURE CORRELATION
-- ----------------------------------------------------------------------------
-- Question: do failed requests tend to run slower than successful ones?
-- If so, that's evidence errors are timeout/resource-exhaustion driven
-- rather than pure validation/logic errors, which fail fast.
--
-- Next step for an engineer: a big gap between avg/p95 latency on the
-- failed side (as you'll see here) points toward downstream dependency
-- slowness, connection pool exhaustion, or timeouts — check APM traces
-- for slow spans, not application logic. A small gap instead points
-- toward client-input errors (400/401) that fail immediately regardless
-- of backend health.

SELECT
    CASE WHEN http_status_code >= 400 THEN 'failed' ELSE 'succeeded' END AS outcome,
    COUNT(*) AS request_count,
    ROUND(AVG(response_time_ms)) AS avg_response_time_ms,
    ROUND(
        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY response_time_ms)
    ) AS p95_response_time_ms
FROM logs
GROUP BY outcome
ORDER BY outcome;


-- ----------------------------------------------------------------------------
-- 4. REPEAT OFFENDERS: SYSTEMIC VS ONE-OFF
-- ----------------------------------------------------------------------------
-- Question: which endpoints have error bursts that show up in more than
-- one distinct time window (systemic, recurring problem) versus just a
-- single isolated burst (one-off incident)?
--
-- Method: bucket errors by endpoint + hour, compute each endpoint's own
-- average errors-per-hour as a baseline, then flag hours where that
-- endpoint's error count is at least 3x its own baseline (a floor of 3
-- errors avoids flagging noise like "1 error became 2 errors"). Endpoints
-- flagged in multiple distinct hours are recurring; endpoints flagged in
-- exactly one hour are a single incident.
--
-- Next step for an engineer: for endpoints with elevated_window_count > 1,
-- look at what those windows have in common (same hour of day? same error
-- message? see if a scheduled job or cron overlaps). For
-- elevated_window_count = 1, treat it as a point-in-time incident —
-- correlate that one window against deploys/upstream status pages rather
-- than looking for a recurring root cause.

WITH hourly_errors AS (
    SELECT
        endpoint,
        DATE_TRUNC('hour', timestamp) AS hour_bucket,
        COUNT(*) FILTER (WHERE http_status_code >= 400) AS error_count
    FROM logs
    GROUP BY endpoint, hour_bucket
),
endpoint_baseline AS (
    SELECT
        endpoint,
        AVG(error_count) AS avg_errors_per_hour
    FROM hourly_errors
    GROUP BY endpoint
),
flagged_windows AS (
    SELECT
        h.endpoint,
        h.hour_bucket,
        h.error_count,
        ROUND(b.avg_errors_per_hour, 2) AS endpoint_avg_errors_per_hour
    FROM hourly_errors h
    JOIN endpoint_baseline b USING (endpoint)
    WHERE h.error_count >= GREATEST(b.avg_errors_per_hour * 3, 3)
)
SELECT
    endpoint,
    COUNT(*) AS elevated_window_count,
    ARRAY_AGG(hour_bucket ORDER BY hour_bucket) AS elevated_windows,
    MAX(endpoint_avg_errors_per_hour) AS endpoint_baseline_errors_per_hour
FROM flagged_windows
GROUP BY endpoint
ORDER BY elevated_window_count DESC, endpoint;


-- ----------------------------------------------------------------------------
-- 5. SPIKE DETECTION (HOUR-OVER-HOUR)
-- ----------------------------------------------------------------------------
-- Question: for each endpoint, which specific hours saw error counts jump
-- sharply compared to the immediately preceding hour? This catches sudden
-- onset even for endpoints whose overall baseline (query 4) isn't
-- unusual — a slow-building trend won't show up here, but a sharp step
-- change will.
--
-- Method: LAG() to pull each hour's error count alongside the same
-- endpoint's previous hour (note: "previous" here means the previous hour
-- that endpoint had *any* traffic, not necessarily the literal prior
-- clock hour — low-traffic endpoints have gaps, and comparing to the last
-- active hour is more meaningful than comparing to a hollow zero row).
-- A hop is flagged when the count at least doubles, OR when it jumps from
-- zero errors to a meaningful number (a plain ">= 2x" check silently
-- ignores 0-to-N jumps, since anything divided by zero is undefined —
-- exactly the case an incident's *first* hour usually looks like). A
-- floor of 5 errors in the current hour avoids flagging noise like
-- "1 error became 2" as a spike.
--
-- Next step for an engineer: these rows are your incident start markers.
-- The earliest flagged hour for a given cluster of consecutive flagged
-- hours is roughly when the problem began — check what changed right
-- before that timestamp (deploy, config change, upstream dependency
-- status). A NULL growth_ratio means the previous hour had zero errors —
-- that's a "came out of nowhere" signal, arguably more urgent than a
-- numeric ratio.

WITH hourly_errors AS (
    SELECT
        endpoint,
        DATE_TRUNC('hour', timestamp) AS hour_bucket,
        COUNT(*) FILTER (WHERE http_status_code >= 400) AS error_count
    FROM logs
    GROUP BY endpoint, hour_bucket
),
with_previous_hour AS (
    SELECT
        endpoint,
        hour_bucket,
        error_count,
        LAG(error_count) OVER (PARTITION BY endpoint ORDER BY hour_bucket) AS prev_hour_error_count
    FROM hourly_errors
)
SELECT
    endpoint,
    hour_bucket,
    prev_hour_error_count,
    error_count AS this_hour_error_count,
    ROUND(error_count::NUMERIC / NULLIF(prev_hour_error_count, 0), 2) AS growth_ratio
FROM with_previous_hour
WHERE prev_hour_error_count IS NOT NULL
  AND error_count >= 5
  AND (prev_hour_error_count = 0 OR error_count >= prev_hour_error_count * 2)
ORDER BY hour_bucket;