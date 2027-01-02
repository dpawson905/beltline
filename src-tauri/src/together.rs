//! Lets a friend see your world from their own Beltline. The two computers talk to
//! each other directly where they can, always encrypted. A friend needs a code that
//! works once, and you still decide whether to let them in.

use crate::world::{self, World};
use data_encoding::BASE32_NOPAD;
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use iroh::endpoint::{
    Connection, ConnectionError, Incoming, PortmapperConfig, QuicTransportConfig, RecvStream,
    SendStream, presets,
};
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayMode, SecretKey};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::{Semaphore, oneshot, watch};
use tokio::task::{AbortHandle, JoinSet};
use tokio::time::{sleep, timeout};

type Res<T> = Result<T, String>;
/// Both sides must speak the same version. A newer Beltline that does not gets a new number.
const ALPN: &[u8] = b"beltline/together/1";
const START: &str = "BL1-";
const CODE_LASTS: u64 = 60 * 60 * 1000;
const ANSWER_WITHIN: Duration = Duration::from_secs(10 * 60);
const SHORTLY: Duration = Duration::from_secs(15);
const LARGEST_HELLO: usize = 4096;
const LARGEST_SENT: usize = 96 << 20;
const LARGEST_WORLD: u64 = 400 << 20;
// Strangers that may be connected at once, before anyone has let them in.
const AT_THE_DOOR: usize = 8;

// Why a connection ended, as told to the other side.
const STOPPED: u32 = 1;
const REFUSED: u32 = 2;
const BAD_CODE: u32 = 3;
const REMOVED: u32 = 4;
const REPLACED: u32 = 5;

// What a message holds.
const NOTE: u8 = 1;
const WORLD: u8 = 2;

#[derive(Serialize, Deserialize, Clone)]
pub struct Known {
    id: String,
    name: String,
}
/// What is kept on this computer. The key is how a friend's Beltline recognizes it.
#[derive(Serialize, Deserialize, Default)]
struct Saved {
    key: String,
    name: String,
    #[serde(default)]
    friends: Vec<Known>,
    #[serde(default)]
    hosts: Vec<Known>,
}
#[derive(Serialize, Deserialize)]
struct Hello {
    name: String,
    code: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "lowercase")]
enum Note {
    Wait { name: String },
    Welcome { name: String },
}
#[derive(Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Way {
    Direct,
    Relay,
}
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
enum Stage {
    Calling,
    Waiting,
    Open,
    Lost,
    Ended,
}

struct Code {
    text: String,
    secret: [u8; 16],
    until: u64,
}
struct Asking {
    who: Known,
    answer: oneshot::Sender<bool>,
}
struct Hosting {
    world: String,
    /// Reachable from outside this network.
    ready: bool,
    code: Option<Code>,
    asking: Vec<Asking>,
    online: HashMap<String, (Connection, Option<Way>)>,
    sent: watch::Sender<Arc<Vec<u8>>>,
}
struct Visiting {
    host: Known,
    stage: Stage,
    problem: Option<String>,
    way: Option<Way>,
    world: Option<Arc<Vec<u8>>>,
    stamp: u32,
}
enum Role {
    Host(Hosting),
    Guest(Visiting),
}
struct Run {
    number: u64,
    endpoint: Endpoint,
    role: Role,
    task: Option<AbortHandle>,
}
#[derive(Default)]
struct State {
    saved: Saved,
    run: Option<Run>,
    count: u64,
}

#[derive(Serialize)]
struct Friend {
    id: String,
    name: String,
    online: bool,
    way: Option<Way>,
}
#[derive(Serialize)]
struct HostStatus {
    world: String,
    ready: bool,
    code: Option<String>,
    until: Option<u64>,
    asking: Vec<Known>,
}
#[derive(Serialize)]
struct GuestStatus {
    host: Known,
    stage: Stage,
    problem: Option<String>,
    way: Option<Way>,
    stamp: u32,
}
#[derive(Serialize)]
pub struct Status {
    name: String,
    friends: Vec<Friend>,
    hosts: Vec<Known>,
    hosting: Option<HostStatus>,
    visiting: Option<GuestStatus>,
}

type Tell = Box<dyn Fn(Status) + Send>;
pub struct Hub {
    file: PathBuf,
    state: Mutex<State>,
    tell: Mutex<Option<Tell>>,
    /// One start or stop at a time.
    turn: tokio::sync::Mutex<()>,
    /// Only in tests: stay on this computer, and where the other one is.
    near: Option<Mutex<Option<EndpointAddr>>>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}
