//! Finds the game's saves and adds new files next to them. The page only ever
//! gets short-lived ids, never paths. Nothing that exists is ever replaced.

use crate::world::LARGEST;
use serde::Serialize;
use std::collections::HashMap;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};
use uuid::Uuid;

pub type Res<T> = Result<T, String>;
const GONE: &str = "This save changed or is no longer available. Choose it again from the list.";
const NO_FOLDER: &str = "No Satisfactory save folder was found on this computer.";

/// Where Steam lives on Linux, from the home folder.
pub const STEAM: [&str; 4] = [
    ".steam/steam",
    ".local/share/Steam",
    ".var/app/com.valvesoftware.Steam/.local/share/Steam",
    "snap/steam/common/.local/share/Steam",
];
#[cfg(target_os = "linux")]
fn find_folder() -> Option<PathBuf> {
    use std::process::{Command, Stdio};
    if crate::linux::in_wsl() {
        let ask = |program: &str, args: &[&str]| {
            let mut c = Command::new(program);
            let out = c
                .args(args)
                .current_dir("/mnt/c")
                .stderr(Stdio::null())
                .output()
                .ok()?;
            Some(String::from_utf8_lossy(&out.stdout).trim().to_owned())
        };
        let cmd = "/mnt/c/Windows/System32/cmd.exe";
        let app = ask(cmd, &["/d", "/c", "echo", "%LOCALAPPDATA%"])?;
        app.get(1..3).filter(|v| *v == ":\\")?;
        return Some(PathBuf::from(ask("wslpath", &["-u", &app])?));
    }
    // Steam runs the Windows version of the game in a folder of its own.
    let home = std::env::home_dir()?;
    let inside = "steamapps/compatdata/526870/pfx/drive_c/users/steamuser/AppData/Local";
    STEAM
        .iter()
        .map(|s| home.join(s).join(inside))
        .find(|p| p.join("FactoryGame").is_dir())
}
#[cfg(not(target_os = "linux"))]
fn find_folder() -> Option<PathBuf> {
    None
}
fn folder() -> Res<PathBuf> {
    static FOUND: OnceLock<PathBuf> = OnceLock::new();
    let set = std::env::var("BELTLINE_SAVES")
        .ok()
        .filter(|v| !v.is_empty());
    let path = match set {
        Some(v) if v == "off" => return Err(NO_FOLDER.into()),
        Some(v) => v.into(),
        None => {
            let app = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
            let app = app
                .or_else(|| FOUND.get().cloned())
                .or_else(find_folder)
                .ok_or(NO_FOLDER)?;
            let app = FOUND.get_or_init(|| app);
            app.join("FactoryGame").join("Saved").join("SaveGames")
        }
    };
    fs::canonicalize(path).map_err(|_| NO_FOLDER.into())
}

#[derive(Clone)]
struct Entry {
    root: PathBuf,
    path: PathBuf,
    name: String,
    time: f64,
    info: Mark,
    until: Instant,
}
// Tells whether a file is still the one that was listed.
#[derive(Clone, PartialEq)]
struct Mark {
    bytes: u64,
    time: Option<Duration>,
    file: (u64, u64),
}
fn mark(m: &Metadata) -> Mark {
    #[cfg(unix)]
    let file = {
        use std::os::unix::fs::MetadataExt;
        (m.dev(), m.ino())
    };
    #[cfg(not(unix))]
    let file = (0, 0);
    let time = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok());
    Mark {
        bytes: m.len(),
        time,
        file,
    }
}
fn snapshots(root: &Path) -> Vec<Entry> {
    fn visit(root: &Path, folder: &Path, top: bool, list: &mut Vec<Entry>) {
        for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if kind.is_symlink() || name.starts_with('.') {
                continue;
            }
            let lower = name.to_lowercase();
            if kind.is_dir() {
                let other = [
                    "backup",
                    "blueprint",
                    "blueprints",
                    "savedgame",
                    "savedgames",
                ];
                if top && !other.contains(&&*lower) {
                    visit(root, &entry.path(), false, list);
                }
                continue;
            }
            let Ok(info) = entry.path().symlink_metadata() else {
                continue;
            };
            if !info.is_file()
                || !lower.ends_with(".sav")
                || !(32..=LARGEST as u64).contains(&info.len())
            {
                continue;
            }
            let info = mark(&info);
            list.push(Entry {
                root: root.to_owned(),
                path: entry.path(),
                name,
                time: info.time.map_or(0.0, |t| t.as_secs_f64() * 1000.0),
                info,
                until: Instant::now() + Duration::from_secs(600),
            });
        }
    }
    let mut list = Vec::new();
    visit(root, root, true, &mut list);
    list.sort_by(|a, b| b.time.total_cmp(&a.time));
    list
}

