import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";

export default function LatencyComparisonChart({ data }) {
  // API returns one row per outcome ('succeeded' | 'failed'); reshape into
  // one row per metric so avg/p95 render as grouped bars per outcome.
  const succeeded = data.find((r) => r.outcome === "succeeded") || {};
  const failed = data.find((r) => r.outcome === "failed") || {};

  const chartData = [
    {
      metric: "Avg response time",
      succeeded: Number(succeeded.avg_response_time_ms) || 0,
      failed: Number(failed.avg_response_time_ms) || 0,
    },
    {
      metric: "p95 response time",
      succeeded: Number(succeeded.p95_response_time_ms) || 0,
      failed: Number(failed.p95_response_time_ms) || 0,
    },
  ];

  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={chartData} layout="vertical" margin={{ top: 8, right: 24, left: 8, bottom: 8 }}>
        <CartesianGrid strokeDasharray="0" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 11 }} unit="ms" />
        <YAxis type="category" dataKey="metric" tick={{ fontSize: 12 }} width={130} />
        <Tooltip
          contentStyle={{
            background: "#1a1d23",
            border: "1px solid #2a2e37",
            fontFamily: "IBM Plex Mono, monospace",
            fontSize: 12,
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="succeeded" name="Succeeded" fill="#35c98c" radius={[0, 2, 2, 0]} maxBarSize={22} />
        <Bar dataKey="failed" name="Failed" fill="#e5484d" radius={[0, 2, 2, 0]} maxBarSize={22} />
      </BarChart>
    </ResponsiveContainer>
  );
}