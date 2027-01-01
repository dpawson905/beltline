//! Who gives what to whom, read from the belts and pipes of a save.
//! The same rules as `src/world/network.ts`.

use crate::catalog::{Machine, Recipe, fluid, item, machine, recipe};
use crate::world::{Kind, Net, Place, World};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

pub const WATER: &str = "Desc_Water_C";
const LOW: f64 = 85.0;
const TANK: f64 = 50.0;
/// A place, belt or pipe by its number.
pub type Id = u32;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Why {
    Well,
    Paused,
    NoRecipe,
    Fuse,
    Power,
    Unclear,
    Short,
    Full,
}
#[derive(Clone, Copy)]
pub struct State {
    pub why: Why,
    pub item: &'static str,
}
pub struct Info {
    pub recipe: Option<&'static Recipe>,
    pub machine: Option<&'static Machine>,
    pub extractor: bool,
    pub generator: bool,
    pub works: bool,
    pub state: State,
}
fn burns_solid(class: &str) -> bool {
    class.contains("Coal") || class.contains("Nuclear")
}
pub fn fuel_of(class: &str) -> &'static str {
    if class.contains("Coal") {
        "Desc_Coal_C"
    } else if class.contains("Fuel") {
        "Desc_LiquidFuel_C"
    } else if class.contains("Nuclear") {
        "Desc_NuclearFuelRod_C"
    } else {
        "Desc_GenericBiomass_C"
    }
}
fn room(extractor: bool, id: &str) -> f64 {
    match (fluid(id), extractor) {
        (true, true) => 200.0,
        (true, false) => TANK,
        (false, true) => 100.0,
        (false, false) => item(id).map_or(100.0, |i| i.stack),
    }
}
fn state_of(p: &Place, r: Option<&'static Recipe>, extractor: bool, generator: bool) -> State {
    let plain = |why| State { why, item: "" };
    if p.paused == Some(true) {
        return plain(Why::Paused);
    }
    // A Resource Well Pressurizer only powers its wells. It has no recipe to choose.
    if p.class.contains("Smasher") {
        return plain(Why::Well);
    }
    if r.is_none() && p.kind == Some(Kind::Machine) && !extractor {
        return plain(if p.recipe.is_some() {
            Why::Well
        } else {
            Why::NoRecipe
        });
    }
    // The five minute average outweighs the single moment a save captures.
    if p.efficiency.map_or(p.running != Some(false), |n| n >= LOW) {
        return plain(Why::Well);
    }
    if p.tripped == Some(true) {
        return plain(Why::Fuse);
    }
    if p.power_cables == Some(0) && !generator {
        return plain(Why::Power);
    }
    let held = |id: &str| {
        p.output
            .as_ref()
            .and_then(|o| o.get(id))
            .copied()
            .unwrap_or(0.0)
    };
    if generator {
        // Generators burn without a break, so a gap means fuel or water ran out.
        let fuel = p.input.as_ref().and_then(|v| v.get_index(0));
        let item = match fuel {
            Some((id, n)) if !fluid(id) && *n > 2.0 && burns_solid(&p.class) => WATER,
            Some((id, _)) => id,
            None => fuel_of(&p.class),
        };
        return State {
            why: Why::Short,
            item,
        };
    }
    let Some(r) = r else {
        let mut most: Option<(&'static str, f64)> = None;
        for (id, n) in p.output.iter().flatten() {
            if most.is_none_or(|m| *n > m.1) {
                most = Some((id, *n));
            }
        }
        // An extractor needs nothing, so it only ever stops for lack of room.
        return most.map_or(plain(Why::Unclear), |(item, _)| State {
            why: Why::Full,
            item,
        });
    };
    for (id, n) in &r.outputs {
        if held(id) + n * p.boost > room(extractor, id) + 1e-6 {
            return State {
                why: Why::Full,
                item: id,
            };
        }
    }
    let Some(input) = &p.input else {
        return plain(Why::Unclear);
    };
    // Between stops, the emptiest input or the fullest output gives it away.
    let mut scarce: Option<(&'static str, f64)> = None;
    for (id, n) in &r.inputs {
        let cycles = input.get(id.as_str()).copied().unwrap_or(0.0) / n;
        if scarce.is_none_or(|s| cycles < s.1) {
            scarce = Some((id, cycles));
        }
    }
    let mut fill: Option<(&'static str, f64)> = None;
    for id in r.outputs.keys() {
        let part = held(id) / room(extractor, id);
        if fill.is_none_or(|f| part > f.1) {
            fill = Some((id, part));
        }
    }
    match (scarce, fill) {
        (Some((item, n)), _) if n < 1.0 - 1e-4 => State {
            why: Why::Short,
            item,
        },
        (_, Some((item, n))) if n > 0.6 => State {
            why: Why::Full,
            item,
        },
        (Some((item, n)), _) if n < 2.0 => State {
            why: Why::Short,
            item,
        },
        _ => plain(Why::Unclear),
    }
}

/// Names and numbers for everything in a world. Places come first, then paths.
pub struct Nodes<'a> {
    pub world: &'a World,
    pub names: Vec<&'a str>,
    pub index: HashMap<&'a str, Id>,
    pub info: Vec<Info>,
}
impl<'a> Nodes<'a> {
    pub fn new(world: &'a World) -> Self {
        let mut names: Vec<&str> = world.places.iter().map(|p| &*p.id).collect();
        names.extend(world.paths.iter().map(|p| &*p.id));
        let index = names
            .iter()
            .enumerate()
            .map(|(i, n)| (*n, i as Id))
            .collect();
        let info = world
            .places
            .iter()
            .map(|p| {
                let machine = machine(&p.class);
                let recipe = p.recipe.as_deref().and_then(recipe);
                let extractor = machine.is_some_and(|m| m.rate.is_some());
                let generator =
                    p.kind == Some(Kind::Power) && p.class.starts_with("Build_Generator");
                Info {
                    recipe,
                    machine,
                    extractor,
                    generator,
                    // The HUB's own burners are fed by hand, so they never belong to a line.
                    works: p.kind == Some(Kind::Machine)
                        || (generator && !p.class.contains("Integrated")),
                    state: state_of(p, recipe, extractor, generator),
                }
            })
            .collect();
        let mut nodes = Self {
            world,
            names,
            index,
            info,
        };
        for net in world.nets.iter().flatten() {
            let joins = net.joins.iter().flat_map(|(a, b)| [a, b]);
            for id in net
                .makers
                .iter()
                .chain(&net.users)
                .chain(&net.pipes)
                .chain(joins)
            {
                nodes.add(id);
            }
        }
        nodes
    }
    fn add(&mut self, name: &'a str) {
        if !self.index.contains_key(name) {
            self.index.insert(name, self.names.len() as Id);
            self.names.push(name);
        }
    }
    pub fn place(&self, id: Id) -> Option<&'a Place> {
        self.world.places.get(id as usize)
    }
    pub fn at(&self, id: Id) -> &'a Place {
        &self.world.places[id as usize]
    }
    pub fn path(&self, id: Id) -> Option<&'a crate::world::Path> {
        self.world
            .paths
            .get((id as usize).checked_sub(self.world.places.len())?)
    }
    pub fn state(&self, id: Id) -> State {
        self.info[id as usize].state
    }
    pub fn recipe(&self, id: Id) -> Option<&'static Recipe> {
        self.info[id as usize].recipe
    }
    pub fn need(&self, id: Id, item: &str) -> Option<f64> {
        let r = self.recipe(id)?;
        r.inputs
            .get(item)
            .map(|n| ((n * 60.0) / r.seconds * self.at(id).clock) / 100.0)
    }
    pub fn yields(&self, id: Id, item: &str) -> Option<f64> {
        let (r, p) = (self.recipe(id)?, self.at(id));
        r.outputs
            .get(item)
            .map(|n| ((n * 60.0) / r.seconds * p.clock * p.boost) / 100.0)
    }
    /// What it makes, or what its output holds.
    pub fn product(&self, id: Id) -> Option<&'static str> {
        match self.recipe(id) {
            Some(r) => Some(r.primary()),
            None => self.at(id).output.as_ref()?.get_index(0).map(|v| *v.0),
        }
    }
    pub fn text(&self, trail: &[Id]) -> Vec<&'a str> {
        trail.iter().map(|i| self.names[*i as usize]).collect()
    }
}

