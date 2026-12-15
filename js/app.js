// Vyer och navigering. Adresser:
//   #/                 start: sök, favoriter, senast visade
//   #/s/{id}           välj läge (riktning) på en hållplats
//   #/s/{id}/{dir}     avgångar, dir = 'all' eller en lägesnyckel
//   #/favoriter        alla favoriter

import { ApiError, fetchDepartures, searchStops } from './api.js';
import { buildRows, directions, formatTime, lineColor, linesFor, mergeDepartures, modeLabel, onLines } from './departures.js';
import * as geo from './geo.js';
import * as store from './store.js';

const $ = (sel) => document.querySelector(sel);
const view = $('#view');
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const HOME_FAVORITES = 3;
/** Timmen efter ändras sällan och hämtas om högst var femte minut. */
const SECOND_WINDOW_MS = 5 * 60_000;

// ---------- Avgångsdata, per hållplats ----------

/** areaId -> { fetchedAt, freshUntil, departures, stopName, second, promise } */
const cache = new Map();

async function loadArea(areaId, { force = false } = {}) {
  const hit = cache.get(areaId);
  if (hit?.promise) return hit.promise;
  if (hit && !force && Date.now() < hit.freshUntil) return hit;

  const promise = (async () => {
    const now = new Date();
    const first = await fetchDepartures(areaId);
    let departures = mergeDepartures(first);
    // Ett fönster är 60 minuter. Saknas "Nästa" på någon rad, eller är det tomt, behövs timmen
    // efter. Den återanvänds i fem minuter, så att den automatiska uppdateringen inte dubblar
    // antalet anrop.
    let second = hit?.second;
    const rows = buildRows(departures, 'all', now);
    if (!rows.length || rows.some((r) => r.times.length < 2)) {
      if (!second || now - second.fetchedAt > SECOND_WINDOW_MS) {
        try {
          second = { fetchedAt: now.valueOf(), json: await fetchDepartures(areaId, new Date(now.valueOf() + 60 * 60_000)) };
        } catch {
          // Första timmen räcker om den andra inte gick att hämta.
        }
      }
      if (second) departures = mergeDepartures(first, second.json);
    }
    const name = store.stopName(areaId) || first.stops?.[0]?.name || '';
    store.rememberStop(areaId, name, first.stops?.[0]);
    return { fetchedAt: Date.now(), freshUntil: first.freshUntil ?? Date.now() + 60_000, departures, stopName: name, second };
  })();

  cache.set(areaId, { ...hit, promise });
  try {
    const data = await promise;
    cache.set(areaId, data);
    return data;
  } catch (err) {
    if (hit) cache.set(areaId, hit);
    else cache.delete(areaId);
    throw err;
  }
}

// ---------- Topplisten ----------

/** "Narvavägen (Jönköping kn)" -> "Narvavägen"; kommunen behövs bara i sökningen. */
const shortName = (name) => String(name ?? '').replace(/\s*\([^)]*\)\s*$/, '') || name;

const topbar = {
  set({ title, back = false, star = null }) {
    $('#title').textContent = shortName(title);
    $('#title').title = title;
    $('#back').hidden = !back;
    $('#settings').hidden = back;
    $('#star').hidden = !star;
    if (star) {
      $('#star').setAttribute('aria-pressed', String(star.on));
      $('#star').setAttribute('aria-label', star.on ? 'Ta bort favorit' : 'Spara som favorit');
    }
  },
};

$('#back').addEventListener('click', () => {
  const [, page, areaId, dir] = location.hash.split('/');
  // Från avgångar tillbaka till lägesvalet om hållplatsen har flera lägen, annars hem.
  if (page === 's' && dir && current.dirCount > 1) location.hash = `#/s/${areaId}`;
  else location.hash = '#/';
});

$('#settings').addEventListener('click', openSettings);

// ---------- Router ----------

/** Det som visas just nu, för omritning och uppdatering. */
let current = { render: null, poll: null, dirCount: 0 };
let searchAbort = null;

function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  current = { render: null, poll: null, dirCount: 0 };
  window.scrollTo(0, 0);
  if (parts[0] === 's' && parts[1] && parts[2]) return showDepartures(parts[1], parts[2]);
  if (parts[0] === 's' && parts[1]) return showDirections(parts[1]);
  if (parts[0] === 'favoriter') return showFavorites();
  return showHome();
}

