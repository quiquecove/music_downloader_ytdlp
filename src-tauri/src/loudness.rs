//! "Igualar el volumen": sonoridad de cada canción (EBU R128, la misma medida que usan Spotify,
//! Apple Music o ReplayGain 2.0). ffmpeg decodifica a PCM y la crate `ebur128` mide; el
//! resultado se guarda en la carpeta de datos de la app para no repetirlo.
//!
//! El reproductor solo baja el volumen de lo que suena más fuerte que la referencia (el
//! `<audio>` del WebView no pasa de volumen 1), así que no hace falta limitador.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use ebur128::{EbuR128, Mode};
use tauri::{AppHandle, Manager, State};

use crate::download::sidecar_path;
use crate::library::is_audio;

/// Frecuencia y canales a los que ffmpeg entrega el audio para medirlo (de sobra para la
/// sonoridad, y la mitad de trabajo que a 48 kHz).
const RATE: u32 = 24_000;
const CHANNELS: u32 = 2;
const CACHE_FILE: &str = "loudness.json";

#[derive(Default)]
pub struct LoudnessCache(Mutex<Option<HashMap<String, f64>>>);

/// Clave de la caché: cambia si el archivo cambia.
fn cache_key(path: &Path) -> String {
    let meta = std::fs::metadata(path).ok();
    let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let mtime = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{}|{size}|{mtime}", path.to_string_lossy())
}

/// Salta la cabecera WAV hasta el bloque "data" (ffmpeg puede meter LIST u otros antes).
pub fn skip_wav_header(r: &mut impl Read) -> Result<(), String> {
    let mut riff = [0u8; 12];
    r.read_exact(&mut riff).map_err(|e| e.to_string())?;
    if &riff[0..4] != b"RIFF" || &riff[8..12] != b"WAVE" {
        return Err("ffmpeg no ha devuelto WAV".into());
    }
    loop {
        let mut head = [0u8; 8];
        r.read_exact(&mut head).map_err(|e| e.to_string())?;
        if &head[0..4] == b"data" {
            return Ok(());
        }
        let size = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as u64;
        let skip = size + (size & 1);
        std::io::copy(&mut r.take(skip), &mut std::io::sink()).map_err(|e| e.to_string())?;
    }
}

/// Sonoridad integrada (LUFS) de PCM s16le intercalado.
pub fn measure_pcm(r: &mut impl Read) -> Result<f64, String> {
    let mut meter = EbuR128::new(CHANNELS, RATE, Mode::I).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 64 * 1024];
    let mut pending: Vec<u8> = Vec::new();
    let frame = 2 * CHANNELS as usize;
    loop {
        let n = r.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        pending.extend_from_slice(&buf[..n]);
        let usable = pending.len() / frame * frame;
        let samples: Vec<i16> = pending[..usable]
            .chunks_exact(2)
            .map(|b| i16::from_le_bytes([b[0], b[1]]))
            .collect();
        meter.add_frames_i16(&samples).map_err(|e| e.to_string())?;
        pending.drain(..usable);
    }
    let lufs = meter.loudness_global().map_err(|e| e.to_string())?;
    if lufs.is_finite() {
        Ok(lufs)
    } else {
        Err("La canción está en silencio".into())
    }
}

fn measure_file(path: &Path) -> Result<f64, String> {
    let mut cmd = Command::new(sidecar_path("ffmpeg")?);
    cmd.args(["-nostdin", "-hide_banner", "-loglevel", "error", "-i"])
        .arg(path)
        .args([
            "-map",
            "0:a:0",
            "-vn",
            "-ac",
            &CHANNELS.to_string(),
            "-ar",
            &RATE.to_string(),
            "-c:a",
            "pcm_s16le",
            "-bitexact",
            "-map_metadata",
            "-1",
            "-f",
            "wav",
            "-",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Sin ventana de consola.
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let mut out = child.stdout.take().ok_or("ffmpeg sin salida")?;
    let result = skip_wav_header(&mut out).and_then(|_| measure_pcm(&mut out));
    drop(out);
    let status = child.wait().map_err(|e| e.to_string())?;
    if !status.success() && result.is_err() {
        return Err("ffmpeg no ha podido leer la canción".into());
    }
    result
}

fn cache_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join(CACHE_FILE))
}

fn with_cache<T>(
    app: &AppHandle,
    state: &LoudnessCache,
    f: impl FnOnce(&mut HashMap<String, f64>) -> T,
) -> T {
    let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    let map = guard.get_or_insert_with(|| {
        cache_path(app)
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    });
    f(map)
}

/// Sonoridad (LUFS) de una canción, de la caché o midiéndola (~1 s por canción).
#[tauri::command]
pub async fn track_loudness(
    app: AppHandle,
    state: State<'_, LoudnessCache>,
    path: String,
) -> Result<f64, String> {
    let file = PathBuf::from(&path);
    if !is_audio(&file) || !file.is_file() {
        return Err("No encuentro el archivo".into());
    }
    let key = cache_key(&file);
    if let Some(v) = with_cache(&app, &state, |m| m.get(&key).copied()) {
        return Ok(v);
    }
    let lufs = tauri::async_runtime::spawn_blocking(move || measure_file(&file))
        .await
        .map_err(|e| e.to_string())??;
    let lufs = (lufs * 100.0).round() / 100.0;
    let snapshot = with_cache(&app, &state, |m| {
        m.insert(key, lufs);
        serde_json::to_vec(m).ok()
    });
    if let (Some(p), Some(bytes)) = (cache_path(&app), snapshot) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(p, bytes);
    }
    Ok(lufs)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(extra_chunk: bool, data: &[u8]) -> Vec<u8> {
        let mut v = b"RIFF\0\0\0\0WAVE".to_vec();
        v.extend(b"fmt \x10\0\0\0");
        v.extend([0u8; 16]);
        if extra_chunk {
            v.extend(b"LIST\x03\0\0\0abc\0"); // tamaño impar: lleva relleno
        }
        v.extend(b"data\0\0\0\0");
        v.extend(data);
        v
    }

    #[test]
    fn skips_to_data() {
        for extra in [false, true] {
            let bytes = wav(extra, &[1, 2, 3]);
            let mut r = &bytes[..];
            skip_wav_header(&mut r).unwrap();
            assert_eq!(r, &[1, 2, 3]);
        }
        let mut bad = &b"nope"[..];
        assert!(skip_wav_header(&mut bad).is_err());
    }

    /// Seno estéreo a una amplitud dada, en PCM s16le.
    fn sine(amplitude: f64, seconds: u32) -> Vec<u8> {
        let mut out = Vec::new();
        for i in 0..RATE * seconds {
            let s = (amplitude
                * (2.0 * std::f64::consts::PI * 1000.0 * i as f64 / RATE as f64).sin()
                * i16::MAX as f64) as i16;
            for _ in 0..CHANNELS {
                out.extend(s.to_le_bytes());
            }
        }
        out
    }

    #[test]
    fn louder_is_louder_by_the_right_amount() {
        let loud = measure_pcm(&mut &sine(0.5, 5)[..]).unwrap();
        let quiet = measure_pcm(&mut &sine(0.25, 5)[..]).unwrap();
        // La mitad de amplitud son ~6 dB menos.
        assert!((loud - quiet - 6.02).abs() < 0.2, "{loud} {quiet}");
        assert!(loud < 0.0 && loud > -20.0);
    }

    #[test]
    fn silence_is_an_error() {
        assert!(measure_pcm(&mut &vec![0u8; 4 * RATE as usize * 3][..]).is_err());
    }
}
