/**
 * Atajos globales: combinaciones de teclas que manejan el reproductor aunque la app esté detrás de
 * otra. Aquí están los ajustes y las cuentas; useShortcuts.ts los registra en el sistema.
 */
export type ShortcutAction = "toggle" | "next" | "prev" | "volumeUp" | "volumeDown" | "show";

export const SHORTCUT_ACTIONS: { value: ShortcutAction; label: string }[] = [
  { value: "toggle", label: "Reproducir o pausar" },
  { value: "next", label: "Canción siguiente" },
  { value: "prev", label: "Canción anterior" },
  { value: "volumeUp", label: "Subir el volumen" },
  { value: "volumeDown", label: "Bajar el volumen" },
  { value: "show", label: "Mostrar Music Downloader" },
];

export interface ShortcutSettings {
  enabled: boolean;
  /** Combinación de cada acción ("Control+Alt+Shift+Space"), o null si no tiene. */
  keys: Record<ShortcutAction, string | null>;
}

/**
 * Con tres modificadores para no pisar nada: Ctrl+Alt es AltGr en Windows (@, #, €), y con dos
 * modificadores hay muchos atajos del sistema y de los editores.
 */
export const DEFAULT_SHORTCUTS: ShortcutSettings = {
  enabled: false,
  keys: {
    toggle: "Control+Alt+Shift+Space",
    next: "Control+Alt+Shift+ArrowRight",
    prev: "Control+Alt+Shift+ArrowLeft",
    volumeUp: "Control+Alt+Shift+ArrowUp",
    volumeDown: "Control+Alt+Shift+ArrowDown",
    show: "Control+Alt+Shift+KeyM",
  },
};

export type KeyPress = Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/** Teclas que se pueden usar (las que entiende el plugin de Tauri con el mismo nombre). */
const ALLOWED =
  /^(Key[A-Z]|Digit\d|Numpad(\d|Add|Subtract|Multiply|Divide|Decimal)|F([1-9]|1\d|2[0-4])|Arrow(Up|Down|Left|Right)|Space|Enter|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Comma|Period|Slash|Semicolon|Quote|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash)$/;
const MODIFIER = /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/;

/**
 * Convierte una pulsación en combinación. null = solo modificadores, hay que seguir esperando;
 * `error` = no vale, con el motivo.
 */
export function shortcutFrom(e: KeyPress, mac: boolean): { keys: string } | { error: string } | null {
  if (MODIFIER.test(e.code) || e.key === "AltGraph") return null;
  if (!ALLOWED.test(e.code)) return { error: "Esa tecla no se puede usar." };
  const functionKey = /^F\d+$/.test(e.code);
  if (!e.ctrlKey && !e.altKey && !e.metaKey && !functionKey) {
    return { error: mac ? "Añade ⌘, ⌃ o ⌥ a la combinación." : "Añade Ctrl, Alt o Win a la combinación." };
  }
  // Ctrl+Alt = AltGr en Windows: si con ella se escribe un símbolo (@, €), se dejaría de poder escribir.
  const base = /^(?:Key|Digit)(.)$/.exec(e.code)?.[1].toLowerCase();
  if (!mac && e.ctrlKey && e.altKey && !e.shiftKey && base && e.key.length === 1 && e.key.toLowerCase() !== base) {
    return { error: `Con esa combinación se escribe «${e.key}» (AltGr). Añade Mayús.` };
  }
  const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"];
  return { keys: [...mods.filter(Boolean), e.code].join("+") };
}

const NAMES: Record<string, string> = {
  Space: "Espacio",
  Enter: "Intro",
  Backspace: "Retroceso",
  Delete: "Supr",
  Insert: "Insert",
  Home: "Inicio",
  End: "Fin",
  PageUp: "Re Pág",
  PageDown: "Av Pág",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Comma: ",",
  Period: ".",
};
const MODS = { Control: "Ctrl", Alt: "Alt", Shift: "Mayús", Super: "Win" };
const MODS_MAC = { Control: "⌃", Alt: "⌥", Shift: "⇧", Super: "⌘" };

/** "Ctrl+Alt+Mayús+Espacio", o "⌃⌥⇧Espacio" en macOS. */
export function shortcutLabel(keys: string, mac: boolean) {
  const names: Record<string, string> = { ...NAMES, ...(mac ? MODS_MAC : MODS) };
  return keys
    .split("+")
    .map((k) => names[k] ?? k.replace(/^(Key|Digit)/, "").replace(/^Numpad/, "Num "))
    .join(mac ? "" : "+");
}

/** Asigna una combinación; si la tenía otra acción, esa se queda sin atajo. */
export function assign(s: ShortcutSettings, action: ShortcutAction, keys: string | null): ShortcutSettings {
  const next = { ...s.keys };
  for (const { value } of SHORTCUT_ACTIONS) if (keys && next[value] === keys) next[value] = null;
  next[action] = keys;
  return { ...s, keys: next };
}

const KEY = "globalShortcuts";

export function loadShortcuts(): ShortcutSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    const keys = { ...DEFAULT_SHORTCUTS.keys };
    for (const { value } of SHORTCUT_ACTIONS) {
      const k = raw?.keys?.[value];
      if (k === null || typeof k === "string") keys[value] = k;
    }
    return { enabled: raw?.enabled === true, keys };
  } catch {
    return DEFAULT_SHORTCUTS;
  }
}

export function saveShortcuts(s: ShortcutSettings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