window.addEventListener('hashchange', route);

// ---------- Start ----------

/** "Linje 1, 4" under kortet när favoriten bara visar vissa linjer. */
const linesNote = (lines) => (lines ? `<span class="card-lines">Linje ${esc(lines.join(', '))}</span>` : '');

/** Avstånd från användaren till hållplatsen i km, om båda är kända. */
function distanceTo(areaId, here = geo.current()) {
  const loc = store.stopLocation(areaId);
  return here && loc ? geo.distanceKm(here, loc) : null;
}

// ---------- Nästa avgångar på favoritkorten ----------

const CARD_ROWS = 3;
/** areaId -> feltext när avgångarna till ett kort inte gick att hämta. */
const cardErrors = new Map();

/** De översta raderna från tavlan, i liten form. */
function cardDepartures(v, now = new Date()) {
  const hit = cache.get(v.areaId);
  if (!hit?.departures) {
    const err = cardErrors.get(v.areaId);
    return `<span class="card-deps-status">${esc(err ?? 'Hämtar avgångar…')}</span>`;
  }
  const lines = store.lineFilter(v.areaId, v.dir);
  const rows = buildRows(onLines(hit.departures, lines), v.dir, now).slice(0, CARD_ROWS);
  if (!rows.length) return `<span class="card-deps-status">Inga avgångar de närmaste två timmarna</span>`;
  return rows
    .map((r) => {
      const [first, next] = r.times;
      const a = formatTime(first, now);
      const n = next ? formatTime(next, now) : null;
      const time = (t) => `${t.text}${t.unit ? ` ${t.unit}` : ''}`;
      return `
        <span class="mini-row">
          ${badge(r.line, r.ctx)}
          <span class="mini-dest">${esc(r.destination)}</span>
          <span class="mini-time ${a.cls}">${time(a)}</span>
          <span class="mini-next">${n ? time(n) : ''}</span>
        </span>`;
    })
    .join('');
}

/** Ritar om avgångarna på korten (nedräkningen) utan att hämta något. */
function fillCardDepartures() {
  const views = new Map(store.favorites().map((f) => [f.id, f]));
  document.querySelectorAll('.card-deps[data-view]').forEach((el) => {
    const v = views.get(el.dataset.view);
    if (v) el.innerHTML = cardDepartures(v);
  });
  const updated = $('#home-updated');
  if (updated) setUpdated(updated, cardsFetchedAt());
}

/** "Uppdateras automatiskt · senast 10:14:30", med varning när hämtningarna inte går fram. */
function setUpdated(el, fetchedAt) {
  if (!fetchedAt) return;
  const stale = Date.now() - fetchedAt > 150_000;
  const time = new Date(fetchedAt).toLocaleTimeString('sv-SE');
  el.textContent = `Uppdateras automatiskt · senast ${time}${stale ? ' · ingen kontakt just nu' : ''} · Data från Trafiklab.se`;
  el.classList.toggle('stale', stale);
}

/** Hämtar avgångar för favoriterna på startsidan; inom en minut används de som redan finns. */
async function loadCardDepartures({ force = false } = {}) {
  const shown = sortByDistance(store.favorites()).slice(0, HOME_FAVORITES);
  const areas = [...new Set(shown.map((v) => v.areaId))];
  // Ingen hämtning när favoriterna inte syns (t.ex. medan man söker).
  if (!areas.length || !store.getKey() || !$('#home-lists') || $('#home-lists').hidden) return;
  await Promise.all(
    areas.map((areaId) =>
      loadArea(areaId, { force })
        .then(() => cardErrors.delete(areaId))
        .catch((err) => {
          // Gamla avgångar visas hellre än ett fel.
          if (!cache.get(areaId)?.departures) cardErrors.set(areaId, errorText(err));
        })
        .finally(fillCardDepartures),
    ),
  );
}

/** Favoriterna på startsidan: äldsta hämtningen, och när Trafiklab först har nyare tider. */
function cardsData(field) {
  const shown = sortByDistance(store.favorites()).slice(0, HOME_FAVORITES);
  const times = shown.map((v) => cache.get(v.areaId)?.[field] ?? 0);
  return times.length ? Math.min(...times) : 0;
}
const cardsFetchedAt = () => cardsData('fetchedAt');