fn tidy(name: &str) -> String {
    let plain: String = name.chars().filter(|c| !c.is_control()).collect();
    plain.trim().chars().take(24).collect()
}
fn named(name: &str) -> Res<String> {
    let name = tidy(name);
    if name.is_empty() {
        return Err("Enter your name first.".into());
    }
    Ok(name)
}
fn random() -> [u8; 16] {
    let long = SecretKey::generate().to_bytes();
    std::array::from_fn(|i| long[i])
}
fn write_code(id: &EndpointId, secret: &[u8; 16]) -> String {
    START.to_owned() + &BASE32_NOPAD.encode(&[&id.as_bytes()[..], secret].concat())
}
fn read_code(text: &str) -> Option<(EndpointId, [u8; 16])> {
    let text: String = text.split_whitespace().collect::<String>().to_uppercase();
    let bytes = BASE32_NOPAD
        .decode(text.strip_prefix(START)?.as_bytes())
        .ok()?;
    let (id, secret) = bytes.split_at_checked(32)?;
    Some((
        EndpointId::from_bytes(id.try_into().ok()?).ok()?,
        secret.try_into().ok()?,
    ))
}
// Takes equally long wherever the first difference is.
fn same(a: &[u8; 16], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |n, (a, b)| n | (a ^ b)) == 0
}

/// The world as a friend gets it: packed, and without what is only yours.
pub struct Packed {
    pub world: String,
    bytes: Vec<u8>,
}
pub fn pack(name: &str, file: &[u8]) -> Res<Packed> {
    #[derive(Serialize)]
    struct Sent<'a> {
        world: &'a World,
    }
    let mut world = world::read(name, file)
        .map_err(|_| "This save could not be read. The game may still be writing it.")?;
    world.keep_private();
    let text = serde_json::to_vec(&Sent { world: &world }).map_err(|e| e.to_string())?;
    let mut out = GzEncoder::new(Vec::new(), Compression::fast());
    let all = [
        &(text.len() as u32).to_le_bytes()[..],
        &text,
        world.fog.as_deref().unwrap_or(&[]),
    ];
    for part in all {
        out.write_all(part).map_err(|e| e.to_string())?;
    }
    let bytes = out.finish().map_err(|e| e.to_string())?;
    if bytes.len() > LARGEST_SENT {
        return Err("This world is too large to share.".into());
    }
    Ok(Packed {
        world: world.name,
        bytes,
    })
}
fn unpack(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut from = GzDecoder::new(bytes).take(LARGEST_WORLD + 1);
    from.read_to_end(&mut out).ok()?;
    let size = u32::from_le_bytes(out.get(..4)?.try_into().ok()?) as usize;
    let fits = out.len() as u64 <= LARGEST_WORLD && size <= out.len() - 4;
    fits.then_some(out)
}

async fn put(to: &mut SendStream, kind: u8, body: &[u8]) -> Option<()> {
    let mut head = [kind, 0, 0, 0, 0];
    head[1..].copy_from_slice(&(body.len() as u32).to_le_bytes());
    to.write_all(&head).await.ok()?;
    to.write_all(body).await.ok()
}
async fn note<T: Serialize>(to: &mut SendStream, what: &T) -> Option<()> {
    put(to, NOTE, &serde_json::to_vec(what).ok()?).await
}
async fn take(from: &mut RecvStream, most: usize) -> Option<(u8, Vec<u8>)> {
    let mut head = [0; 5];
    from.read_exact(&mut head).await.ok()?;
    let size = u32::from_le_bytes([head[1], head[2], head[3], head[4]]) as usize;
    if size > most {
        return None;
    }
    let mut body = vec![0; size];
    from.read_exact(&mut body).await.ok()?;
    Some((head[0], body))
}
fn way(c: &Connection) -> Option<Way> {
    let paths = c.paths();
    let path = paths.iter().find(|p| p.is_selected())?;
    Some(if path.is_relay() {
        Way::Relay
    } else {
        Way::Direct
    })
}
fn why(c: &Connection) -> Option<u32> {
    match c.close_reason()? {
        ConnectionError::ApplicationClosed(end) => u32::try_from(end.error_code.into_inner()).ok(),
        _ => None,
    }
}

