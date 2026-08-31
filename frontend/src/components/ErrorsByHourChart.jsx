import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { formatHour, formatHourShort } from "../format.js";

function CustomTooltip({ active, payload }) {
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
      <div style={{ marginBottom: 4, color: "#e7e5e0" }}>{formatHour(row.hour_bucket)}</div>
      <div style={{ color: "#e5484d" }}>{row.error_count} errors</div>
      <div style={{ color: "#868b96" }}>{row.total_requests} total requests</div>
    </div>
  );
}

export default function ErrorsByHourChart({ data }) {
  // Thin the x-axis ticks so ~168 hourly points don't collide; label
  // roughly once per day rather than every hour.
  const tickInterval = Math.max(0, Math.floor(data.length / 8));

  return (
    <ResponsiveContainer width="100%" height={280}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
        <CartesianGrid strokeDasharray="0" vertical={false} />
        <XAxis
          dataKey="hour_bucket"
          tickFormatter={formatHourShort}
          interval={tickInterval}
          tick={{ fontSize: 10 }}
        />
        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
        <Tooltip content={<CustomTooltip />} />
        <Line
          type="monotone"
          dataKey="error_count"
          stroke="#e5484d"
          strokeWidth={1.5}
          dot={false}
          activeDot={{ r: 4 }}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}