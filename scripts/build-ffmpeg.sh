#!/usr/bin/env bash
# Compila ffmpeg y ffprobe estáticos con solo lo que necesita la app (audio + portadas).
# Las builds completas pesan ~180 MB cada binario; esta, unos pocos MB.
#
# Uso:
#   scripts/build-ffmpeg.sh <target-triple> <carpeta-de-salida>
#
# Funciona en Linux, macOS y Windows (MSYS2 MINGW64). En macOS compila para x86_64 o arm64
# según el target, desde cualquiera de las dos arquitecturas.
#
# Variables opcionales:
#   FFMPEG_VERSION (por defecto 7.1.1), LAME_VERSION (3.100)
#   FFMPEG_SRC / LAME_SRC: carpetas con el código ya descomprimido (para no descargarlo)
#   JOBS: compilaciones en paralelo

# Compatible con el bash 3.2 de macOS (arrays vacíos con set -u).
set -euo pipefail

TARGET="${1:?Falta el target (p. ej. aarch64-apple-darwin)}"
OUT="$(mkdir -p "${2:?Falta la carpeta de salida}" && cd "$2" && pwd)"
FFMPEG_VERSION="${FFMPEG_VERSION:-7.1.1}"
LAME_VERSION="${LAME_VERSION:-3.100}"
JOBS="${JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)}"

WORK="$(mktemp -d)"
PREFIX="$WORK/prefix"
trap 'rm -rf "$WORK"' EXIT

EXE=""
EXTRA_CFLAGS=""
EXTRA_LDFLAGS=""
FF_CROSS=()
LAME_HOST=()

case "$TARGET" in
  *-apple-darwin)
    ARCH="${TARGET%%-*}"
    [ "$ARCH" = "aarch64" ] && ARCH=arm64
    export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-11.0}"
    EXTRA_CFLAGS="-arch $ARCH -mmacosx-version-min=$MACOSX_DEPLOYMENT_TARGET"
    EXTRA_LDFLAGS="$EXTRA_CFLAGS"
    if [ "$ARCH" != "$(uname -m)" ]; then
      FF_CROSS=(--enable-cross-compile --arch="$ARCH" --target-os=darwin)
      LAME_HOST=(--host="${ARCH/arm64/aarch64}-apple-darwin")
    fi
    ;;
  *-pc-windows-*)
    EXE=".exe"
    EXTRA_LDFLAGS="-static"
    ;;
  *-linux-*)
    EXTRA_LDFLAGS="-static-libgcc"
    ;;
  *)
    echo "Target no soportado: $TARGET" >&2
    exit 1
    ;;
esac

fetch() { # url destino
  echo "  descargando $1"
  curl -fsSL --retry 3 -o "$2" "$1"
}

# --- LAME (codificador MP3) ---------------------------------------------------------------
if [ -z "${LAME_SRC:-}" ]; then
  fetch "https://downloads.sourceforge.net/project/lame/lame/$LAME_VERSION/lame-$LAME_VERSION.tar.gz" "$WORK/lame.tar.gz"
  tar -xzf "$WORK/lame.tar.gz" -C "$WORK"
  LAME_SRC="$WORK/lame-$LAME_VERSION"
fi
(
  cd "$LAME_SRC"
  CFLAGS="-O2 $EXTRA_CFLAGS" LDFLAGS="$EXTRA_LDFLAGS" ./configure --prefix="$PREFIX" \
    --enable-static --disable-shared --disable-frontend --disable-decoder --disable-gtktest \
    ${LAME_HOST[@]+"${LAME_HOST[@]}"} >/dev/null
  make -j"$JOBS" >/dev/null
  make install >/dev/null
)

# --- ffmpeg -------------------------------------------------------------------------------
if [ -z "${FFMPEG_SRC:-}" ]; then
  fetch "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz" "$WORK/ffmpeg.tar.xz"
  tar -xJf "$WORK/ffmpeg.tar.xz" -C "$WORK"
  FFMPEG_SRC="$WORK/ffmpeg-$FFMPEG_VERSION"
fi

# Lo que usa yt-dlp con nuestras opciones: extraer y convertir audio (-x), metadatos,
# capítulos (ffmetadata), portadas (convertir a PNG, recortar e incrustar) y remux de m4a/ts.
DECODERS=aac,aac_latm,alac,flac,mp3,mp3float,opus,vorbis,pcm_s16le,pcm_s24le,pcm_s32le,pcm_f32le,mjpeg,png,webp,bmp,gif
ENCODERS=aac,alac,flac,libmp3lame,pcm_s16le,pcm_s24le,pcm_s32le,png,mjpeg
MUXERS=adts,flac,ipod,mp4,mov,matroska,webm,mp3,ogg,opus,wav,image2,image2pipe,ffmetadata,null
DEMUXERS=aac,flac,mov,matroska,mp3,ogg,wav,mpegts,flv,hls,image2,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe,gif,ffmetadata,concat
PARSERS=aac,aac_latm,flac,mpegaudio,opus,vorbis,png,mjpeg,webp
BSFS=aac_adtstoasc,extract_extradata,null
FILTERS=aresample,aformat,anull,atrim,crop,scale,format,null,copy,setpts,asetpts,volume
PROTOCOLS=file,pipe,concat

(
  cd "$FFMPEG_SRC"
  PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig" ./configure \
    --prefix="$PREFIX" \
    --disable-everything --disable-autodetect --disable-doc --disable-debug \
    --disable-network --disable-ffplay --disable-shared --enable-static \
    --enable-ffmpeg --enable-ffprobe \
    --enable-swresample --enable-swscale \
    --enable-zlib --enable-libmp3lame \
    --enable-decoder="$DECODERS" --enable-encoder="$ENCODERS" \
    --enable-muxer="$MUXERS" --enable-demuxer="$DEMUXERS" \
    --enable-parser="$PARSERS" --enable-bsf="$BSFS" \
    --enable-filter="$FILTERS" --enable-protocol="$PROTOCOLS" \
    --extra-cflags="-I$PREFIX/include $EXTRA_CFLAGS" \
    --extra-ldflags="-L$PREFIX/lib $EXTRA_LDFLAGS" \
    --pkg-config-flags=--static \
    ${FF_CROSS[@]+"${FF_CROSS[@]}"} | grep -iE "warning|error" || true
  make -j"$JOBS" >/dev/null
)

for bin in ffmpeg ffprobe; do
  cp "$FFMPEG_SRC/$bin$EXE" "$OUT/$bin$EXE"
  strip "$OUT/$bin$EXE" 2>/dev/null || true
  echo "  -> $OUT/$bin$EXE ($(du -h "$OUT/$bin$EXE" | cut -f1))"
done
