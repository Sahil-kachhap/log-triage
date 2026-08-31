/**
 * These queries are the exact, tested SQL from db/analysis_queries.sql —
 * see that file for the full commentary on what question each one answers
 * and what a support engineer would do with the result. Kept here as
 * plain strings (not re-derived at request time) so the API stays thin:
 * one query per route, no ORM, no query-building logic.
 *
 * If you edit a query, update both places — db/analysis_queries.sql is
 * the documented reference copy meant to be read and run standalone;
 * this file is what the API actually executes.
 */

const byEndpoint = `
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
`;

const byHour = `
  SELECT
      DATE_TRUNC('hour', timestamp) AS hour_bucket,
      COUNT(*) FILTER (WHERE http_status_code >= 400) AS error_count,
      COUNT(*) AS total_requests
  FROM logs
  GROUP BY hour_bucket
  ORDER BY hour_bucket;
`;

const latencyCorrelation = `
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
`;

const repeatOffenders = `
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
`;

const spikes = `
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
`;

module.exports = { byEndpoint, byHour, latencyCorrelation, repeatOffenders, spikes };