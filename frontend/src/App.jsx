import { useEffect, useState } from "react";
import {
  fetchByEndpoint,
  fetchByHour,
  fetchLatencyCorrelation,
  fetchRepeatOffenders,
  fetchSpikes,
} from "./api.js";
import SummaryStrip from "./components/SummaryStrip.jsx";
import ErrorsByEndpointChart from "./components/ErrorsByEndpointChart.jsx";
import ErrorsByHourChart from "./components/ErrorsByHourChart.jsx";
import LatencyComparisonChart from "./components/LatencyComparisionChart.jsx";
import RepeatOffendersTable from "./components/RepeatOffendersTable.jsx";
import SpikesTable from "./components/SpikesTable.jsx";
import Panel from "./components/Panel.jsx";

export default function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    Promise.all([
      fetchByEndpoint(),
      fetchByHour(),
      fetchLatencyCorrelation(),
      fetchRepeatOffenders(),
      fetchSpikes(),
    ])
      .then(([byEndpoint, byHour, latencyCorrelation, repeatOffenders, spikes]) => {
        setData({ byEndpoint, byHour, latencyCorrelation, repeatOffenders, spikes });
      })
      .catch((err) => setError(err.message));
  }, []);

  return (
    <div className="min-h-screen bg-ink">
      <div className="mx-auto max-w-5xl px-6 py-10 sm:px-10 sm:py-14">
        <header className="mb-10 flex items-start justify-between gap-6 border-b border-line pb-8">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-paper">LogTriage</h1>
            <p className="mt-2 max-w-xl text-fog">
              API error log analysis for the last 7 days. Every chart below runs off a
              hand-written SQL query — see{" "}
              <code className="font-mono text-xs text-paper/80">db/analysis_queries.sql</code>{" "}
              for the full reasoning behind each one.
            </p>
          </div>
          <div className="hidden shrink-0 items-center gap-2 text-xs text-fog sm:flex">
            <span
              className={`h-2 w-2 rounded-full ${
                data ? "bg-calm" : error ? "bg-alarm" : "bg-fog"
              }`}
            />
            {data ? "Connected" : error ? "Disconnected" : "Connecting…"}
          </div>
        </header>

        {error && (
          <p className="rounded border border-alarm/40 bg-alarm/10 px-4 py-3 text-sm text-alarm">
            Couldn't load data from the API: {error}. Confirm the API is running (
            <code className="font-mono">npm run api</code> in the project root) and reachable at
            the URL set in <code className="font-mono">VITE_API_BASE_URL</code>.
          </p>
        )}

        {!error && !data && <p className="py-16 text-fog">Loading…</p>}

        {data && (
          <div className="flex flex-col gap-10">
            <SummaryStrip byEndpoint={data.byEndpoint} latencyCorrelation={data.latencyCorrelation} />

            <Panel
              title="Errors by endpoint"
              question="Which endpoints fail most, in absolute count and as a share of their own traffic?"
            >
              <ErrorsByEndpointChart data={data.byEndpoint} />
            </Panel>

            <Panel
              title="Errors per hour"
              question="Does error volume cluster around specific times, or is it flat across the week?"
            >
              <ErrorsByHourChart data={data.byHour} />
            </Panel>

            <Panel
              title="Latency vs. failure"
              question="Do failed requests run slower than successful ones — a sign of timeouts or resource exhaustion rather than fast-failing validation errors?"
            >
              <LatencyComparisonChart data={data.latencyCorrelation} />
            </Panel>

            <Panel
              title="Repeat offenders"
              question="Which endpoints show elevated errors in more than one time window (a recurring, systemic problem) versus just one (a single isolated incident)?"
            >
              <RepeatOffendersTable data={data.repeatOffenders} />
            </Panel>

            <Panel
              title="Spike detection"
              question="Which specific hours saw a sharp jump in errors compared to the hour before — likely incident start times?"
            >
              <SpikesTable data={data.spikes} />
            </Panel>
          </div>
        )}
      </div>
    </div>
  );
}