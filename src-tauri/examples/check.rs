//! Prints what the Rust side makes of a file, to compare it with the web version.
use beltline_lib::*;
use std::{fs, io::Write, time::Instant};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let file = fs::read(&args[1]).unwrap();
    let start = Instant::now();
    let out = match args[0].as_str() {
        "world" => {
            let world = world::read(&args[1], &file).unwrap();
            eprintln!("read {:?}", start.elapsed());
            serde_json::json!({ "world": world, "fog": world.fog }).to_string()
        }
        "inventory" => serde_json::json!(inventory::read(&file)).to_string(),
        // The file lists addresses, one on each line. Prints a sum for each answer.
        "assets" => {
            let sum = |path: &str| {
                let request = tauri::http::Request::get(format!("beltline://localhost{path}"));
                let answer = tiles::respond(&request.body(Vec::new()).unwrap());
                let fold = |n: u32, b: &u8| (n ^ *b as u32).wrapping_mul(16777619);
                let body = answer.body();
                let kind = answer.headers()["content-type"]
                    .to_str()
                    .unwrap()
                    .to_owned();
                (
                    answer.status().as_u16(),
                    kind,
                    body.len(),
                    body.iter().fold(2166136261, fold),
                )
            };
            let all: Vec<_> = std::str::from_utf8(&file)
                .unwrap()
                .lines()
                .map(sum)
                .collect();
            serde_json::json!(all).to_string()
        }
        "improve" => {
            let world = world::read(&args[1], &file).unwrap();
            let t = Instant::now();
            let report = improve::improve(&world);
            eprintln!("improve {:?}", t.elapsed());
            serde_json::json!(report).to_string()
        }
        "remove" => {
            let world = world::read(&args[1], &file).unwrap();
            let all: Vec<_> = args[2..]
                .iter()
                .map(|set| {
                    let ids: Vec<String> = set.split(',').map(str::to_owned).collect();
                    let t = Instant::now();
                    let r = improve::remove(&world, &ids);
                    eprintln!("remove {:?}", t.elapsed());
                    r
                })
                .collect();
            serde_json::json!(all).to_string()
        }
        // The file holds a list of [settings, search].
        "optimize" => {
            let rows: Vec<(optimize::Settings, optimize::Search)> =
                serde_json::from_slice(&file).unwrap();
            let t = Instant::now();
            let all: Vec<_> = rows.iter().map(|(a, b)| optimize::optimize(a, b)).collect();
            eprintln!("optimize {:?} for {}", t.elapsed(), rows.len());
            serde_json::json!(all).to_string()
        }
        other => panic!("{other}"),
    };
    eprintln!("all {:?}", start.elapsed());
    std::io::stdout().write_all(out.as_bytes()).unwrap();
}
