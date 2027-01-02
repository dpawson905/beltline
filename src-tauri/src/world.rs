//! Turns the objects of a save into the world Beltline shows: machines, belts,
//! pipes, power lines and what is in them.

use crate::catalog::{Amounts, catalog, envelope, item, item_id, machine, recipe};
use crate::reader::{Blueprint, Object, Props, Res, Save, Text, Transform};
use indexmap::{IndexMap, IndexSet};
use regex::Regex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;
use std::sync::LazyLock;

pub type Xyz = [f64; 3];
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Machine,
    Logistics,
    Storage,
    Station,
    Power,
    Vehicle,
}
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub id: String,
    #[serde(rename = "type")]
    pub class: String,
    pub kind: Option<Kind>,
    pub at: Xyz,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actor: Option<Xyz>,
    pub yaw: f64,
    pub size: Xyz,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recipe: Option<String>,
    pub clock: f64,
    pub boost: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paused: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub running: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub efficiency: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input: Option<Amounts>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<Amounts>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub power_cables: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slots: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spare: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tripped: Option<bool>,
}
#[derive(Serialize)]
pub struct Lift {
    input: f64,
    output: f64,
    reversed: bool,
}
#[derive(Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Line {
    Belt,
    Pipe,
    Rail,
}
#[derive(Serialize)]
pub struct Path {
    pub id: String,
    #[serde(rename = "type")]
    pub class: String,
    pub kind: Line,
    pub points: Vec<Xyz>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lift: Option<Lift>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub items: Option<Amounts>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capacity: Option<f64>,
}
#[derive(Serialize, Clone)]
pub struct End {
    pub id: String,
    pub socket: String,
    pub at: Xyz,
    pub yaw: f64,
    #[serde(rename = "type")]
    pub class: String,
}
#[derive(Serialize)]
pub struct Wire {
    pub id: String,
    pub from: End,
    pub to: End,
}
#[derive(Serialize)]
pub struct Mark {
    kind: &'static str,
    at: Xyz,
    yaw: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
}
/// Walls, glass, beams and the like: where they are, how they are turned, and the
/// length, height and radius where the game stores them.
#[derive(Serialize)]
pub struct Shell {
    #[serde(rename = "type")]
    class: String,
    parts: Vec<[f64; 10]>,
}
#[derive(Serialize)]
pub struct Stop {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    station: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    rule: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    seconds: Option<f64>,
    both: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    load: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unload: Option<Vec<String>>,
}
#[derive(Serialize)]
pub struct Train {
    id: String,
    name: String,
    auto: bool,
    vehicles: Vec<String>,
    cars: usize,
    engines: usize,
    complete: bool,
    stops: Vec<Stop>,
}
#[derive(Serialize, Default)]
pub struct Net {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    pub makers: Vec<String>,
    pub users: Vec<String>,
    pub pipes: Vec<String>,
    pub joins: Vec<(String, String)>,
}
#[derive(Serialize, Default)]
pub struct World {
    pub name: String,
    pub source: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    session: Option<String>,
    version: i32,
    build: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    hours: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cost: Option<IndexMap<String, f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    dimensions: Option<Xyz>,
    pub places: Vec<Place>,
    pub paths: Vec<Path>,
    bases: Vec<[f64; 5]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ramps: Option<Vec<[f64; 4]>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    shell: Option<Vec<Shell>>,
    pub links: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wires: Option<Vec<Wire>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    landmarks: Option<Vec<Mark>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    trains: Option<Vec<Train>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nets: Option<Vec<Net>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recipes: Option<Vec<String>>,
    /// What has been explored. It travels next to the rest, not in it.
    #[serde(skip)]
    pub fog: Option<Vec<u8>>,
}
impl World {
    /// Leaves out what a friend does not need to see the map: the name of the file,
    /// what is stored away, and the recipes you found.
    pub fn keep_private(&mut self) {
        if let Some(session) = &self.session {
            self.name = session.clone();
        }
        self.recipes = None;
        for p in &mut self.places {
            if p.kind != Some(Kind::Machine) {
                (p.input, p.output) = (None, None);
            }
        }
    }
}