static HANDLES: LazyLock<Mutex<HashMap<String, Entry>>> = LazyLock::new(Mutex::default);
#[derive(Serialize)]
pub struct Row {
    id: String,
    name: String,
    time: f64,
    bytes: u64,
}
pub fn list() -> Res<Vec<Row>> {
    let files = snapshots(&folder()?);
    let mut handles = HANDLES.lock().map_err(|e| e.to_string())?;
    let now = Instant::now();
    handles.retain(|_, v| v.until > now);
    let row = |entry: Entry| {
        let id = Uuid::new_v4().to_string();
        let (name, time, bytes) = (entry.name.clone(), entry.time, entry.info.bytes);
        handles.insert(id.clone(), entry);
        Row {
            id,
            name,
            time,
            bytes,
        }
    };
    Ok(files.into_iter().take(1000).map(row).collect())
}
fn entry(id: &str) -> Res<Entry> {
    let handles = HANDLES.lock().map_err(|e| e.to_string())?;
    let found = handles.get(id).filter(|v| v.until > Instant::now());
    Ok(found.ok_or(GONE)?.clone())
}
fn read_entry(e: &Entry) -> Res<Vec<u8>> {
    let read = || -> io::Result<Option<Vec<u8>>> {
        if fs::canonicalize(&e.path)? != e.path {
            return Ok(None);
        }
        let mut file = File::open(&e.path)?;
        if mark(&file.metadata()?) != e.info {
            return Ok(None);
        }
        let mut bytes = Vec::with_capacity(e.info.bytes as usize);
        (&mut file).take(e.info.bytes + 1).read_to_end(&mut bytes)?;
        let same = bytes.len() as u64 == e.info.bytes && mark(&file.metadata()?) == e.info;
        Ok(same.then_some(bytes))
    };
    read().ok().flatten().ok_or(GONE.into())
}
pub fn read(id: &str) -> Res<(String, Vec<u8>)> {
    let e = entry(id)?;
    Ok((e.name.clone(), read_entry(&e)?))
}
/// Editing takes longer than picking a file, so keep this one open.
pub fn hold(id: &str) {
    if let Ok(mut handles) = HANDLES.lock()
        && let Some(e) = handles.get_mut(id)
    {
        e.until = Instant::now() + Duration::from_secs(4 * 3600);
    }
}

/// Writes a complete file under a name that is still free.
fn publish(folder: &Path, name: &str, body: &[u8]) -> io::Result<()> {
    let part = folder.join(format!(".snapshot-{}.part", Uuid::new_v4()));
    let write = || {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&part)?;
        file.write_all(body)?;
        file.sync_all()?;
        drop(file);
        // A link fails if the name is taken, where a rename would replace it.
        fs::hard_link(&part, folder.join(name))
    };
    let done = write();
    let _ = fs::remove_file(&part);
    done
}
fn digits(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_digit())
}
/// Saves an edited copy next to the save it came from.
pub fn write_edited(id: &str, name: &str, body: &[u8]) -> Res<()> {
    let e = entry(id)?;
    // The source must still be the file that was edited.
    read_entry(&e)?;
    let fits = name
        .strip_suffix(".sav")
        .and_then(|v| v.rsplit_once("_inventory_"))
        .is_some_and(|(base, stamp)| {
            let (day, time) = stamp.split_once('-').unwrap_or_default();
            e.name.starts_with(base) && safe(name) && digits(day, 8) && digits(time, 6)
        });
    if !fits || body.len() < 32 || body.len() > LARGEST {
        return Err("Unexpected request.".into());
    }
    let folder = e.path.parent().ok_or(GONE)?;
    publish(folder, name, body).map_err(|e| format!("The copy could not be saved. {e}"))
}

// In the app a library only exists where someone set one up.
fn library() -> Option<PathBuf> {
    let set = std::env::var_os("BELTLINE_LIBRARY")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    let path = set.or_else(|| Some(std::env::current_dir().ok()?.join(".beltline")))?;
    fs::symlink_metadata(&path).ok().filter(|m| m.is_dir())?;
    fs::canonicalize(path).ok()
}
pub fn has_library() -> bool {
    library().is_some()
}
pub fn add_to_library(id: &str, stamp: &str) -> Res<String> {
    let e = entry(id)?;
    let folder = library()
        .filter(|f| !f.starts_with(&e.root))
        .ok_or("No agent library.")?;
    if stamp.len() != 19
        || !stamp
            .bytes()
            .all(|b| b.is_ascii_digit() || b"-T".contains(&b))
    {
        return Err("Unexpected request.".into());
    }
    let name = format!("Snapshot-{stamp}-{}.sav", &Uuid::new_v4().to_string()[..8]);
    publish(&folder, &name, &read_entry(&e)?).map_err(|e| e.to_string())?;
    Ok(name)
}

