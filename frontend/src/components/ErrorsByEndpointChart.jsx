import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  return (
    <div
      style={{
        background: "#1a1d23",
        border: "1px solid #2a2e37",
        padding: "8px 10px",
        fontFamily: "IBM Plex Mono, monospace",
        fontSize: 12,
      }}
    >
      <div style={{ marginBottom: 4, color: "#e7e5e0" }}>{label}</div>
      <div style={{ color: "#e5484d" }}>{row.error_count} errors</div>
      <div style={{ color: "#868b96" }}>{row.error_rate_pct}% of {row.total_requests} requests</div>
    </div>
  );
}

export default function ErrorsByEndpointChart({ data }) {
  return (
    <ResponsiveContainer width="100%" height={320}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 48 }}>
        <CartesianGrid strokeDasharray="0" vertical={false} />
        <XAxis
          dataKey="endpoint"
          angle={-35}
          textAnchor="end"
          interval={0}
          height={70}
          tick={{ fontSize: 11 }}
        />
        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
        <Tooltip content={<CustomTooltip />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
        <Bar dataKey="error_count" fill="#e5484d" radius={[2, 2, 0, 0]} maxBarSize={36} />
      </BarChart>
    </ResponsiveContainer>
  );
}