pub fn last(path: &str) -> &str {
    path.rsplit('.').next().unwrap_or("")
}
fn owner(path: &str) -> &str {
    path.rfind('.').map_or("", |i| &path[..i])
}
pub fn place_id(name: &str) -> &str {
    name.rfind("PersistentLevel.")
        .map_or(name, |i| &name[i + 16..])
}
fn meters(v: [f64; 3]) -> Xyz {
    v.map(|n| n / 100.0)
}
fn yaw([x, y, z, w]: [f64; 4]) -> f64 {
    (2.0 * (w * z + x * y)).atan2(1.0 - 2.0 * (y * y + z * z))
}
fn finite(v: &[f64]) -> bool {
    v.iter().all(|n| n.is_finite())
}

/// Everything the name of a building says about it, worked out once per type.
struct Class {
    id: String,
    foundation: Option<f64>,
    light: Option<f64>,
    ramp: bool,
    shell: bool,
    wire: bool,
    line: Option<Line>,
    lift: bool,
    tier: Option<usize>,
    mark: Option<&'static str>,
    kind: Option<Kind>,
    size: Xyz,
}
fn rx(s: &str) -> Regex {
    Regex::new(s).unwrap()
}
macro_rules! rules {
    ($($name:ident = $rule:expr;)*) => { $(static $name: LazyLock<Regex> = LazyLock::new(|| rx($rule));)* };
}
rules! {
    FOUNDATION = "(?i)^Build_.*Foundation.*8x";
    LIGHT = "(?i)Build_.*Foundation.*8x";
    HEIGHT = "(?i)8x(?:8x)?(1|2|4)_";
    RAMP = "(?i)^Build_(Ramp|Stair).*_8x";
    SHELL = "^Build_.*(Wall|Glass|Beam|Found|AsphaltRound|Ramp|Stair|Railing)";
    NO_SHELL = "^Build_(PowerPole|Conveyor|Pipe)|Passthrough";
    SMALL = "8x[124]x";
    BELT = "(?i)^Build_(ConveyorBelt|ConveyorLift)";
    PIPE = "(?i)^Build_Pipeline(MK2|_)";
    PIPE_ONLY = "(?i)^Build_Pipeline(MK2)?_C";
    TIER = r"(?i)Mk(\d)";
    LOGISTICS = "^(Build_(ConveyorAttachment|PipelineJunction|Splitter|Merger|.*Splitter)|Build_.*Merger)";
    STORAGE = "^Build_(StorageContainer|PipeStorage|IndustrialTank|CentralStorage|ResourceSink_C)";
    STATION = "^Build_(TrainStation|TrainPlatformEmpty|TrainDocking|FluidTruckStation|DroneStation|TruckStation|DockingStation|Railroad.*Signal)";
    POWER = "^Build_(Generator|PowerPole|PowerStorage|PowerBooster|AlienPowerBuilding|PowerTower|PriorityPowerSwitch|PowerSwitch)";
    VEHICLE = "^BP_(Truck|Tractor|Explorer|Locomotive|FreightWagon|DroneVehicle|DroneTransport)_C$";
    OUTPUT = "(?i)Output|ConveyorAny1";
    SOURCE = "Pump|Well|Extractor";
}
fn kind_of(id: &str) -> Option<Kind> {
    if machine(id).is_some() {
        return Some(Kind::Machine);
    }
    [
        (&LOGISTICS, Kind::Logistics),
        (&STORAGE, Kind::Storage),
        (&STATION, Kind::Station),
        (&POWER, Kind::Power),
        (&VEHICLE, Kind::Vehicle),
    ]
    .into_iter()
    .find(|(r, _)| r.is_match(id))
    .map(|v| v.1)
}
fn size_of(id: &str, kind: Option<Kind>) -> Xyz {
    if let Some(e) = envelope(id) {
        return [e.size[0], e.size[1], e.size[2]];
    }
    if id.contains("Signal") {
        return [1.0, 1.0, 4.0];
    }
    match kind {
        Some(Kind::Logistics) => [4.0, 4.0, 2.0],
        Some(Kind::Station) => [16.0, 16.0, 8.0],
        Some(Kind::Storage) => [5.0, 10.0, 6.0],
        _ if id.starts_with("Build_PowerPole") => {
            [1.0, 1.0, if id.contains("Wall") { 1.0 } else { 7.0 }]
        }
        Some(Kind::Power) => [10.0, 14.0, 12.0],
        _ => [4.0, 7.0, 4.0],
    }
}
impl Class {
    fn new(path: &str) -> Self {
        let id = last(path);
        let height = || {
            HEIGHT
                .captures(id)
                .and_then(|c| c[1].parse().ok())
                .unwrap_or(1.0)
        };
        let kind = kind_of(id);
        Self {
            foundation: FOUNDATION.is_match(id).then(height),
            light: LIGHT.is_match(id).then(height),
            ramp: RAMP.is_match(id),
            shell: SHELL.is_match(id)
                && !NO_SHELL.is_match(id)
                && (!LIGHT.is_match(id) || SMALL.is_match(id)),
            wire: id == "Build_PowerLine_C",
            line: if BELT.is_match(id) {
                Some(Line::Belt)
            } else if id.starts_with("Build_RailroadTrack") {
                Some(Line::Rail)
            } else if PIPE.is_match(id) {
                Some(Line::Pipe)
            } else {
                None
            },
            lift: id.contains("ConveyorLift"),
            tier: TIER.captures(id).and_then(|c| c[1].parse().ok()),
            mark: match id {
                "Build_TradingPost_C" => Some("hub"),
                "Build_SpaceElevator_C" => Some("elevator"),
                "Build_Mam_C" => Some("mam"),
                "Build_ResourceSink_C" => Some("sink"),
                "Char_Player_C" => Some("player"),
                _ => None,
            },
            kind,
            size: size_of(id, kind),
            id: id.to_owned(),
        }
    }
}

