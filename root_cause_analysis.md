# Root Cause Analysis: API Error Patterns, Week of Aug 24–31, 2026

## Summary

Two distinct problems are hiding inside one aggregate error rate. Treating
them as the same problem would send an engineer down the wrong path for at
least one of them.

- **`/api/checkout` has a recurring nightly failure window.** Between
  02:00–04:00 UTC, its failure rate jumps to 33.3%, against a 2.3% failure
  rate the rest of the day. This isn't a fluke — it shows up on 4 of the 7
  nights in the dataset (Aug 25, 27, 30, 31), always in the same 1–2 hour
  band, always the same error signature (`DatabaseConnectionTimeout`).
  That's a **systemic, recurring** problem.
- **`/api/payments` had one sharp incident.** On Aug 28, between 14:00 and
  15:45 UTC, its error rate spiked from a normal ~1 error/hour to 84 errors
  in a single hour, then 103 the next, all tagged
  `PaymentGatewayTimeout`, before dropping straight back to baseline. This
  is a **one-off incident**, not a pattern — nothing like it appears on any
  other day.
- **Across the whole dataset, failed requests run ~7x slower than
  successful ones** (1,190ms avg vs. 169ms avg; p95 of 2,217ms vs. 407ms).
  That gap is the single strongest clue in this whole analysis: it points
  toward timeouts and resource exhaustion as the failure mode, not
  fast-failing validation errors (a bad request or an expired token fails
  in milliseconds, not seconds).

The rest of this document walks through how I'd investigate each pattern
as if this were a live incident, not just a chart to describe.

---

## Pattern 1: `/api/checkout`, nightly 02:00–04:00 window

### What the data shows

| | 02:00–04:00 UTC | All other hours |
|---|---|---|
| Requests | 54 | 684 |
| Failure rate | 33.3% | 2.3% |
| Error signature | `DatabaseConnectionTimeout` (consistently) | mixed |

Query 4 (`repeat-offenders`) flags this endpoint with 4 distinct elevated
windows against a baseline of 0.21 errors/hour — meaning error counts in
those windows are running at roughly 15–20x the endpoint's own normal
rate, not just "a bit worse than usual." Query 2 (`errors-per-hour`)
confirms the timing lines up night after night rather than clustering on
one date.

### How I'd investigate this as an engineer

The combination of **(a) a fixed, narrow overnight window** and **(b) a
single consistent error type** points away from "checkout has a bug" and
toward "something else that runs on a schedule is starving checkout of a
shared resource." `DatabaseConnectionTimeout` specifically means requests
couldn't get a connection from the pool in time — not that queries were
slow, but that there weren't enough connections to go around.

Concretely, I'd check, in this order:

1. **What else runs at 2–4am.** Nightly backups, `VACUUM`/`ANALYZE`
   maintenance jobs, batch reconciliation jobs, log rotation, or a cron-
   scheduled report are the usual suspects. If any of them touch the same
   database and run in that window, that's very likely the root cause —
   they're either holding connections open, taking table locks, or
   competing for the same connection pool as the app.
2. **Connection pool metrics during the window**, not just after the
   fact. `pg_stat_activity` row counts, active vs. idle connections, and
   whether the pool was ever fully saturated (`waiting` clients > 0) at
   the exact minutes the failures happened. If the pool maxes out reliably
   at those times, that confirms resource exhaustion rather than a query
   getting slow on its own.
3. **Whether checkout is special, or just unlucky.** Checkout is
   plausibly one of the more DB-heavy endpoints (writes, inventory checks,
   maybe a multi-table transaction), so it may just be the first endpoint
   to feel contention that's actually affecting the whole service at that
   hour. I'd check whether *other* endpoints also show a smaller uptick
   in the same window before concluding checkout itself is uniquely
   broken.
4. **Whether this correlates with a deploy or config change**, in case
   this is newer behavior rather than something that's "always" been
   there — check when this pattern started, not just that it exists in
   this week's data.

### Likely fix, pending confirmation of (1) and (2)

Reschedule the conflicting job outside checkout's low-but-nonzero
overnight traffic, or raise the connection pool size/timeout so brief
contention doesn't turn into outright failures. If neither is viable,
a retry-with-backoff on transient connection timeouts would at least
convert hard failures into slower-but-successful requests for the user.

