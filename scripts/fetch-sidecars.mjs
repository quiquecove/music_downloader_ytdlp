#!/usr/bin/env node
// Descarga yt-dlp, ffmpeg, ffprobe y Deno para la plataforma objetivo y los deja en
// src-tauri/binaries/ con el sufijo <target-triple> que Tauri exige para los sidecars.
//
// Uso:
//   node scripts/fetch-sidecars.mjs                 # plataforma actual
//   node scripts/fetch-sidecars.mjs <target-triple> # p. ej. aarch64-apple-darwin
//   node scripts/fetch-sidecars.mjs --force         # vuelve a descargar aunque existan
//
// Si ya tienes ffmpeg/ffprobe instalados, puedes saltarte su descarga con
//   FFMPEG_DIR=/ruta/a/carpeta/con/ffmpeg node scripts/fetch-sidecars.mjs

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "src-tauri", "binaries");

const args = process.argv.slice(2);
const force = args.includes("--force");
const triple = args.find((a) => !a.startsWith("--")) ?? hostTriple();

const YTDLP = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
const FFBUILDS = "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest";
// macOS: builds estáticas de Martin Riedl (yt-dlp/FFmpeg-Builds no publica macOS).
const RIEDL = "https://ffmpeg.martin-riedl.de/redirect/latest/macos";
const DENO = "https://github.com/denoland/deno/releases/latest/download";

const TARGETS = {
  "x86_64-unknown-linux-gnu": {
    ytdlp: `${YTDLP}/yt-dlp_linux`,
    ffmpeg: { kind: "archive", url: `${FFBUILDS}/ffmpeg-master-latest-linux64-gpl.tar.xz` },
  },
  "aarch64-unknown-linux-gnu": {
    ytdlp: `${YTDLP}/yt-dlp_linux_aarch64`,
    ffmpeg: { kind: "archive", url: `${FFBUILDS}/ffmpeg-master-latest-linuxarm64-gpl.tar.xz` },
  },
  "x86_64-pc-windows-msvc": {
    ytdlp: `${YTDLP}/yt-dlp.exe`,
    ffmpeg: { kind: "archive", url: `${FFBUILDS}/ffmpeg-master-latest-win64-gpl.zip` },
  },
  "aarch64-apple-darwin": {
    ytdlp: `${YTDLP}/yt-dlp_macos`,
    ffmpeg: { kind: "per-binary", url: (bin) => `${RIEDL}/arm64/release/${bin}.zip` },
  },
  "x86_64-apple-darwin": {
    ytdlp: `${YTDLP}/yt-dlp_macos`,
    ffmpeg: { kind: "per-binary", url: (bin) => `${RIEDL}/amd64/release/${bin}.zip` },
  },
};

const target = TARGETS[triple];
if (!target) {
  console.error(`Target no soportado: ${triple}\nSoportados: ${Object.keys(TARGETS).join(", ")}`);
  process.exit(1);
}

const exe = triple.includes("windows") ? ".exe" : "";
const dest = (name) => path.join(outDir, `${name}-${triple}${exe}`);

fs.mkdirSync(outDir, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sidecars-"));

try {
  console.log(`Target: ${triple}`);

  if (needs("yt-dlp")) {
    await download(target.ytdlp, dest("yt-dlp"));
  }

  if (needs("ffmpeg") || needs("ffprobe")) {
    if (process.env.FFMPEG_DIR) {
      for (const bin of ["ffmpeg", "ffprobe"]) {
        install(path.join(process.env.FFMPEG_DIR, bin + exe), dest(bin));
      }
    } else if (target.ffmpeg.kind === "archive") {
      const archive = path.join(tmp, path.basename(target.ffmpeg.url));
      await download(target.ffmpeg.url, archive);
      const dir = extract(archive);
      for (const bin of ["ffmpeg", "ffprobe"]) install(findFile(dir, bin + exe), dest(bin));
    } else {
      for (const bin of ["ffmpeg", "ffprobe"]) {
        const archive = path.join(tmp, `${bin}.zip`);
        await download(target.ffmpeg.url(bin), archive);
        install(findFile(extract(archive), bin), dest(bin));
      }
    }
  }

  if (needs("deno")) {
    const archive = path.join(tmp, "deno.zip");
    await download(`${DENO}/deno-${triple}.zip`, archive);
    install(findFile(extract(archive), "deno" + exe), dest("deno"));
  }

  console.log(`Listo. Sidecars en ${path.relative(root, outDir)}/`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

function needs(name) {
  if (force || !fs.existsSync(dest(name))) return true;
  console.log(`  ${name}: ya existe, se omite (usa --force para actualizar)`);
  return false;
}

function hostTriple() {
  const out = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  return out.match(/^host:\s*(\S+)/m)[1];
}

async function download(url, file) {
  console.log(`  descargando ${url}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status} al descargar ${url}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  fs.chmodSync(file, 0o755);
}

function extract(archive) {
  const dir = fs.mkdtempSync(path.join(tmp, "x-"));
  if (archive.endsWith(".zip")) {
    new AdmZip(archive).extractAllTo(dir, true);
  } else {
    execFileSync("tar", ["-xf", archive, "-C", dir]);
  }
  return dir;
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, name);
      if (found) return found;
    } else if (entry.name === name) {
      return full;
    }
  }
  if (dir.startsWith(tmp) && path.dirname(dir) === tmp) {
    throw new Error(`No se encontró ${name} dentro del archivo descargado`);
  }
  return null;
}

function install(from, to) {
  fs.copyFileSync(from, to);
  fs.chmodSync(to, 0o755);
  console.log(`  -> ${path.relative(root, to)}`);
}
