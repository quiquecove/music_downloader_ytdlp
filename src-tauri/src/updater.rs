//! Actualiza yt-dlp desde la app. YouTube cambia a menudo y yt-dlp publica arreglos casi
//! cada semana: sin actualizar, las descargas acaban fallando.
//!
//! El binario que viaja con la app no se toca (la carpeta puede no ser escribible y en macOS
//! romperíamos la firma del bundle). Se copia a la carpeta de datos de la app y se actualiza
//! ahí con `yt-dlp --update-to stable`; `download::ytdlp` usa esa copia si existe.

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;
use tauri_plugin_shell::process::Command;

use crate::download::{sidecar_path, updated_ytdlp_path, ytdlp};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YtdlpInfo {
    pub version: String,
    /// true si se está usando una versión actualizada desde la app.
    pub updated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateResult {
    pub version: String,
    pub changed: bool,
}

async fn version_of(command: Command) -> Option<String> {
    let out = command.arg("--version").output().await.ok()?;
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (out.status.success() && !v.is_empty()).then_some(v)
}

/// Las versiones de yt-dlp son fechas (2026.11.23[.123456]): se comparan bien como texto.
fn is_newer(candidate: &str, than: &str) -> bool {
    candidate > than
}

#[tauri::command]
pub async fn ytdlp_version(app: AppHandle) -> Result<YtdlpInfo, String> {
    let bundled = version_of(app.shell().sidecar("yt-dlp").map_err(|e| e.to_string())?)
        .await
        .ok_or("No se pudo ejecutar yt-dlp")?;

    let copy = updated_ytdlp_path(&app)?;
    if copy.is_file() {
        match version_of(app.shell().command(&copy)).await {
            Some(v) if is_newer(&v, &bundled) => {
                return Ok(YtdlpInfo {
                    version: v,
                    updated: true,
                });
            }
            // La copia está rota o la app trae ya una versión igual o más nueva: se descarta.
            _ => {
                let _ = std::fs::remove_file(&copy);
            }
        }
    }
    Ok(YtdlpInfo {
        version: bundled,
        updated: false,
    })
}

#[tauri::command]
pub async fn update_ytdlp(app: AppHandle) -> Result<UpdateResult, String> {
    let copy = updated_ytdlp_path(&app)?;
    let fresh = !copy.is_file();
    if fresh {
        std::fs::create_dir_all(copy.parent().unwrap()).map_err(|e| e.to_string())?;
        std::fs::copy(sidecar_path("yt-dlp")?, &copy)
            .map_err(|e| format!("No se pudo preparar yt-dlp: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&copy, std::fs::Permissions::from_mode(0o755))
                .map_err(|e| e.to_string())?;
        }
    }

    let before = version_of(app.shell().command(&copy))
        .await
        .unwrap_or_default();
    let out = ytdlp(&app)?
        .args(["--update-to", "stable"])
        .output()
        .await
        .map_err(|e| format!("No se pudo ejecutar yt-dlp: {e}"))?;

    if !out.status.success() {
        if fresh {
            let _ = std::fs::remove_file(&copy);
        }
        let stderr = String::from_utf8_lossy(&out.stderr);
        let message = stderr
            .lines()
            .rev()
            .find_map(|l| l.strip_prefix("ERROR: "))
            .unwrap_or("Error desconocido");
        return Err(format!("No se pudo actualizar yt-dlp: {message}"));
    }

    let after = version_of(app.shell().command(&copy))
        .await
        .unwrap_or_else(|| before.clone());
    let changed = after != before;
    if fresh && !changed {
        // Ya estaba al día: no hace falta guardar una copia.
        let _ = std::fs::remove_file(&copy);
    }
    Ok(UpdateResult {
        version: after,
        changed,
    })
}

#[cfg(test)]
mod tests {
    use super::is_newer;

    #[test]
    fn compares_date_versions() {
        assert!(is_newer("2026.12.01", "2026.11.23"));
        assert!(is_newer("2026.11.23.123456", "2026.11.23"));
        assert!(!is_newer("2026.11.23", "2026.11.23"));
        assert!(!is_newer("2025.12.31", "2026.01.01"));
    }
}
