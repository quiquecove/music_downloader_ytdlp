import { useCallback, useRef, useState } from "react";
import { Alternative, alternativeQuery, toAlternative } from "./alternatives";
import type { Download, PlaylistEntry } from "./downloads";
import { mediaKey } from "./history";
import { findVideo } from "./findSong";
import { matchTrack } from "./streaming";

/** Búsquedas a la vez en YouTube Music. */
const PARALLEL = 3;

/** Otras versiones de las pistas con error, por id de descarga. Vive en App para no perderse al cambiar de pestaña. */
export function useAlternatives(cookies: string) {
  const [alternatives, setAlternatives] = useState<Record<number, Alternative>>({});
  const pending = useRef<{ d: Download; cookies: string }[]>([]);
  const running = useRef(0);

  const set = useCallback(
    (id: number, alternative: Alternative) => setAlternatives((all) => ({ ...all, [id]: alternative })),
    [],
  );

  const pump = useCallback(async () => {
    if (running.current >= PARALLEL) return;
    running.current++;
    for (let job = pending.current.shift(); job; job = pending.current.shift()) {
      const { d, cookies } = job;
      const failed = mediaKey(d.url);
      try {
        const query = alternativeQuery(d)!;
        const isFailed = (url: string) => mediaKey(url) === failed;
        let found = toAlternative(await matchTrack(query, cookies), isFailed);
        if (!found.chosen) {
          // No está en la sección de canciones: se prueba con los vídeos, para que lo confirme el usuario.
          const videos = await findVideo(query, cookies).catch(() => null);
          if (videos) {
            const best = videos.chosen && { best: videos.chosen, confidence: "low" as const };
            found = toAlternative({ best: null, confidence: null, ...best, candidates: [...videos.candidates, ...found.candidates] }, isFailed);
          }
        }
        set(d.id, found);
      } catch (err) {
        set(d.id, { state: "error", chosen: null, candidates: [], error: String(err) });
      }
    }
    running.current--;
  }, [set]);

  /** Busca otra versión de cada una. Las que no se pueden buscar quedan para pegar un enlace. */
  function search(items: Download[]) {
    for (const d of items) {
      const searchable = alternativeQuery(d) !== null;
      set(d.id, { state: searchable ? "searching" : "none", chosen: null, candidates: [] });
      if (!searchable) continue;
      pending.current.push({ d, cookies });
      pump();
    }
  }

  /** Resultados que ya se conocen (los de la vista previa), para no repetir la búsqueda. */
  const seed = (known: Record<number, Alternative>) => setAlternatives((all) => ({ ...all, ...known }));

  /** Elegida a mano entre los resultados o pegando un enlace. */
  function choose(d: Download, entry: PlaylistEntry) {
    setAlternatives((all) => ({
      ...all,
      [d.id]: { state: "manual", chosen: entry, candidates: all[d.id]?.candidates ?? [] },
    }));
  }

  /** Olvida las búsquedas de pistas que ya no están en la lista, también las que no han empezado. */
  function forget(items: Download[]) {
    const ids = new Set(items.map((d) => d.id));
    pending.current = pending.current.filter((job) => !ids.has(job.d.id));
    setAlternatives((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !ids.has(Number(id)))));
  }

  return { alternatives, search, seed, choose, forget };
}
