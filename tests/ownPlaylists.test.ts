import assert from "node:assert/strict";
import { test } from "node:test";
import { FAVORITES, type OwnPlaylist, addSongs, moveSong, ownCollections, relink, removeSong, replaceSong } from "../src/ownPlaylists.ts";

const track = (path: string, title = path, artist: string | null = "Queen") => ({ path, title, artist }) as never;
const empty: OwnPlaylist[] = [{ id: FAVORITES, name: "Favoritas", songs: [] }];
const paths = (l: OwnPlaylist[]) => l[0].songs.map((s) => s.path);

test("añade sin repetir, reordena y quita", () => {
  let l = addSongs(empty, FAVORITES, [track("a"), track("b"), track("a"), track("c")]);
  l = addSongs(l, FAVORITES, [track("b"), track("d")]);
  assert.deepEqual(paths(l), ["a", "b", "c", "d"]);
  assert.deepEqual(paths(moveSong(l, FAVORITES, "a", "c")), ["b", "c", "a", "d"]);
  assert.deepEqual(paths(moveSong(l, FAVORITES, "d", "b")), ["a", "d", "b", "c"]);
  assert.deepEqual(paths(removeSong(l, FAVORITES, "b")), ["a", "c", "d"]);
});

test("encuentra las canciones que han cambiado de archivo, sin adivinar", () => {
  const l = addSongs(empty, FAVORITES, [track("1.flac", "Uno"), track("2.flac", "Dos"), track("3.flac", "Tres")]);
  const library = [track("m/1.mp3", "uno"), track("a/2.mp3", "Dos"), track("b/2.mp3", "Dos")];
  assert.deepEqual(paths(relink(l, library)), ["m/1.mp3", "2.flac", "3.flac"]);
  // Nada que cambiar: la misma lista, para no volver a guardar ni pintar.
  const same = [track("1.flac", "Uno"), track("2.flac", "Dos"), track("3.flac", "Tres")];
  assert.equal(relink(l, same), l);
  assert.equal(relink(l, []), l);
});

test("lo que no está en la biblioteca se cuenta pero no se pierde", () => {
  const l = addSongs(empty, FAVORITES, [track("a"), track("b")]);
  const [c] = ownCollections(l, [track("b")]);
  assert.equal(c.key, "p:favorites");
  assert.equal(c.subtitle, "1 no está en la biblioteca");
  assert.deepEqual(c.tracks.map((t) => t.path), ["b"]);
});

test("una canción editada se sigue encontrando si después cambia de archivo", () => {
  const l = addSongs(empty, FAVORITES, [track("1.mp3", "Uno (Official Video)")]);
  const edited = relink(l, [track("1.mp3", "Uno", "Mecano")]);
  assert.deepEqual(edited[0].songs, [{ path: "1.mp3", title: "Uno", artist: "Mecano" }]);
  assert.deepEqual(paths(relink(edited, [track("discos/1.mp3", "Uno", "Mecano")])), ["discos/1.mp3"]);
});

test("al quitar una repetida, la copia que se queda ocupa su sitio", () => {
  const kept = track("buena.flac", "Uno");
  const l = addSongs(empty, FAVORITES, [track("a"), track("mala.mp3", "Uno (Video)"), track("b")]);
  assert.deepEqual(paths(replaceSong(l, "mala.mp3", kept)), ["a", "buena.flac", "b"]);
  // Si las dos estaban en la lista, no sale dos veces.
  const both = addSongs(l, FAVORITES, [kept]);
  assert.deepEqual(paths(replaceSong(both, "mala.mp3", kept)), ["a", "b", "buena.flac"]);
  // Una lista sin esa canción no cambia.
  assert.equal(replaceSong(l, "otra", kept)[0], l[0]);
});
