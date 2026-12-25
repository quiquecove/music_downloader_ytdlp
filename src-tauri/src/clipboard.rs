//! Contador de cambios del portapapeles.
//!
//! El sistema lo sube cada vez que se copia algo, aunque sea lo mismo: así se distingue volver a
//! copiar un enlace de encontrarse el que ya se había ofrecido. No lee el contenido.

#[cfg(target_os = "macos")]
fn change() -> Option<i64> {
    let pasteboard = objc2_app_kit::NSPasteboard::generalPasteboard();
    Some(pasteboard.changeCount() as i64)
}

#[cfg(windows)]
fn change() -> Option<i64> {
    // SAFETY: no recibe nada ni exige haber abierto el portapapeles.
    let n = unsafe { windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber() };
    // 0 = sin permiso para leerlo.
    (n != 0).then_some(i64::from(n))
}

/// En Linux no hay un contador así.
#[cfg(not(any(target_os = "macos", windows)))]
fn change() -> Option<i64> {
    None
}

#[tauri::command]
pub fn clipboard_change() -> Option<i64> {
    change()
}
