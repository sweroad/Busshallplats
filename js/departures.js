// Gör om API-svaret till rader som på skylten: en rad per linje och destination,
// med första avgången under "Avgår" och den efter under "Nästa".

import { parseLocal } from './api.js';

export const MODES = { BUS: 'Buss', TRAIN: 'Tåg', TRAM: 'Spårvagn', METRO: 'Tunnelbana', BOAT: 'Båt', TAXI: 'Anropsstyrt' };
export const modeLabel = (m) => MODES[m] ?? m;

/**
 * Riktningen en avgång går åt: hållplatsläget om det finns. Avgångar utan läge (t.ex. tåg på
 * Uppsala C) samlas per trafikslag.
 */
export function dirOf(d) {
  const platform = d.realtime_platform?.designation ?? d.scheduled_platform?.designation;
  if (platform) return { key: `p:${platform}`, label: `Läge ${platform}` };
  const mode = d.route?.transport_mode ?? 'BUS';
  return { key: `m:${mode}`, label: modeLabel(mode) };
}

/** Det som avgör linjens färg: trafikbolag, trafikslag och var hållplatsen ligger. */
const colorContext = (d) => ({
  agency: d.agency?.name ?? '',
  mode: d.route?.transport_mode ?? 'BUS',
  lat: d.stop?.lat,
  lon: d.stop?.lon,
});

/**
 * Det som står på bussens skylt. route.direction är skylttexten ("Huskvarna via Centrum-Ryhov"),
 * destination.name är turens ändhållplats ("Viktoriaplan") och används bara om skylttext saknas.
 */
export function headsign(route) {
  const text = route?.direction?.trim() || route?.destination?.name?.trim() || '';
  const m = text.match(/^(.*?)\s+(via\s+.+)$/i);
  return m ? { destination: m[1], via: m[2] } : { destination: text, via: '' };
}

/** Slår ihop svar från flera tidsfönster och tar bort dubbletter. */
export function mergeDepartures(...responses) {
  const seen = new Set();
  const out = [];
  for (const r of responses) {
    for (const d of r?.departures ?? []) {
      const id = `${d.trip?.trip_id ?? d.route?.designation}|${d.scheduled}|${d.stop?.id ?? ''}`;
      if (seen.has(id)) continue;
      seen.add(id);
      // När svaret skapades, för att avgöra om Trafiklab själv anser att bussen är här nu.
      out.push({ ...d, dataTime: r.timestamp });
    }
  }
  return out;
}

/** Lägena på hållplatsen med destinationer och linjer, för riktningsvalet. */
export function directions(departures) {
  const map = new Map();
  for (const d of departures) {
    const dir = dirOf(d);
    if (!dir) continue;
    const entry = map.get(dir.key) ?? { ...dir, destinations: new Map(), lines: new Map() };
    const dest = headsign(d.route).destination;
    if (dest) entry.destinations.set(dest, (entry.destinations.get(dest) ?? 0) + 1);
    if (d.route?.designation && !entry.lines.has(d.route.designation)) entry.lines.set(d.route.designation, colorContext(d));
    map.set(dir.key, entry);
  }
  return [...map.values()]
    .map((e) => ({
      key: e.key,
      label: e.label,
      destinations: [...e.destinations.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name),
      lines: [...e.lines].sort(([a], [b]) => compareLines(a, b)).map(([line, ctx]) => ({ line, ctx })),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'sv', { numeric: true }));
}

const compareLines = (a, b) => a.localeCompare(b, 'sv', { numeric: true });

/** Linjerna som går från läget, med destinationer, för linjevalet. */
export function linesFor(departures, dir) {
  const map = new Map();
  for (const d of departures) {
    if (dir !== 'all' && dirOf(d).key !== dir) continue;
    const line = d.route?.designation;
    if (!line) continue;
    const entry = map.get(line) ?? { line, ctx: colorContext(d), destinations: new Set() };
    entry.destinations.add(headsign(d.route).destination);
    map.set(line, entry);
  }
  return [...map.values()]
    .sort((a, b) => compareLines(a.line, b.line))
    .map((e) => ({ ...e, destinations: [...e.destinations].filter(Boolean) }));
}

/** Bara avgångar på de valda linjerna (null = alla). */
export const onLines = (departures, lines) =>
  lines ? departures.filter((d) => lines.includes(d.route?.designation)) : departures;

/**
 * Rader för skylten. dir är en nyckel från dirOf eller 'all'.
 *
 * Trafiklab tar bort en avgång först när bussen har gått, och en sen buss finns kvar med en ny,
 * senare beräknad tid. En avgång vars tid har passerat visas därför som NU tills nästa svar
 * kommer, i stället för att försvinna; bara om inga nya svar kommer räknas den bort efter tre
 * minuter.
 */
const KEEP_PASSED_MS = 3 * 60_000;

export function buildRows(departures, dir, now = new Date()) {
  const rows = new Map();
  for (const d of departures) {
    const dd = dirOf(d);
    if (dir !== 'all' && dd?.key !== dir) continue;
    const scheduled = parseLocal(d.scheduled);
    const time = (d.is_realtime !== false && parseLocal(d.realtime)) || scheduled;
    if (!time || time.valueOf() < now.valueOf() - KEEP_PASSED_MS) continue;

    const line = d.route?.designation ?? d.route?.name ?? '?';
    const { destination, via } = headsign(d.route);
    const key = `${line}|${destination}|${dir === 'all' ? (dd?.key ?? '') : ''}`;
    const row = rows.get(key) ?? {
      key,
      line,
      destination,
      via,
      platform: dir === 'all' && dd?.key.startsWith('p:') ? dd.label : '',
      mode: d.route?.transport_mode ?? 'BUS',
      ctx: colorContext(d),
      times: [],
    };
    row.times.push({
      time,
      scheduled,
      realtime: d.is_realtime === true,
      delayMin: d.is_realtime ? Math.round((time - scheduled) / 60_000) : 0,
      cancelled: d.canceled === true || d.canceled === 'true',
      // Avgår inom en halv minut från när svaret skapades: bussen är här enligt Trafiklab.
      due: !!d.dataTime && time.valueOf() - parseLocal(d.dataTime).valueOf() <= 30_000,
    });
    rows.set(key, row);
  }
  for (const row of rows.values()) row.times.sort((a, b) => a.time - b.time);
  return [...rows.values()].sort((a, b) => a.times[0].time - b.times[0].time || compareLines(a.line, b.line));
}

/** Från så här många minuter kvar visas klockslag i stället för minuter. */
const CLOCK_FROM_MIN = 20;

/** "NU", "9 min" eller klockslag ("12:14") när det är långt kvar. */
export function formatTime(t, now = new Date()) {
  // Avrundat till närmaste minut, som på skyltarna: 1 min 40 s visas som 2 min, inte 1.
  const min = Math.round((t.time - now) / 60_000);
  if (t.cancelled) return { text: 'Inställd', unit: '', cls: 'cancelled' };
  // NU bara när Trafiklabs senaste svar säger att bussen är här. Har den beräknade tiden bara
  // passerat på klockan står det kvar 1 min, som på skylten, tills nya tider kommer.
  if (min <= 0) return t.due ? { text: 'NU', unit: '', cls: 'now' } : { text: '1', unit: 'min', cls: '' };
  if (min < CLOCK_FROM_MIN) return { text: String(min), unit: 'min', cls: '' };
  return { text: clock(t.time), unit: '', cls: 'clock' };
}

export const clock = (d) => d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });

