//! Gets the two things an installer may not carry: pictures read from your own
//! copy of the game, and the detailed map from FICSIT Atlas.

use crate::picture::{self, Picture};
use crate::tiles::{self, Tiles};
use crate::{catalog, saves};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};

type Res<T> = Result<T, String>;

// One job at a time. Both read and write many files.
static BUSY: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);
struct Turn;
impl Turn {
    fn take() -> Res<Self> {
        if BUSY.swap(true, SeqCst) {
            return Err("Something else is still being prepared. Try again in a moment.".into());
        }
        STOP.store(false, SeqCst);
        Ok(Self)
    }
}
impl Drop for Turn {
    fn drop(&mut self) {
        BUSY.store(false, SeqCst);
    }
}

// --- The installed game

fn is_game(folder: &Path) -> bool {
    folder
        .join("CommunityResources/FactoryGame.usmap")
        .is_file()
        && folder.join("FactoryGame/Content/Paks").is_dir()
}
/// Windows paths as this system writes them. They only differ inside WSL.
fn local(path: &str) -> PathBuf {
    let b = path.as_bytes();
    let drive = b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':';
    if cfg!(windows) || !drive {
        return path.into();
    }
    let rest = path[2..].replace('\\', "/");
    format!("/mnt/{}{rest}", b[0].to_ascii_lowercase() as char).into()
}
/// Steam lists every folder it installs games to.
fn libraries(text: &str) -> Vec<PathBuf> {
    let paths = text.lines().filter_map(|l| {
        let value = l.trim().strip_prefix("\"path\"")?.trim();
        let value = value.strip_prefix('"')?.strip_suffix('"')?;
        Some(local(&value.replace("\\\\", "\\")))
    });
    paths.collect()
}
fn steam() -> Vec<PathBuf> {
    let mut list = vec![local(r"C:\Program Files (x86)\Steam")];
    if let Some(home) = std::env::home_dir() {
        list.extend(saves::STEAM.iter().map(|s| home.join(s)));
    }
    #[cfg(windows)]
    {
        let mut c = hidden("reg");
        let out = c
            .args(["query", r"HKCU\Software\Valve\Steam", "/v", "SteamPath"])
            .output();
        let text = out.map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
        let text = text.unwrap_or_default();
        if let Some((_, path)) = text.split_once("REG_SZ") {
            list.insert(0, path.trim().into());
        }
    }
    list
}
fn epic() -> Vec<PathBuf> {
    let folder = local(r"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests");
    let files = fs::read_dir(folder).into_iter().flatten().flatten();
    let found = files.filter_map(|f| {
        let path = f.path();
        path.extension().filter(|e| *e == "item")?;
        let data: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
        Some(local(data["InstallLocation"].as_str()?))
    });
    found.collect()
}
pub fn find_game() -> Option<PathBuf> {
    match std::env::var("SATISFACTORY_DIR") {
        Ok(v) if v == "off" => return None,
        Ok(v) if !v.is_empty() => return Some(v.into()),
        _ => {}
    }
    let games = steam().into_iter().flat_map(|s| {
        let text = fs::read_to_string(s.join("steamapps/libraryfolders.vdf"));
        let mut all = vec![s];
        all.extend(libraries(&text.unwrap_or_default()));
        all
    });
    games
        .map(|l| l.join("steamapps/common/Satisfactory"))
        .chain(epic())
        .find(|p| is_game(p))
}

// --- Pictures

