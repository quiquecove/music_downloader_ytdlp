import { check, Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

/**
 * Actualizaciones de la propia app (no de yt-dlp). Las versiones se publican en las releases de
 * GitHub con un latest.json firmado; ver plugins.updater en tauri.conf.json.
 */
export async function checkAppUpdate(): Promise<Update | null> {
  try {
    return await check();
  } catch {
    // Sin conexión, o una compilación de desarrollo sin actualizador configurado.
    return null;
  }
}

/** Descarga e instala la versión nueva y reinicia la app. `onProgress` recibe 0-100 o null. */
export async function installAppUpdate(update: Update, onProgress: (percent: number | null) => void) {
  let total = 0;
  let done = 0;
  await update.downloadAndInstall((event) => {
    if (event.event === "Started") total = event.data.contentLength ?? 0;
    if (event.event === "Progress") {
      done += event.data.chunkLength;
      onProgress(total ? Math.min(100, Math.round((done / total) * 100)) : null);
    }
  });
  // En Windows el instalador ya cierra la app; en Mac y Linux hay que reiniciarla.
  await relaunch();
}