fn stock(held: &Option<Props>) -> Option<Amounts> {
    let stacks = held.as_ref()?.groups("mInventoryStacks")?;
    let mut sum = Amounts::new();
    for s in &stacks {
        let Some((path, _)) = s.get("Item").and_then(|p| p.item()) else {
            continue;
        };
        let Some(id) = item_id(last(&path)) else {
            continue;
        };
        let n = s.num("NumItems").unwrap_or(0.0);
        if n > 0.0 {
            *sum.entry(id).or_insert(0.0) += n / if item(id).unwrap().fluid { 1000.0 } else { 1.0 };
        }
    }
    Some(sum)
}
// How much room is left, counting slots that are half used.
fn space(held: &Option<Props>) -> Option<(bool, u32, u32)> {
    let slots = held.as_ref()?.groups("mInventoryStacks")?;
    if slots.is_empty() {
        return None;
    }
    let (mut spare, mut full) = (0, true);
    for s in &slots {
        let path = s.get("Item").and_then(|p| p.item());
        let info = path.and_then(|(p, _)| item(last(&p)));
        let n = s.num("NumItems").unwrap_or(0.0);
        if n == 0.0 {
            spare += 1;
        }
        if info.is_none_or(|i| n < i.stack * if i.fluid { 1000.0 } else { 1.0 }) {
            full = false;
        }
    }
    Some((full, slots.len() as u32, spare))
}
fn curve(data: &Props, origin: Xyz, angle: f64) -> Vec<Xyz> {
    let (sin, cos) = (angle.sin(), angle.cos());
    let place = |q: [f64; 3]| {
        [
            origin[0] + (q[0] * cos - q[1] * sin) / 100.0,
            origin[1] + (q[0] * sin + q[1] * cos) / 100.0,
            origin[2] + q[2] / 100.0,
        ]
    };
    let mut points = Vec::new();
    let (mut before, mut out): (Option<Xyz>, Option<Xyz>) = (None, None);
    for s in data.groups("mSplineData").unwrap_or_default() {
        let Some(pos) = s.vector("Location") else {
            continue;
        };
        if let (Some(a), Some(into), Some(tangent)) = (before, s.vector("ArriveTangent"), out) {
            // Spline points are local to the actor. Interpolate cubic Hermite tangents.
            for i in 1..=4 {
                let t = i as f64 / 5.0;
                points.push(place(std::array::from_fn(|k| {
                    (2.0 * t - 3.0) * t * t * (a[k] - pos[k])
                        + a[k]
                        + t * (1.0 - t) * ((1.0 - t) * tangent[k] - t * into[k])
                })));
            }
        }
        points.push(place(pos));
        before = Some(pos);
        out = s.vector("LeaveTangent");
    }
    if let Some(top) = data
        .group("mTopTransform")
        .and_then(|t| t.vector("Translation"))
    {
        points.push(origin);
        points.push(place(top));
    }
    points.retain(|p| finite(p));
    points
}
fn clip(s: String) -> String {
    s.chars().take(120).collect()
}