fn hidden(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No console window next to the app.
        command.creation_flags(0x0800_0000);
    }
    command
}
fn tools() -> PathBuf {
    tiles::MAP.with_file_name("reader")
}
fn packed(app: &AppHandle) -> Option<PathBuf> {
    let path = app
        .path()
        .resolve("reader/pictures.gz", BaseDirectory::Resource)
        .ok()?;
    path.is_file().then_some(path)
}
// A copy built from source, for working on Beltline itself.
fn own_reader() -> Option<PathBuf> {
    let path = tools().join("linux-x64/Beltline.Assets");
    (cfg!(target_os = "linux") && path.is_file()).then_some(path)
}
/// The reader travels packed, because packaging tools damage programs like it.
fn reader(app: &AppHandle) -> Res<PathBuf> {
    let Some(source) = packed(app) else {
        return own_reader().ok_or_else(|| "This version cannot read the game's pictures.".into());
    };
    let end = if cfg!(windows) { ".exe" } else { "" };
    let name = format!("pictures-{}{end}", app.package_info().version);
    let target = tools().join(&name);
    let unpack = || -> io::Result<()> {
        fs::create_dir_all(tools())?;
        for old in fs::read_dir(tools())?.flatten() {
            if old.file_name().to_string_lossy().starts_with("pictures-") {
                let _ = fs::remove_file(old.path());
            }
        }
        let part = tools().join("unpacking");
        let mut out = File::create(&part)?;
        io::copy(
            &mut flate2::read::GzDecoder::new(File::open(&source)?),
            &mut out,
        )?;
        out.sync_all()?;
        drop(out);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&part, fs::Permissions::from_mode(0o700))?;
        }
        fs::rename(part, &target)
    };
    if !target.is_file() {
        unpack().map_err(|e| format!("The picture reader could not be unpacked. {e}"))?;
    }
    Ok(target)
}
/// Reads icons, models and the game's own map. `tell` gets the number of finished stages.
pub fn read_pictures(app: &AppHandle, folder: Option<String>, tell: &Channel<u32>) -> Res<()> {
    let _turn = Turn::take()?;
    let chosen = folder.map(|f| local(f.trim().trim_matches('"')));
    let asked = chosen.is_some();
    let game = chosen.or_else(find_game).filter(|g| is_game(g));
    let game = game.ok_or(if asked {
        "Satisfactory is not in that folder. Choose the folder that holds CommunityResources and FactoryGame."
    } else {
        "Satisfactory was not found on this computer."
    })?;
    let program = reader(app)?;
    let failed = |e: io::Error| format!("The pictures could not be read. {e}");
    let list = tools().join("catalog.json");
    fs::write(&list, catalog::TEXT).map_err(failed)?;
    let log = tools().join("pictures.log");
    fs::create_dir_all(&*tiles::ART).map_err(failed)?;
    let mut command = hidden(program);
    command
        .args([&game, &*tiles::ART, &list])
        .current_dir(tools())
        .env("DOTNET_BUNDLE_EXTRACT_BASE_DIR", tools().join("runtime"))
        // An AppImage points programs at its own libraries, which do not suit this one.
        .env_remove("LD_LIBRARY_PATH")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(File::create(&log).map_err(failed)?);
    let mut child = command.spawn().map_err(failed)?;
    let mut stages = 0;
    for line in BufReader::new(child.stdout.take().unwrap()).lines() {
        if line.map_err(failed)?.ends_with('.') {
            stages += 1;
            let _ = tell.send(stages);
        }
    }
    let done = child.wait().map_err(failed)?;
    if !done.success() {
        return Err(format!(
            "The pictures could not be read. A game update may need a newer Beltline. Details are in {}.",
            log.display()
        ));
    }
    Ok(())
}

// --- The detailed map

const SITE: &str = "https://tiles.ficsit-atlas.com/v2/downloads/";
const WIDE: &str = "map_8cm.pmtiles";
const SHARP: &str = "map_4cm.pmtiles";

