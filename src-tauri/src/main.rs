// Windows would otherwise open a console next to the app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    beltline_lib::run();
}
