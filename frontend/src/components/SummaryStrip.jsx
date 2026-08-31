import { formatNumber } from "../format.js";

function Kpi({ value, label, tone = "paper" }) {
  const toneClass = tone === "alarm" ? "text-alarm" : "text-paper";
  return (
    <div className="border border-line bg-surface p-5">
      <div className={`font-mono text-2xl font-medium ${toneClass}`}>{value}</div>
      <div className="mt-1 text-xs text-fog">{label}</div>
    </div>
  );
}

export default function SummaryStrip({ byEndpoint, latencyCorrelation }) {
  const totalRequests = byEndpoint.reduce((sum, r) => sum + Number(r.total_requests), 0);
  const totalErrors = byEndpoint.reduce((sum, r) => sum + Number(r.error_count), 0);
  const errorRate = totalRequests > 0 ? ((totalErrors / totalRequests) * 100).toFixed(2) : "0.00";

  const succeeded = latencyCorrelation.find((r) => r.outcome === "succeeded");
  const failed = latencyCorrelation.find((r) => r.outcome === "failed");

  return (
    <div className="grid grid-cols-2 gap-px sm:grid-cols-4">
      <Kpi value={formatNumber(totalRequests)} label="Total requests (7 days)" />
      <Kpi value={`${errorRate}%`} label="Overall error rate" tone="alarm" />
      <Kpi value={succeeded ? `${Math.round(succeeded.avg_response_time_ms)}ms` : "—"} label="Avg latency, succeeded" />
      <Kpi value={failed ? `${Math.round(failed.avg_response_time_ms)}ms` : "—"} label="Avg latency, failed" tone="alarm" />
    </div>
  );
}