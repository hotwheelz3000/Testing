// Copies of the journey.co.il "<Network> - Recent TV Shows" addons, one addon per TMDB network.
// Run from the Pages branch checkout; writes networks/<id>/manifest.json and networks/<id>/catalog/network/<id>.json
import { writeJson } from "../scripts/util.mjs";
import { api, tmdbEnabled } from "../scripts/tmdb.mjs";

const NETWORKS = { 213: "Netflix", 453: "Hulu", 2552: "Apple TV", 1024: "Amazon Prime", 2739: "Disney", 4330: "Paramount", 49: "HBO" };
const PAGES = 5; // 20 shows a page = the 100 newest
const POSTER = "https://image.tmdb.org/t/p/w600_and_h900_bestv2";

if (!tmdbEnabled) throw new Error("needs the TMDB_KEY secret");
const today = new Date().toISOString().slice(0, 10);
let failures = 0;

async function newestShows(network) {
  const shows = new Map(); // by id: a title can repeat across pages
  for (let page = 1; page <= PAGES; page++) {
    const j = await api("/discover/tv", {
      with_networks: network, sort_by: "first_air_date.desc", "first_air_date.lte": today, page: String(page),
    });
    if (!j?.results) throw new Error(`TMDB page ${page} failed`);
    for (const r of j.results) shows.set(r.id, {
      id: `tmdb:${r.id}`, name: r.name,
      ...(r.poster_path ? { poster: POSTER + r.poster_path } : {}),
      type: "series",
      releaseInfo: r.first_air_date.split("-").reverse().join("-"), // DD-MM-YYYY
      description: r.overview || "",
    });
    if (page >= j.total_pages) break;
  }
  if (!shows.size) throw new Error("no shows");
  return [...shows.values()];
}

for (const [id, label] of Object.entries(NETWORKS)) {
  const name = `${label} - Recent TV Shows`;
  try {
    const metas = await newestShows(id);
    await writeJson(`networks/${id}/catalog/network/${id}.json`, { metas });
    await writeJson(`networks/${id}/manifest.json`, {
      id: `com.hotwheelz3000.network.${id}`, version: "1.0.0", name,
      description: "Newest shows on this network, from TMDB",
      resources: ["catalog"], types: ["network"],
      catalogs: [{ type: "network", id, name }],
    });
    console.log(`${name}: ${metas.length}`);
  } catch (e) {
    failures++;
    console.log(`!! ${name} failed: ${e.message} (keeping last version)`);
  }
}
if (failures) process.exitCode = 1;