/// Bytes while downloading, blocks while drawing.
#[derive(Serialize, Clone)]
pub struct Loaded {
    drawing: bool,
    done: u64,
    total: u64,
}
fn length(path: &Path) -> u64 {
    fs::metadata(path).map_or(0, |m| m.len())
}
/// Continues where an earlier try stopped, unless the file changed since.
async fn download(name: &str, tell: &Channel<Loaded>) -> Res<()> {
    const LOST: &str = "The download stopped. Try again to continue where it left off.";
    let lost = |_| LOST.to_owned();
    let disk = |e: io::Error| format!("The map could not be stored. {e}");
    let (path, part) = (
        tiles::MAP.join(name),
        tiles::MAP.join(format!("{name}.part")),
    );
    let tag = tiles::MAP.join(format!("{name}.tag"));
    fs::create_dir_all(&*tiles::MAP).map_err(disk)?;
    let have = length(&part);
    let known = fs::read_to_string(&tag).unwrap_or_default();
    // The same encryption the updater brings along.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .user_agent("Beltline")
        .connect_timeout(std::time::Duration::from_secs(20))
        .read_timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(lost)?;
    let mut request = client.get(format!("{SITE}{name}"));
    if have > 0 && !known.is_empty() {
        request = request
            .header("Range", format!("bytes={have}-"))
            .header("If-Range", &known);
    }
    let mut answer = request
        .send()
        .await
        .map_err(|_| "Could not reach ficsit-atlas.com. Check your connection and try again.")?;
    let more = answer.status().as_u16() == 206;
    if answer.status().as_u16() == 416 {
        let _ = fs::remove_file(&part);
        return Err(LOST.into());
    }
    if !answer.status().is_success() {
        return Err(format!(
            "FICSIT Atlas did not send the map ({}). Try again later.",
            answer.status().as_u16()
        ));
    }
    let start = if more { have } else { 0 };
    let total = answer.content_length().ok_or(LOST)? + start;
    let header = answer.headers().get("etag").and_then(|v| v.to_str().ok());
    // A weak tag cannot promise the same bytes.
    let header = header.filter(|v| !v.starts_with("W/")).unwrap_or_default();
    fs::write(&tag, header).map_err(disk)?;
    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(more)
        .truncate(!more)
        .open(&part)
        .map_err(disk)?;
    let mut bytes = start;
    let mut told = Instant::now();
    let _ = tell.send(Loaded {
        drawing: false,
        done: bytes,
        total,
    });
    while let Some(chunk) = answer.chunk().await.map_err(lost)? {
        if STOP.load(SeqCst) {
            return Err("Stopped.".into());
        }
        file.write_all(&chunk).map_err(disk)?;
        bytes += chunk.len() as u64;
        if told.elapsed().as_millis() > 250 {
            told = Instant::now();
            let _ = tell.send(Loaded {
                drawing: false,
                done: bytes,
                total,
            });
        }
    }
    if bytes != total {
        return Err(LOST.into());
    }
    file.sync_all().map_err(disk)?;
    drop(file);
    fs::rename(&part, &path).map_err(disk)?;
    let _ = fs::remove_file(tag);
    Ok(())
}
const LAYOUT: &str = "This map file has a different layout than expected.";
fn grid(name: &str, zoom: u8, size: f64) -> Res<Value> {
    let file = Tiles::open(tiles::MAP.join(name)).map_err(|_| LAYOUT)?;
    let grid = file.meta().map_err(|_| LAYOUT)?["grid"].take();
    let fits = file.closest == zoom
        && grid["levels"][zoom.to_string()]["cm_per_px"].as_f64() == Some(size)
        && grid["grid_origin_cm"]
            .as_array()
            .is_some_and(|a| a.len() == 2)
        && grid["border_cm"].as_array().is_some_and(|a| a.len() == 4);
    fits.then_some(grid).ok_or_else(|| LAYOUT.into())
}
pub async fn get_map(sharp: bool, tell: &Channel<Loaded>) -> Res<()> {
    let _turn = Turn::take()?;
    // Levels from a try that was cut short.
    let _ = fs::remove_dir_all(draft());
    let name = if sharp { SHARP } else { WIDE };
    if !tiles::MAP.join(name).is_file() {
        download(name, tell).await?;
    }
    let (zoom, size) = if sharp { (9, 4.) } else { (8, 8.) };
    let tell = tell.clone();
    let rest = tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = grid(name, zoom, size) {
            // Keeping a file that cannot be used would block every later try.
            let _ = fs::remove_file(tiles::MAP.join(name));
            return Err(e);
        }
        if !sharp {
            draw_levels(&tell)?;
        }
        finish_map()
    });
    rest.await.map_err(|e| e.to_string())?
}
pub fn stop() {
    STOP.store(true, SeqCst);
}