impl Hub {
    fn new(file: PathBuf, near: bool) -> Arc<Self> {
        let saved = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Arc::new(Self {
            file,
            state: Mutex::new(State {
                saved,
                ..State::default()
            }),
            tell: Mutex::default(),
            turn: tokio::sync::Mutex::default(),
            near: near.then(Mutex::default),
        })
    }
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn status(&self) -> Status {
        let state = self.state();
        let role = state.run.as_ref().map(|r| &r.role);
        let host = match role {
            Some(Role::Host(h)) => Some(h),
            _ => None,
        };
        let code = host
            .and_then(|h| h.code.as_ref())
            .filter(|c| c.until > now());
        Status {
            name: state.saved.name.clone(),
            friends: (state.saved.friends.iter())
                .map(|f| {
                    let here = host.and_then(|h| h.online.get(&f.id));
                    Friend {
                        id: f.id.clone(),
                        name: f.name.clone(),
                        online: here.is_some(),
                        way: here.and_then(|h| h.1),
                    }
                })
                .collect(),
            hosts: state.saved.hosts.clone(),
            hosting: host.map(|h| HostStatus {
                world: h.world.clone(),
                ready: h.ready,
                code: code.map(|c| c.text.clone()),
                until: code.map(|c| c.until),
                asking: h.asking.iter().map(|a| a.who.clone()).collect(),
            }),
            visiting: match role {
                Some(Role::Guest(v)) => Some(GuestStatus {
                    host: v.host.clone(),
                    stage: v.stage,
                    problem: v.problem.clone(),
                    way: v.way,
                    stamp: v.stamp,
                }),
                _ => None,
            },
        }
    }
    fn changed(&self) {
        let status = self.status();
        if let Some(tell) = &*self.tell.lock().unwrap_or_else(|e| e.into_inner()) {
            tell(status);
        }
    }
    pub fn watch(&self, tell: Tell) {
        *self.tell.lock().unwrap_or_else(|e| e.into_inner()) = Some(tell);
        self.changed();
    }
    fn keep(&self, saved: &Saved) -> Res<()> {
        let failed = |_| "Beltline could not keep this on your computer.".to_owned();
        let body = serde_json::to_vec_pretty(saved).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(self.file.parent().unwrap_or(Path::new("."))).map_err(failed)?;
        // Written next to it first, so a crash never leaves half a file.
        let fresh = self.file.with_extension("new");
        let _ = std::fs::remove_file(&fresh);
        let mut how = std::fs::OpenOptions::new();
        how.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
        let mut file = how.open(&fresh).map_err(failed)?;
        file.write_all(&body).map_err(failed)?;
        drop(file);
        std::fs::rename(&fresh, &self.file).map_err(failed)
    }
    /// Changes what belongs to one run, unless that run is over.
    fn host<T>(&self, number: u64, act: impl FnOnce(&mut Hosting, &mut Saved) -> T) -> Option<T> {
        let mut state = self.state();
        let State { run, saved, .. } = &mut *state;
        match run.as_mut().filter(|r| r.number == number) {
            Some(Run {
                role: Role::Host(h),
                ..
            }) => Some(act(h, saved)),
            _ => None,
        }
    }
    fn hosting<T>(&self, act: impl FnOnce(&mut Hosting, &mut Saved) -> T) -> Res<T> {
        let number = self.state().run.as_ref().map_or(0, |r| r.number);
        self.host(number, act)
            .ok_or_else(|| "You are not sharing a world now.".into())
    }
    fn guest<T>(&self, number: u64, act: impl FnOnce(&mut Visiting, &mut Saved) -> T) -> Option<T> {
        let mut state = self.state();
        let State { run, saved, .. } = &mut *state;
        match run.as_mut().filter(|r| r.number == number) {
            Some(Run {
                role: Role::Guest(v),
                ..
            }) => Some(act(v, saved)),
            _ => None,
        }
    }
    fn key(&self, name: String) -> Res<SecretKey> {
        let mut state = self.state();
        let old = BASE32_NOPAD.decode(state.saved.key.as_bytes()).ok();
        let key = match old.and_then(|b| <[u8; 32]>::try_from(b).ok()) {
            Some(bytes) => SecretKey::from_bytes(&bytes),
            None => SecretKey::generate(),
        };
        state.saved.key = BASE32_NOPAD.encode(&key.to_bytes());
        state.saved.name = name;
        self.keep(&state.saved)?;
        Ok(key)
    }
    async fn bind(&self, key: SecretKey) -> Res<Endpoint> {
        let quiet = QuicTransportConfig::builder()
            .max_concurrent_bidi_streams(1u32.into())
            .max_concurrent_uni_streams(0u32.into())
            .build();
        let builder = if self.near.is_some() {
            Endpoint::builder(presets::Minimal)
                .relay_mode(RelayMode::Disabled)
                .portmapper_config(PortmapperConfig::Disabled)
        } else {
            Endpoint::builder(presets::N0)
        };
        builder
            .secret_key(key)
            .alpns(vec![ALPN.to_vec()])
            .transport_config(quiet)
            .bind()
            .await
            .map_err(|_| "Beltline could not open a connection on this computer.".into())
    }
    fn begin(&self, endpoint: Endpoint, role: Role) -> u64 {
        let mut state = self.state();
        state.count += 1;
        let number = state.count;
        state.run = Some(Run {
            number,
            endpoint,
            role,
            task: None,
        });
        number
    }
    fn attach(&self, number: u64, task: AbortHandle) {
        if let Some(run) = self.state().run.as_mut().filter(|r| r.number == number) {
            run.task = Some(task);
        }
    }
    pub async fn stop(&self) {
        let _turn = self.turn.lock().await;
        self.end().await;
    }
    async fn end(&self) {
        let Some(run) = self.state().run.take() else {
            return;
        };
        if let Role::Host(h) = &run.role {
            for (c, _) in h.online.values() {
                c.close(STOPPED.into(), b"");
            }
        }
        if let Some(task) = run.task {
            task.abort();
        }
        self.changed();
        // Also gives the port in the router back.
        let _ = timeout(Duration::from_secs(3), run.endpoint.close()).await;
    }

