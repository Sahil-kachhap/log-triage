/**
 * LogTriage synthetic log generator
 * ----------------------------------
 * Produces a CSV of ~N rows of synthetic API request logs, spread over the
 * last 7 days, with three deliberate patterns baked in so the SQL analysis
 * queries have something real to find:
 *
 *   1. RECURRING WINDOW ISSUE: /api/checkout has an elevated failure rate
 *      every night between 02:00-04:00 (simulates a nightly batch job or
 *      cron contention problem).
 *
 *   2. LATENCY/FAILURE CORRELATION: failed requests are drawn from a
 *      slower response-time distribution than successful ones, across the
 *      whole dataset (not just the incident window).
 *
 *   3. SINGLE INCIDENT SPIKE: a specific error ("PaymentGatewayTimeout" on
 *      /api/payments) spikes sharply during one ~90 minute window on one
 *      day, simulating a one-off incident (e.g. a downstream vendor
 *      outage) rather than a systemic pattern.
 *
 * Usage: node generate_logs.js [rowCount] [outFile]
 *   node generate_logs.js 8000 ../data/logs.csv
 */

const fs = require("fs");
const path = require("path");

// ---------------------------------------------------------------------------
// Seeded PRNG (mulberry32) so runs are reproducible for debugging/demo.
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20260831);

