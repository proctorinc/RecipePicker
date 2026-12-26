/** Turns "45", "1 hr 15 min" or an ISO 8601 value into ISO 8601. Returns null for anything else. */
export function toIso8601Duration(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (!text) return null;
  if (/^p(?=.)(\d+d)?(t(?=.)(\d+h)?(\d+m)?(\d+s)?)?$/.test(text)) return text.toUpperCase();

  const clock = text.match(/^(\d{1,2}):([0-5]\d)$/);
  const words = text.match(/^(?:(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h))?[\s,]*(?:and\s+)?(?:(\d+)\s*(?:minutes?|mins?|m)?)?$/);
  const totalMinutes = clock
    ? Number(clock[1]) * 60 + Number(clock[2])
    : words ? Math.round(Number(words[1] ?? 0) * 60) + Number(words[2] ?? 0) : 0;
  if (totalMinutes <= 0) return null;

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `PT${hours ? `${hours}H` : ""}${minutes ? `${minutes}M` : ""}`;
}
