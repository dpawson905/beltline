//! Everything the page can ask for. Each request runs away from the window, so
//! the screen never waits for a file or a calculation.

use crate::{flows, game, improve, inventory, optimize, saves, setup, together, world};
use percent_encoding::percent_decode_str;
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use tauri::AppHandle;
use tauri::async_runtime::spawn_blocking;
use tauri::ipc::{Channel, InvokeBody, Request, Response};

type Res<T> = Result<T, String>;
async fn away<T: Send + 'static>(work: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    spawn_blocking(work)
        .await
        .map_err(|_| "The reader stopped.".to_owned())?
}
const UNREADABLE: &str = "Could not read this file. Check that it is a complete Satisfactory .sav or .sbp from a supported game version.";

// The worlds on screen stay here, so later questions need only their number.
type Open = (u32, Arc<world::World>);
static WORLDS: Mutex<(u32, VecDeque<Open>)> = Mutex::new((0, VecDeque::new()));
fn known(id: u32) -> Res<Arc<world::World>> {
    let worlds = WORLDS.lock().map_err(|e| e.to_string())?;
    let found = worlds.1.iter().find(|w| w.0 == id);
    Ok(found.ok_or("This world is no longer open.")?.1.clone())
}
// Two sizes, the world as text, then the explored area as plain bytes.
fn open(name: &str, file: &[u8]) -> Res<Response> {
    #[derive(Serialize)]
    struct Opened<'a> {
        id: u32,
        world: &'a world::World,
    }
    let world = Arc::new(world::read(name, file).map_err(|_| UNREADABLE)?);
    let id = {
        let mut worlds = WORLDS.lock().map_err(|e| e.to_string())?;
        worlds.0 += 1;
        let id = worlds.0;
        worlds.1.push_front((id, world.clone()));
        worlds.1.truncate(4);
        id
    };
    let mut out = vec![0; 4];
    serde_json::to_writer(&mut out, &Opened { id, world: &world }).map_err(|e| e.to_string())?;
    let size = (out.len() - 4) as u32;
    out[..4].copy_from_slice(&size.to_le_bytes());
    out.extend(world.fog.iter().flatten());
    Ok(Response::new(out))
}
fn header(request: &Request<'_>, name: &str) -> Res<String> {
    let value = request.headers().get(name).and_then(|v| v.to_str().ok());
    let text = percent_decode_str(value.ok_or("Unexpected request.")?).decode_utf8();
    Ok(text.map_err(|e| e.to_string())?.into_owned())
}
fn body(request: &Request<'_>) -> Res<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(bytes) if bytes.len() <= world::LARGEST => Ok(bytes.clone()),
        _ => Err("Unexpected request.".into()),
    }
}

#[tauri::command]
pub async fn list_saves() -> Res<Vec<saves::Row>> {
    away(saves::list).await
}
#[tauri::command]
pub async fn read_save(id: String) -> Res<Response> {
    away(move || {
        let (name, file) = saves::read(&id)?;
        open(&name, &file)
    })
    .await
}
/// A file the user picked or dropped on the window.
#[tauri::command]
pub async fn read_file(request: Request<'_>) -> Res<Response> {
    let (name, file) = (header(&request, "x-name")?, body(&request)?);
    away(move || open(&name, &file)).await
}
#[tauri::command]
pub async fn read_inventory(id: String) -> Res<inventory::Inventory> {
    away(move || {
        let found = inventory::read(&saves::read(&id)?.1)?;
        saves::hold(&id);
        Ok(found)
    })
    .await
}
#[tauri::command]
pub async fn save_bytes(id: String) -> Res<Response> {
    away(move || Ok(Response::new(saves::read(&id)?.1))).await
}
#[tauri::command]
pub async fn write_edited(request: Request<'_>) -> Res<()> {
    let (id, name) = (header(&request, "x-save")?, header(&request, "x-name")?);
    let file = body(&request)?;
    away(move || saves::write_edited(&id, &name, &file)).await
}
#[tauri::command]
pub async fn has_library() -> bool {
    saves::has_library()
}
#[tauri::command]
pub async fn add_to_library(id: String, stamp: String) -> Res<String> {
    away(move || saves::add_to_library(&id, &stamp)).await
}
#[tauri::command]
pub async fn list_sessions() -> Res<Vec<String>> {
    away(saves::sessions).await
}
#[tauri::command]
pub async fn send_design(request: Request<'_>) -> Res<String> {
    let (session, name) = (header(&request, "x-session")?, header(&request, "x-name")?);
    let split: usize = header(&request, "x-split")?
        .parse()
        .map_err(|_| "Unexpected request.")?;
    let file = body(&request)?;
    away(move || {
        let (main, config) = file.split_at_checked(split).ok_or("Unexpected request.")?;
        saves::send_design(&session, &name, main, config)
    })
    .await
}
#[tauri::command]
pub async fn improve_world(id: u32) -> Res<improve::Report> {
    away(move || Ok(improve::improve(&*known(id)?))).await
}
#[tauri::command]
pub async fn forecast(id: u32) -> Res<Vec<flows::Forecast>> {
    away(move || Ok(improve::forecasts(&*known(id)?))).await
}
#[tauri::command]
pub async fn without(id: u32, gone: Vec<String>) -> Res<flows::Removal> {
    away(move || Ok(improve::remove(&*known(id)?, &gone))).await
}
#[tauri::command]
pub async fn optimize_plan(
    project: optimize::Settings,
    search: optimize::Search,
) -> Res<optimize::Found> {
    away(move || optimize::optimize(&project, &search)).await
}

