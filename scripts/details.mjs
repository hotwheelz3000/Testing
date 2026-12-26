// Backup details pages for titles Cinemeta doesn't have yet (mostly brand-new shows).
// Without them Nuvio says "Could not load details from any addon".
// Writes <folder>/meta/<type>/<id>.json from TMDB. Titles Cinemeta already has get no file, so apps keep using Cinemeta.
import { readdir, rm } from "node:fs/promises";
import { get, readJson, writeJson, fileCache } from "./util.mjs";
import { api, tmdbIdFor } from "./tmdb.mjs";

const known = fileCache("_cache/cinemeta.json"); // titles Cinemeta has; missing ones are rechecked every run
export const saveDetailsCache = known.save;

const IMG = "https://image.tmdb.org/t/p";
const img = (size, path) => (path ? `${IMG}/${size}${path}` : undefined);

// true = Cinemeta has it (with episodes, for shows), false = missing, null = couldn't check.
async function inCinemeta(type, id) {
  if (!id.startsWith("tt")) return false; // Cinemeta only knows IMDb ids
  const saved = await known.load();
  const key = `${type}|${id}`;
  if (saved[key]) return true;
  try {
    const { meta } = await get(`https://v3-cinemeta.strem.io/meta/${type}/${id}.json`);
    if (!meta?.name || (type === "series" && !meta.videos?.length)) return false;
    return (saved[key] = true);
  } catch (e) { return e.message === "HTTP 404" ? false : null; }
}

async function episodes(tmdbId, seasons, idBase) {
  const videos = [];
  const numbers = seasons.map(s => s.season_number);
  for (let i = 0; i < numbers.length; i += 20) { // TMDB allows 20 extras per request
    const group = numbers.slice(i, i + 20);
    const j = await api(`/tv/${tmdbId}`, { append_to_response: group.map(n => `season/${n}`).join(",") });
    if (!j) return null; // failed: don't save half a show
    for (const n of group) for (const e of j[`season/${n}`]?.episodes || []) videos.push({
      id: `${idBase}:${e.season_number}:${e.episode_number}`,
      title: e.name || `Episode ${e.episode_number}`,
      season: e.season_number, episode: e.episode_number,
      released: e.air_date ? `${e.air_date}T00:00:00.000Z` : undefined,
      overview: e.overview || undefined,
      thumbnail: img("w500", e.still_path),
    });
  }
  return videos;
}

// The details page for a catalog item, or null if TMDB can't provide it.
async function fromTmdb(m) {
  const kind = m.type === "movie" ? "movie" : "tv";
  const tmdbId = await tmdbIdFor(m);
  if (!tmdbId) return null;
  const j = await api(`/${kind}/${tmdbId}`, { append_to_response: "credits,external_ids" });
  if (!j) return null;
  const imdb = m.id.startsWith("tt") ? m.id : j.external_ids?.imdb_id || undefined;
  const videos = kind === "tv" ? await episodes(tmdbId, j.seasons || [], imdb || m.id) : undefined;
  if (videos === null) return null;
  const minutes = j.runtime || j.episode_run_time?.[0];
  const crew = job => (j.credits?.crew || []).filter(c => c.job === job).map(c => c.name);
  return {
    ...basic(m), imdb_id: imdb,
    description: j.overview || m.description || undefined,
    releaseInfo: String(j.release_date || j.first_air_date || m.releaseInfo || "").slice(0, 4) || undefined,
    status: j.status || undefined,
    runtime: minutes ? `${minutes} min` : undefined,
    genres: (j.genres || []).map(g => g.name),
    cast: (j.credits?.cast || []).slice(0, 10).map(c => c.name),
    director: crew("Director"),
    videos,
    behaviorHints: kind === "movie" ? { defaultVideoId: imdb || m.id } : { hasScheduledVideos: !!j.next_episode_to_air },
  };
}

// What the catalog already knows: enough for the page to open.
const basic = m => ({
  id: m.id, type: m.type, name: m.name, poster: m.poster, background: m.background, logo: m.logo,
  description: m.description || undefined, releaseInfo: m.releaseInfo || undefined,
});

export async function writeDetails(folder, items) {
  const queue = [...new Map(items.map(m => [`${m.type}|${m.id}`, m])).values()];
  const keep = new Set();
  let written = 0, bare = 0;
  const save = async (path, meta) => { keep.add(path); await writeJson(path, { meta }, false); };

  const worker = async () => {
    for (let m; (m = queue.shift()); ) {
      const path = `${folder}/meta/${m.type}/${m.id}.json`;
      const has = await inCinemeta(m.type, m.id);
      if (has) continue;
      if (has === null) { keep.add(path); continue; } // unknown: leave any earlier page alone
      const meta = await fromTmdb(m).catch(e => { console.log(`  details: ${m.name}: ${e.message}`); return null; });
      if (!meta) {
        if (await readJson(path, null)) { keep.add(path); continue; } // keep the last good page
        await save(path, basic(m));
        bare++;
        console.log(`  details without TMDB: ${m.name} (${m.id})`);
        continue;
      }
      await save(path, meta);
      written++;
      // Nuvio swaps a tmdb: id for the IMDb one when it can, so answer to that id too.
      if (!m.id.startsWith("tt") && meta.imdb_id && (await inCinemeta(m.type, meta.imdb_id)) === false)
        await save(`${folder}/meta/${m.type}/${meta.imdb_id}.json`, { ...meta, id: meta.imdb_id });
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));

  // Remove pages no longer needed (Cinemeta has the title now, or it left the lists).
  for (const type of ["series", "movie"]) {
    for (const f of await readdir(`${folder}/meta/${type}`).catch(() => [])) {
      const path = `${folder}/meta/${type}/${f}`;
      if (!keep.has(path)) await rm(path);
    }
  }
  console.log(`backup details: ${written} from TMDB, ${bare} basic`);
}