/**
 * Linjefärger som trafikbolagen använder på skyltar och kartor: [bakgrund, text, kant].
 * Trafiklab har inga färger i avgångarna, så de står här. Samma linjenummer finns i flera
 * städer hos samma bolag, så varje tabell gäller bara hållplatser inom ett område
 * [syd, väst, nord, öst]. Linjer som inte finns här visas utan färgplatta.
 */
const LINE_COLORS = [
  {
    // Stadslinjerna i Jönköping, från JLT:s linjekarta (hösten 2026).
    agency: 'Jönköpings Länstrafik',
    area: [57.68, 13.95, 57.88, 14.4],
    lines: {
      1: ['#e2001a', '#fff'],
      2: ['#f29a1b', '#fff'],
      3: ['#1b9a4b', '#fff'],
      4: ['#00a3e0', '#fff'],
    },
  },
  {
    // Spårvagnarna i Göteborg, från Västtrafiks karta över spårvagns-, stombuss- och båttrafik
    // (december 2026).
    agency: 'Västtrafik',
    mode: 'TRAM',
    area: [57.55, 11.7, 57.9, 12.3],
    lines: {
      1: ['#ffffff', '#1a1919', '#1a1919'],
      2: ['#f9db4f', '#122f3b'],
      3: ['#006da7', '#fff'],
      4: ['#00935f', '#fff'],
      5: ['#cb4947', '#fff'],
      6: ['#df944a', '#122f3b'],
      7: ['#825127', '#fff'],
      8: ['#8c4584', '#fff'],
      9: ['#c1deea', '#122f3b'],
      10: ['#c8d991', '#122f3b'],
      11: ['#1a1919', '#fff'],
      12: ['#71b8a9', '#122f3b'],
    },
  },
  {
    // Stombussarna i Göteborg, samma karta.
    agency: 'Västtrafik',
    mode: 'BUS',
    area: [57.55, 11.7, 57.9, 12.3],
    lines: {
      17: ['#212d66', '#fff277'],
      18: ['#272a28', '#fff277'],
      19: ['#c7355d', '#fff277'],
      21: ['#78397d', '#fff277'],
      25: ['#3675ac', '#fff277'],
    },
  },
  {
    // Stadsbussarna i Uppsala, från UL:s linjekarta (från 13 december 2026).
    agency: 'UL',
    mode: 'BUS',
    area: [59.75, 17.45, 59.95, 17.85],
    lines: {
      1: ['#ffffff', '#3f454a', '#3f454a'],
      2: ['#a0251a', '#fff'],
      3: ['#477c4d', '#fff'],
      4: ['#d95c96', '#fff'],
      5: ['#96ae4d', '#fff'],
      6: ['#917755', '#fff'],
      7: ['#51b3e8', '#fff'],
      8: ['#dc6e2d', '#fff'],
      9: ['#377fc3', '#fff'],
      10: ['#8f287d', '#fff'],
      11: ['#9d9d9c', '#fff'],
      12: ['#f1bc40', '#3f454a'],
      13: ['#dfcbe0', '#3f454a'],
      14: ['#8ec8d8', '#3f454a'],
    },
  },
];

const inArea = ([s, w, n, e], lat, lon) => lat >= s && lat <= n && lon >= w && lon <= e;

/** Linjens färger { bg, fg, border }, eller null om den inte har någon egen. */
export function lineColor(line, ctx = {}) {
  for (const t of LINE_COLORS) {
    if (t.agency !== ctx.agency || (t.mode && t.mode !== ctx.mode)) continue;
    if (!inArea(t.area, ctx.lat, ctx.lon)) continue;
    const c = t.lines[line];
    if (c) return { bg: c[0], fg: c[1], border: c[2] ?? null };
  }
  return null;
}