function viewCard(v, { removable = false, departures = false } = {}) {
  const fav = store.isFavorite(v.areaId, v.dir);
  const km = distanceTo(v.areaId);
  return `
    <li class="card-row">
      <a class="card" href="#/s/${encodeURIComponent(v.areaId)}/${encodeURIComponent(v.dir)}">
        <span class="card-title">${esc(shortName(v.stopName))}</span>
        <span class="card-sub">${esc(v.dirLabel)}${v.towards ? ` – Mot ${esc(v.towards)}` : ''}${km != null ? ` · ${geo.formatDistance(km)}` : ''}</span>
        ${linesNote(store.lineFilter(v.areaId, v.dir))}
        ${departures ? `<span class="card-deps" data-view="${esc(v.id)}">${cardDepartures(v)}</span>` : ''}
      </a>
      ${
        removable
          ? `<button class="icon-btn small" data-remove="${esc(v.id)}" aria-label="Ta bort ${esc(v.stopName)}">
               <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`
          : `<button class="icon-btn small star-btn" data-star="${esc(v.id)}" aria-pressed="${fav}" aria-label="${fav ? 'Ta bort favorit' : 'Spara som favorit'}">
               <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg></button>`
      }
    </li>`;
}

function showHome() {
  topbar.set({ title: 'Busshållplats' });
  current = { render: fillCardDepartures, poll: () => loadCardDepartures({ force: true }), freshUntil: () => cardsData('freshUntil') };
  view.innerHTML = `
    <div class="search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>
      <input id="q" type="search" placeholder="Sök hållplats" autocomplete="off" autocorrect="off" enterkeyhint="search" aria-label="Sök hållplats">
    </div>
    <div id="results"></div>
    <div id="home-lists"></div>`;
  renderHomeLists();
  // Med favoriter hämtas platsen direkt, så att den närmaste hamnar överst.
  if (store.favorites().length) geo.position(10_000).then((here) => here && renderHomeLists());

  const input = $('#q');
  let timer;
  // Platsen hämtas medan man skriver, så att träffarna kan sorteras närmast först.
  input.addEventListener('focus', geo.warmUp, { once: true });
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => runSearch(input.value.trim()), 250);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      clearTimeout(timer);
      runSearch(input.value.trim());
      input.blur();
    }
  });
  if (!store.getKey()) renderMissingKey($('#results'));
}

function renderHomeLists() {
  const el = $('#home-lists');
  if (!el) return;
  const favs = sortByDistance(store.favorites());
  const recents = store.recents().slice(0, 4);
  el.innerHTML = `
    ${
      favs.length
        ? `<section><h2 class="section-title">Favoriter</h2>
             <ul class="cards">${favs.slice(0, HOME_FAVORITES).map((v) => viewCard(v, { departures: true })).join('')}</ul>
             ${favs.length > HOME_FAVORITES ? `<a class="more" href="#/favoriter">Alla favoriter (${favs.length})</a>` : ''}
             <p class="footer" id="home-updated"></p>
           </section>`
        : ''
    }
    ${
      recents.length
        ? `<section><h2 class="section-title">Senast visade</h2>
             <ul class="cards">${recents.map((v) => viewCard(v)).join('')}</ul></section>`
        : ''
    }
    ${
      !favs.length && !recents.length && store.getKey()
        ? `<p class="empty">Sök fram en hållplats och välj läge. Tryck på stjärnan för att spara den som favorit.</p>`
        : ''
    }`;
  bindCardButtons(el, renderHomeLists);
  loadCardDepartures();
}

/** Närmast först när platsen är känd, annars senast använd först. Okänt avstånd hamnar sist. */
function sortByDistance(views) {
  const here = geo.current();
  if (!here) return views;
  const km = new Map(views.map((v) => [v.id, distanceTo(v.areaId, here) ?? Infinity]));
  return [...views].sort((a, b) => km.get(a.id) - km.get(b.id));
}

