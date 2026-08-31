/**
 * LogTriage API
 * ----------------------------------
 * Thin Express layer: one route per analysis query, no ORM, no business
 * logic beyond running the query and returning rows as JSON. The queries
 * themselves (and the reasoning behind them) live in db/analysis_queries.sql;
 * api/queries.js just holds the executable copies.
 */

const express = require("express");
const cors = require("cors");
const pool = require("./db");
const queries = require("./queries");

const app = express();
app.use(cors());

// Wraps a query so every route shares the same execute-and-respond
// pattern and the same error handling, without pulling in a framework.
function makeHandler(sql) {
  return async (req, res) => {
    try {
      const result = await pool.query(sql);
      res.json(result.rows);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  };
}

app.get("/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  } catch (err) {
    res.status(500).json({ status: "error", error: err.message });
  }
});

app.get("/api/errors/by-endpoint", makeHandler(queries.byEndpoint));
app.get("/api/errors/by-hour", makeHandler(queries.byHour));
app.get("/api/errors/latency-correlation", makeHandler(queries.latencyCorrelation));
app.get("/api/errors/repeat-offenders", makeHandler(queries.repeatOffenders));
app.get("/api/errors/spikes", makeHandler(queries.spikes));

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`LogTriage API listening on http://localhost:${PORT}`);
});