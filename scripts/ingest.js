/**
 * LogTriage ingestion script
 * ----------------------------------
 * Reads the generated log CSV and bulk-loads it into the `logs` table
 * using batched, parameterized multi-row INSERTs (not row-by-row), wrapped
 * in a single transaction so a mid-run failure doesn't leave a half-loaded
 * table.
 *
 * Usage:
 *   node ingest.js [csvPath] [--truncate]
 *
 *   csvPath      defaults to ../data/logs.csv (relative to this script)
 *   --truncate   empties the logs table first, so re-running the script
 *                after regenerating data doesn't just skip everything via
 *                the ON CONFLICT guard below
 *
 * Reads DB connection settings from environment variables (PGHOST, PGPORT,
 * PGUSER, PGPASSWORD, PGDATABASE), loaded from a .env file at the project
 * root via dotenv. These are the same names the `pg` package's Pool()
 * reads by default when no explicit config is passed, so this script
 * intentionally does not pass an explicit config object.
 */

const fs = require("fs");
const path = require("path");
const { parse } = require("csv-parse/sync");
const { Pool } = require("pg");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), override: true });

const BATCH_SIZE = 500;
const COLUMNS = ["request_id", "timestamp", "endpoint", "http_status_code", "response_time_ms", "error_message"];

function parseArgs() {
  const args = process.argv.slice(2);
  const truncate = args.includes("--truncate");
  const positional = args.filter((a) => !a.startsWith("--"));
  const csvPath = positional[0] || path.join(__dirname, "..", "data", "logs.csv");
  return { csvPath, truncate };
}

function readRows(csvPath) {
  const raw = fs.readFileSync(csvPath, "utf8");
  const records = parse(raw, {
    columns: true,
    skip_empty_lines: true,
  });
  // Normalize the empty-string error_message from CSV into NULL so it
  // matches the "nullable, only set on failure" schema intent rather than
  // storing empty strings for successful requests.
  return records.map((r) => ({
    request_id: r.request_id,
    timestamp: r.timestamp,
    endpoint: r.endpoint,
    http_status_code: parseInt(r.http_status_code, 10),
    response_time_ms: parseInt(r.response_time_ms, 10),
    error_message: r.error_message === "" ? null : r.error_message,
  }));
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// Builds a parameterized multi-row INSERT for one batch, e.g.
//   INSERT INTO logs (request_id, timestamp, endpoint, http_status_code, response_time_ms, error_message)
//   VALUES ($1,$2,$3,$4,$5,$6), ($7,$8,$9,$10,$11,$12), ...
//   ON CONFLICT (request_id) DO NOTHING
// ON CONFLICT DO NOTHING makes re-running the script against
// already-loaded data safe (skips rows whose request_id already exists)
// rather than erroring out on the unique constraint.
function buildInsert(batch) {
  const values = [];
  const rowPlaceholders = batch.map((row, i) => {
    const base = i * COLUMNS.length;
    const placeholders = COLUMNS.map((_, j) => `$${base + j + 1}`);
    COLUMNS.forEach((col) => values.push(row[col]));
    return `(${placeholders.join(",")})`;
  });
  const sql = `
    INSERT INTO logs (${COLUMNS.join(", ")})
    VALUES ${rowPlaceholders.join(", ")}
    ON CONFLICT (request_id) DO NOTHING
  `;
  return { sql, values };
}

async function main() {
  const { csvPath, truncate } = parseArgs();

  if (!fs.existsSync(csvPath)) {
    console.error(`CSV file not found: ${csvPath}`);
    console.error(`Generate it first with: node scripts/generate_logs.js`);
    process.exit(1);
  }

  const rows = readRows(csvPath);
  console.log(`Read ${rows.length} rows from ${csvPath}`);

  const pool = new Pool();
  const client = await pool.connect();

  const startedAt = Date.now();
  let insertedCount = 0;

  try {
    await client.query("BEGIN");

    if (truncate) {
      console.log("--truncate passed: clearing logs table first");
      await client.query("TRUNCATE TABLE logs RESTART IDENTITY");
    }

    const batches = chunk(rows, BATCH_SIZE);
    for (let i = 0; i < batches.length; i++) {
      const { sql, values } = buildInsert(batches[i]);
      const result = await client.query(sql, values);
      insertedCount += result.rowCount;
      process.stdout.write(`\rBatch ${i + 1}/${batches.length} (${insertedCount} rows inserted so far)`);
    }
    process.stdout.write("\n");

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("\nIngestion failed, transaction rolled back:", err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
  const skipped = rows.length - insertedCount;

  console.log("\n---- Ingestion summary ----");
  console.log(`Rows read from CSV:     ${rows.length}`);
  console.log(`Rows inserted:          ${insertedCount}`);
  console.log(`Rows skipped (dupes):   ${skipped}`);
  console.log(`Elapsed:                ${elapsedSec}s`);
}

main().catch((err) => {
  console.error("Unexpected error:", err);
  process.exit(1);
});