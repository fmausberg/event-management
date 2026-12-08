// Pure value parsers for booking exports (German date/number formats, time zones).

export const DEFAULT_TIME_ZONE = "Europe/Berlin";

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let value = formatters.get(timeZone);
  if (!value) {
    value = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    formatters.set(timeZone, value);
  }
  return value;
}

export function isTimeZone(value: string) {
  try { formatter(value); return true; } catch { return false; }
}

/** "YYYY-MM-DDTHH:mm:ss" wall-clock representation of an instant in a time zone. */
export function wallClock(date: Date, timeZone = DEFAULT_TIME_ZONE): string {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

/** Wall-clock time in a time zone to an instant, independent of the server's zone. Earlier occurrence on DST overlap. */
export function zonedToInstant(year: number, month: number, day: number, hour: number, minute: number, second: number, timeZone: string): Date | null {
  const pad = (value: number, length = 2) => String(value).padStart(length, "0");
  const normalized = `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`;
  const wall = new Date(`${normalized}.000Z`);
  if (year < 1900 || !Number.isFinite(wall.getTime()) || wall.toISOString() !== `${normalized}.000Z`) return null;
  const offsets = new Set<number>();
  for (const hours of [-36, 0, 36]) {
    const sample = new Date(wall.getTime() + hours * 3_600_000);
    offsets.add(new Date(`${wallClock(sample, timeZone)}Z`).getTime() - sample.getTime());
  }
  const candidates = [...offsets].map(offset => new Date(wall.getTime() - offset))
    .filter(candidate => wallClock(candidate, timeZone) === normalized)
    .sort((a, b) => a.getTime() - b.getTime());
  return candidates[0] ?? null;
}

/**
 * Accepts "DD.MM.YYYY HH:mm[:ss]", "YYYY-MM-DD HH:mm[:ss]" and the ISO "T" variant.
 * A separate time can be passed for exports that split date and time columns.
 */
export function parseLocalDateTime(value: string, timeZone = DEFAULT_TIME_ZONE, separateTime?: string): Date | null {
  const text = `${value.trim()}${separateTime?.trim() ? ` ${separateTime.trim()}` : ""}`;
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (german) {
    const [, day, month, year, hour = "0", minute = "0", second = "0"] = german;
    return zonedToInstant(+year, +month, +day, +hour, +minute, +second, timeZone);
  }
  if (iso) {
    const [, year, month, day, hour = "0", minute = "0", second = "0"] = iso;
    return zonedToInstant(+year, +month, +day, +hour, +minute, +second, timeZone);
  }
  return null;
}

/** Tolerant amount parser: "39 €", "1,26 €", "1.234,50", "44.85", broken currency symbols. */
export function parseAmount(value: string): number | null {
  const cleaned = value.replace(/[^\d,.-]/g, "");
  if (!/\d/.test(cleaned)) return null;
  let normalized = cleaned;
  if (cleaned.includes(",") && cleaned.includes(".")) {
    normalized = cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".") ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned.replace(/,/g, "");
  } else if (cleaned.includes(",")) normalized = cleaned.replace(",", ".");
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}

export function parseQuantity(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d{1,6}$/.test(trimmed)) return null;
  const quantity = Number(trimmed);
  return quantity > 0 ? quantity : null;
}

const placeholder = /^[-–—?]*$/;
export function cleanText(value: string | undefined, max: number): string | null {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return !text || placeholder.test(text) ? null : text.slice(0, max);
}

export function customerName(first: string | undefined, last: string | undefined): string | null {
  return cleanText([cleanText(first, 160), cleanText(last, 160)].filter(Boolean).join(" "), 160);
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function customerEmail(value: string | undefined): string | null {
  const email = (value ?? "").trim().toLowerCase();
  return email.length <= 254 && emailPattern.test(email) ? email : null;
}
