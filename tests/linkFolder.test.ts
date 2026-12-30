import assert from "node:assert/strict";
import { test } from "node:test";
import { linkFolder, numberLinked } from "../src/linkFolder.ts";
import { follow, planSync, playlistInFolder } from "../src/playlists.ts";

const yt = (id: string) => `https://www.youtube.com/watch?v=${id.padEnd(11, "0")}`;
const song = (id: string, title: string, artist: string | null, duration: number | null, index: number, extra = {}) =>
  ({ url: yt(id), title, artist, duration, index, checked: true, downloaded: null, topic: false, ...extra }) as never;
const file = (name: string, title: string, artist: string | null, duration: number, extra = {}) =>
  ({ path: `/m/Mix/${name}`, title, artist, albumArtist: null, album: null, duration, folder: "", ...extra }) as never;
const group = (items: unknown[], extra = {}) =>
  ({ key: "g", kind: "playlist", url: "https://www.youtube.com/playlist?list=PL1", title: "Mix", folder: "Mix", album: false, items, ...extra }) as never;
const preview = { format: "best", outputDir: "/d", cookies: "", organize: false, musicbrainz: true } as never;
const owned = (g: { items: { inFolder?: string }[] }) => g.items.map((i) => !!i.inFolder);
const track = (title: string, artists: string[], index: number) =>
  song("", title, artists.join(", "), 200, index, {
    url: "",
    checked: false,
    streaming: { track: { title, artists }, state: "searching", chosen: null, candidates: [] },
  });

test("reconoce lo que ya está en la carpeta", () => {
  const files = [
    file("01 - KAROL G - Tusa.mp3", "Tusa", "KAROL G, Nicki Minaj", 200),
    file("cualquiera.mp3", "Otro título", "Nadie", 100),
    file("Loquesea [dQw4w9WgXcQ].mp3", "Loquesea", null, 212),
    file("04 - Quevedo - Columbia.mp3", "Columbia", "Quevedo", 186),
  ];
  const history = [{ url: yt("hist"), path: "/m/Mix/cualquiera.mp3", format: "mp3" }] as never;
  const items = [
    song("a", "KAROL G, Nicki Minaj - Tusa (Official Video)", "KarolGVEVO", 215, 1),
    song("hist", "Con las etiquetas cambiadas", "X", 100, 2),
    song("dQw4w9WgXcQ", "Never Gonna Give You Up", "Rick Astley", 212, 3),
    song("b", "Columbia", "Canal de letras", 187, 4), // Otro artista, pero dura lo mismo.
    song("c", "Columbia", "Otro grupo", 300, 5),
    song("d", "KAROL G - Tusa (Remix)", "KarolGVEVO", 200, 6),
  ];
  const linked = linkFolder(group(items), "/m/Mix", files, history);
  assert.deepEqual(owned(linked), [true, true, true, true, false, false]);
  assert.deepEqual(linked.items.map((i) => i.checked), [false, false, false, false, true, true]);
});

test("lo nuevo sigue la numeración y el formato de la carpeta, y después solo se baja lo añadido", () => {
  const files = [file("01 - A - Uno.mp3", "Uno", "A", 100), file("07 - A - Dos.mp3", "Dos", "A", 100)];
  const items = [song("n", "Nueva", "A", 100, 1), song("1", "Uno", "A", 100, 2), song("2", "Dos", "A", 100, 3)];
  const g = numberLinked(linkFolder(group(items), "/m/Mix", files, []));
  assert.equal(g.items[0].index, 8);
  const [p] = follow([], g, preview);
  assert.deepEqual([p.outputDir, p.ownDir, p.format, p.lastIndex, p.seen.length], ["/m/Mix", true, "mp3", 8, 2]);
  const { fresh } = planSync(p, group([...items, song("z", "Última", "A", 100, 4)]), [], [{ url: yt("n"), format: "mp3" }] as never);
  assert.deepEqual(fresh.map((i) => [i.title, i.index]), [["Última", 9]]);
});

test("sin números en la carpeta, lo nuevo tampoco lo lleva", () => {
  const files = [file("A - Uno.m4a", "Uno", "A", 100), file("99 Problems.m4a", "99 Problems", "A", 100)];
  const items = [song("1", "Uno", "A", 100, 1), song("n", "Nueva", "A", 100, 2)];
  const g = numberLinked(linkFolder(group(items), "/m/Mix", files, []));
  assert.equal(g.items[1].index, null);
  const [p] = follow([], g, preview);
  assert.equal(p.format, "best");
  assert.equal(planSync(p, group([song("z", "Z", "A", 100, 3)]), [], []).fresh[0].index, null);
});

test("Spotify: lo que ya está no queda por revisar", () => {
  const files = [file("01 - Tyler - X.mp3", "X", "Tyler, The Creator", 201)];
  const items = [track("X", ["Tyler", "The Creator"], 1), track("Y", ["Tyler"], 2)];
  const g = numberLinked(linkFolder(group(items, { service: "spotify", url: "spotify:playlist:1" }), "/m/Mix", files, []));
  const [p] = follow([], g, preview);
  assert.deepEqual(p.review.map((i) => [i.title, i.index]), [["Y", 2]]);
  assert.equal(p.seen.length, 1);
});

test("al elegir otra carpeta se vuelve a marcar lo que no está en ella", () => {
  const items = [song("1", "Uno", "A", 100, 1)];
  const first = linkFolder(group(items), "/m/Mix", [file("Uno.mp3", "Uno", "A", 100)], []);
  const second = linkFolder(first, "/m/Otra", [file("Dos.mp3", "Dos", "A", 100)], []);
  assert.deepEqual([first.items[0].checked, second.items[0].checked, second.items[0].inFolder], [false, true, undefined]);
});

test("una carpeta en subcarpetas Artista/Álbum sigue ordenada así", () => {
  const files = [file("A/Disco/01 - Uno.mp3", "Uno", "A", 100, { folder: "A/Disco" })];
  const g = linkFolder(group([song("1", "Uno", "A", 100, 1)]), "/m/Mix", files, []);
  assert.equal(g.linked?.organize, true);
});

test("enlazar una playlist ya guardada cambia su carpeta", () => {
  const items = [song("1", "Uno", "A", 100, 1)];
  const list = follow([], group(items), preview);
  assert.equal(playlistInFolder(list, "/d/Mix")?.id, list[0].id);
  const g = numberLinked(linkFolder(group(items), "C:\\m\\Mix", [file("Uno.mp3", "Uno", "A", 100)], []));
  const after = follow(list, g, preview);
  assert.equal(after.length, 1);
  assert.equal(playlistInFolder(after, "C:\\m\\Mix\\")?.id, list[0].id);
});
