//! Hands the page its pictures, models and map tiles straight from the disk.
//! They live in the user's cache and never leave this computer.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex};
use tauri::http::{Request, Response, StatusCode, header};

fn cache(variable: &str, name: &str) -> PathBuf {
    if let Some(path) = std::env::var_os(variable).filter(|v| !v.is_empty()) {
        return path.into();
    }
    let base = std::env::var_os("XDG_CACHE_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    let home = || std::env::home_dir().unwrap_or_default().join(".cache");
    base.unwrap_or_else(home).join("beltline").join(name)
}
pub static ART: LazyLock<PathBuf> = LazyLock::new(|| cache("BELTLINE_ART", "v1"));
pub static MAP: LazyLock<PathBuf> = LazyLock::new(|| cache("BELTLINE_MAP", "atlas"));

// A small reader for the PMTiles v3 layout: one file holding a whole tile pyramid.
struct Entry {
    id: u64,
    offset: u64,
    length: u64,
    run: u64,
}
// Tiles are numbered along a Hilbert curve, after all tiles of lower zoom levels.
fn tile_id(z: u32, mut x: u64, mut y: u64) -> u64 {
    let mut id = ((1u64 << (2 * z)) - 1) / 3;
    for k in (0..z).rev() {
        let s = 1u64 << k;
        let (rx, ry) = ((x & s != 0) as u64, (y & s != 0) as u64);
        id += s * s * ((3 * rx) ^ ry);
        if ry == 0 {
            if rx == 1 {
                x = s - 1 - (x & (s - 1));
                y = s - 1 - (y & (s - 1));
            }
            (x, y) = (y, x);
        }
    }
    id
}
fn odd() -> io::Error {
    io::Error::other("The map file does not follow the expected layout.")
}
fn directory(bytes: &[u8]) -> io::Result<Vec<Entry>> {
    let mut at = 0;
    let mut next = || {
        let mut value = 0u64;
        for shift in (0..64).step_by(7) {
            let byte = *bytes.get(at).ok_or_else(odd)?;
            at += 1;
            value |= ((byte & 127) as u64) << shift;
            if byte < 128 {
                return Ok(value);
            }
        }
        Err(odd())
    };
    let count = next()?;
    if count > 1_000_000 {
        return Err(odd());
    }
    let mut list = Vec::with_capacity(count as usize);
    let mut id = 0u64;
    for _ in 0..count {
        id = id.checked_add(next()?).ok_or_else(odd)?;
        list.push(Entry {
            id,
            offset: 0,
            length: 0,
            run: 0,
        });
    }
    for e in &mut list {
        e.run = next()?;
    }
    for e in &mut list {
        e.length = next()?;
    }
    for i in 0..list.len() {
        list[i].offset = match next()? {
            0 if i > 0 => list[i - 1].offset.saturating_add(list[i - 1].length),
            n => n.checked_sub(1).ok_or_else(odd)?,
        };
    }
    Ok(list)
}
fn find(list: &[Entry], id: u64) -> Option<&Entry> {
    let e = &list[list.partition_point(|e| e.id <= id).checked_sub(1)?];
    // A run of zero points to a leaf directory instead of a tile.
    (e.run == 0 || id - e.id < e.run).then_some(e)
}
pub struct Tiles {
    pub closest: u8,
    about: (u64, u64),
    file: Mutex<File>,
    packed: bool,
    root: Vec<Entry>,
    leaves_at: u64,
    tiles_at: u64,
    leaves: Mutex<HashMap<u64, Arc<Vec<Entry>>>>,
}
fn slice(file: &Mutex<File>, offset: u64, length: u64) -> io::Result<Vec<u8>> {
    if length == 0 || length >= 64_000_000 {
        return Err(odd());
    }
    let mut bytes = vec![0; length as usize];
    let mut file = file.lock().map_err(|_| odd())?;
    file.seek(SeekFrom::Start(offset))?;
    file.read_exact(&mut bytes)?;
    Ok(bytes)
}
fn unzip(bytes: Vec<u8>) -> io::Result<Vec<u8>> {
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(&bytes[..])
        .take(256 << 20)
        .read_to_end(&mut out)?;
    Ok(out)
}
impl Tiles {
    pub fn open(path: PathBuf) -> io::Result<Self> {
        let file = Mutex::new(File::open(path)?);
        let head = slice(&file, 0, 127)?;
        if &head[..7] != b"PMTiles" || head[7] != 3 || head[97] > 2 {
            return Err(odd());
        }
        let n = |at: usize| u64::from_le_bytes(head[at..at + 8].try_into().unwrap());
        let packed = head[97] == 2;
        let root = slice(&file, n(8), n(16))?;
        Ok(Self {
            closest: head[101],
            about: (n(24), n(32)),
            packed,
            root: directory(&if packed { unzip(root)? } else { root })?,
            leaves_at: n(40),
            tiles_at: n(56),
            file,
            leaves: Mutex::default(),
        })
    }
    /// What the file says about itself.
    pub fn meta(&self) -> io::Result<serde_json::Value> {
        let bytes = slice(&self.file, self.about.0, self.about.1)?;
        let bytes = if self.packed { unzip(bytes)? } else { bytes };
        serde_json::from_slice(&bytes).map_err(|_| odd())
    }
    fn leaf(&self, offset: u64, length: u64) -> io::Result<Arc<Vec<Entry>>> {
        if let Some(known) = self.leaves.lock().map_err(|_| odd())?.get(&offset) {
            return Ok(known.clone());
        }
        let bytes = slice(&self.file, self.leaves_at.saturating_add(offset), length)?;
        let list = Arc::new(directory(&if self.packed { unzip(bytes)? } else { bytes })?);
        self.leaves
            .lock()
            .map_err(|_| odd())?
            .insert(offset, list.clone());
        Ok(list)
    }
    pub fn read(&self, z: u32, x: u64, y: u64) -> io::Result<Option<Vec<u8>>> {
        let id = tile_id(z, x, y);
        let mut list: Option<Arc<Vec<Entry>>> = None;
        for _ in 0..4 {
            let Some(e) = find(list.as_deref().map_or(&self.root, |l| l), id) else {
                return Ok(None);
            };
            if e.run > 0 {
                let at = self.tiles_at.saturating_add(e.offset);
                return slice(&self.file, at, e.length).map(Some);
            }
            list = Some(self.leaf(e.offset, e.length)?);
        }
        Ok(None)
    }
}
static SHEETS: LazyLock<Mutex<HashMap<u32, Arc<Tiles>>>> = LazyLock::new(Mutex::default);
fn sheet(z: u32) -> Option<Arc<Tiles>> {
    let name = match z {
        8 => "map_8cm.pmtiles",
        // An optional second file adds one closer level.
        9 => "map_4cm.pmtiles",
        _ => return None,
    };
    let mut sheets = SHEETS.lock().ok()?;
    if let Some(open) = sheets.get(&z) {
        return Some(open.clone());
    }
    // Try again later if the file is not there yet.
    let open = Arc::new(Tiles::open(MAP.join(name)).ok()?);
    sheets.insert(z, open.clone());
    Some(open)
}

fn plain(path: &std::path::Path) -> Option<Vec<u8>> {
    fs::symlink_metadata(path).ok().filter(|m| m.is_file())?;
    fs::read(path).ok()
}
fn map(name: &str) -> Option<(&'static str, Vec<u8>)> {
    if name == "manifest.json" {
        let body = fs::read(MAP.join(name)).unwrap_or_else(|_| b"null".to_vec());
        return Some(("application/json", body));
    }
    let mut parts = name.split('/').map(|n| {
        let short = !n.is_empty() && n.len() <= 3 && n.bytes().all(|b| b.is_ascii_digit());
        short.then(|| n.parse::<u32>().ok())?
    });
    let (z, x, y) = (parts.next()??, parts.next()??, parts.next()??);
    if parts.next().is_some() || z > 9 {
        return None;
    }
    if z < 8 {
        let file = MAP.join("levels").join(format!("{z}-{x}-{y}.webp"));
        let body = plain(&file)?;
        // Some systems can only write JPEG.
        let kind = if body.starts_with(&[0xff, 0xd8]) {
            "image/jpeg"
        } else {
            "image/webp"
        };
        return Some((kind, body));
    }
    let tile = sheet(z)?.read(z, x.into(), y.into()).ok()??;
    Some(("image/bmp", crate::picture::open(&tile).ok()?.bitmap()))
}
fn art(name: &str) -> Option<(&'static str, Vec<u8>)> {
    if name == "manifest.json" {
        let body = plain(&ART.join(name)).unwrap_or_else(|| b"null".to_vec());
        return Some(("application/json", body));
    }
    let (stem, kind) = name.rsplit_once('.')?;
    let simple = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'-';
    if stem.is_empty() || stem.len() > 200 || !stem.bytes().all(simple) {
        return None;
    }
    match kind {
        "png" => Some(("image/png", plain(&ART.join(name))?)),
        "bin" => Some((
            "application/octet-stream",
            unzip(plain(&ART.join(name))?).ok()?,
        )),
        _ => None,
    }
}
pub fn respond(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let path = request.uri().path().trim_start_matches('/');
    let found = match path.split_once('/') {
        Some(("art", name)) => art(name),
        Some(("map", name)) => map(name),
        _ => None,
    };
    let fresh = path.ends_with(".json");
    let (status, kind, body) = match found {
        Some((kind, body)) => (StatusCode::OK, kind, body),
        None => (StatusCode::NOT_FOUND, "text/plain", Vec::new()),
    };
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, kind)
        .header(
            header::CACHE_CONTROL,
            if fresh { "no-store" } else { "max-age=604800" },
        )
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        // Only the app's own page can reach this.
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .expect("a plain response")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numbers_tiles_along_the_curve() {
        assert_eq!(tile_id(0, 0, 0), 0);
        assert_eq!(
            [(0, 0), (0, 1), (1, 1), (1, 0)].map(|(x, y)| tile_id(1, x, y)),
            [1, 2, 3, 4]
        );
        assert_eq!(tile_id(2, 0, 0), 5);
    }
    #[test]
    fn refuses_names_outside_the_folders() {
        for name in [
            "../manifest.json",
            "a/b.png",
            "x.txt",
            ".png",
            "é.png",
            "a%2fb.png",
        ] {
            assert!(art(name).is_none(), "{name}");
        }
        for name in ["1/2", "1/2/3/4", "-1/0/0", "3/../1", "10/1/1", "1/2000/1"] {
            assert!(map(name).is_none(), "{name}");
        }
    }
}