function bindCardButtons(el, rerender) {
  el.querySelectorAll('[data-star]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const v = [...store.recents(), ...store.favorites()].find((x) => x.id === btn.dataset.star);
      if (v) store.toggleFavorite(v);
      rerender();
    }),
  );
  el.querySelectorAll('[data-remove]').forEach((btn) =>
    btn.addEventListener('click', () => {
      store.removeFavorite(btn.dataset.remove);
      rerender();
    }),
  );
}

async function runSearch(q) {
  const results = $('#results');
  const lists = $('#home-lists');
  searchAbort?.abort();
  if (!q) {
    results.innerHTML = '';
    lists.hidden = false;
    if (!store.getKey()) renderMissingKey(results);
    return;
  }
  lists.hidden = true;
  searchAbort = new AbortController();
  results.innerHTML = `<p class="status">Söker…</p>`;
  try {
    const signal = searchAbort.signal;
    const [found, here] = await Promise.all([searchStops(q, signal), geo.position()]);
    if (signal.aborted) return;
    const stops = found.map((s) => ({ ...s, km: here && s.location ? geo.distanceKm(here, s.location) : null }));
    if (here) stops.sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
    if (!stops.length) {
      results.innerHTML = `<p class="status">Ingen hållplats hittades för ”${esc(q)}”.</p>`;
      return;
    }
    results.innerHTML = `<ul class="results">${stops
      .slice(0, 25)
      .map(
        (s) => `
        <li><a href="#/s/${encodeURIComponent(s.id)}" data-id="${esc(s.id)}">
          <span>${esc(s.name)}</span>
          <span class="modes">${[...s.modes.map(modeLabel), s.km != null ? geo.formatDistance(s.km) : '']
            .filter(Boolean)
            .join(' · ')}</span>
        </a></li>`,
      )
      .join('')}</ul>`;
    const byId = new Map(stops.map((s) => [s.id, s]));
    results.querySelectorAll('a[data-id]').forEach((a) =>
      a.addEventListener('click', () => {
        const s = byId.get(a.dataset.id);
        store.rememberStop(s.id, s.name, s.location);
      }),
    );
  } catch (err) {
    if (err.name === 'AbortError') return;
    renderError(results, err, () => runSearch(q));
  }
}


// ---------- Välj läge ----------

async function showDirections(areaId) {
  const name = store.stopName(areaId) || 'Hållplats';
  topbar.set({ title: name, back: true });
  view.innerHTML = `<p class="status">Hämtar avgångar…</p>`;
  let data;
  try {
    data = await loadArea(areaId);
  } catch (err) {
    return renderError(view, err, () => showDirections(areaId));
  }
  if (!isRoute('s', areaId)) return;
  topbar.set({ title: data.stopName || name, back: true });

  const dirs = directions(data.departures);
  // Bara ett läge (eller inga avgångar alls): direkt till avgångarna.
  if (dirs.length < 2) {
    location.replace(`#/s/${encodeURIComponent(areaId)}/${encodeURIComponent(dirs.length === 1 ? dirs[0].key : 'all')}`);
    return;
  }
  view.innerHTML = `
    <h2 class="section-title">Välj läge</h2>
    <ul class="cards">
      ${dirs
        .map(
          (d) => `
        <li><a class="card dir-card" href="#/s/${encodeURIComponent(areaId)}/${encodeURIComponent(d.key)}">
          <span class="card-title">${esc(d.label)}</span>
          <span class="card-sub">Mot ${esc(d.destinations.slice(0, 3).join(', '))}${d.destinations.length > 3 ? ' m.fl.' : ''}</span>
          <span class="badges">${d.lines.map((l) => badge(l.line, l.ctx)).join('')}</span>
        </a></li>`,
        )
        .join('')}
      <li><a class="card dir-card" href="#/s/${encodeURIComponent(areaId)}/all">
        <span class="card-title">Alla lägen</span>
        <span class="card-sub">Alla avgångar från hållplatsen</span>
      </a></li>
    </ul>`;
}

/** Linjenumret, på färgplatta om linjen har en egen färg. */
function badge(line, ctx) {
  const c = lineColor(line, ctx);
  if (!c) return `<span class="badge plain">${esc(line)}</span>`;
  const border = c.border ? `;--b:${c.border}` : '';
  return `<span class="badge${c.border ? ' bordered' : ''}" style="--c:${c.bg};--t:${c.fg}${border}">${esc(line)}</span>`;
}

