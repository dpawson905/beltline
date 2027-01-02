//! The desktop app. It shows the same screens as the web version.

pub mod catalog;
pub mod causes;
mod commands;
pub mod flows;
mod game;
pub mod graph;
pub mod improve;
pub mod inventory;
#[cfg(target_os = "linux")]
mod linux;
pub mod optimize;
pub mod picture;
pub mod reader;
mod saves;
mod setup;
pub mod tiles;
mod together;
mod updates;
pub mod world;

pub fn run() {
    #[cfg(target_os = "linux")]
    linux::prepare();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Waiting::default())
        .register_asynchronous_uri_scheme_protocol("beltline", |_, request, responder| {
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(tiles::respond(&request));
            });
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_saves,
            commands::read_save,
            commands::read_file,
            commands::read_inventory,
            commands::save_bytes,
            commands::write_edited,
            commands::has_library,
            commands::add_to_library,
            commands::list_sessions,
            commands::send_design,
            commands::improve_world,
            commands::forecast,
            commands::without,
            commands::optimize_plan,
            commands::setup_status,
            commands::read_pictures,
            commands::get_map,
            commands::stop_map,
            commands::ask_game,
            commands::own_mod,
            commands::together_watch,
            commands::together_share,
            commands::together_renew,
            commands::together_code,
            commands::together_answer,
            commands::together_remove,
            commands::together_join,
            commands::together_rejoin,
            commands::together_forget,
            commands::together_stop,
            commands::together_world,
            updates::find_update,
            updates::install_update,
        ]);

    #[cfg(target_os = "linux")]
    let app = app.setup(|app| {
        use tauri::{Manager, WindowEvent};
        if linux::in_wsl()
            && let Some(window) = app.get_webview_window("main")
        {
            linux::follow_windows(window.clone());
            // Look again when you come back from changing it in Windows.
            window.clone().on_window_event(move |event| {
                if let WindowEvent::Focused(true) = event {
                    linux::follow_windows(window.clone());
                }
            });
        }
        Ok(())
    });

    let app = app
        .build(tauri::generate_context!())
        .expect("Beltline could not start");
    if let Ok(folder) = tauri::Manager::path(&app).app_local_data_dir() {
        together::prepare(&folder);
    }
    app.run(|_, event| {
        // Friends hear that you left, and the router closes the port again.
        if let tauri::RunEvent::Exit = event
            && let Ok(hub) = together::hub()
        {
            tauri::async_runtime::block_on(hub.stop());
        }
    });
}