    // ---- The one who shares ----

    pub async fn share(self: &Arc<Self>, name: &str, packed: Packed) -> Res<()> {
        let name = named(name)?;
        let _turn = self.turn.lock().await;
        self.end().await;
        let endpoint = self.bind(self.key(name)?).await?;
        let (sent, _) = watch::channel(Arc::new(packed.bytes));
        let hosting = Hosting {
            world: packed.world,
            ready: false,
            code: None,
            asking: Vec::new(),
            online: HashMap::new(),
            sent,
        };
        let number = self.begin(endpoint.clone(), Role::Host(hosting));
        let hub = self.clone();
        let task = tokio::spawn(async move { hub.open_door(number, endpoint).await });
        self.attach(number, task.abort_handle());
        self.changed();
        Ok(())
    }
    /// A newer save of the same world. Never shares another world by accident.
    pub fn renew(&self, packed: Packed) -> Res<bool> {
        self.hosting(|h, _| {
            let same = h.world == packed.world;
            if same {
                h.sent.send_replace(Arc::new(packed.bytes));
            }
            same
        })
    }
    pub fn new_code(&self) -> Res<()> {
        let id = {
            let state = self.state();
            state.run.as_ref().map(|r| r.endpoint.id())
        };
        let id = id.ok_or("You are not sharing a world now.")?;
        self.hosting(|h, _| {
            let secret = random();
            h.code = Some(Code {
                text: write_code(&id, &secret),
                secret,
                until: now() + CODE_LASTS,
            });
        })?;
        self.changed();
        Ok(())
    }
    pub fn answer(&self, id: &str, yes: bool) -> Res<()> {
        let found = self.hosting(|h, _| {
            let i = h.asking.iter().position(|a| a.who.id == id)?;
            Some(h.asking.remove(i))
        })?;
        let asked = found.ok_or("They are no longer waiting.")?;
        let gone = asked.answer.send(yes).is_err();
        self.changed();
        if gone && yes {
            return Err("They are no longer waiting.".into());
        }
        Ok(())
    }
    pub fn remove_friend(&self, id: &str) -> Res<()> {
        let result = {
            let mut state = self.state();
            state.saved.friends.retain(|f| f.id != id);
            if let Some(Run {
                role: Role::Host(h),
                ..
            }) = &mut state.run
                && let Some((c, _)) = h.online.remove(id)
            {
                c.close(REMOVED.into(), b"");
            }
            self.keep(&state.saved)
        };
        self.changed();
        result
    }
    async fn open_door(self: Arc<Self>, number: u64, endpoint: Endpoint) {
        let mut guests = JoinSet::new();
        let door = Arc::new(Semaphore::new(AT_THE_DOOR));
        let reachable = async {
            if self.near.is_none() {
                endpoint.online().await;
            }
        };
        tokio::pin!(reachable);
        let mut ready = false;
        loop {
            tokio::select! {
                _ = &mut reachable, if !ready => {
                    ready = true;
                    self.host(number, |h, _| h.ready = true);
                    self.changed();
                }
                Some(_) = guests.join_next() => {}
                next = endpoint.accept() => {
                    let Some(incoming) = next else { return };
                    let Ok(place) = door.clone().try_acquire_owned() else {
                        incoming.refuse();
                        continue;
                    };
                    let hub = self.clone();
                    guests.spawn(async move { hub.receive(number, incoming, place).await });
                }
            }
        }
    }
    async fn receive(
        &self,
        number: u64,
        incoming: Incoming,
        place: tokio::sync::OwnedSemaphorePermit,
    ) -> Option<()> {
        let c = timeout(SHORTLY, async { incoming.accept().ok()?.await.ok() })
            .await
            .ok()??;
        let id = c.remote_id().to_string();
        let (mut to, hello) = timeout(SHORTLY, async {
            let (to, mut from) = c.accept_bi().await.ok()?;
            let (kind, body) = take(&mut from, LARGEST_HELLO).await?;
            let hello: Hello = serde_json::from_slice(&body).ok()?;
            (kind == NOTE).then_some((to, hello))
        })
        .await
        .ok()??;
        let mine = self.state().saved.name.clone();
        let known = self.host(number, |_, saved| saved.friends.iter().any(|f| f.id == id))?;
        if !known {
            let who = Known {
                id: id.clone(),
                name: Some(tidy(&hello.name))
                    .filter(|n| !n.is_empty())
                    .unwrap_or("Someone".into()),
            };
            let Some(code) = hello.code else {
                c.close(REFUSED.into(), b"");
                return None;
            };
            let given = BASE32_NOPAD.decode(code.as_bytes()).unwrap_or_default();
            let (answer, answered) = oneshot::channel();
            let waiting = self.host(number, |h, _| {
                let good =
                    (h.code.as_ref()).is_some_and(|c| c.until > now() && same(&c.secret, &given));
                if good {
                    // Used up, also when the answer is no.
                    h.code = None;
                    let who = who.clone();
                    h.asking.push(Asking { who, answer });
                }
                good
            })?;
            if !waiting {
                c.close(BAD_CODE.into(), b"");
                return None;
            }
            self.changed();
            note(&mut to, &Note::Wait { name: mine.clone() }).await;
            let yes = tokio::select! {
                said = answered => said.unwrap_or(false),
                _ = c.closed() => false,
                _ = sleep(ANSWER_WITHIN) => false,
            };
            let kept = self.host(number, |h, saved| {
                h.asking.retain(|a| a.who.id != id);
                if yes {
                    saved.friends.retain(|f| f.id != id);
                    saved.friends.push(who);
                    // Still let in for now when this could not be written.
                    let _ = self.keep(saved);
                }
            });
            if kept.is_none() || !yes {
                let end = if kept.is_none() { STOPPED } else { REFUSED };
                c.close(end.into(), b"");
                self.changed();
                return None;
            }
        }
        drop(place);
        let mut world = self.host(number, |h, saved| {
            // Removed while this was going on.
            if !saved.friends.iter().any(|f| f.id == id) {
                c.close(REMOVED.into(), b"");
                return None;
            }
            if let Some((old, _)) = h.online.insert(id.clone(), (c.clone(), way(&c))) {
                old.close(REPLACED.into(), b"");
            }
            let mut world = h.sent.subscribe();
            world.mark_changed();
            Some(world)
        })??;
        self.changed();
        let send = async {
            note(&mut to, &Note::Welcome { name: mine }).await?;
            while world.changed().await.is_ok() {
                let bytes = world.borrow_and_update().clone();
                put(&mut to, WORLD, &bytes).await?;
            }
            Some(())
        };
        let look = async {
            loop {
                sleep(Duration::from_secs(2)).await;
                let now = way(&c);
                let new = self.host(number, |h, _| match h.online.get_mut(&id) {
                    Some(on) if on.1 != now => {
                        on.1 = now;
                        true
                    }
                    _ => false,
                });
                if new == Some(true) {
                    self.changed();
                }
            }
        };
        tokio::select! {
            _ = send => {}
            () = look => {}
            _ = c.closed() => {}
        }
        c.close(STOPPED.into(), b"");
        self.host(number, |h, _| {
            // A newer connection of the same friend stays.
            if (h.online.get(&id)).is_some_and(|(on, _)| on.stable_id() == c.stable_id()) {
                h.online.remove(&id);
            }
        });
        self.changed();
        None
    }