#[derive(Clone)]
pub struct Reach {
    pub place: Id,
    pub trail: Rc<Vec<Id>>,
}
#[derive(Clone)]
struct Pipes {
    item: Option<&'static str>,
    makers: Vec<Id>,
    users: Vec<Id>,
    pipes: Rc<Vec<Id>>,
}
pub struct Partners {
    pub list: Rc<Vec<Reach>>,
    pub joined: bool,
}
type Seen = HashMap<(bool, Id, &'static str), Rc<Vec<Reach>>>;
pub struct Graph<'a, 'n> {
    pub nodes: &'n Nodes<'a>,
    pub up: Vec<Vec<Id>>,
    pub down: Vec<Vec<Id>>,
    nets: Vec<Pipes>,
    digs: RefCell<HashMap<Id, Option<&'static str>>>,
    seen: RefCell<Seen>,
}

fn pipes(nodes: &Nodes, net: &Net, without: Option<&HashSet<Id>>) -> Vec<Pipes> {
    let ids = |list: &[String]| -> Vec<Id> { list.iter().map(|n| nodes.index[&**n]).collect() };
    let whole = Pipes {
        item: net.item.as_deref().and_then(crate::catalog::item_id),
        makers: ids(&net.makers),
        users: ids(&net.users),
        pipes: Rc::new(ids(&net.pipes)),
    };
    let Some(without) = without else {
        return vec![whole];
    };
    // Pipes carry both ways, so a cut splits a network into the parts still joined.
    let mut next: indexmap::IndexMap<Id, Vec<Id>> = indexmap::IndexMap::new();
    for (a, b) in &net.joins {
        let (a, b) = (nodes.index[&**a], nodes.index[&**b]);
        if !without.contains(&a) && !without.contains(&b) {
            next.entry(a).or_default().push(b);
            next.entry(b).or_default().push(a);
        }
    }
    // A machine ends a pipe. Its liquid does not run through to another port.
    let ends: HashSet<Id> = whole.makers.iter().chain(&whole.users).copied().collect();
    let mut seen = HashSet::new();
    let mut parts = Vec::new();
    for start in next.keys() {
        if seen.contains(start) || ends.contains(start) {
            continue;
        }
        let mut part = HashSet::from([*start]);
        let mut queue = vec![*start];
        let mut i = 0;
        while i < queue.len() {
            for b in next.get(&queue[i]).into_iter().flatten() {
                if part.insert(*b) && !ends.contains(b) {
                    queue.push(*b);
                }
            }
            i += 1;
        }
        seen.extend(queue);
        let held = |ids: &[Id]| ids.iter().copied().filter(|i| part.contains(i)).collect();
        parts.push(Pipes {
            item: whole.item,
            makers: held(&whole.makers),
            users: held(&whole.users),
            pipes: Rc::new(held(&whole.pipes)),
        });
    }
    parts
}

impl<'a, 'n> Graph<'a, 'n> {
    pub fn new(nodes: &'n Nodes<'a>, without: Option<&HashSet<Id>>) -> Self {
        let size = nodes.names.len();
        let (mut up, mut down) = (vec![Vec::new(); size], vec![Vec::new(); size]);
        for (a, b) in &nodes.world.links {
            let (a, b) = (nodes.index[&**a], nodes.index[&**b]);
            if without.is_some_and(|w| w.contains(&a) || w.contains(&b)) {
                continue;
            }
            down[a as usize].push(b);
            up[b as usize].push(a);
        }
        let nets = nodes
            .world
            .nets
            .iter()
            .flatten()
            .flat_map(|n| pipes(nodes, n, without))
            .collect();
        Self {
            nodes,
            up,
            down,
            nets,
            digs: Default::default(),
            seen: Default::default(),
        }
    }
    // What a place gives out. Miners only show it in their buffer or on their belt.
    pub fn gives(&self, p: Id, item: &str) -> bool {
        if let Some(r) = self.nodes.recipe(p) {
            return r.outputs.contains_key(item);
        }
        if !self.nodes.info[p as usize].extractor {
            return false;
        }
        let dug = *self.digs.borrow_mut().entry(p).or_insert_with(|| {
            self.nodes.product(p).or_else(|| {
                self.down[p as usize]
                    .iter()
                    .filter_map(|b| self.nodes.path(*b)?.items.as_ref()?.get_index(0))
                    .map(|v| *v.0)
                    .next()
            })
        });
        // An empty one, perhaps on standby, still counts. Its line leads here.
        dug.is_none_or(|d| d == item)
    }
    pub fn takes(&self, p: Id, item: &str) -> bool {
        let info = &self.nodes.info[p as usize];
        if let Some(r) = info.recipe {
            return r.inputs.contains_key(item);
        }
        let place = self.nodes.at(p);
        info.generator
            && (item == fuel_of(&place.class)
                || place.input.as_ref().is_some_and(|i| i.contains_key(item))
                || (item == WATER && burns_solid(&place.class)))
    }
    // Everything belts lead to from here, up to the first machine on each way.
    fn reach(&self, id: Id, item: &'static str, up: bool) -> Rc<Vec<Reach>> {
        if let Some(known) = self.seen.borrow().get(&(up, id, item)) {
            return known.clone();
        }
        let mut found = self.walk(id, item, up, true);
        // A mixed belt may just not hold the item at this moment.
        if found.is_empty() {
            found = self.walk(id, item, up, false);
        }
        let found = Rc::new(found);
        self.seen.borrow_mut().insert((up, id, item), found.clone());
        found
    }
    fn walk(&self, id: Id, item: &str, up: bool, strict: bool) -> Vec<Reach> {
        let next = if up { &self.up } else { &self.down };
        let mut from: HashMap<Id, Id> = HashMap::from([(id, id)]);
        let mut queue = vec![id];
        let mut found = Vec::new();
        let mut i = 0;
        while i < queue.len() && i < 6000 {
            for &b in &next[queue[i] as usize] {
                if from.contains_key(&b) {
                    continue;
                }
                // A loaded belt without this item does not carry it here.
                let load = self.nodes.path(b).and_then(|p| p.items.as_ref());
                if strict && load.is_some_and(|l| !l.is_empty() && !l.contains_key(item)) {
                    continue;
                }
                from.insert(b, queue[i]);
                if let Some(p) = self
                    .nodes
                    .place(b)
                    .filter(|p| p.kind != Some(Kind::Logistics))
                {
                    let mut trail = Vec::new();
                    let mut at = from[&b];
                    while at != id {
                        trail.push(at);
                        at = from[&at];
                    }
                    trail.reverse();
                    found.push(Reach {
                        place: b,
                        trail: Rc::new(trail),
                    });
                    // Parts pass through a container, but not through a machine.
                    if p.kind != Some(Kind::Storage) {
                        continue;
                    }
                }
                queue.push(b);
            }
            i += 1;
        }
        found
    }
    pub fn partners(&self, p: Id, item: &'static str, up: bool) -> Partners {
        if !fluid(item) {
            let near = if up { &self.up } else { &self.down };
            return Partners {
                list: self.reach(p, item, up),
                joined: !near[p as usize].is_empty(),
            };
        }
        fn side(n: &Pipes, up: bool) -> &[Id] {
            if up { &n.users } else { &n.makers }
        }
        let net = self
            .nets
            .iter()
            .find(|n| n.item == Some(item) && side(n, up).contains(&p));
        let mut ids: Vec<Id> = Vec::new();
        for id in net.map(|n| side(n, !up)).unwrap_or_default() {
            if *id != p && self.nodes.place(*id).is_some() && !ids.contains(id) {
                ids.push(*id);
            }
        }
        let list = ids
            .into_iter()
            .map(|place| Reach {
                place,
                trail: net.unwrap().pipes.clone(),
            })
            .collect();
        Partners {
            list: Rc::new(list),
            joined: net.is_some_and(|n| !n.pipes.is_empty()),
        }
    }
}
