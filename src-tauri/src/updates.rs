//! Keeps the installed app up to date from its page on GitHub. Every update is
//! signed, and one that does not match the key in this app is never installed.

use serde::Serialize;
use tauri::async_runtime::{Mutex, spawn_blocking};
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// An update that is downloaded and checked, waiting for a restart.
#[derive(Default)]
pub struct Waiting(Mutex<Option<(Update, Vec<u8>)>>);

#[derive(Serialize)]
pub struct Found {
    version: String,
    notes: Option<String>,
}
fn found(u: &Update) -> Found {
    Found {
        version: u.version.clone(),
        notes: u.body.clone(),
    }
}

/// Downloads a newer version in the background, if there is one.
#[tauri::command]
pub async fn find_update(
    app: AppHandle,
    waiting: State<'_, Waiting>,
) -> Result<Option<Found>, String> {
    // A copy built from source has no installer to replace it with.
    if tauri::utils::platform::bundle_type().is_none() {
        return Ok(None);
    }
    let mut waiting = waiting.0.lock().await;
    let failed = |_| "Could not check for updates. Try again later.".to_owned();
    let Some(update) = app
        .updater()
        .map_err(failed)?
        .check()
        .await
        .map_err(failed)?
    else {
        return Ok(waiting.as_ref().map(|w| found(&w.0)));
    };
    if let Some((known, _)) = waiting.as_ref()
        && known.version == update.version
    {
        return Ok(Some(found(known)));
    }
    let bytes = update.download(|_, _| {}, || {}).await.map_err(failed)?;
    let answer = found(&update);
    *waiting = Some((update, bytes));
    Ok(Some(answer))
}

#[tauri::command]
pub async fn install_update(app: AppHandle, waiting: State<'_, Waiting>) -> Result<(), String> {
    let waiting = waiting.0.lock().await;
    let (update, bytes) = waiting.clone().ok_or("There is no update waiting.")?;
    // On Windows this ends the app, and its installer opens it again.
    spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("The update could not be installed. {e}"))?;
    app.restart()
}
