//! The desktop app. It shows the same screens as the web version.

pub mod catalog;
pub mod causes;
mod commands;
pub mod flows;
pub mod graph;
pub mod improve;
pub mod inventory;
#[cfg(target_os = "linux")]
mod linux;
pub mod optimize;
pub mod reader;
mod saves;
pub mod tiles;
pub mod world;

pub fn run() {
    #[cfg(target_os = "linux")]
    linux::prepare();

    let app = tauri::Builder::default()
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

    app.run(tauri::generate_context!())
        .expect("Beltline could not start");
}
