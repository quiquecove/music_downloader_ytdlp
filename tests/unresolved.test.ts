import assert from "node:assert/strict";
import { test } from "node:test";
import { explainFailure } from "../src/failures.ts";
import {
  NOT_CONFIRMED,
  NOT_FOUND,
  NOT_SEARCHED,
  addUnresolved,
  pickVideo,
  streamingSections,
  unresolvedItems,
} from "../src/unresolved.ts";

const item = (state: string, checked = false, downloaded: unknown = null) =>
  ({ checked, downloaded, streaming: { state } }) as never;

test("separa las no encontradas y las dudosas del resto", () => {
  const items = ["found", "none", "doubtful", "error", "searching", "manual"].map((s) => item(s));
  assert.deepEqual(streamingSections(items), { missing: [1, 3], doubtful: [2], rest: [0, 4, 5] });
});

test("sin resolver: lo que nadie ha decidido", () => {
  const items = [item("found"), item("none"), item("doubtful", true), item("doubtful"), item("doubtful", false, {})];
  assert.deepEqual(unresolvedItems({ items } as never), [items[1], items[3]]);
});

test("al volver a añadir la playlist no se repiten las pistas sin enlace", () => {
  const d = (title: string, url = "") => ({ title, url, status: "error", playlist: "P", outputDir: "/m" }) as never;
  assert.equal(addUnresolved([d("A"), d("B", "https://x")], [d("A"), d("B"), d("C")]).length, 4);
});

test("los motivos propios ofrecen otra versión y no repiten el detalle", () => {
  for (const m of [NOT_FOUND, NOT_CONFIRMED, NOT_SEARCHED]) {
    assert.deepEqual(explainFailure(m), { reason: m, detail: null, replaceable: true });
  }
});

test("elige un vídeo solo si cuadran título, artista y duración", () => {
  const v = (title: string, artist: string, duration: number | null) =>
    ({ url: title + artist, title, artist, duration }) as never;
  const query = { title: "Goddess (Remix)", artists: ["Sweet Harmony", "TwoWorldsApart"], duration: 185 };
  const good = v("Sweet Harmony - Goddéss", "Canal", 188);
  assert.equal(pickVideo(query, [v("Goddess", "Otro", 185), v("Goddess", "Sweet Harmony", 300), good]), good);
  assert.equal(pickVideo(query, [v("Otra", "Sweet Harmony", 185)]), null);
});