// ---------- Avgångar ----------

async function showDepartures(areaId, dir, { force = false, quiet = false } = {}) {
  const name = store.stopName(areaId) || 'Hållplats';
  const starState = () => ({ on: store.isFavorite(areaId, dir) });
  if (!quiet) topbar.set({ title: name, back: true, star: starState() });

  if (!cache.has(areaId) || force) {
    if (!view.querySelector('.board')) view.innerHTML = `<p class="status">Hämtar avgångar…</p>`;
  }
  let data;
  try {
    data = await loadArea(areaId, { force });
  } catch (err) {
    if (!isRoute('s', areaId, dir)) return;
    // Tavlan står kvar med de senaste tiderna; foten visar att kontakten saknas.
    if (view.querySelector('.board')) return quiet ? undefined : toast(errorText(err));
    return renderError(view, err, () => showDepartures(areaId, dir, { force: true }));
  }
  if (!isRoute('s', areaId, dir)) return;

  const dirs = directions(data.departures);
  const dirInfo = dirs.find((d) => d.key === dir);
  const dirLabel = dir === 'all' ? 'Alla lägen' : (dirInfo?.label ?? labelFromKey(dir));
  const stopName = data.stopName || name;
  // "Mot Huskvarna" på korten; de två vanligaste destinationerna på de valda linjerna.
  const lines = store.lineFilter(areaId, dir);
  const shown = directions(onLines(data.departures, lines)).find((d) => d.key === dir);
  const towards = dir === 'all' ? '' : (shown?.destinations.slice(0, 2).join(', ') ?? '');
  const v = { areaId, dir, stopName, dirLabel, towards };
  store.touch(v);

  topbar.set({ title: stopName, back: true, star: starState() });
  current = {
    dirCount: dirs.length,
    render: () => renderBoard(data, v, dirs.length, lines),
    poll: () => showDepartures(areaId, dir, { force: true, quiet: true }),
    freshUntil: () => data.freshUntil,
    star: () => {
      store.toggleFavorite(v);
      topbar.set({ title: stopName, back: true, star: starState() });
      toast(store.isFavorite(areaId, dir) ? 'Sparad som favorit' : 'Borttagen från favoriter');
    },
  };
  current.render();
}

function renderBoard(data, v, dirCount, lines) {
  const now = new Date();
  const rows = buildRows(data.departures, v.dir, now);
  const showPlatform = v.dir === 'all';
  // Linjerna som visas på startsidan står överst; övriga avgångar under, så att inget göms.
  const pinned = lines ? rows.filter((r) => lines.includes(r.line)) : [];
  const others = lines ? rows.filter((r) => !lines.includes(r.line)) : rows;
  const linesText = lines ? `linje ${esc(lines.join(', '))}` : '';
  view.innerHTML = `
    <div class="board-head">
      <span class="dir-label">${esc(v.dirLabel)}</span>
      <span class="head-actions">
        <button class="link-btn${lines ? ' active' : ''}" id="pick-lines">${lines ? `Startsidan: ${linesText}` : 'Visa på startsidan'}</button>
        ${dirCount > 1 ? `<a class="change-dir" href="#/s/${encodeURIComponent(v.areaId)}">Byt läge</a>` : ''}
      </span>
    </div>
    ${
      rows.length
        ? `<div class="board" role="table" aria-label="Avgångar">
            <div class="board-row header" role="row">
              <span role="columnheader">Linje</span>
              <span role="columnheader">Destination</span>
              <span role="columnheader" class="t">Avgår</span>
              <span role="columnheader" class="t">Nästa</span>
            </div>
            ${pinned.map((r) => rowHtml(r, now, showPlatform)).join('')}
            ${lines && !pinned.length ? `<p class="board-note">Inga avgångar på ${linesText} de närmaste två timmarna.</p>` : ''}
            ${lines && others.length ? `<p class="board-divider">Övriga avgångar</p>` : ''}
            ${others.map((r) => rowHtml(r, now, showPlatform)).join('')}
          </div>`
        : `<p class="status">Inga avgångar de närmaste två timmarna.</p>`
    }
    <p class="footer" id="board-updated"></p>`;
  setUpdated(view.querySelector('#board-updated'), data.fetchedAt);
  view.querySelector('#pick-lines').addEventListener('click', () => pickLines(data, v));
}

