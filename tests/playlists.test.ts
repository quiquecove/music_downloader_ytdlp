import assert from "node:assert/strict";
import { test } from "node:test";
import { type SavedPlaylist, follow, markSeen, planSync, playlistId, trackKey } from "../src/playlists.ts";

const yt = (id: string) => `https://www.youtube.com/watch?v=${id.padEnd(11, "0")}`;
const song = (id: string, index: number, extra = {}) =>
  ({ url: yt(id), title: id, index, checked: true, downloaded: null, ...extra }) as never;
const group = (items: unknown[], extra = {}) =>
  ({ url: "https://www.youtube.com/playlist?list=PL1", title: "Lista", folder: "Lista", album: false, items, ...extra }) as never;
const preview = { format: "mp3", outputDir: "/m", cookies: "", organize: false, musicbrainz: true } as never;
const track = (title: string, index: number, state: string, extra = {}) =>
  song("", index, {
    url: "",
    title,
    checked: false,
    streaming: { track: { title, artists: ["Tyler", "The Creator"] }, state, chosen: null, candidates: [] },
    ...extra,
  });
const titles = (items: { title: string | null }[]) => items.map((i) => i.title);

test("reconoce la misma playlist con enlaces distintos", () => {
  assert.equal(playlistId("https://music.youtube.com/playlist?list=PL1&si=x"), playlistId(yt("a") + "&list=PL1"));
  assert.equal(
    playlistId("https://open.spotify.com/intl-es/playlist/37abc?si=1"),
    playlistId("spotify:playlist:37abc"),
  );
  assert.equal(playlistId("https://listen.tidal.com/playlist/ab-1"), playlistId("https://tidal.com/browse/playlist/ab-1"));
  assert.equal(
    playlistId("https://www.qobuz.com/ie-en/playlists/3384606"),
    playlistId("https://open.qobuz.com/playlist/3384606?x=1"),
  );
  assert.equal(
    playlistId("https://www.qobuz.com/us-en/album/rumours-fleetwood-mac/0603497941032"),
    playlistId("https://www.qobuz.com/album/rumours/0603497941032/"),
  );
  assert.notEqual(playlistId("https://x.com/set?id=1"), playlistId("https://x.com/set?id=2"));
});

test("solo son nuevas las que no se han visto, y siguen la numeración", () => {
  // «b» se desmarcó al guardar: no se quiere.
  let [p] = follow([], group([song("a", 1), song("b", 2, { checked: false })]), preview);
  [p] = markSeen([p], p.id, [trackKey(song("a", 1))]);
  // Las nuevas aparecen arriba, y hay un vídeo borrado y una repetida.
  const now = group([song("c", 1), song("a", 2), song("b", 3), song("d", 4), song("d", 5), song("e", 6, { title: "[Deleted video]" })]);
  const { fresh, playlist } = planSync(p, now, [], []);
  assert.deepEqual(fresh.map((i) => [i.title, i.index]), [["c", 3], ["d", 4]]);
  assert.equal(playlist.lastIndex, 4);
  // Lo que no llegó a descargarse se vuelve a ofrecer.
  assert.deepEqual(titles(planSync(playlist, now, [], []).fresh), ["c", "d"]);
});

test("no repite lo que está en el historial o en Descargas", () => {
  const [p] = follow([], group([]), preview);
  const history = [
    { url: "https://youtu.be/a0000000000", format: "flac" },
    { url: yt("b"), format: "mp4" },
  ] as never;
  const downloads = [{ url: yt("c"), format: "mp3", status: "error" }] as never;
  const { fresh, playlist } = planSync(p, group([song("a", 1), song("b", 2), song("c", 3)]), history, downloads);
  assert.deepEqual(titles(fresh), ["b"]); // Como vídeo no cuenta para una playlist de audio.
  assert.deepEqual(playlist.seen, [trackKey(song("a", 1))]);
});

test("Spotify/Tidal: las dudosas esperan al usuario y las no encontradas se vuelven a buscar", () => {
  const items = [track("X", 1, "doubtful"), track("Y", 2, "none"), track("Z", 3, "found")];
  const [p] = follow([], group(items, { service: "spotify", url: "spotify:playlist:1" }), preview);
  assert.deepEqual(titles(p.review), ["X", "Y"]);
  const now = group([track("X", 1, "searching"), track("Y", 2, "searching"), track("Z", 3, "searching"), track("W", 4, "searching")]);
  const { fresh, playlist } = planSync(p, now, [], []);
  assert.deepEqual(fresh.map((i) => [i.title, i.index]), [["Y", 2], ["W", 4]]);
  assert.deepEqual(titles(playlist.review), ["X"]);
  assert.equal(playlist.added, 1);
  // Al elegir una en «Revisar» deja de estar pendiente; el resto sigue.
  const [after] = follow([p], group([track("X", 1, "manual", { url: yt("x"), checked: true }), track("Y", 2, "none")], { url: "spotify:playlist:1" }), preview);
  assert.deepEqual(titles(after.review), ["Y"]);
});

test("guardar otra vez conserva los ajustes", () => {
  const list: SavedPlaylist[] = follow([], group([song("a", 1)]), preview);
  list[0].format = "flac";
  const again = follow(list, group([song("a", 1), song("b", 2, { checked: false })]), preview);
  assert.equal(again.length, 1);
  assert.equal(again[0].format, "flac");
  assert.deepEqual(again[0].seen, [trackKey(song("b", 2))]);
});

test("Qobuz no se sincroniza sola: leerla abre una ventana", () => {
  const items = [track("X", 1, "found")];
  const [q] = follow([], group(items, { service: "qobuz", url: "https://open.qobuz.com/playlist/1" }), preview);
  const [s] = follow([], group(items, { service: "spotify", url: "spotify:playlist:1" }), preview);
  assert.deepEqual([q.auto, s.auto], [false, true]);
});
