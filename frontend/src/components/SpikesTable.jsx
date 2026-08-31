import { formatHour } from "../format.js";

export default function SpikesTable({ data }) {
  if (!data.length) {
    return <p className="py-6 text-fog">No hour-over-hour spikes detected this week.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-[13px]">
        <thead>
          <tr className="border-b border-line text-left text-fog">
            <th className="py-2 pr-3 font-medium">Endpoint</th>
            <th className="py-2 pr-3 font-medium">Hour</th>
            <th className="py-2 pr-3 font-medium">Prev hour errors</th>
            <th className="py-2 pr-3 font-medium">This hour errors</th>
            <th className="py-2 pr-3 font-medium">Growth</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row, i) => (
            <tr key={`${row.endpoint}-${row.hour_bucket}-${i}`} className="border-b border-line last:border-none">
              <td className="py-2.5 pr-3 font-mono">{row.endpoint}</td>
              <td className="py-2.5 pr-3 font-mono">{formatHour(row.hour_bucket)}</td>
              <td className="py-2.5 pr-3 font-mono text-fog">{row.prev_hour_error_count}</td>
              <td className="py-2.5 pr-3 font-mono text-alarm">{row.this_hour_error_count}</td>
              <td className="py-2.5 pr-3 font-mono">
                {row.growth_ratio === null ? (
                  <span className="text-signal">new</span>
                ) : (
                  `${row.growth_ratio}x`
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}