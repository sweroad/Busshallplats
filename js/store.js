// Allt som sparas lokalt: API-nyckel, favoriter och senast visade.

const STORAGE = 'busshallplats.v1';
const MAX_RECENTS = 12;

const empty = () => ({ key: '', favorites: [], recents: [], stopNames: {}, stopLocations: {}, lineFilters: {} });

function load() {
  try {
    return { ...empty(), ...JSON.parse(localStorage.getItem(STORAGE) ?? '{}') };
  } catch {
    return empty();
  }
}

let state = load();
const save = () => localStorage.setItem(STORAGE, JSON.stringify(state));

/** Nyckeln i inställningarna går före den i config.js. */
export const getKey = () => state.key || globalThis.APP_CONFIG?.trafiklabKey || '';
export const getSavedKey = () => state.key;
export function setKey(key) {
  state.key = key.trim();
  save();
}

/** En vy är en hållplats plus riktning (läge); dir 'all' betyder alla lägen. */
const viewId = (areaId, dir) => `${areaId}|${dir}`;

export const stopName = (areaId) => state.stopNames[areaId] ?? '';
/** Hållplatsens läge { lat, lon }, för att sortera favoriterna närmast först. */
export const stopLocation = (areaId) => state.stopLocations[areaId] ?? null;

export function rememberStop(areaId, name, location) {
  let changed = false;
  if (name && state.stopNames[areaId] !== name) {
    state.stopNames[areaId] = name;
    changed = true;
  }
  if (location && Number.isFinite(location.lat) && !state.stopLocations[areaId]) {
    state.stopLocations[areaId] = { lat: location.lat, lon: location.lon };
    changed = true;
  }
  if (changed) save();
}

/** Valda linjer för en hållplats och ett läge, eller null för alla linjer. */
export const lineFilter = (areaId, dir) => state.lineFilters[viewId(areaId, dir)] ?? null;

export function setLineFilter(areaId, dir, lines) {
  const id = viewId(areaId, dir);
  if (lines?.length) state.lineFilters[id] = lines;
  else delete state.lineFilters[id];
  save();
}

export const favorites = () => [...state.favorites].sort((a, b) => b.lastUsed - a.lastUsed);
export const isFavorite = (areaId, dir) => state.favorites.some((f) => f.id === viewId(areaId, dir));

export function toggleFavorite(view) {
  const id = viewId(view.areaId, view.dir);
  if (state.favorites.some((f) => f.id === id)) {
    state.favorites = state.favorites.filter((f) => f.id !== id);
  } else {
    state.favorites.push({ ...view, id, lastUsed: Date.now() });
  }
  save();
  return isFavorite(view.areaId, view.dir);
}

export function removeFavorite(id) {
  state.favorites = state.favorites.filter((f) => f.id !== id);
  save();
}

/** Senast visade, utom de som redan är favoriter. */
export const recents = () => state.recents.filter((r) => !state.favorites.some((f) => f.id === r.id));

/** Anropas när en vy visas: flyttar den överst bland senast visade och favoriter. */
export function touch(view) {
  const id = viewId(view.areaId, view.dir);
  const now = Date.now();
  // Utan avgångar just nu (t.ex. på natten) går riktningen inte att räkna ut; behåll den gamla.
  if (!view.towards) {
    const prev = [...state.favorites, ...state.recents].find((x) => x.id === id);
    view = { ...view, towards: prev?.towards ?? '' };
  }
  state.recents = [{ ...view, id, lastUsed: now }, ...state.recents.filter((r) => r.id !== id)].slice(0, MAX_RECENTS);
  const fav = state.favorites.find((f) => f.id === id);
  if (fav) Object.assign(fav, view, { lastUsed: now });
  save();
}
