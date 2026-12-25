import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SHORTCUTS, assign, shortcutFrom, shortcutLabel } from "../src/shortcuts.ts";

const press = (code: string, key: string, mods = "") => ({
  code,
  key,
  ctrlKey: mods.includes("c"),
  altKey: mods.includes("a"),
  shiftKey: mods.includes("s"),
  metaKey: mods.includes("m"),
});

test("convierte la pulsación en combinación", () => {
  assert.deepEqual(shortcutFrom(press("KeyP", "P", "cas"), false), { keys: "Control+Alt+Shift+KeyP" });
  assert.deepEqual(shortcutFrom(press("ArrowUp", "ArrowUp", "m"), true), { keys: "Super+ArrowUp" });
  assert.deepEqual(shortcutFrom(press("F9", "F9"), false), { keys: "F9" });
});

test("espera mientras solo hay modificadores", () => {
  assert.equal(shortcutFrom(press("ControlLeft", "Control", "c"), false), null);
  assert.equal(shortcutFrom(press("AltRight", "AltGraph", "ca"), false), null);
});

test("rechaza las teclas de escribir y las de AltGr", () => {
  assert.ok("error" in shortcutFrom(press("KeyP", "p"), false)!);
  assert.ok("error" in shortcutFrom(press("KeyP", "P", "s"), false)!);
  assert.ok("error" in shortcutFrom(press("KeyE", "€", "ca"), false)!);
  assert.ok("error" in shortcutFrom(press("Digit2", "@", "ca"), false)!);
  assert.ok("error" in shortcutFrom(press("Escape", "Escape", "c"), false)!);
  // En macOS, Opción siempre cambia el carácter: ahí sí vale.
  assert.ok("keys" in shortcutFrom(press("KeyE", "€", "ca"), true)!);
});

test("una combinación solo puede tener una acción", () => {
  const s = assign(DEFAULT_SHORTCUTS, "next", DEFAULT_SHORTCUTS.keys.toggle);
  assert.equal(s.keys.next, DEFAULT_SHORTCUTS.keys.toggle);
  assert.equal(s.keys.toggle, null);
});

test("texto de la combinación en cada sistema", () => {
  assert.equal(shortcutLabel("Control+Alt+Shift+Space", false), "Ctrl+Alt+Mayús+Espacio");
  assert.equal(shortcutLabel("Super+Shift+KeyM", true), "⌘⇧M");
});