struct Terminal {
    at: Xyz,
    class: String,
    id: String,
    yaw: f64,
}
const CHAINS: [&str; 5] = [
    "",
    "_RepSizeMedium",
    "_RepSizeLarge",
    "_RepSizeHuge",
    "_RepSizeNoCull",
];

fn extract(world: &mut World, objects: &[Object]) -> Res<()> {
    let mut classes: HashMap<&str, Class> = HashMap::new();
    for o in objects {
        classes
            .entry(&o.class)
            .or_insert_with(|| Class::new(&o.class));
    }
    let parts: HashMap<&str, &Object> = objects
        .iter()
        .filter(|o| !o.entity)
        .map(|o| (&*o.name, o))
        .collect();
    let mut station_names: HashMap<String, String> = HashMap::new();
    let mut stations: HashMap<&str, (Option<String>, String)> = HashMap::new();
    let (mut trains, mut schedules, mut cars) = (vec![], HashMap::new(), HashMap::new());
    let mut links: IndexMap<String, IndexSet<String>> = IndexMap::new();
    let mut nets: IndexMap<i64, Net> = IndexMap::new();
    let mut cargo: HashMap<String, Amounts> = HashMap::new();
    let mut tripped: HashSet<String> = HashSet::new();
    let mut base = |t: &Transform, height: f64| {
        let [x, y, z] = meters(t.translation);
        if finite(&[x, y, z]) {
            world.bases.push([x, y, z, yaw(t.rotation), height]);
        }
    };
    let mut shell: IndexMap<String, Vec<[f64; 10]>> = IndexMap::new();
    let mut part = |id: &str, t: &Transform, [length, height, radius]: [f64; 3]| {
        let ([x, y, z], [a, b, c, d]) = (meters(t.translation), t.rotation);
        let row = [
            x,
            y,
            z,
            a,
            b,
            c,
            d,
            length / 100.0,
            height / 100.0,
            radius / 100.0,
        ];
        if finite(&row) {
            shell.entry(id.to_owned()).or_default().push(row);
        }
    };
    for o in objects {
        let class = &*o.class;
        if !o.entity {
            let p = o.props()?;
            let other = p.path("mConnectedComponent").filter(|v| !v.is_empty());
            let from = place_id(&o.parent);
            if let Some(other) = &other
                && !o.parent.is_empty()
            {
                let to = place_id(owner(other));
                let output = match p.text("mDirection") {
                    Some(d) if !d.is_empty() => d.ends_with("FCD_OUTPUT"),
                    _ => OUTPUT.is_match(last(&o.name)),
                };
                if output && to != from {
                    links
                        .entry(from.to_owned())
                        .or_default()
                        .insert(to.to_owned());
                }
            }
            let net = p.num("mPipeNetworkID").unwrap_or(0.0);
            if net > 0.0 && !o.parent.is_empty() {
                let port = last(&o.name);
                let n = nets.entry(net as i64).or_default();
                if let Some(other) = &other {
                    n.joins
                        .push((from.to_owned(), place_id(owner(other)).to_owned()));
                }
                // Pumps and wells only give. Generators only take.
                let any = port.starts_with("FGPipe");
                if port.starts_with("PipeOutput") || (any && SOURCE.is_match(from)) {
                    n.makers.push(from.to_owned());
                } else if port.starts_with("PipeInput") || any {
                    n.users.push(from.to_owned());
                } else if PIPE_ONLY.is_match(from) && !n.pipes.iter().any(|v| v == from) {
                    n.pipes.push(from.to_owned());
                }
            }
        }
        if class.ends_with(".FGPipeNetwork") {
            let p = o.props()?;
            if let Some(item) = p.path("mFluidDescriptor").filter(|v| !last(v).is_empty()) {
                let id = p.num("mPipeNetworkID").unwrap_or(0.0) as i64;
                nets.entry(id).or_default().item = Some(last(&item).to_owned());
            }
        } else if class.ends_with(".FGPowerCircuit") {
            let p = o.props()?;
            if p.flag("mIsFuseTriggered") {
                for c in p.paths("mComponents").unwrap_or_default() {
                    if !c.is_empty() {
                        tripped.insert(place_id(owner(&c)).to_owned());
                    }
                }
            }
        } else if let Some(kind) = class.strip_prefix("/Script/FactoryGame.FGConveyorChainActor")
            && CHAINS.contains(&kind)
        {
            let chain = o.chain()?;
            for (belt, start, end) in &chain.belts {
                let mut held = Amounts::new();
                for (path, at) in &chain.items {
                    if at < start || at >= end {
                        continue;
                    }
                    if let Some(id) = item_id(last(path)) {
                        *held.entry(id).or_insert(0.0) += 1.0;
                    }
                }
                if !belt.is_empty() {
                    cargo.insert(place_id(belt).to_owned(), held);
                }
            }
        } else if class.ends_with(".BP_Train_C") {
            trains.push(o);
        } else if class.ends_with(".FGRailroadTimeTable") {
            schedules.insert(&*o.name, o);
        } else if class.ends_with(".BP_Locomotive_C") || class.ends_with(".BP_FreightWagon_C") {
            cars.insert(&*o.name, o);
        } else if class.ends_with(".FGTrainStationIdentifier") {
            let p = o.props()?;
            if let Some(station) = p.path("mStation").filter(|v| !v.is_empty()) {
                let name = p.text("mStationName").map(clip);
                if let Some(name) = name.clone().filter(|n| !n.is_empty()) {
                    station_names.insert(station.to_string(), name);
                }
                stations.insert(&o.name, (name, place_id(&station).to_owned()));
            }
        } else if class.ends_with(".FGLightweightBuildableSubsystem") {
            for (path, rows) in o.light()? {
                let c = Class::new(&path);
                if let Some(height) = c.light {
                    rows.iter().for_each(|(t, _)| base(t, height));
                } else if c.ramp {
                    let ramps = world.ramps.get_or_insert_default();
                    for (t, _) in &rows {
                        let [x, y, z] = meters(t.translation);
                        if finite(&[x, y, z]) {
                            ramps.push([x, y, z, yaw(t.rotation)]);
                        }
                    }
                }
                if c.shell {
                    for (t, length) in &rows {
                        part(&c.id, t, [*length, 0.0, 0.0]);
                    }
                }
            }
        } else if class.ends_with(".FGMapManager")
            && let Some(raw) = o.props()?.get("mFogOfWarRawData").and_then(|p| p.raw())
        {
            let n = (raw.len() as f64 / 4.0).sqrt();
            // Red component of the saved BGRA texture stores exploration height.
            if n.fract() == 0.0 && n > 0.0 && n <= 4096.0 {
                world.fog = Some(raw.as_chunks::<4>().0.iter().map(|p| p[2]).collect());
            }
        }
        if class.contains("RecipeManager")
            && let Some(list) = o.props()?.paths("mAvailableRecipes")
        {
            let known = list.iter().map(|p| last(p)).filter(|k| recipe(k).is_some());
            world.recipes = Some(known.map(str::to_owned).collect());
        }
    }

    let mut ids: HashSet<String> = HashSet::new();
    let mut sockets: HashMap<&str, Terminal> = HashMap::new();
    let mut wires = Vec::new();
    for o in objects {
        let Some(t) = o.transform else { continue };
        let class = &classes[&*o.class];
        if class.shell {
            let data = o.props()?;
            let of = |name| data.num(name).unwrap_or(0.0);
            part(&class.id, &t, [of("Length"), of("Height"), of("Radius")]);
        }
        if let Some(height) = class.foundation {
            base(&t, height);
            continue;
        }
        let id = place_id(&o.name);
        let mut at = meters(t.translation);
        let angle = yaw(t.rotation);
        if !finite(&at) || !angle.is_finite() {
            continue;
        }
        if class.wire {
            let (source, target) = o.wire()?;
            if !source.is_empty() && !target.is_empty() {
                wires.push((id, source, target));
            }
            continue;
        }
        if let Some(kind) = class.line {
            let data = o.props()?;
            let points = curve(&data, at, angle);
            if points.len() > 1 {
                let turn = data
                    .group("mTopTransform")
                    .and_then(|t| t.get("Rotation")?.rotation())
                    .map_or(0.0, yaw);
                let degrees = |n: f64| n * 180.0 / PI;
                world.paths.push(Path {
                    id: id.to_owned(),
                    class: class.id.clone(),
                    kind,
                    points,
                    lift: class.lift.then(|| Lift {
                        input: degrees(angle) + 180.0,
                        output: degrees(angle + if turn.is_nan() { 0.0 } else { turn }),
                        reversed: data.flag("mIsReversed"),
                    }),
                    items: cargo.remove(id),
                    capacity: match kind {
                        Line::Belt => class
                            .tier
                            .and_then(|t| catalog().belts.get(t.wrapping_sub(1)).copied()),
                        Line::Pipe => Some(if class.tier == Some(2) { 600.0 } else { 300.0 }),
                        Line::Rail => None,
                    },
                });
                ids.insert(id.to_owned());
            }
            continue;
        }
        let terminal = Terminal {
            at,
            class: class.id.clone(),
            id: id.to_owned(),
            yaw: angle,
        };
        sockets.insert(&o.name, terminal);
        if let Some(kind) = class.mark {
            let marks = world.landmarks.get_or_insert_default();
            marks.push(Mark {
                kind,
                at,
                yaw: angle,
                name: None,
            });
        }
        let Some(kind) = class.kind else { continue };
        let data = o.props()?;
        let part = |name: &str, prop: &str| -> Option<Props> {
            let key: Text = data
                .path(prop)
                .unwrap_or_else(|| (o.name.to_string() + "." + name).into());
            parts.get(&*key)?.props().ok()
        };
        let mut p = Place {
            id: id.to_owned(),
            class: class.id.clone(),
            kind: Some(kind),
            yaw: angle,
            size: class.size,
            label: station_names.get(&*o.name).cloned(),
            clock: 100.0
                * data
                    .num("mCurrentPotential")
                    .or_else(|| data.num("mPendingPotential"))
                    .unwrap_or(1.0),
            boost: data.num("mCurrentProductionBoost").unwrap_or(1.0),
            ..Default::default()
        };
        let time = data
            .num("mLastProductivityMeasurementDuration")
            .unwrap_or(0.0);
        let busy = data
            .num("mLastProductivityMeasurementProduceDuration")
            .unwrap_or(0.0);
        let share = (time > 0.0).then(|| (100.0 * busy / time).min(100.0));
        if kind == Kind::Machine {
            p.recipe = data
                .path("mCurrentRecipe")
                .map(|v| last(&v).to_owned())
                .filter(|v| !v.is_empty());
            p.paused = Some(data.flag("mIsProductionPaused"));
            p.running = Some(data.flag("mIsProducing"));
            p.efficiency = share.map(|n| n.max(0.0));
            p.input = stock(&part("InputInventory", "mInputInventory"));
            p.output = stock(&part("OutputInventory", "mOutputInventory"));
            let power = ["PowerInput", "PowerConnection"]
                .iter()
                .find_map(|n| parts.get(format!("{}.{n}", o.name).as_str()));
            if let Some(power) = power {
                p.power_cables = Some(power.props()?.paths("mWires").map_or(0, |v| v.len() as u32));
            }
        }
        if kind == Kind::Power && class.id.starts_with("Build_Generator") {
            p.running = Some(data.flag("mIsProducing"));
            p.efficiency = share;
            p.input = stock(&part("FuelInventory", "mFuelInventory"));
        }
        if tripped.contains(id) {
            p.tripped = Some(true);
        }
        if let Some(info) = envelope(&class.id) {
            let (u, v) = (info.center[0], info.center[1]);
            if u != 0.0 || v != 0.0 {
                p.actor = Some(at);
                at[0] += u * angle.cos() - v * angle.sin();
                at[1] += u * angle.sin() + v * angle.cos();
            }
        }
        p.at = at;
        if matches!(kind, Kind::Storage | Kind::Station) {
            let held = part("StorageInventory", "mStorageInventory")
                .or_else(|| part("Inventory", "mInventory"));
            p.output = stock(&held);
            // A sink always has room.
            if !class.id.contains("ResourceSink")
                && let Some((full, slots, spare)) = space(&held)
            {
                (p.full, p.slots, p.spare) = (Some(full), Some(slots), Some(spare));
            }
        }
        ids.insert(id.to_owned());
        world.places.push(p);
    }
    if !wires.is_empty() {
        let end = |name: &str| {
            let t = sockets.get(owner(name))?;
            Some(End {
                id: t.id.clone(),
                socket: last(name).to_owned(),
                at: t.at,
                yaw: t.yaw,
                class: t.class.clone(),
            })
        };
        world.wires = Some(
            wires
                .iter()
                .filter_map(|(id, a, b)| {
                    Some(Wire {
                        id: (*id).to_owned(),
                        from: end(a)?,
                        to: end(b)?,
                    })
                })
                .collect(),
        );
    }
    let mut counts: HashMap<&str, u32> = HashMap::new();
    for w in world.wires.iter().flatten() {
        *counts.entry(&w.from.id).or_default() += 1;
        *counts.entry(&w.to.id).or_default() += 1;
    }
    for p in &mut world.places {
        if let Some(n) = counts.get(&*p.id) {
            p.power_cables = Some(p.power_cables.unwrap_or(0).max(*n));
        }
    }
    let mut players = Vec::new();
    for (i, m) in world.landmarks.iter().flatten().enumerate() {
        if m.kind == "player" {
            players.push(i);
        }
    }
    if players.len() > 1 {
        let marks = world.landmarks.as_mut().unwrap();
        for (n, i) in players.into_iter().enumerate() {
            marks[i].name = Some(format!("Player {}", n + 1));
        }
    }
    if !trains.is_empty() {
        let mut list = Vec::new();
        for (i, t) in trains.iter().enumerate() {
            let p = t.props()?;
            let table = p.path("TimeTable").and_then(|k| schedules.get(&*k));
            let mut stops = Vec::new();
            if let Some(table) = table {
                for s in table.props()?.groups("mStops").unwrap_or_default() {
                    stops.push(stop(&s, &stations));
                }
            }
            let mut vehicles: Vec<String> = Vec::new();
            let mut seen = HashSet::new();
            let (mut engines, mut complete) = (0, false);
            let end = p.path("LastVehicle");
            let mut current = p.path("FirstVehicle");
            while let Some(name) = current.take() {
                let Some(v) = cars.get(&*name) else { break };
                if !seen.insert(name.to_string()) {
                    break;
                }
                vehicles.push(place_id(&name).to_owned());
                if v.is(".BP_Locomotive_C") {
                    engines += 1;
                }
                if end.as_ref() == Some(&name) {
                    complete = true;
                    break;
                }
                current = v.vehicle_behind();
            }
            let name = p
                .text("mTrainName")
                .map(clip)
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| format!("Train {}", i + 1));
            if let Some(front) = p
                .path("FirstVehicle")
                .and_then(|k| cars.get(&*k))
                .and_then(|v| v.transform)
            {
                world.landmarks.get_or_insert_default().push(Mark {
                    kind: "train",
                    at: meters(front.translation),
                    yaw: yaw(front.rotation),
                    name: Some(name.clone()),
                });
            }
            list.push(Train {
                id: place_id(&t.name).to_owned(),
                name,
                auto: p.flag("mIsSelfDrivingEnabled"),
                cars: vehicles.len() - engines,
                vehicles,
                engines,
                complete,
                stops,
            });
        }
        world.trains = Some(list);
    }
    if !shell.is_empty() {
        let list = shell
            .into_iter()
            .map(|(class, parts)| Shell { class, parts });
        world.shell = Some(list.collect());
    }
    for (a, list) in links {
        if ids.contains(&a) {
            for b in list.into_iter().filter(|b| ids.contains(b)) {
                world.links.push((a.clone(), b));
            }
        }
    }
    if !nets.is_empty() {
        for n in nets.values_mut() {
            n.makers.retain(|id| ids.contains(id));
            n.users.retain(|id| ids.contains(id));
        }
        nets.retain(|_, n| !n.makers.is_empty() || !n.users.is_empty());
        world.nets = Some(nets.into_values().collect());
    }
    Ok(())
}
fn stop(s: &Props, stations: &HashMap<&str, (Option<String>, String)>) -> Stop {
    let entry = s.path("Station").and_then(|k| stations.get(&*k));
    let rules = s.group("DockingRuleSet");
    let rules = rules.as_ref();
    let filter = |name: &str| {
        let list = rules?.paths(name)?;
        Some(
            list.iter()
                .map(|p| last(p).to_owned())
                .filter(|v| !v.is_empty())
                .collect(),
        )
    };
    Stop {
        id: entry.map(|e| e.1.clone()),
        station: entry
            .map(|(name, id)| name.clone().filter(|n| !n.is_empty()).unwrap_or(id.clone()))
            .unwrap_or_else(|| "Unknown station".into()),
        rule: rules.and_then(|r| r.text("DockingDefinition")).map(|v| {
            let v = v.rsplit("::").next().unwrap_or("");
            v.strip_prefix("TDD_").unwrap_or(v).to_owned()
        }),
        seconds: rules
            .filter(|r| r.get("DockForDuration").is_some())
            .map(|r| r.num("DockForDuration").unwrap_or(0.0)),
        both: rules.is_some_and(|r| r.flag("IsDurationAndRule")),
        load: filter("LoadFilterDescriptors"),
        unload: filter("UnloadFilterDescriptors"),
    }
}

