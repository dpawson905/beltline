//! Talks to the mod that builds in the running game: our own Beltline Link, or the
//! "Satisfactory MCP Server" it is based on.
//! The mod only listens on this computer and asks for the key it wrote next to itself.

use crate::setup;
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

type Res<T> = Result<T, String>;
// Everything the page may ask the game. Nothing here changes the game's
// rules. Only our own mod gives items, only unlocked ones, and moves the player.
const ALLOWED: [&str; 8] = [
    "get_player_state",
    "get_ground_z",
    "find_buildables",
    "lightweight_list",
    "build",
    "build_belt",
    "wire",
    "set_recipe",
];
const DISMANTLE: &str = "dismantle";
// Only our own mod does this well. The other one hides foundations from its list
// but leaves them in the world.
const REMOVE_FLOOR: &str = "lightweight_remove";
const CLOCK: &str = "set_clock";
const SHARDS: &str = "get_power_shards";
const PLAYERS: &str = "list_players";
const GIVE: &str = "give_player";
const ROAD: &str = "build_road";
const ROADS: &str = "list_roads";
const PLANTS: &str = "clear_plants";
const GO: &str = "go_to";
const OURS: &str = "BeltlineLink";
const THEIRS: &str = "SatisfactoryMCP";
const CLOSED: &str =
    "The game did not answer. Start Satisfactory with the mod on and open a world.";

struct Door {
    port: u16,
    key: String,
}
/// The mod's own settings win over the key it makes by itself.
fn door(folder: &Path, usual: u16) -> Res<Door> {
    if !folder.is_dir() {
        return Err("The Satisfactory MCP Server mod is not installed.".into());
    }
    let (mut port, mut key) = (usual, String::new());
    let settings = fs::read_to_string(folder.join("mcp.ini")).unwrap_or_default();
    for line in settings.lines().map(str::trim) {
        if line.starts_with(['#', ';', '[']) {
            continue;
        }
        let Some((name, value)) = line.split_once('=') else {
            continue;
        };
        match (name.trim().to_lowercase().as_str(), value.trim()) {
            ("token", v) if !v.is_empty() => key = v.into(),
            ("port", v) => port = v.parse().map_or(port, |p: u16| p.max(1024)),
            _ => {}
        }
    }
    if key.is_empty() {
        let own = fs::read_to_string(folder.join("mcp_token.txt"));
        key = own.unwrap_or_default().trim().into();
    }
    // It ends up in a request header.
    if key.is_empty()
        || !key
            .bytes()
            .all(|b| b.is_ascii_graphic() && b != b'"' && b != b'\\')
    {
        return Err(CLOSED.into());
    }
    Ok(Door { port, key })
}

/// What the mod said, or why it could not do it.
fn answer(body: &[u8]) -> Res<Value> {
    let reply: Value = serde_json::from_slice(body).map_err(|_| CLOSED)?;
    if let Some(e) = reply["error"]["message"].as_str() {
        return Err(format!("The mod refused this. {e}"));
    }
    let text = reply["result"]["content"][0]["text"]
        .as_str()
        .ok_or("The mod gave an unexpected answer.")?;
    serde_json::from_str(text).map_err(|_| "The mod gave an unexpected answer.".into())
}

