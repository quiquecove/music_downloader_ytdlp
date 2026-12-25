import assert from "node:assert/strict";
import { test } from "node:test";
import { lineAt, parseLrc } from "../src/lyrics.ts";

test("lee tiempos con y sin decimales y descarta las etiquetas", () => {
  assert.deepEqual(parseLrc("[ar:Queen]\r\n[length:03:20]\n[00:12.5]Hola\n[01:02]  a   todos \n[00:20.250]\nsin tiempo"), [
    { time: 12.5, text: "Hola" },
    { time: 20.25, text: "" },
    { time: 62, text: "a todos" },
  ]);
});

test("una línea con varios tiempos se repite en su sitio", () => {
  assert.deepEqual(
    parseLrc("[00:10.00][00:30.00]Estribillo\n[00:20.00]Estrofa").map((l) => [l.time, l.text]),
    [
      [10, "Estribillo"],
      [20, "Estrofa"],
      [30, "Estribillo"],
    ],
  );
});

test("aplica el offset y quita los tiempos por palabra", () => {
  assert.deepEqual(parseLrc("[offset:+500]\n[00:10.00]<00:10.00>Hola <00:10.60>mundo\n[00:00.10]Ya"), [
    { time: 0, text: "Ya" },
    { time: 9.5, text: "Hola mundo" },
  ]);
});

test("busca la línea que suena", () => {
  const lines = parseLrc("[00:10]a\n[00:20]b\n[00:30]c");
  assert.deepEqual([0, 10, 19.9, 20, 99].map((t) => lineAt(lines, t)), [-1, 0, 0, 1, 2]);
  assert.equal(lineAt([], 5), -1);
});
