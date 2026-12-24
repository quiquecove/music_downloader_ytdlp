import assert from "node:assert/strict";
import { test } from "node:test";
import { explainFailure, groupFailures } from "../src/failures.ts";

test("explica los errores habituales de yt-dlp y conserva el original", () => {
  const cases: [string, RegExp][] = [
    ["[youtube] abc: Private video. Sign in if you've been granted access to this video", /privado/],
    ["[youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies", /robot/],
    ["[youtube] abc: Sign in to confirm your age. Use --cookies for the authentication", /edad/],
    ["[youtube] abc: Video unavailable. The uploader has not made this video available in your country", /país/],
    ["[youtube] abc: Video unavailable. This video contains content from X, who has blocked it on copyright grounds", /derechos/],
    ["[youtube] abc: Video unavailable. This video has been removed by the uploader", /borrado/],
    ["[youtube] abc: Video unavailable", /disponible/],
    ["unable to download video data: HTTP Error 403: Forbidden", /rechazado/],
    ["could not find firefox cookies database in '/x'", /cookies/],
  ];
  for (const [message, expected] of cases) {
    const { reason, detail } = explainFailure(message);
    assert.match(reason, expected, message);
    assert.equal(detail, message);
  }
});

test("solo propone otra versión si el problema es del enlace", () => {
  assert.equal(explainFailure("[youtube] abc: Video unavailable").replaceable, true);
  assert.equal(explainFailure("[youtube] abc: Private video").replaceable, true);
  assert.equal(explainFailure("HTTP Error 429: Too Many Requests").replaceable, false);
  assert.equal(explainFailure("No space left on device").replaceable, false);
});

test("un error desconocido se muestra sin el prefijo del extractor", () => {
  assert.deepEqual(explainFailure("[soundcloud] 123: Algo raro"), {
    reason: "Algo raro",
    detail: null,
    replaceable: false,
  });
  assert.equal(explainFailure(null).reason, "Error desconocido.");
});

test("agrupa solo las que tienen error, por playlist y carpeta", () => {
  const d = (id: number, status: string, playlist: string | null, outputDir = "/m") =>
    ({ id, status, playlist, outputDir }) as never;
  const groups = groupFailures([
    d(1, "error", "A"),
    d(2, "done", "A"),
    d(3, "error", null),
    d(4, "error", "A"),
    d(5, "cancelled", "A"),
    d(6, "error", "A", "/otra"),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.playlist, g.items.map((i) => i.id)]),
    [["A", [1, 4]], [null, [3]], ["A", [6]]],
  );
});