---

## Pattern 2: `/api/payments`, single incident on Aug 28

### What the data shows

Query 5 (`spikes`) flags exactly one hour: 14:00 UTC on Aug 28, where
`/api/payments` went from **0 errors the previous hour to 84 errors**,
with no gradual ramp-up — a step change, not a trend. The next hour held
at 103 errors before the endpoint returned to its normal baseline of
roughly 1 error/hour. Every failure in that window carries the same
message: `PaymentGatewayTimeout`.

Query 4 also flags this endpoint, but with only 2 elevated windows — both
on the same day, back to back. That's the signature of one contiguous
incident that happened to straddle an hour boundary, not a recurring
issue. This is the important distinction between query 4 and query 5:
query 4 tells you *whether* something is systemic; query 5 tells you
*exactly when* it started.

### How I'd investigate this as an engineer

A step-change failure spike isolated to one endpoint, with a message that
explicitly names the downstream dependency (`PaymentGatewayTimeout`),
points at the payment gateway itself, not our code:

1. **Check the vendor's status page and incident history for that exact
   window** (14:00–15:45 UTC, Aug 28). This is the fastest way to
   confirm or rule out an upstream outage, and should be step one before
   digging into our own infrastructure.
2. **Check our deploy log for anything shipped shortly before 14:00** —
   a config change to timeout thresholds, a new retry policy, or a
   credentials/certificate rotation on the payments integration could
   independently cause exactly this signature even if the vendor was
   healthy.
3. **Check request volume, not just error count, during the window.**
   If total request volume to `/api/payments` also jumped (not just
   errors), that suggests client-side retries piling on top of an
   already-struggling dependency — a retry storm that made the incident
   worse than the original failure alone would have. If volume stayed
   flat while errors spiked, the gateway itself degraded independently of
   our behavior.
4. **Check whether the timeout threshold on our side is appropriate.**
   If our client times out faster than the vendor's own reported latency
   during a partial outage, we may be manufacturing failures that would
   have succeeded with a few more seconds — worth knowing regardless of
   what caused the vendor-side slowness.

### Likely fix, pending confirmation of (1)–(3)

If this was a vendor-side outage: little to do beyond a status-page
postmortem and confirming our circuit breaker (if one exists) tripped
correctly rather than continuing to hammer a degraded dependency. If our
own retry behavior amplified the blast radius, that's the more actionable
fix — add jitter and a cap to retries, and consider a circuit breaker
that fails fast after N consecutive timeouts instead of letting every
request queue up against a dependency that's already struggling.

---

## Pattern 3: latency as an early-warning signal

The 7x latency gap between failed and successful requests (1,190ms vs.
169ms avg) holds across the whole dataset, not just during the two
incidents above — meaning failures in general skew toward the "slow
timeout" failure mode rather than the "fast validation error" failure
mode. That's worth acting on independent of either incident:

- **Latency percentiles, not just error rate, deserve their own alert.**
  A creeping p95 on any endpoint is a leading indicator that failures are
  about to follow, often before the error rate crosses whatever threshold
  triggers a page. Query 5's spike-detection logic could be adapted to
  watch p95 latency instead of error count, to catch a problem *before*
  it starts actively failing requests.
- **When triaging any future incident, check latency before diving into
  logs.** If failed requests are running dramatically slower, start with
  connection pools, timeouts, and downstream dependencies. If failed and
  successful requests run at similar speed, start with request payloads
  and application logic instead — the two point in very different
  directions.

---

## What I'd change about monitoring, going forward

1. Add an alert on **hour-over-hour error growth per endpoint** (query 5's
   logic, running continuously) — this would have caught the payments
   incident within the hour it started, rather than requiring a
   retrospective query.
2. Add an alert on **an endpoint exceeding its own historical baseline**
   (query 4's logic) for anything that fires more than once in a rolling
   window — this is what would surface a *new* recurring problem like
   checkout's, before it's had four separate nights to become obvious in
   hindsight.
3. Track **p95 latency by endpoint** alongside error rate, not error rate
   alone — per Pattern 3 above.