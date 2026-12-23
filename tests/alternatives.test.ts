import assert from "node:assert/strict";
import { test } from "node:test";
import { alternativeQuery, toAlternative, withAlternative } from "../src/alternatives.ts";

const download = (fields: object) =>
  ({ id: 1, url: "https://youtu.be/viejo", format: "mp3", title: null, artist: null, index: 7, ...fields }) as never;
const entry = (url: string, title = "Tusa") => ({
  url,
  title,
  index: 0,
  duration: 200,
  artist: "KAROL G",
  thumbnail: "nueva.jpg",
  topic: true,
});

test("busca con los mejores datos que haya", () => {
  const song = { artist: "KAROL G", title: "Tusa", duration: 200 };
  assert.deepEqual(alternativeQuery(download({ song })), { title: "Tusa", artists: ["KAROL G"], duration: 200 });
  const tags = { title: "Tusa", artist: "KAROL G, Nicki Minaj" };
  assert.deepEqual(alternativeQuery(download({ song, tags }))?.artists, ["KAROL G", "Nicki Minaj"]);
  assert.deepEqual(alternativeQuery(download({ title: "Tusa" })), { title: "Tusa", artists: [], duration: null });
});

test("sin título o en vídeo no se puede buscar", () => {
  assert.equal(alternativeQuery(download({ title: "[Deleted video]" })), null);
  assert.equal(alternativeQuery(download({})), null);
  assert.equal(alternativeQuery(download({ title: "Tusa", format: "mp4" })), null);
});

test("no vuelve a ofrecer el enlace que ha fallado", () => {
  const bad = entry("viejo");
  const good = entry("nuevo");
  const failed = (url: string) => url === "viejo";
  const none = toAlternative({ best: bad, confidence: "high", candidates: [bad, good] }, failed);
  assert.deepEqual(none, { state: "none", chosen: null, candidates: [good] });
  assert.equal(toAlternative({ best: good, confidence: "low", candidates: [good] }, failed).state, "doubtful");
  assert.equal(toAlternative({ best: good, confidence: "high", candidates: [good] }, failed).state, "found");
});

test("la otra versión conserva el número y el título de la pista", () => {
  const d = withAlternative(download({ title: "Tusa (original)" }), entry("nuevo"));
  assert.deepEqual([d.url, d.title, d.index, d.thumbnail], ["nuevo", "Tusa (original)", 7, "nueva.jpg"]);
  assert.equal(withAlternative(download({ title: "[Deleted video]" }), entry("nuevo")).title, "Tusa");
});
