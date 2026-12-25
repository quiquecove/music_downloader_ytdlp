import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Collection, albums, coverSrc, folders, totalDuration } from "../library";
import type { Track } from "../library";
import { ownCollections } from "../ownPlaylists";
import type { OwnPlaylist } from "../ownPlaylists";
import {
  BITRATES,
  Bitrate,
  CODECS,
  TransferPlan,
  describeSummary,
  formatBytes,
  openDest,
  planTransfer,
} from "../transfer";
import type { Transfer } from "../useTransfer";
import { Icon } from "./Icon";
import { Thumb } from "./Thumb";

type Mode = "folders" | "albums" | "own";
const MODES: { value: Mode; label: string }[] = [
  { value: "folders", label: "Playlists y carpetas" },
  { value: "albums", label: "Discos" },
  { value: "own", label: "Mis playlists" },
];

interface Props {
  tracks: Track[];
  /** Playlists propias. */
  own: OwnPlaylist[];
  /** Carpeta de la biblioteca. */
  library: string;
  transfer: Transfer;
  /** Playlist o disco desde el que se ha abierto: sale ya marcado. */
  initial: string | null;
  onBack: () => void;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Pasar al móvil": elegir destino, calidad y qué playlists o discos se copian. */
export function TransferView({ tracks, own, library, transfer, initial, onBack }: Props) {
  const { settings, change, running, progress, summary } = transfer;
  const [mode, setMode] = useState<Mode>(
    initial?.startsWith("a:") ? "albums" : initial?.startsWith("p:") ? "own" : "folders",
  );
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initial ? [initial] : []));
  const [plan, setPlan] = useState<TransferPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);

  const groups = useMemo(() => {
    if (mode === "albums") return albums(tracks);
    if (mode === "folders") return folders(tracks);
    return ownCollections(own, tracks).filter((g) => g.tracks.length > 0);
  }, [tracks, own, mode]);
  const chosen = useMemo(() => groups.filter((g) => selected.has(g.key)), [groups, selected]);
  const hasOpus = chosen.some((g) => g.tracks.some((t) => /\.opus$/i.test(t.path)));
  const { dest, codec, kbps, convertOpus, playerLists } = settings;

  // Se recalcula al cambiar algo y al terminar una copia (lo pasado ya cuenta como hecho).
  useEffect(() => {
    setPlan(null);
    setPlanError(null);
    if (!dest || running) return;
    let cancelled = false;
    const t = setTimeout(() => {
      planTransfer({ dest, codec, kbps, convertOpus, playerLists }, library, chosen)
        .then((p) => !cancelled && setPlan(p))
        .catch((err) => !cancelled && setPlanError(String(err)));
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [dest, codec, kbps, convertOpus, playerLists, library, chosen, running]);

  const full = plan?.free != null && plan.bytes > plan.free;

  function toggle(key: string) {
    transfer.clear();
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  function changeMode(m: Mode) {
    if (m === mode) return;
    setMode(m);
    setSelected(new Set());
  }

  async function chooseDest() {
    const dir = await open({ directory: true, defaultPath: dest || undefined });
    if (typeof dir === "string") change({ dest: dir });
  }

  return (
    <div className="collection transfer">
      <button type="button" className="secondary icon-text back" onClick={onBack}>
        <Icon name="back" size={16} /> Volver
      </button>

      <div className="card form">
        <h2>Pasar al móvil</h2>
        <label>
          Destino
          <div className="folder">
            <span title={dest}>{dest || "Elige un USB, una tarjeta o una carpeta sincronizada"}</span>
            <button type="button" className={dest ? "secondary" : ""} onClick={chooseDest} disabled={running}>
              {dest ? "Cambiar" : "Elegir"}
            </button>
          </div>
        </label>
        <p className="hint">
          Con una carpeta de iCloud Drive, Google Drive, OneDrive o Syncthing la música llega sola al móvil. Un móvil
          conectado por cable no sirve como destino, porque el sistema no lo muestra como una unidad.
        </p>
        <div className="transfer-quality">
          <div className="segmented" role="radiogroup" aria-label="Calidad">
            {CODECS.map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={codec === c.value}
                className={codec === c.value ? "selected" : ""}
                disabled={running}
                onClick={() => change({ codec: c.value })}
              >
                {c.label}
              </button>
            ))}
          </div>
          {codec !== "original" && (
            <select
              aria-label="Tamaño"
              value={kbps}
              disabled={running}
              onChange={(e) => change({ kbps: Number(e.currentTarget.value) as Bitrate })}
            >
              {BITRATES.map((b) => (
                <option key={b.value} value={b.value}>
                  {b.label}
                </option>
              ))}
            </select>
          )}
        </div>
        <p className="hint">
          {codec === "original"
            ? hasOpus && convertOpus
              ? "Se copian los archivos tal cual, menos los que están en Opus. Tu biblioteca no cambia."
              : "Se copian los archivos tal cual, sin perder nada."
            : "Ocupa menos a cambio de algo de calidad. Lo que ya es pequeño se copia sin convertir y tu biblioteca no cambia."}
        </p>
        {codec === "original" && hasOpus && (
          <label className="inline check">
            <input
              type="checkbox"
              checked={convertOpus}
              disabled={running}
              onChange={(e) => change({ convertOpus: e.currentTarget.checked })}
            />
            Pasar a MP3 las canciones en Opus (muchos reproductores MP3, coches y el iPhone no las leen)
          </label>
        )}
        <label className="inline check">
          <input
            type="checkbox"
            checked={playerLists}
            disabled={running}
            onChange={(e) => change({ playerLists: e.currentTarget.checked })}
          />
          Listas para reproductores MP3 como el HiFi Walker H2 (quítalo si es para un móvil)
        </label>
        {playerLists && (
          <p className="hint">
            Las listas .m3u8 van en la carpeta principal del destino. Elige la tarjeta entera, no una carpeta de dentro:
            el H2 solo las lee ahí, en Category › TF Card.
          </p>
        )}
      </div>

      {(running || summary || transfer.error) && (
        <div className="card transfer-status" role="status">
          {running && (
            <>
              <div className="item-head">
                <div className="item-title">
                  <strong>
                    {transfer.cancelling
                      ? "Cancelando…"
                      : progress
                        ? `Pasando música… ${progress.done} de ${progress.total}`
                        : "Pasando música…"}
                  </strong>
                  {progress && <span className="meta">{progress.title}</span>}
                </div>
                <button type="button" className="secondary" onClick={transfer.cancel} disabled={transfer.cancelling}>
                  Cancelar
                </button>
              </div>
              <div className={`bar ${progress ? "" : "indeterminate"}`}>
                <div style={{ width: progress ? `${(100 * progress.done) / progress.total}%` : "30%" }} />
              </div>
            </>
          )}
          {!running && summary && (
            <div className="item-head">
              <div className="item-title">
                <strong>{summary.stopped ? "No se ha terminado" : summary.cancelled ? "Cancelado" : "Listo"}</strong>
                <span className="meta">{describeSummary(summary)}</span>
                {!summary.stopped && <span className="meta">Si es un USB, expúlsalo antes de quitarlo.</span>}
              </div>
              <button
                type="button"
                className="secondary"
                onClick={() => openDest(dest).catch((err) => alert(String(err)))}
              >
                Abrir carpeta
              </button>
            </div>
          )}
          {!running && (summary?.stopped || transfer.error) && (
            <p className="error">{summary?.stopped ?? transfer.error}</p>
          )}
          {!running && summary && summary.failed.length > 0 && (
            <ul className="transfer-failed">
              {summary.failed.map((f, i) => (
                <li key={i}>
                  {f.title}: <span className="meta">{f.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="toolbar">
        <div className="segmented" role="tablist">
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              role="tab"
              aria-selected={mode === m.value}
              className={mode === m.value ? "selected" : ""}
              disabled={running}
              onClick={() => changeMode(m.value)}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="grow-text" />
        <div className="select-all">
          <button
            type="button"
            className="link"
            disabled={running}
            onClick={() => setSelected(new Set(groups.map((g) => g.key)))}
          >
            Todas
          </button>
          <button type="button" className="link" disabled={running} onClick={() => setSelected(new Set())}>
            Ninguna
          </button>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="empty">
          {mode === "own"
            ? "Aún no tienes canciones en Favoritas ni en tus playlists. Añádelas desde la Biblioteca."
            : "Ninguna canción tiene el disco en las etiquetas. Mira en Playlists y carpetas."}
        </p>
      ) : (
        <ul className="track-list transfer-list">
          {groups.map((g) => (
            <Row key={g.key} group={g} checked={selected.has(g.key)} disabled={running} onToggle={() => toggle(g.key)} />
          ))}
        </ul>
      )}

      <div className="transfer-go">
        <div className="item-title">
          {planError ? (
            <span className="error">{planError}</span>
          ) : (
            <>
              <span>{describePlan(chosen.length, plan, !!dest, running)}</span>
              {plan?.free != null && (
                <span className={full ? "error" : "meta"}>
                  {full ? "No cabe: quedan" : "Libre en el destino:"} {formatBytes(plan.free)}
                </span>
              )}
            </>
          )}
        </div>
        <button
          type="button"
          disabled={running || !plan || plan.pending + plan.lists === 0 || full}
          onClick={() => transfer.start(library, chosen)}
        >
          {plan && plan.pending > 0 ? `Pasar ${plural(plan.pending, "canción", "canciones")}` : plan && plan.lists > 0 ? "Actualizar listas" : "Pasar"}
        </button>
      </div>
    </div>
  );
}

function describePlan(chosen: number, plan: TransferPlan | null, hasDest: boolean, running: boolean) {
  if (running) return "Puedes seguir usando la app mientras tanto.";
  if (!hasDest) return "Elige primero el destino.";
  if (chosen === 0) return "Marca lo que quieras llevarte.";
  if (!plan) return "Calculando…";
  if (plan.pending === 0 && plan.lists > 0) {
    return `Las canciones ya están en el destino. ${plan.lists === 1 ? "Falta actualizar 1 lista." : `Falta actualizar ${plan.lists} listas.`}`;
  }
  if (plan.pending === 0) return "Todo lo marcado ya está en el destino.";
  const size = `${plan.converted > 0 ? "Unos " : ""}${formatBytes(plan.bytes)}`;
  return plan.present > 0 ? `${size} · ${plan.present} ya ${plan.present === 1 ? "está" : "están"}` : size;
}

interface RowProps {
  group: Collection;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}

function Row({ group: g, checked, disabled, onToggle }: RowProps) {
  return (
    <li>
      <label className="track-row clickable">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={onToggle} />
        <Thumb src={coverSrc(g.tracks[0].path)} size={40} />
        <div className="track-text">
          <span className="title">{g.name}</span>
          <span className="meta">
            {[g.subtitle, plural(g.tracks.length, "canción", "canciones"), totalDuration(g.tracks)]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      </label>
    </li>
  );
}
