const ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Parse un horodatage ISO 8601 tel que produit par EV Data
 * (`2026-12-29T17:50:47.45+01:00`). La fraction de seconde est variable
 * (`.45` = 450 ms, `.16` = 160 ms) : elle est complétée à droite en millisecondes.
 */
export function parseIsoTimestamp(raw: string): number | null {
  const match = ISO_RE.exec(raw.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s, frac, zone] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }
  const ms = frac ? Number((frac + '000').slice(0, 3)) : 0;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, ms);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  ) {
    return null;
  }
  let epoch = date.getTime();
  if (zone && zone !== 'Z') {
    const sign = zone.startsWith('-') ? -1 : 1;
    const digits = zone.slice(1).replace(':', '');
    const offsetHours = Number(digits.slice(0, 2));
    const offsetMinutes = Number(digits.slice(2, 4));
    if (offsetHours > 23 || offsetMinutes > 59) return null;
    epoch -= sign * (offsetHours * 60 + offsetMinutes) * 60_000;
  }
  return epoch;
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

function pad3(value: number): string {
  return value.toString().padStart(3, '0');
}

/** Formate une durée signée en secondes : `MM:SS.mmm` (ou `HH:MM:SS.mmm`). */
export function formatClock(seconds: number, withMs = true): string {
  if (!Number.isFinite(seconds)) return '--:--';
  const sign = seconds < 0 ? '-' : '';
  const totalMs = Math.round(Math.abs(seconds) * 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const secs = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const suffix = withMs ? `.${pad3(ms)}` : '';
  if (hours > 0) {
    return `${sign}${pad2(hours)}:${pad2(mins)}:${pad2(secs)}${suffix}`;
  }
  return `${sign}${pad2(mins)}:${pad2(secs)}${suffix}`;
}

/** Libellé compact pour les graduations de l'axe des temps. */
export function formatAxisTime(seconds: number, spanSeconds: number): string {
  if (!Number.isFinite(seconds)) return '';
  const sign = seconds < 0 ? '-' : '';
  const abs = Math.abs(seconds);
  if (spanSeconds < 10) {
    return `${sign}${abs.toFixed(2)} s`;
  }
  const rounded = Math.round(abs);
  const secs = rounded % 60;
  const totalMinutes = Math.floor(rounded / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  if (hours > 0) return `${sign}${hours}:${pad2(mins)}:${pad2(secs)}`;
  return `${sign}${pad2(mins)}:${pad2(secs)}`;
}

/** Horodatage ISO 8601 avec fuseau local et millisecondes (relisible par parseIsoTimestamp). */
export function formatIsoTimestamp(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return '';
  const d = new Date(epochMs);
  const offsetMinutes = -d.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absOffset = Math.abs(offsetMinutes);
  const offsetH = pad2(Math.floor(absOffset / 60));
  const offsetM = pad2(absOffset % 60);
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}` +
    `${sign}${offsetH}:${offsetM}`
  );
}

/** Horodatage absolu formaté dans le fuseau local du navigateur. */
export function formatTimestampLocal(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return '—';
  const d = new Date(epochMs);
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
    `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`
  );
}

/** Heure seule `HH:MM:SS.mmm` dans le fuseau local. */
export function formatTimeLocal(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return '—';
  const d = new Date(epochMs);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`;
}