#[tauri::command]
pub async fn setup_status(app: AppHandle) -> Res<setup::Status> {
    away(move || Ok(setup::status(&app))).await
}
#[tauri::command]
pub async fn read_pictures(app: AppHandle, folder: Option<String>, tell: Channel<u32>) -> Res<()> {
    away(move || setup::read_pictures(&app, folder, &tell)).await
}
#[tauri::command]
pub async fn get_map(sharp: bool, tell: Channel<setup::Loaded>) -> Res<()> {
    setup::get_map(sharp, &tell).await
}
#[tauri::command]
pub fn stop_map() {
    setup::stop();
}
/// Whether our own building mod is installed in the game.
#[tauri::command]
pub fn own_mod() -> bool {
    crate::game::own_mod()
}
/// Asks the building mod in the running game to look or build.
#[tauri::command]
pub async fn ask_game(tool: String, input: serde_json::Value) -> Res<serde_json::Value> {
    game::ask(&tool, input).await
}

/// Tells the page about everything that happens while planning together.
#[tauri::command]
pub async fn together_watch(tell: Channel<together::Status>) -> Res<()> {
    together::hub()?.watch(Box::new(move |status| {
        let _ = tell.send(status);
    }));
    Ok(())
}
async fn packed(save: String) -> Res<together::Packed> {
    away(move || {
        let (name, file) = saves::read(&save)?;
        together::pack(&name, &file)
    })
    .await
}
#[tauri::command]
pub async fn together_share(name: String, save: String) -> Res<()> {
    together::hub()?.share(&name, packed(save).await?).await
}
#[tauri::command]
pub async fn together_renew(save: String) -> Res<bool> {
    together::hub()?.renew(packed(save).await?)
}
#[tauri::command]
pub async fn together_code() -> Res<()> {
    together::hub()?.new_code()
}
#[tauri::command]
pub async fn together_answer(id: String, yes: bool) -> Res<()> {
    together::hub()?.answer(&id, yes)
}
#[tauri::command]
pub async fn together_remove(id: String) -> Res<()> {
    together::hub()?.remove_friend(&id)
}
#[tauri::command]
pub async fn together_join(name: String, code: String) -> Res<()> {
    together::hub()?.join(&name, &code).await
}
#[tauri::command]
pub async fn together_rejoin(id: String) -> Res<()> {
    together::hub()?.rejoin(&id).await
}
#[tauri::command]
pub async fn together_forget(id: String) -> Res<()> {
    together::hub()?.forget_host(&id)
}
#[tauri::command]
pub async fn together_stop() -> Res<()> {
    together::hub()?.stop().await;
    Ok(())
}
/// The friend's world, in the same form as one of your own.
#[tauri::command]
pub async fn together_world() -> Res<Response> {
    let world = together::hub()?.world();
    Ok(Response::new(
        world.ok_or("The map has not arrived yet.")?.to_vec(),
    ))
}