fn safe(name: &str) -> bool {
    let odd = |c: char| r#"<>:"/\|?*"#.contains(c) || c < ' ';
    !name.is_empty()
        && name.encode_utf16().count() <= 100
        && !name.contains(odd)
        && !name.chars().all(|c| c == '.')
        && !name.ends_with(['.', ' '])
}
fn sessions_in(root: &Path) -> Vec<String> {
    let mut names = Vec::new();
    for e in snapshots(root).into_iter().take(60) {
        let Ok(file) = File::open(&e.path) else {
            continue;
        };
        let mut head = Vec::new();
        if file.take(8192).read_to_end(&mut head).is_err() {
            continue;
        }
        if let Some(name) = crate::reader::session_name(&head)
            && safe(&name)
            && !names.contains(&name)
        {
            names.push(name);
        }
    }
    names
}
pub fn sessions() -> Res<Vec<String>> {
    Ok(sessions_in(&folder()?))
}
/// The game reads blueprints from a folder named after the session.
pub fn send_design(session: &str, name: &str, main: &[u8], config: &[u8]) -> Res<String> {
    let root = folder()?;
    if !sessions_in(&root).iter().any(|s| s == session) {
        return Err("Choose one of your sessions.".into());
    }
    if !safe(name) || main.is_empty() || main.len() + config.len() > 32 << 20 {
        return Err("Unexpected request.".into());
    }
    send_to(&root, session, name, main, config)
}
fn send_to(root: &Path, session: &str, name: &str, main: &[u8], config: &[u8]) -> Res<String> {
    let top = root.join("blueprints");
    let folder = top.join(session);
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    for path in [&top, &folder] {
        if fs::symlink_metadata(path)
            .map_err(|e| e.to_string())?
            .is_symlink()
        {
            return Err("That folder is a link.".into());
        }
    }
    for n in 1..100 {
        let name = if n > 1 {
            format!("{name} {n}")
        } else {
            name.to_owned()
        };
        if fs::symlink_metadata(folder.join(format!("{name}.sbp"))).is_ok() {
            continue;
        }
        let done = publish(&folder, &format!("{name}.sbpcfg"), config)
            .and_then(|_| publish(&folder, &format!("{name}.sbp"), main));
        match done {
            Ok(()) => return Ok(name),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(format!("The blueprint could not be saved. {e}")),
        }
    }
    Err("Too many blueprints share this name. Rename the design.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn temporary() -> PathBuf {
        let path = std::env::temp_dir().join(format!("beltline-{}", Uuid::new_v4()));
        fs::create_dir_all(&path).unwrap();
        fs::canonicalize(path).unwrap()
    }
    fn names(folder: &Path) -> Vec<String> {
        let all = fs::read_dir(folder).unwrap().flatten();
        let mut list: Vec<_> = all.map(|e| e.file_name().into_string().unwrap()).collect();
        list.sort();
        list
    }
    #[test]
    fn lists_only_saves_and_notices_changes() {
        let root = temporary();
        fs::create_dir_all(root.join("123/deeper")).unwrap();
        fs::create_dir_all(root.join("blueprints")).unwrap();
        for file in [
            "123/a.sav",
            "123/deeper/b.sav",
            "blueprints/c.sav",
            "123/.d.sav",
            "123/e.txt",
        ] {
            fs::write(root.join(file), [7; 64]).unwrap();
        }
        fs::write(root.join("short.sav"), [7; 8]).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("123/a.sav"), root.join("link.sav")).unwrap();
        let list = snapshots(&root);
        assert_eq!(list.iter().map(|e| &*e.name).collect::<Vec<_>>(), ["a.sav"]);
        assert_eq!(read_entry(&list[0]).unwrap(), [7; 64]);
        fs::write(&list[0].path, [8; 65]).unwrap();
        assert!(read_entry(&list[0]).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn never_replaces_a_file() {
        let root = temporary();
        publish(&root, "a.sav", b"first").unwrap();
        assert!(publish(&root, "a.sav", b"second").is_err());
        assert_eq!(fs::read(root.join("a.sav")).unwrap(), b"first");
        assert_eq!(names(&root), ["a.sav"]);
        let send = || send_to(&root, "World", "Rods", b"main", b"config").unwrap();
        assert_eq!([send(), send()], ["Rods", "Rods 2"]);
        assert_eq!(
            names(&root.join("blueprints/World")),
            ["Rods 2.sbp", "Rods 2.sbpcfg", "Rods.sbp", "Rods.sbpcfg"]
        );
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn edited_copies_keep_to_their_own_name() {
        let root = temporary();
        fs::write(root.join("World_autosave_1.sav"), [7; 64]).unwrap();
        let e = snapshots(&root).remove(0);
        let id = Uuid::new_v4().to_string();
        HANDLES.lock().unwrap().insert(id.clone(), e);
        let write = |name: &str| write_edited(&id, name, &[9; 64]);
        for name in [
            "World_autosave_1.sav",
            "Other_inventory_20270101-101010.sav",
            "../World_inventory_20270101-101010.sav",
            "World_inventory_2027-1.sav",
        ] {
            assert!(write(name).is_err(), "{name}");
        }
        assert!(write("World_inventory_20270101-101010.sav").is_ok());
        assert!(write("World_inventory_20270101-101010.sav").is_err());
        assert_eq!(names(&root).len(), 2);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn checks_names() {
        assert!(safe("My world") && safe("Ünï"));
        for name in ["", "..", "a/b", "a\\b", "a.", "a ", "a:b", "a\nb"] {
            assert!(!safe(name), "{name:?}");
        }
    }
}