function randInt(min, max) {
  return Math.floor(rand() * (max - min + 1)) + min;
}
function pick(arr) {
  return arr[Math.floor(rand() * arr.length)];
}
function pickWeighted(items) {
  // items: [[value, weight], ...]
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [value, weight] of items) {
    if (r < weight) return value;
    r -= weight;
  }
  return items[items.length - 1][0];
}
// Approximate log-normal-ish draw for response times: mostly clustered near
// `median`, with a right tail out to `max`.
function skewedLatency(median, max) {
  const u = rand();
  const v = rand();
  // Box-Muller-ish skew: square a uniform draw to bias toward the low end,
  // then stretch toward max with small probability.
  const base = median * (0.4 + u * 1.2);
  const tail = v > 0.92 ? (max - base) * rand() : 0;
  return Math.max(5, Math.round(base + tail));
}
function uuid() {
  // Not cryptographically meaningful — just unique enough for a request id.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (rand() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const ROW_COUNT = parseInt(process.argv[2], 10) || 8000;
const OUT_FILE = process.argv[3] || path.join(__dirname, "..", "data", "logs.csv");

const DAYS_BACK = 7;
const NOW = new Date("2026-08-31T09:00:00Z"); // fixed "now" for reproducibility
const START = new Date(NOW.getTime() - DAYS_BACK * 24 * 60 * 60 * 1000);

// Endpoints with a baseline "difficulty" weight (higher = more traffic) and
// a baseline failure rate. /api/checkout's baseline is intentionally
// ordinary — its failure spike only shows up in the 2-4am window, which is
// the pattern the queries are meant to surface.
const ENDPOINTS = [
  { path: "/api/login", trafficWeight: 14, baseFailRate: 0.04 },
  { path: "/api/logout", trafficWeight: 6, baseFailRate: 0.01 },
  { path: "/api/signup", trafficWeight: 5, baseFailRate: 0.06 },
  { path: "/api/checkout", trafficWeight: 10, baseFailRate: 0.03 },
  { path: "/api/cart", trafficWeight: 12, baseFailRate: 0.02 },
  { path: "/api/orders", trafficWeight: 9, baseFailRate: 0.03 },
  { path: "/api/orders/:id", trafficWeight: 8, baseFailRate: 0.035 },
  { path: "/api/products", trafficWeight: 15, baseFailRate: 0.015 },
  { path: "/api/products/:id", trafficWeight: 11, baseFailRate: 0.02 },
  { path: "/api/users/:id", trafficWeight: 7, baseFailRate: 0.025 },
  { path: "/api/payments", trafficWeight: 6, baseFailRate: 0.03 },
  { path: "/api/search", trafficWeight: 9, baseFailRate: 0.02 },
];
const TOTAL_TRAFFIC_WEIGHT = ENDPOINTS.reduce((s, e) => s + e.trafficWeight, 0);

// Error message pools per status code, generic across endpoints, plus a
// couple of endpoint-specific ones used for the incident spike below.
const ERROR_MESSAGES = {
  400: ["ValidationError: missing required field", "MalformedRequestBody", "InvalidQueryParameter"],
  401: ["Unauthorized: invalid or expired token", "MissingAuthHeader"],
  404: ["ResourceNotFound", "RouteNotFound"],
  500: ["InternalServerError: unhandled exception", "DatabaseConnectionTimeout", "NullPointerException in handler"],
  503: ["ServiceUnavailable: upstream dependency down", "ConnectionPoolExhausted"],
};

// Pattern 1: recurring nightly failure window for /api/checkout.
const NIGHT_WINDOW_START_HOUR = 2;
const NIGHT_WINDOW_END_HOUR = 4; // exclusive
const NIGHT_WINDOW_FAIL_RATE = 0.32; // vs ~3% baseline
const NIGHT_WINDOW_ENDPOINT = "/api/checkout";
const NIGHT_WINDOW_ERROR = "DatabaseConnectionTimeout"; // consistent root cause signature

// Pattern 3: single incident spike — pick a day 4 (of 7) and a 90-minute
// window, sharp spike of PaymentGatewayTimeout on /api/payments.
const INCIDENT_DAY_OFFSET = 4; // days after START
const INCIDENT_START_HOUR = 14;
const INCIDENT_START_MIN = 15;
const INCIDENT_DURATION_MIN = 90;
const INCIDENT_ENDPOINT = "/api/payments";
const INCIDENT_ERROR = "PaymentGatewayTimeout";
const INCIDENT_FAIL_RATE = 0.85; // most payments requests fail during the window
const incidentStart = new Date(START.getTime() + INCIDENT_DAY_OFFSET * 24 * 60 * 60 * 1000);
incidentStart.setUTCHours(INCIDENT_START_HOUR, INCIDENT_START_MIN, 0, 0);
const incidentEnd = new Date(incidentStart.getTime() + INCIDENT_DURATION_MIN * 60 * 1000);

function isInNightWindow(date) {
  const h = date.getUTCHours();
  return h >= NIGHT_WINDOW_START_HOUR && h < NIGHT_WINDOW_END_HOUR;
}
function isInIncidentWindow(date) {
  return date >= incidentStart && date < incidentEnd;
}

function randomTimestamp() {
  const offsetMs = rand() * (NOW.getTime() - START.getTime());
  return new Date(START.getTime() + offsetMs);
}

function chooseEndpoint() {
  let r = rand() * TOTAL_TRAFFIC_WEIGHT;
  for (const e of ENDPOINTS) {
    if (r < e.trafficWeight) return e;
    r -= e.trafficWeight;
  }
  return ENDPOINTS[ENDPOINTS.length - 1];
}

function generateRow() {
  const ts = randomTimestamp();
  const endpointCfg = chooseEndpoint();
  const endpoint = endpointCfg.path;

  let failRate = endpointCfg.baseFailRate;
  let forcedError = null;

  if (endpoint === NIGHT_WINDOW_ENDPOINT && isInNightWindow(ts)) {
    failRate = NIGHT_WINDOW_FAIL_RATE;
    forcedError = NIGHT_WINDOW_ERROR;
  }
  if (endpoint === INCIDENT_ENDPOINT && isInIncidentWindow(ts)) {
    failRate = INCIDENT_FAIL_RATE;
    forcedError = INCIDENT_ERROR;
  }

  const failed = rand() < failRate;

  let status, errorMessage, responseTime;
  if (!failed) {
    status = pickWeighted([
      [200, 85],
      [201, 15],
    ]);
    errorMessage = "";
    responseTime = skewedLatency(140, 900); // successful requests: fast, occasional slow tail
  } else {
    if (forcedError) {
      status = forcedError === INCIDENT_ERROR ? 503 : 500;
      errorMessage = forcedError;
    } else {
      status = pickWeighted([
        [400, 30],
        [401, 20],
        [404, 20],
        [500, 20],
        [503, 10],
      ]);
      errorMessage = pick(ERROR_MESSAGES[status]);
    }
    // Failed requests skew slower — this is the latency/failure correlation
    // pattern queries 3 is meant to surface. Timeouts/pool exhaustion in
    // particular run hot.
    const isTimeoutLike = errorMessage.toLowerCase().includes("timeout") || errorMessage.toLowerCase().includes("pool");
    responseTime = isTimeoutLike ? skewedLatency(1400, 5000) : skewedLatency(650, 3000);
  }

  return {
    request_id: uuid(),
    timestamp: ts.toISOString(),
    endpoint,
    http_status_code: status,
    response_time_ms: responseTime,
    error_message: errorMessage,
  };
}

function csvEscape(val) {
  const s = String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// Incident window would otherwise only get a couple of requests by chance
// (payments is low-traffic), which wouldn't read as a spike in an hourly
// aggregation. Real incidents also usually come with a volume bump (client
// retries, queued requests draining), so we inject an explicit burst on top
// of the baseline random traffic to make the spike clearly visible in the
// per-hour and spike-detection queries.
const INCIDENT_BURST_COUNT = 220;

function generateIncidentBurstRow() {
  const offsetMs = rand() * (incidentEnd.getTime() - incidentStart.getTime());
  const ts = new Date(incidentStart.getTime() + offsetMs);
  const failed = rand() < INCIDENT_FAIL_RATE;
  let status, errorMessage, responseTime;
  if (failed) {
    status = 503;
    errorMessage = INCIDENT_ERROR;
    responseTime = skewedLatency(1400, 5000);
  } else {
    status = pickWeighted([[200, 85], [201, 15]]);
    errorMessage = "";
    responseTime = skewedLatency(140, 900);
  }
  return {
    request_id: uuid(),
    timestamp: ts.toISOString(),
    endpoint: INCIDENT_ENDPOINT,
    http_status_code: status,
    response_time_ms: responseTime,
    error_message: errorMessage,
  };
}

function main() {
  const rows = [];
  for (let i = 0; i < ROW_COUNT; i++) rows.push(generateRow());
  for (let i = 0; i < INCIDENT_BURST_COUNT; i++) rows.push(generateIncidentBurstRow());
  rows.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  const header = ["request_id", "timestamp", "endpoint", "http_status_code", "response_time_ms", "error_message"];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(header.map((h) => csvEscape(r[h])).join(","));
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, lines.join("\n") + "\n");

  // ---- Summary stats printed to stdout for sanity-checking ----
  const total = rows.length;
  const failedRows = rows.filter((r) => r.http_status_code >= 400);
  const nightCheckoutRows = rows.filter((r) => r.endpoint === NIGHT_WINDOW_ENDPOINT && isInNightWindow(new Date(r.timestamp)));
  const nightCheckoutFailed = nightCheckoutRows.filter((r) => r.http_status_code >= 400);
  const dayCheckoutRows = rows.filter((r) => r.endpoint === NIGHT_WINDOW_ENDPOINT && !isInNightWindow(new Date(r.timestamp)));
  const dayCheckoutFailed = dayCheckoutRows.filter((r) => r.http_status_code >= 400);
  const incidentRows = rows.filter((r) => r.endpoint === INCIDENT_ENDPOINT && isInIncidentWindow(new Date(r.timestamp)));
  const incidentFailed = incidentRows.filter((r) => r.error_message === INCIDENT_ERROR);
  const avgLatencyOk = rows.filter((r) => r.http_status_code < 400).reduce((s, r) => s + r.response_time_ms, 0) / (total - failedRows.length);
  const avgLatencyFail = failedRows.reduce((s, r) => s + r.response_time_ms, 0) / failedRows.length;

  console.log(`Wrote ${total} rows to ${OUT_FILE}\n`);
  console.log("---- Sanity check summary ----");
  console.log(`Overall failure rate: ${((failedRows.length / total) * 100).toFixed(2)}%`);
  console.log(`Avg latency (2xx):     ${avgLatencyOk.toFixed(0)}ms`);
  console.log(`Avg latency (4xx/5xx): ${avgLatencyFail.toFixed(0)}ms`);
  console.log(`\n/api/checkout 2-4am window: ${nightCheckoutRows.length} requests, ${((nightCheckoutFailed.length / (nightCheckoutRows.length || 1)) * 100).toFixed(1)}% failed`);
  console.log(`/api/checkout other hours:  ${dayCheckoutRows.length} requests, ${((dayCheckoutFailed.length / (dayCheckoutRows.length || 1)) * 100).toFixed(1)}% failed`);
  console.log(`\nIncident window (${incidentStart.toISOString()} - ${incidentEnd.toISOString()}):`);
  console.log(`/api/payments requests in window: ${incidentRows.length}, ${incidentFailed.length} tagged '${INCIDENT_ERROR}'`);

  console.log("\n---- First 8 rows ----");
  rows.slice(0, 8).forEach((r) => console.log(JSON.stringify(r)));
}

main();