/**
 * Linjerna som visas på startsidan: de visas på favoritkortet och överst på tavlan.
 * Alla eller inga ikryssade betyder alla linjer.
 */
function pickLines(data, v) {
  const available = linesFor(data.departures, v.dir);
  const chosen = store.lineFilter(v.areaId, v.dir);
  // Valda linjer som inte går just nu ska ändå gå att bocka ur.
  for (const line of chosen ?? []) {
    if (!available.some((l) => l.line === line)) available.push({ line, ctx: {}, destinations: [] });
  }
  let dialog = $('#lines-dialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'lines-dialog';
    document.body.append(dialog);
  }
  dialog.innerHTML = `
    <form method="dialog">
      <h2>Visa på startsidan</h2>
      <p class="hint">${esc(shortName(v.stopName))}, ${esc(v.dirLabel)}. Valda linjer visas på favoritkortet och överst här; övriga avgångar syns under. Inga ikryssade visar alla linjer.</p>
      <ul class="line-list">
        ${available
          .map(
            (l) => `
          <li><label>
            <input type="checkbox" name="line" value="${esc(l.line)}"${chosen?.includes(l.line) ? ' checked' : ''}>
            ${badge(l.line, l.ctx)}
            <span class="line-dest">${esc(l.destinations.join(', ') || 'Går inte just nu')}</span>
          </label></li>`,
          )
          .join('')}
      </ul>
      <div class="dialog-actions">
        <button value="clear" type="submit" class="btn ghost">Visa alla</button>
        <button value="cancel" type="submit" class="btn ghost">Avbryt</button>
        <button value="save" type="submit" class="btn">Spara</button>
      </div>
    </form>`;
  dialog.onclose = () => {
    if (dialog.returnValue === 'cancel' || !dialog.returnValue) return;
    const picked = [...dialog.querySelectorAll('input[name=line]:checked')].map((i) => i.value);
    const all = picked.length === available.length;
    store.setLineFilter(v.areaId, v.dir, dialog.returnValue === 'clear' || all ? null : picked);
    showDepartures(v.areaId, v.dir);
  };
  dialog.returnValue = '';
  dialog.showModal();
}

function rowHtml(r, now, showPlatform) {
  const [first, next] = r.times;
  const a = formatTime(first, now);
  const n = next ? formatTime(next, now) : null;
  const delay = first.delayMin >= 2 && !first.cancelled ? `<span class="delay">+${first.delayMin}</span>` : '';
  return `
    <div class="board-row" role="row">
      <span role="cell">${badge(r.line, r.ctx)}</span>
      <span role="cell" class="dest">
        <span class="dest-name">${esc(r.destination)}</span>${r.via ? ` <span class="via">${esc(r.via)}</span>` : ''}
        ${showPlatform && r.platform ? `<span class="platform">${esc(r.platform)}</span>` : ''}
      </span>
      <span role="cell" class="t ${a.cls}${first.realtime ? '' : ' planned'}">${a.text}${a.unit ? `<small>${a.unit}</small>` : ''}${delay}</span>
      <span role="cell" class="t next ${n?.cls ?? ''}">${n ? `${n.text}${n.unit ? `<small>${n.unit}</small>` : ''}` : '–'}</span>
    </div>`;
}

const labelFromKey = (key) => (key.startsWith('p:') ? `Läge ${key.slice(2)}` : modeLabel(key.slice(2)));

$('#star').addEventListener('click', () => current.star?.());

// Minuterna räknas ner utan nya anrop.
setInterval(() => current.render?.(), 15_000);

// ---------- Automatisk uppdatering ----------

// Medan appen syns på skärmen hämtas avgångarna en sekund efter att Trafiklabs svar har gått
// ut, alltså så fort det finns nyare tider (ungefär en gång i minuten). Går appen till
// bakgrunden (annan app, låst skärm, annan flik) hämtas inget, och när den syns igen hämtas
// direkt om tiderna hunnit bli gamla. Utan data, t.ex. efter ett fel, görs nya försök var 15:e s.
const RETRY_MS = 15_000;
let polling = false;
let lastPoll = 0;

