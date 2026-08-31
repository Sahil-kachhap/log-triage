// e.g. "Aug 28, 14:00"
export function formatHour(isoString) {
    const d = new Date(isoString);
    return d.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    });
  }
  
  // Shorter axis tick, e.g. "8/28 14:00"
  export function formatHourShort(isoString) {
    const d = new Date(isoString);
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const hour = String(d.getUTCHours()).padStart(2, "0");
    return `${month}/${day} ${hour}:00`;
  }
  
  export function formatNumber(n) {
    return new Intl.NumberFormat("en-US").format(n);
  }