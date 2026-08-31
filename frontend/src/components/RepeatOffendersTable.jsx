import { formatHour } from "../format.js";

function Tag({ recurring }) {
  return recurring ? (
    <span className="inline-block border border-signal px-1.5 py-0.5 font-mono text-[11px] text-signal">
      recurring
    </span>
  ) : (
    <span className="inline-block border border-fog/60 px-1.5 py-0.5 font-mono text-[11px] text-fog">
      isolated
    </span>
  );
}

export default function RepeatOffendersTable({ data }) {
  if (!data.length) {
    return (
      <p className="py-6 text-fog">
        No endpoints showed error counts elevated above their own baseline this week.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-[13px]">
        <thead>
          <tr className="border-b border-line text-left text-fog">
            <th className="py-2 pr-3 font-medium">Endpoint</th>
            <th className="py-2 pr-3 font-medium">Elevated windows</th>
            <th className="py-2 pr-3 font-medium">Pattern</th>
            <th className="py-2 pr-3 font-medium">Windows</th>
            <th className="py-2 pr-3 font-medium">Baseline errors/hr</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.endpoint} className="border-b border-line last:border-none">
              <td className="py-2.5 pr-3 font-mono">{row.endpoint}</td>
              <td className="py-2.5 pr-3 font-mono">{row.elevated_window_count}</td>
              <td className="py-2.5 pr-3">
                <Tag recurring={Number(row.elevated_window_count) > 1} />
              </td>
              <td className="py-2.5 pr-3 font-mono text-xs text-fog">
                {row.elevated_windows.map((w) => formatHour(w)).join(", ")}
              </td>
              <td className="py-2.5 pr-3 font-mono">{row.endpoint_baseline_errors_per_hour}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}