setInterval(() => {
  if (document.visibilityState !== 'visible' || polling || !current.poll || !navigator.onLine) return;
  const now = Date.now();
  const due = current.freshUntil?.() || 0;
  if (now < due + 1000 || now - lastPoll < (due ? 5_000 : RETRY_MS)) return;
  polling = true;
  lastPoll = now;
  Promise.resolve()
    .then(() => current.poll())
    .catch(() => {})
    .finally(() => (polling = false));
}, 1000);

// En app på hemskärmen laddas inte om när den öppnas igen, utan fortsätter där den var. Har den
// legat i bakgrunden en stund laddas sidan om, så att en ny version hämtas (sw.js hämtar från
// nätet först). Adressen behåller vyn, och inställningar och favoriter ligger i localStorage.
const RELOAD_AFTER_MS = 10 * 60_000;
let hiddenAt = 0;

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') {
    hiddenAt = Date.now();
    return;
  }
  if (hiddenAt && Date.now() - hiddenAt > RELOAD_AFTER_MS && navigator.onLine) {
    location.reload();
    return;
  }
  current.render?.(); // nedräkningen direkt; nya tider hämtas av timern ovan om de behövs
});

const isRoute = (...parts) => {
  const now = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  return parts.every((p, i) => now[i] === p) && now.length === parts.length;
};

// ---------- Alla favoriter ----------

function showFavorites() {
  topbar.set({ title: 'Favoriter', back: true });
  const render = () => {
    const favs = store.favorites().sort((a, b) => a.stopName.localeCompare(b.stopName, 'sv') || a.dirLabel.localeCompare(b.dirLabel, 'sv'));
    view.innerHTML = favs.length
      ? `<ul class="cards">${favs.map((v) => viewCard(v, { removable: true })).join('')}</ul>`
      : `<p class="empty">Inga favoriter än.</p>`;
    bindCardButtons(view, render);
  };
  render();
}

// ---------- Fel och meddelanden ----------

function errorText(err) {
  if (err instanceof ApiError) {
    if (err.code === 'missing_key') return 'Ingen API-nyckel angiven.';
    if (err.code === 'bad_key') return 'API-nyckeln godtogs inte av Trafiklab.';
    if (err.code === 'network') return 'Ingen kontakt med Trafiklab. Kontrollera anslutningen.';
    return `Trafiklab svarade med fel (${err.status}).`;
  }
  return 'Något gick fel.';
}

function renderError(el, err, retry) {
  if (err instanceof ApiError && (err.code === 'missing_key' || err.code === 'bad_key')) {
    return renderMissingKey(el, errorText(err));
  }
  el.innerHTML = `<div class="notice"><p>${esc(errorText(err))}</p><button class="btn" id="retry">Försök igen</button></div>`;
  el.querySelector('#retry').addEventListener('click', retry);
}

function renderMissingKey(el, text = 'Lägg in en API-nyckel från Trafiklab för att komma igång.') {
  el.innerHTML = `<div class="notice"><p>${esc(text)}</p><button class="btn" id="open-settings">Ange API-nyckel</button></div>`;
  el.querySelector('#open-settings').addEventListener('click', openSettings);
}

let toastTimer;
function toast(text) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

// ---------- Inställningar ----------

function openSettings() {
  const dialog = $('#settings-dialog');
  $('#api-key').value = store.getSavedKey();
  dialog.showModal();
}

$('#settings-dialog').addEventListener('close', () => {
  const dialog = $('#settings-dialog');
  if (dialog.returnValue !== 'save') return;
  store.setKey($('#api-key').value);
  cache.clear();
  route();
});

// ---------- Start ----------

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // Ny service worker (ny version publicerad): ladda om när appen inte används, inte mitt i.
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return (hadController = true); // första installationen
    if (document.visibilityState === 'hidden') location.reload();
    else hiddenAt = 1; // laddas om nästa gång appen öppnas
  });
}
// Be webbläsaren att inte rensa sparade inställningar och favoriter vid platsbrist.
navigator.storage?.persist?.().catch(() => {});
route();