pub const LARGEST: usize = 96 << 20;
pub fn read(name: &str, file: &[u8]) -> Res<World> {
    let lower = name.to_lowercase();
    if file.len() < 32 || file.len() > LARGEST {
        return Err("Choose a valid save or blueprint under 96 MB.");
    }
    let short = name
        .get(..name.len().saturating_sub(4))
        .unwrap_or(name)
        .to_owned();
    if lower.ends_with(".sbp") {
        let b = Blueprint::open(file)?;
        let mut cost = IndexMap::new();
        for (path, n) in &b.cost {
            *cost.entry(last(path).to_owned()).or_insert(0.0) += *n as f64;
        }
        let mut world = World {
            name: short,
            source: "blueprint",
            version: b.version,
            build: b.build,
            cost: Some(cost),
            dimensions: Some(b.size.map(|n| n as f64 * 8.0)),
            ..Default::default()
        };
        extract(&mut world, &b.objects()?)?;
        return Ok(world);
    }
    if !lower.ends_with(".sav") {
        return Err("Choose a .sav save or .sbp blueprint.");
    }
    from_save(short, &Save::open(file)?)
}
pub fn from_save(name: String, save: &Save) -> Res<World> {
    let h = &save.header;
    let mut world = World {
        name,
        source: "save",
        session: Some(h.session.clone()),
        version: h.version,
        build: h.build,
        hours: Some(h.seconds as f64 / 3600.0),
        ..Default::default()
    };
    extract(&mut world, &save.objects()?)?;
    Ok(world)
}