fn draft() -> PathBuf {
    tiles::MAP.join("levels.new")
}
const ACROSS: u64 = 8;
/// Draws eight by eight tiles of one level at half the size, then halves that twice more.
/// Returns the last result, which the levels above start from.
fn block(
    z: u32,
    bx: u64,
    by: u64,
    tile: impl Fn(u64, u64) -> Res<Option<Picture>>,
) -> Res<Option<Picture>> {
    let mut sheet = Picture::blank(ACROSS as usize * 256);
    let mut any = false;
    for y in 0..ACROSS {
        for x in 0..ACROSS {
            if let Some(part) = tile(bx * ACROSS + x, by * ACROSS + y)? {
                sheet.paste(&part, x as usize * 256, y as usize * 256);
                any = true;
            }
        }
    }
    if !any {
        return Ok(None);
    }
    for up in 1..=3 {
        let n = ACROSS >> up;
        for y in 0..n {
            for x in 0..n {
                let (z, x, y, from) = (
                    z - up,
                    bx * n + x,
                    by * n + y,
                    (x as usize * 512, y as usize * 512),
                );
                let save = || {
                    fs::write(
                        draft().join(format!("{z}-{x}-{y}.webp")),
                        sheet.cut(from.0, from.1, 512).jpeg()?,
                    )
                };
                save().map_err(|e| format!("The map could not be stored. {e}"))?;
            }
        }
        sheet = sheet.half();
    }
    Ok(Some(sheet))
}
/// The download only holds the sharpest level. This draws the ones for zooming out.
fn draw_levels(tell: &Channel<Loaded>) -> Res<()> {
    let wide = grid(WIDE, 8, 8.)?;
    let border: Vec<f64> = wide["levels"]["8"]["border_px"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_f64)
        .collect();
    let [left, top, right, bottom] = border[..] else {
        return Err(LAYOUT.into());
    };
    fs::create_dir_all(draft()).map_err(|e| format!("The map could not be stored. {e}"))?;
    let file = Tiles::open(tiles::MAP.join(WIDE)).map_err(|_| LAYOUT)?;
    let blocks = |z: u32| -> Vec<(u64, u64)> {
        let size = 512. * ACROSS as f64 * f64::from(1 << (8 - z));
        let most = (1u64 << z) / ACROSS;
        let range = |from: f64, to: f64| {
            ((from / size).max(0.) as u64)..((to / size).ceil() as u64).min(most)
        };
        range(top, bottom)
            .flat_map(|y| range(left, right).map(move |x| (x, y)))
            .collect()
    };
    let total = (blocks(8).len() + blocks(5).len()) as u64;
    let done = AtomicU64::new(0);
    // Leave some of the processor for the game and the screen.
    let hands = std::thread::available_parallelism()
        .map_or(2, |n| n.get() / 2)
        .clamp(1, 8);
    let kept: Mutex<HashMap<(u64, u64), Picture>> = Mutex::default();
    for z in [8, 5] {
        let jobs = Mutex::new(blocks(z));
        let work = || -> Res<()> {
            loop {
                let Some((x, y)) = jobs.lock().map_err(|e| e.to_string())?.pop() else {
                    return Ok(());
                };
                if STOP.load(SeqCst) {
                    return Err("Stopped.".into());
                }
                let result = block(z, x, y, |x, y| {
                    if z < 8 {
                        return Ok(kept.lock().map_err(|e| e.to_string())?.remove(&(x, y)));
                    }
                    let bytes = file.read(z, x, y).map_err(|e| e.to_string())?;
                    let picture = bytes
                        .map(|b| picture::open(&b))
                        .transpose()
                        .map_err(|e| e.to_string())?;
                    Ok(picture
                        .filter(|p| p.width == 512 && p.height == 512)
                        .map(|p| p.half()))
                })?;
                if let (8, Some(small)) = (z, result) {
                    kept.lock()
                        .map_err(|e| e.to_string())?
                        .insert((x, y), small);
                }
                let done = done.fetch_add(1, SeqCst) + 1;
                let _ = tell.send(Loaded {
                    drawing: true,
                    done,
                    total,
                });
            }
        };
        std::thread::scope(|s| {
            let all: Vec<_> = (0..hands).map(|_| s.spawn(work)).collect();
            all.into_iter()
                .try_for_each(|t| t.join().map_err(|_| LAYOUT.to_owned())?)
        })?;
    }
    Ok(())
}
/// Puts new levels in place, if there are any, then tells the screens what there is.
fn finish_map() -> Res<()> {
    let disk = |e: io::Error| format!("The map could not be stored. {e}");
    let wide = grid(WIDE, 8, 8.)?;
    let levels = tiles::MAP.join("levels");
    if draft().is_dir() {
        let names: Vec<_> = fs::read_dir(draft())
            .map_err(disk)?
            .flatten()
            .filter_map(|f| f.file_name().to_str()?.chars().next())
            .collect();
        if !('2'..='7').all(|z| names.contains(&z)) {
            return Err("The map is not complete yet. Try again.".into());
        }
        if levels.exists() {
            fs::remove_dir_all(&levels).map_err(disk)?;
        }
        fs::rename(draft(), &levels).map_err(disk)?;
    }
    // Both files must describe the same ground, or close-ups would shift.
    let sharp = tiles::MAP.join(SHARP).is_file()
        && grid(SHARP, 9, 4.).is_ok_and(|g| {
            g["grid_origin_cm"] == wide["grid_origin_cm"] && g["border_cm"] == wide["border_cm"]
        });
    let meters = |key: &str| -> Vec<f64> {
        let list = wide[key].as_array().into_iter().flatten();
        list.filter_map(|n| Some(n.as_f64()? / 100.)).collect()
    };
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    let manifest = json!({
        "version": 1,
        "revision": now.map_or(0, |t| t.as_millis()).to_string(),
        "zoom": [2, if sharp { 9 } else { 8 }],
        "origin": meters("grid_origin_cm"),
        "border": meters("border_cm"),
        "metersPerPixel": 20.48,
        "credit": { "text": "Map rendered by FICSIT Atlas", "url": "https://ficsit-atlas.com" },
    });
    let part = tiles::MAP.join("manifest.new");
    fs::write(&part, manifest.to_string()).map_err(disk)?;
    fs::rename(part, tiles::MAP.join("manifest.json")).map_err(disk)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    version: String,
    /// Whether this version can read pictures at all. The Mac has no copy of the game.
    can_read: bool,
    game: Option<String>,
    pictures: bool,
    map: bool,
    sharp: bool,
    /// How much of each file an earlier try already has.
    waiting: [u64; 2],
}
pub fn status(app: &AppHandle) -> Status {
    let can_read = packed(app).is_some() || own_reader().is_some();
    let ready = |p: PathBuf| p.join("manifest.json").is_file();
    let size =
        |n: &str| length(&tiles::MAP.join(format!("{n}.part"))).max(length(&tiles::MAP.join(n)));
    Status {
        version: app.package_info().version.to_string(),
        can_read,
        game: can_read
            .then(find_game)
            .flatten()
            .map(|p| p.display().to_string()),
        pictures: ready(tiles::ART.clone()),
        map: ready(tiles::MAP.clone()),
        sharp: tiles::MAP.join(SHARP).is_file(),
        waiting: [size(WIDE), size(SHARP)],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_the_library_list() {
        let text = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"/home/me/.steam\"\n\t\t\"label\"\t\t\"\"\n\t}\n}";
        assert_eq!(libraries(text), [PathBuf::from("/home/me/.steam")]);
        let windows = libraries("\t\t\"path\"\t\t\"D:\\\\Games\\\\Steam\"");
        let want = if cfg!(windows) {
            r"D:\Games\Steam"
        } else {
            "/mnt/d/Games/Steam"
        };
        assert_eq!(windows, [PathBuf::from(want)]);
    }
    #[test]
    fn halves_and_places_tiles() {
        let mut white = Picture::blank(4);
        white.rgb.fill(200);
        let mut sheet = Picture::blank(4);
        sheet.paste(&white.half(), 2, 0);
        assert_eq!(sheet.cut(2, 0, 2).rgb, [200; 12]);
        assert_eq!(sheet.cut(0, 0, 2).rgb, [0; 12]);
        assert_eq!(sheet.half().rgb, [0, 0, 0, 200, 200, 200, 0, 0, 0, 0, 0, 0]);
        let file = sheet.bitmap();
        assert_eq!(file.len(), 54 + 48);
        assert_eq!(file[2..6], 102u32.to_le_bytes());
    }
}
