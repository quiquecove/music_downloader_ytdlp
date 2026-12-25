import assert from "node:assert/strict";
import { test } from "node:test";
import { clipboardKey, clipboardLinks, songQueries } from "../src/links.ts";

test("lo que no es un enlace se busca, una canción por línea", () => {
  assert.deepEqual(songQueries("  bad bunny   moscow mule "), ["bad bunny moscow mule"]);
  assert.deepEqual(songQueries("Tusa\n\nLa Flaca\r\nTusa"), ["Tusa", "La Flaca"]);
  assert.deepEqual(songQueries("AC/DC - T.N.T."), ["AC/DC - T.N.T."]);
  assert.deepEqual(songQueries("Re: Stacks"), ["Re: Stacks"]);
  assert.deepEqual(songQueries("   "), []);
});

test("los enlaces y lo que entiende yt-dlp no se buscan", () => {
  for (const link of [
    "https://youtu.be/abc",
    "mira esto https://youtu.be/abc",
    "youtu.be/abc",
    "www.youtube.com/watch?v=abc",
    "spotify:track:6habFhsOp2NvshLv26DqMb",
    "ytsearch5:tusa",
    "file:///tmp/a.webm",
  ]) {
    assert.deepEqual(songQueries(link), [], link);
  }
});

test("del portapapeles solo se ofrecen enlaces de música y vídeo", () => {
  assert.deepEqual(clipboardLinks("mira https://music.youtube.com/watch?v=abc&si=x."), [
    "https://music.youtube.com/watch?v=abc&si=x",
  ]);
  assert.deepEqual(clipboardLinks("https://example.com/a"), []);
});

test("volver a copiar el mismo enlace cuenta como una copia nueva", () => {
  const links = ["https://youtu.be/abc"];
  assert.equal(clipboardKey(links, 7), clipboardKey(links, 7));
  assert.notEqual(clipboardKey(links, 7), clipboardKey(links, 8));
  // Sin contador (Linux) se compara solo el enlace.
  assert.equal(clipboardKey(links, null), clipboardKey(links, null));
  assert.equal(clipboardKey([], 7), null);
});
