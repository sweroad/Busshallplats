// Var användaren är, för att sortera sökträffar närmast först och visa avstånd.
// Nekas platsen eller tar den för lång tid visas träffarna i API:ets ordning.

const MAX_AGE_MS = 5 * 60_000;
let pending = null;
let last = null; // { lat, lon, at }

/** Börjar hämta platsen (frågar om lov första gången). Anropas när sökrutan får fokus. */
export function warmUp() {
  if (pending || !('geolocation' in navigator)) return;
  if (last && Date.now() - last.at < MAX_AGE_MS) return;
  pending = new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        last = { lat: p.coords.latitude, lon: p.coords.longitude, at: Date.now() };
        resolve(last);
      },
      () => resolve(null),
      { enableHighAccuracy: false, maximumAge: MAX_AGE_MS, timeout: 10_000 },
    );
  }).finally(() => {
    pending = null;
  });
}

/** Senast kända plats om den är färsk, annars null. Frågar inte om lov. */
export const current = () => (last && Date.now() - last.at < MAX_AGE_MS ? last : null);

/** Platsen om den finns, eller kommer inom waitMs. */
export async function position(waitMs = 1500) {
  if (last && Date.now() - last.at < MAX_AGE_MS) return last;
  warmUp();
  if (!pending) return last;
  const timeout = new Promise((r) => setTimeout(() => r(null), waitMs));
  return (await Promise.race([pending, timeout])) ?? last;
}

/** Avstånd i km mellan två punkter (haversine). */
export function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** "350 m", "1,2 km", "290 km". */
export function formatDistance(km) {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  if (km < 10) return `${km.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} km`;
  return `${Math.round(km).toLocaleString('sv-SE')} km`;
}