async fn post(door: &Door, body: String) -> Res<Vec<u8>> {
    let url = format!("http://127.0.0.1:{}/mcp", door.port);
    #[cfg(target_os = "linux")]
    if crate::linux::in_wsl() {
        // The game runs in Windows, whose own address is out of reach from here.
        let config = format!(
            "url = \"{url}\"\nheader = \"Authorization: Bearer {}\"\nheader = \"Content-Type: application/json\"\n",
            door.key
        );
        return tauri::async_runtime::spawn_blocking(move || through_windows(&config, &body))
            .await
            .map_err(|e| e.to_string())?;
    }
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let sent = client
        .post(url)
        .bearer_auth(&door.key)
        .header("Content-Type", "application/json")
        .body(body)
        .send();
    let bytes = sent.await.map_err(|_| CLOSED)?.bytes();
    Ok(bytes.await.map_err(|_| CLOSED)?.to_vec())
}
/// The key travels through a pipe, so no list of running programs shows it.
#[cfg(target_os = "linux")]
fn through_windows(config: &str, body: &str) -> Res<Vec<u8>> {
    use std::io::Write;
    use std::process::Stdio;
    let quoted = body.replace('\\', "\\\\").replace('"', "\\\"");
    let mut curl = std::process::Command::new("/mnt/c/Windows/System32/curl.exe")
        .args(["-s", "--noproxy", "*", "--connect-timeout", "3"])
        .args(["--max-time", "30", "-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| CLOSED)?;
    let text = format!("{config}data-binary = \"{quoted}\"\n");
    let mut input = curl.stdin.take().ok_or(CLOSED)?;
    input.write_all(text.as_bytes()).map_err(|_| CLOSED)?;
    drop(input);
    let out = curl.wait_with_output().map_err(|_| CLOSED)?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(CLOSED.into())
    }
}

/// Dismantling takes the nearest piece, so it must be exact about which one.
fn exact(input: &Value) -> bool {
    input["radius_m"].as_f64().is_some_and(|r| r <= 1.)
}
fn allowed(tool: &str, input: &Value, ours: bool) -> bool {
    match tool {
        DISMANTLE => exact(input),
        REMOVE_FLOOR | CLOCK => ours && exact(input),
        SHARDS | PLAYERS | GIVE | ROAD | ROADS | PLANTS | GO => ours,
        _ => ALLOWED.contains(&tool),
    }
}
fn mods() -> Res<PathBuf> {
    let game = setup::find_game().ok_or("Satisfactory was not found on this computer.")?;
    Ok(game.join("FactoryGame/Mods"))
}
/// Whether our own mod is installed, which can do more.
pub fn own_mod() -> bool {
    mods().is_ok_and(|m| m.join(OURS).is_dir())
}
pub async fn ask(tool: &str, input: Value) -> Res<Value> {
    let mods = mods()?;
    let ours = mods.join(OURS).is_dir();
    if !allowed(tool, &input, ours) {
        return Err("Unexpected request.".into());
    }
    let door = if ours {
        door(&mods.join(OURS), 8899)?
    } else {
        door(&mods.join(THEIRS), 8898)?
    };
    let body = json!({
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": { "name": tool, "arguments": input },
    });
    answer(&post(&door, body.to_string()).await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_key_and_port() {
        let folder = std::env::temp_dir().join(format!("beltline-{}", uuid::Uuid::new_v4()));
        assert!(door(&folder, 8898).is_err());
        fs::create_dir(&folder).unwrap();
        assert!(door(&folder, 8898).is_err());
        fs::write(folder.join("mcp_token.txt"), "made-by-the-mod\r\n").unwrap();
        let own = door(&folder, 8898).unwrap();
        assert_eq!((own.port, own.key.as_str()), (8898, "made-by-the-mod"));
        fs::write(
            folder.join("mcp.ini"),
            "; note\n[a]\nToken = mine\nport=9000\n",
        )
        .unwrap();
        let set = door(&folder, 8898).unwrap();
        assert_eq!((set.port, set.key.as_str()), (9000, "mine"));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn reads_answers() {
        let said =
            br#"{"result":{"content":[{"type":"text","text":"{\"removed\":1}"}],"isError":false}}"#;
        assert_eq!(answer(said).unwrap()["removed"], 1);
        assert!(answer(br#"{"error":{"code":1,"message":"no"}}"#).is_err());
        assert!(answer(b"").is_err());
    }

    #[test]
    fn only_removes_what_it_points_at() {
        assert!(exact(&json!({ "radius_m": 0.5 })));
        assert!(!exact(&json!({ "radius_m": 50 })));
        assert!(!exact(&json!({})));
        let near = json!({ "radius_m": 0.5 });
        assert!(allowed(REMOVE_FLOOR, &near, true));
        assert!(!allowed(REMOVE_FLOOR, &near, false));
        assert!(!allowed(REMOVE_FLOOR, &json!({}), true));
        assert!(!allowed("give_item", &near, true));
        assert!(allowed(GIVE, &json!({}), true));
        assert!(!allowed(GIVE, &json!({}), false));
        assert!(allowed(ROAD, &json!({}), true));
        assert!(!allowed(ROAD, &json!({}), false));
        assert!(allowed(GO, &json!({}), true));
        assert!(!allowed(GO, &json!({}), false));
        assert!(!allowed("teleport_player", &json!({}), true));
    }
}
