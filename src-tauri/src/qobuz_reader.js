// Lee la página de Qobuz que se ve en la ventana (ver qobuz.rs). Solo mira lo que hay en pantalla:
// no pulsa nada, no llama a su API y no toca el audio. `__ID__` es el id de la lista del enlace.
(() => {
  try {
    const host = location.hostname;
    if (host !== "qobuz.com" && !host.endsWith(".qobuz.com")) return JSON.stringify({ state: "loading" });
    if (/^access denied$/i.test(document.title.trim())) return JSON.stringify({ state: "denied" });
    // Si se navega a otra página de Qobuz no se copia esa por error.
    if (!location.pathname.split("/").includes("__ID__")) return JSON.stringify({ state: "loading" });

    const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim() || null;
    const first = (root, ...selectors) => {
      for (const s of selectors) {
        const el = [...root.querySelectorAll(s)].find(text);
        if (el) return text(el);
      }
      return null;
    };
    const cover = (root) =>
      [...root.querySelectorAll("img")]
        .map((i) => i.dataset.src || i.currentSrc || i.src)
        .find((src) => /^https:.*\/images\/covers\//.test(src)) ?? null;

    const tracks = [...document.querySelectorAll(".track")].flatMap((row) => {
      const duration = first(row, ".track__item--duration");
      const title = first(
        row,
        ".track__item--name--track > span",
        ".track__item--name:not([itemprop=performer]) > span",
        ".track__item--name:not([itemprop=performer])",
      );
      if (!title || !duration) return [];
      return [
        {
          title,
          artist: first(
            row,
            ".track__item--performer > span",
            ".track__item--artist > span",
            ".track__item--name[itemprop=performer] > span",
            "a[href*='/interpreter/']",
          ),
          album: first(row, ".track__item--album", "a[href*='/album/']"),
          number: first(row, ".track__item--number"),
          duration,
          cover: cover(row),
        },
      ];
    });

    // "74 tracks", "58 track(s)", "74 titres"…: el elemento más pequeño que lo dice entero.
    let total = null;
    const COUNT =
      /(\d+)\s*(?:track|titre|piste|canci|pista|tema|titel|brani|traccia|tracce|faixa|nummer|spår|låt|spor|kappale)/i;
    for (const el of document.querySelectorAll("h1, h2, h3, p, li, span, div")) {
      if (el.closest(".track") || el.textContent.length > 120) continue;
      const m = el.textContent.match(COUNT);
      if (m) {
        total = Number(m[1]);
        break;
      }
    }

    const image = document.querySelector("meta[property='og:image']")?.content ?? "";
    return JSON.stringify({
      state: tracks.length > 0 ? "ready" : "loading",
      title: first(document, ".album-meta__title", "h1"),
      artist: first(document, ".album-meta__artist", ".album-meta h2"),
      cover: /^https:.*\/images\/covers\//.test(image) ? image : null,
      total,
      tracks,
    });
  } catch (e) {
    return JSON.stringify({ state: "loading", error: String(e) });
  }
})();