    // ---- The friend ----

    pub async fn join(self: &Arc<Self>, name: &str, code: &str) -> Res<()> {
        let (host, secret) = read_code(code)
            .ok_or("This is not a complete code. Copy all of it, from BL1 to the end.")?;
        let known = Known {
            id: host.to_string(),
            name: String::new(),
        };
        self.visit(name, host, known, Some(BASE32_NOPAD.encode(&secret)))
            .await
    }
    /// Back to a world you were let into before.
    pub async fn rejoin(self: &Arc<Self>, id: &str) -> Res<()> {
        let (name, known) = {
            let saved = &self.state().saved;
            let known = saved.hosts.iter().find(|h| h.id == id).cloned();
            (saved.name.clone(), known.ok_or("Enter a new code.")?)
        };
        let host = known.id.parse().map_err(|_| "Enter a new code.")?;
        self.visit(&name, host, known, None).await
    }
    pub fn forget_host(&self, id: &str) -> Res<()> {
        let result = {
            let mut state = self.state();
            state.saved.hosts.retain(|h| h.id != id);
            self.keep(&state.saved)
        };
        self.changed();
        result
    }
    pub fn world(&self) -> Option<Arc<Vec<u8>>> {
        match &self.state().run.as_ref()?.role {
            Role::Guest(v) => v.world.clone(),
            _ => None,
        }
    }
    async fn visit(
        self: &Arc<Self>,
        name: &str,
        host: EndpointId,
        known: Known,
        code: Option<String>,
    ) -> Res<()> {
        let name = named(name)?;
        let _turn = self.turn.lock().await;
        let key = self.key(name.clone())?;
        if key.public() == host {
            return Err("This is your own code. Send it to your friend.".into());
        }
        self.end().await;
        let endpoint = self.bind(key).await?;
        let visiting = Visiting {
            host: known,
            stage: Stage::Calling,
            problem: None,
            way: None,
            world: None,
            stamp: 0,
        };
        let number = self.begin(endpoint.clone(), Role::Guest(visiting));
        let hub = self.clone();
        let task = tokio::spawn(async move {
            let problem = hub
                .follow(number, &endpoint, host, Hello { name, code })
                .await;
            hub.guest(number, |v, _| {
                v.stage = Stage::Ended;
                v.way = None;
                v.problem = Some(problem);
            });
            hub.changed();
            let _ = timeout(Duration::from_secs(3), endpoint.close()).await;
        });
        self.attach(number, task.abort_handle());
        self.changed();
        Ok(())
    }
    /// Stays with the host until one of the two ends it. Returns why.
    async fn follow(
        &self,
        number: u64,
        me: &Endpoint,
        host: EndpointId,
        mut hello: Hello,
    ) -> String {
        let mut pause = 3;
        loop {
            let at = match &self.near {
                Some(near) => near.lock().unwrap().clone().unwrap_or(host.into()),
                None => EndpointAddr::new(host),
            };
            let call = timeout(Duration::from_secs(40), me.connect(at, ALPN)).await;
            let mut end = None;
            if let Ok(Ok(c)) = call {
                if self.listen(number, &c, &mut hello).await {
                    pause = 3;
                }
                // What the host said last can still be on its way.
                let _ = timeout(Duration::from_secs(1), c.closed()).await;
                end = why(&c);
                c.close(STOPPED.into(), b"");
            }
            let name = self
                .guest(number, |v, _| v.host.name.clone())
                .unwrap_or_default();
            let who = if name.is_empty() {
                "Your friend"
            } else {
                &name
            };
            match end {
                Some(STOPPED) => return format!("{who} stopped sharing."),
                Some(REPLACED) => return "You joined from another window.".into(),
                Some(BAD_CODE) => {
                    return "This code was used or is too old. Ask for a new one.".into();
                }
                Some(REFUSED | REMOVED) => {
                    self.guest(number, |_, saved| {
                        saved.hosts.retain(|h| h.id != host.to_string());
                        let _ = self.keep(saved);
                    });
                    return if end == Some(REMOVED) {
                        format!("{who} ended your access. Ask for a new code to come back.")
                    } else {
                        format!("{who} did not let you in.")
                    };
                }
                _ if hello.code.is_some() => {
                    return format!(
                        "{who} could not be reached. Check that Beltline is open and sharing there, and that both have the same version."
                    );
                }
                _ => {}
            }
            self.guest(number, |v, _| {
                v.stage = Stage::Lost;
                v.way = None;
            });
            self.changed();
            sleep(Duration::from_secs(pause)).await;
            pause = (pause * 2).min(60);
        }
    }
    /// True once the host let us in.
    async fn listen(&self, number: u64, c: &Connection, hello: &mut Hello) -> bool {
        let mut inside = false;
        let Ok((mut to, mut from)) = c.open_bi().await else {
            return false;
        };
        if note(&mut to, hello).await.is_none() {
            return false;
        }
        let mut look = tokio::time::interval(Duration::from_secs(2));
        let (pass, mut came) = tokio::sync::mpsc::channel(1);
        let read = async {
            while let Some(message) = take(&mut from, LARGEST_SENT).await {
                if pass.send(message).await.is_err() {
                    break;
                }
            }
        };
        tokio::pin!(read);
        loop {
            let message = tokio::select! {
                biased;
                Some(m) = came.recv() => Some(m),
                _ = look.tick() => None,
                () = &mut read => return inside,
            };
            let Some((kind, body)) = message else {
                let now = way(c);
                if self.guest(number, |v, _| std::mem::replace(&mut v.way, now) != now)
                    == Some(true)
                {
                    self.changed();
                }
                continue;
            };
            match kind {
                NOTE => match serde_json::from_slice(&body) {
                    Ok(Note::Wait { name }) => {
                        self.guest(number, |v, _| {
                            v.host.name = tidy(&name);
                            v.stage = Stage::Waiting;
                        });
                    }
                    Ok(Note::Welcome { name }) => {
                        inside = true;
                        // From now on the host knows this computer.
                        hello.code = None;
                        self.guest(number, |v, saved| {
                            v.host.name = tidy(&name);
                            v.stage = Stage::Open;
                            saved.hosts.retain(|h| h.id != v.host.id);
                            saved.hosts.push(v.host.clone());
                            let _ = self.keep(saved);
                        });
                    }
                    Err(_) => return inside,
                },
                WORLD if inside => {
                    let world = tokio::task::spawn_blocking(move || unpack(&body)).await;
                    let Ok(Some(world)) = world else {
                        return inside;
                    };
                    self.guest(number, |v, _| {
                        v.world = Some(Arc::new(world));
                        v.stamp += 1;
                    });
                }
                _ => return inside,
            }
            self.changed();
        }
    }
}

