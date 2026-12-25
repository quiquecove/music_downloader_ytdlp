import assert from "node:assert/strict";
import { test } from "node:test";
import { artistKeys, findDuplicates, sameSong, titleKey } from "../src/cleanup.ts";
import type { Track } from "../src/library.ts";

const track = (path: string, title: string, artist: string | null, extra: Partial<Track> = {}): Track => ({
  path,
  title,
  artist,
  album: null,
  albumArtist: null,
  track: null,
  disc: null,
  year: null,
  duration: 200,
  bitrate: 128,
  folder: "",
  modified: 1,
  ...extra,
});

const paths = (tracks: Track[]) => findDuplicates(tracks).map((g) => g.tracks.map((t) => t.path));

test("el título se compara sin adornos, pero distingue versiones", () => {
  for (const t of [
    "Despechá",
    "DESPECHÁ (Official Video)",
    "Despecha [Lyrics]",
    "Despechá (feat. Alguien)",
    "Despechá ft. Alguien",
    "Despechá - Remastered 2011",
    "Despechá (2011 Remaster)",
  ]) {
    assert.equal(titleKey(t), "despecha", t);
  }
  assert.notEqual(titleKey("Despechá (Remix)"), "despecha");
  assert.notEqual(titleKey("Despechá (Live)"), "despecha");
  assert.notEqual(titleKey("Despechá - En directo"), "despecha");
  assert.notEqual(titleKey("Despechá (Rauw Version)"), "despecha");
  // Títulos que son solo ruido o signos no se quedan vacíos.
  assert.equal(titleKey("Video"), "video");
  assert.equal(titleKey("???"), "???");
  assert.equal(titleKey("1999"), "1999");
});

test("los artistas se separan", () => {
  assert.deepEqual([...artistKeys("KAROL G & Nicki Minaj, Otro feat. Más")], ["karol g", "nicki minaj", "otro", "mas"]);
  assert.deepEqual([...artistKeys("ROSALÍA - Topic")], ["rosalia"]);
  assert.deepEqual([...artistKeys("Lynyrd Skynyrd")], ["lynyrd skynyrd"]);
  assert.equal(artistKeys(null).size, 0);
});

test("agrupa las repetidas y sugiere la de más calidad", () => {
  const groups = findDuplicates([
    track("/m/a.mp3", "Tusa (Official Video)", "KAROL G", { bitrate: 256, duration: 202, folder: "Verano" }),
    track("/m/b.m4a", "Tusa", "KAROL G, Nicki Minaj"),
    track("/m/c.flac", "TUSA", "Nicki Minaj", { bitrate: 100, folder: "Fiesta" }),
    track("/m/d.mp3", "Otra", "KAROL G"),
  ]);
  // c no comparte artista con a, pero sí con b.
  assert.deepEqual(
    groups.map((g) => g.tracks.map((t) => t.path)),
    [["/m/c.flac", "/m/a.mp3", "/m/b.m4a"]],
  );
  assert.equal(groups[0].sameFolder, false);
  assert.deepEqual(paths([track("/a.opus", "X", "Y", { bitrate: 900 }), track("/b.flac", "X", "Y")]), [
    ["/b.flac", "/a.opus"],
  ]);
});

test("no junta canciones distintas", () => {
  assert.deepEqual(paths([track("/a", "Intro", "Uno"), track("/b", "Intro", "Dos")]), []);
  assert.deepEqual(paths([track("/a", "X", "Y"), track("/b", "X", "Y", { duration: 260 })]), []);
  assert.deepEqual(paths([track("/a", "X", "Y"), track("/b", "X (Live)", "Y")]), []);
  assert.deepEqual(paths([track("/a", "X", null), track("/b", "X", "Y")]), []);
  assert.deepEqual(paths([track("/a", "X", null), track("/b", "X", null)]), [["/a", "/b"]]);
  // Tres con el mismo título: dos iguales y una de otra duración.
  assert.deepEqual(
    paths([track("/a", "X", "Y"), track("/b", "X", "Y", { duration: 300 }), track("/c", "X", "Y", { duration: 201 })]),
    [["/a", "/c"]],
  );
});

test("solo acepta para la portada un resultado que es la misma canción", () => {
  const song = (title: string, artist: string, duration: number, thumbnail: string | null = "t.jpg") =>
    ({ url: title, title, artist, duration, thumbnail, album: null }) as never;
  const t = track("/a", "Tusa", "KAROL G");
  const good = song("Tusa", "KAROL G, Nicki Minaj", 201);
  assert.equal(
    sameSong(t, [
      song("Tusa (Remix)", "KAROL G", 200),
      song("Tusa", "Otro", 200),
      song("Tusa", "KAROL G", 260),
      song("Tusa", "KAROL G", 200, null),
      good,
    ]),
    good,
  );
  assert.equal(sameSong(track("/a", "Tusa", null), [good]), undefined);
});
