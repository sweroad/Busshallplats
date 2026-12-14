// Trafiklab Realtime APIs: hållplatssök och avgångar.
// https://www.trafiklab.se/api/our-apis/trafiklab-realtime-apis/
// Tiderna i svaren är svensk lokal tid utan tidszon.

import { getKey } from './store.js';

const BASE = 'https://realtime-api.trafiklab.se/v1';

export class ApiError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.code = code; // missing_key | bad_key | network | http
    this.status = status;
  }
}

async function get(path, signal) {
  const key = getKey();
  if (!key) throw new ApiError('missing_key');
  let res;
  try {
    res = await fetch(`${BASE}${path}?key=${encodeURIComponent(key)}`, { signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('network');
  }
  if (res.status === 401 || res.status === 403) throw new ApiError('bad_key', res.status);
  if (!res.ok) throw new ApiError('http', res.status);
  return res.json();
}

/** Hållplatser (stop groups) vars namn matchar söksträngen, vanligast först. */
export async function searchStops(query, signal) {
  const json = await get(`/stops/name/${encodeURIComponent(query)}`, signal);
  return (json.stop_groups ?? []).map((g) => {
    // Hållplatsens läge: mitten av dess stolpar.
    const pts = (g.stops ?? []).filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
    const avg = (k) => pts.reduce((sum, s) => sum + s[k], 0) / pts.length;
    return {
      id: String(g.id),
      name: g.name ?? '',
      modes: g.transport_modes ?? [],
      daily: g.average_daily_stop_times ?? 0,
      location: pts.length ? { lat: avg('lat'), lon: avg('lon') } : null,
    };
  });
}

/** Avgångar från en hållplats i 60 minuter från `from` (Date) eller nu. */
export async function fetchDepartures(areaId, from) {
  const time = from ? `/${localMinute(from)}` : '';
  return get(`/departures/${encodeURIComponent(areaId)}${time}`);
}

/** "2026-12-14T10:05" i lokal tid, som API:et vill ha. */
function localMinute(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Tider utan zon tolkas som lokal tid av Date. */
export const parseLocal = (s) => (s ? new Date(s) : null);