static HUB: OnceLock<Arc<Hub>> = OnceLock::new();
pub fn prepare(folder: &Path) {
    HUB.get_or_init(|| Hub::new(folder.join("together.json"), false));
}
pub fn hub() -> Res<&'static Arc<Hub>> {
    HUB.get()
        .ok_or_else(|| "Beltline could not find its own folder on this computer.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn packed(world: &str, text: &str) -> Packed {
        let mut out = GzEncoder::new(Vec::new(), Compression::fast());
        out.write_all(&(text.len() as u32).to_le_bytes()).unwrap();
        out.write_all(text.as_bytes()).unwrap();
        Packed {
            world: world.into(),
            bytes: out.finish().unwrap(),
        }
    }
    fn two(name: &str) -> (Arc<Hub>, Arc<Hub>, PathBuf) {
        let dir = std::env::temp_dir().join(format!("beltline-{name}-{}", uuid::Uuid::new_v4()));
        let hub = |who: &str| Hub::new(dir.join(who).join("together.json"), true);
        (hub("host"), hub("guest"), dir)
    }
    fn meet(host: &Hub, guest: &Hub) {
        let addr = host.state().run.as_ref().unwrap().endpoint.addr();
        *guest.near.as_ref().unwrap().lock().unwrap() = Some(addr);
    }
    async fn until(what: &str, test: impl Fn() -> bool) {
        for _ in 0..400 {
            if test() {
                return;
            }
            sleep(Duration::from_millis(25)).await;
        }
        panic!("never happened: {what}");
    }
    fn code(h: &Hub) -> String {
        h.new_code().unwrap();
        h.status().hosting.unwrap().code.unwrap()
    }
    fn asking(h: &Hub) -> Option<Known> {
        h.status().hosting?.asking.into_iter().next()
    }
    fn stage(g: &Hub) -> Option<Stage> {
        g.status().visiting.map(|v| v.stage)
    }
    fn problem(g: &Hub) -> String {
        let v = g.status().visiting.unwrap();
        v.problem.unwrap_or_default()
    }
    fn seen(g: &Hub) -> String {
        g.world()
            .map_or(String::new(), |w| String::from_utf8_lossy(&w[4..]).into())
    }

    #[test]
    fn codes() {
        let id = SecretKey::generate().public();
        let secret = random();
        let text = write_code(&id, &secret);
        let messy = format!(" {}\n{} ", text[..30].to_lowercase(), &text[30..]);
        assert!(read_code(&messy) == Some((id, secret)));
        for bad in ["", "BL1-", "hello", &text[..text.len() - 3], &text[4..]] {
            assert!(read_code(bad).is_none());
        }
        assert!(
            same(&secret, &secret) && !same(&secret, &secret[..15]) && !same(&secret, &random())
        );
        assert_eq!(tidy(" A\u{7}nn\n "), "Ann");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_friend_gets_in_only_when_allowed() {
        let (host, guest, dir) = two("allowed");
        host.share("Ann", packed("Home", "one")).await.unwrap();
        let first = code(&host);
        meet(&host, &guest);

        // Asking shows nothing yet, and no means no.
        guest.join("Bob", &first).await.unwrap();
        until("asks", || asking(&host).is_some()).await;
        until("waits", || stage(&guest) == Some(Stage::Waiting)).await;
        assert_eq!(asking(&host).unwrap().name, "Bob");
        assert!(guest.world().is_none() && host.status().hosting.unwrap().code.is_none());
        host.answer(&asking(&host).unwrap().id, false).unwrap();
        until("refused", || stage(&guest) == Some(Stage::Ended)).await;
        assert!(problem(&guest).contains("did not let you in"));

        // A code works once.
        guest.join("Bob", &first).await.unwrap();
        until("used", || stage(&guest) == Some(Stage::Ended)).await;
        assert!(problem(&guest).contains("used or is too old"));
        assert!(guest.world().is_none() && asking(&host).is_none());

        // An old one does not work either.
        let old = code(&host);
        host.hosting(|h, _| h.code.as_mut().unwrap().until = now() - 1)
            .unwrap();
        guest.join("Bob", &old).await.unwrap();
        until("old", || stage(&guest) == Some(Stage::Ended)).await;
        assert!(asking(&host).is_none());

        guest.join("Bob", &code(&host)).await.unwrap();
        until("asks again", || asking(&host).is_some()).await;
        host.answer(&asking(&host).unwrap().id, true).unwrap();
        until("sees the world", || seen(&guest) == "one").await;
        assert!(host.status().friends[0].online);

        // Newer saves arrive by themselves, other worlds never do.
        assert!(!host.renew(packed("Secret", "no")).unwrap());
        assert!(host.renew(packed("Home", "two")).unwrap());
        until("sees the new one", || seen(&guest) == "two").await;

        // Back later, without a code.
        guest.stop().await;
        until("left", || !host.status().friends[0].online).await;
        let id = guest.status().hosts[0].id.clone();
        guest.rejoin(&id).await.unwrap();
        until("back", || seen(&guest) == "two").await;

        // Removed: out at once, and not back in.
        host.remove_friend(&host.status().friends[0].id).unwrap();
        until("out", || stage(&guest) == Some(Stage::Ended)).await;
        assert!(problem(&guest).contains("ended your access"));
        assert!(guest.status().hosts.is_empty());
        let known = Known {
            id: id.clone(),
            name: "Ann".into(),
        };
        guest.state().saved.hosts.push(known);
        guest.rejoin(&id).await.unwrap();
        until("stays out", || stage(&guest) == Some(Stage::Ended)).await;
        assert!(guest.world().is_none());
        host.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn both_remember_each_other() {
        let (host, guest, dir) = two("remember");
        host.share("Ann", packed("Home", "one")).await.unwrap();
        meet(&host, &guest);
        assert!(host.join("Ann", &code(&host)).await.is_err());
        guest.join("Bob", &code(&host)).await.unwrap();
        until("asks", || asking(&host).is_some()).await;
        host.answer(&asking(&host).unwrap().id, true).unwrap();
        until("in", || seen(&guest) == "one").await;
        host.stop().await;
        until("told", || stage(&guest) == Some(Stage::Ended)).await;
        assert!(problem(&guest).contains("Ann stopped sharing"));
        // What was seen stays until the friend leaves.
        assert_eq!(seen(&guest), "one");

        // Both start again from what is on disk.
        let host = Hub::new(host.file.clone(), true);
        let guest = Hub::new(guest.file.clone(), true);
        host.share("Ann", packed("Home", "three")).await.unwrap();
        meet(&host, &guest);
        guest.rejoin(&guest.status().hosts[0].id).await.unwrap();
        until("back", || seen(&guest) == "three").await;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&host.file).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        guest.stop().await;
        host.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// Needs the internet and a save: BELTLINE_SAVE=<file> cargo test --lib -- --ignored over_the
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn over_the_internet() {
        let file = std::env::var("BELTLINE_SAVE").unwrap();
        let (a, b, dir) = two("internet");
        let host = Hub::new(a.file.clone(), false);
        let guest = Hub::new(b.file.clone(), false);
        let start = std::time::Instant::now();
        let world = pack("My file.sav", &std::fs::read(&file).unwrap()).unwrap();
        println!(
            "packed {} bytes in {:?}",
            world.bytes.len(),
            start.elapsed()
        );
        host.share("Ann", world).await.unwrap();
        until("online", || host.status().hosting.unwrap().ready).await;
        println!("online after {:?}", start.elapsed());
        let text = code(&host);
        println!("a code has {} letters", text.len());
        guest.join("Bob", &text).await.unwrap();
        until("asks", || asking(&host).is_some()).await;
        println!("asks after {:?}", start.elapsed());
        host.answer(&asking(&host).unwrap().id, true).unwrap();
        until("sees it", || guest.world().is_some()).await;
        println!("map there after {:?}", start.elapsed());
        let sent = seen(&guest);
        assert!(!sent.contains("My file.sav"));
        let size = u32::from_le_bytes(guest.world().unwrap()[..4].try_into().unwrap()) as usize;
        let bytes = guest.world().unwrap();
        let world: serde_json::Value = serde_json::from_slice(&bytes[4..4 + size]).unwrap();
        let world = &world["world"];
        assert!(world.get("recipes").is_none());
        for p in world["places"].as_array().unwrap() {
            assert!(
                p["kind"] == "machine" || (p.get("input").is_none() && p.get("output").is_none())
            );
        }
        if let Ok(out) = std::env::var("BELTLINE_OUT") {
            std::fs::write(out, serde_json::to_vec(world).unwrap()).unwrap();
        }
        sleep(Duration::from_secs(5)).await;
        let v = guest.status().visiting.unwrap();
        println!("direct: {}", v.way == Some(Way::Direct));
        guest.stop().await;
        host.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }
}
