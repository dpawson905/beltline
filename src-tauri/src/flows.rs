//! Estimates how parts move through a save, and what changes when something goes.
//! The same rules as `src/world/flows.ts`.

use crate::catalog::{Amounts, fluid, item};
use crate::graph::{Graph, Id, Nodes, WATER, Why};
use crate::world::{Kind, Place};
use serde::Serialize;
use std::cell::OnceCell;
use std::collections::{HashMap, HashSet};

// Energy in one unit of each fuel, in MJ.
const ENERGY: [(&str, f64); 11] = [
    ("Desc_Coal_C", 300.0),
    ("Desc_CompactedCoal_C", 630.0),
    ("Desc_PetroleumCoke_C", 180.0),
    ("Desc_LiquidFuel_C", 750.0),
    ("Desc_LiquidTurboFuel_C", 2000.0),
    ("Desc_LiquidBiofuel_C", 750.0),
    ("Desc_RocketFuel_C", 3600.0),
    ("Desc_IonizedFuel_C", 5000.0),
    ("Desc_NuclearFuelRod_C", 750000.0),
    ("Desc_PlutoniumFuelRod_C", 1500000.0),
    ("Desc_FicsoniumFuelRod_C", 150000.0),
];
const PLANTS: [(&str, f64); 5] = [
    ("GeneratorNuclear", 2500.0),
    ("GeneratorFuel", 250.0),
    ("GeneratorCoal", 75.0),
    ("GeneratorBiomass", 30.0),
    ("GeneratorIntegratedBiomass", 20.0),
];
fn water(class: &str) -> f64 {
    if class.contains("Coal") {
        45.0
    } else if class.contains("Nuclear") {
        240.0
    } else {
        0.0
    }
}
fn sink(p: &Place) -> bool {
    p.class.contains("ResourceSink")
}
fn capacity(p: &Place) -> f64 {
    let full = PLANTS
        .iter()
        .find(|(n, _)| p.class.contains(n))
        .map_or(0.0, |v| v.1);
    full * p.clock / 100.0
}
fn or(n: f64, other: f64) -> f64 {
    if n == 0.0 { other } else { n }
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Reason {
    Supply,
    Blocked,
    Power,
    Idle,
    Gain,
}
#[derive(Serialize, Clone)]
pub struct Effect {
    id: String,
    from: f64,
    to: f64,
    why: Reason,
    #[serde(skip_serializing_if = "Option::is_none")]
    item: Option<&'static str>,
    minutes: f64,
    #[serde(skip)]
    place: Id,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Supply {
    made_before: f64,
    used_before: f64,
    made: f64,
    used: f64,
}
#[derive(Serialize)]
pub struct Removal {
    effects: Vec<Effect>,
    parts: Amounts,
    #[serde(skip_serializing_if = "Option::is_none")]
    power: Option<Supply>,
}
#[derive(Serialize)]
pub struct Forecast {
    id: String,
    item: &'static str,
    have: f64,
    room: f64,
    rate: f64,
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    minutes: Option<f64>,
}
#[derive(Serialize)]
pub struct Power {
    made: f64,
    used: f64,
}
pub struct Spare {
    pub place: Id,
    pub item: &'static str,
    pub rate: f64,
    pub idle: f64,
}
struct Edge {
    item: &'static str,
    makers: Vec<Id>,
    docks: bool,
    stores: Vec<Id>,
}
struct Outlet {
    item: &'static str,
    users: Vec<Id>,
    open: bool,
}
struct Side<'a, 'n> {
    net: Graph<'a, 'n>,
    supply: Vec<Vec<Edge>>,
    outlets: Vec<Vec<Outlet>>,
}
type Part = (Id, &'static str);
struct Shared {
    got: HashMap<Part, f64>,
    left: HashMap<Part, f64>,
}
#[derive(Clone, Copy)]
struct Cut {
    why: Reason,
    item: &'static str,
    got: f64,
    want: f64,
}
struct Settled {
    can: Vec<f64>,
    reason: HashMap<Id, Cut>,
}
pub struct Flows<'a, 'n> {
    nodes: &'n Nodes<'a>,
    list: Vec<Id>,
    level: Vec<f64>,
    base: Side<'a, 'n>,
    digs: HashMap<Id, f64>,
    settled: OnceCell<Settled>,
}

impl<'a, 'n> Flows<'a, 'n> {
    pub fn new(nodes: &'n Nodes<'a>) -> Self {
        let count = nodes.world.places.len();
        let list: Vec<Id> = (0..count as Id)
            .filter(|i| nodes.info[*i as usize].works)
            .collect();
        let level = (0..count as Id).map(|i| level_of(nodes, i)).collect();
        let base = side(nodes, &list, None, None);
        let mut flows = Self {
            nodes,
            list,
            level,
            base,
            digs: HashMap::new(),
            settled: OnceCell::new(),
        };
        flows.digs = flows.dig();
        flows
    }
    pub fn net(&self) -> &Graph<'a, 'n> {
        &self.base.net
    }
    fn works(&self, id: Id) -> bool {
        self.nodes.info[id as usize].works
    }
    fn extractor(&self, id: Id) -> bool {
        self.nodes.info[id as usize].extractor
    }
    fn generator(&self, id: Id) -> bool {
        self.nodes.info[id as usize].generator
    }
    fn lv(&self, id: Id) -> f64 {
        self.level[id as usize]
    }
    // Ready to run whenever parts arrive.
    fn ready(&self, id: Id) -> f64 {
        match self.nodes.state(id).why {
            Why::Paused | Why::NoRecipe | Why::Fuse | Why::Power => 0.0,
            _ => 1.0,
        }
    }
    fn wants(&self, p: Id, id: &str) -> f64 {
        if let Some(n) = self.nodes.need(p, id) {
            return n;
        }
        let place = self.nodes.at(p);
        if id == WATER {
            return or(water(&place.class) * place.clock / 100.0, 10.0);
        }
        ENERGY
            .iter()
            .find(|e| e.0 == id)
            .map_or(10.0, |e| capacity(place) * 60.0 / e.1)
    }
    pub fn rate_of(&self, p: Id, item: &str) -> f64 {
        self.nodes
            .yields(p, item)
            .or_else(|| self.digs.get(&p).copied())
            .unwrap_or(0.0)
    }
    // Saves do not say how rich a node is, so an extractor's use gives it away.
    fn dig(&self) -> HashMap<Id, f64> {
        let usual = |p: Id| {
            let place = self.nodes.at(p);
            let rate = self.nodes.info[p as usize]
                .machine
                .and_then(|m| m.rate)
                .unwrap_or(0.0);
            rate * place.clock * place.boost / 100.0
        };
        let mut load: HashMap<Id, f64> = HashMap::new();
        for &p in &self.list {
            for e in &self.base.supply[p as usize] {
                if e.makers.is_empty() || !e.makers.iter().all(|m| self.extractor(*m)) {
                    continue;
                }
                let total = e
                    .makers
                    .iter()
                    .fold(0.0, |n, m| n + usual(*m) * or(self.lv(*m), 0.01));
                for &m in &e.makers {
                    *load.entry(m).or_insert(0.0) +=
                        self.wants(p, e.item) * self.lv(p) * usual(m) * or(self.lv(m), 0.01)
                            / total;
                }
            }
        }
        let mut digs = HashMap::new();
        for &p in self.list.iter().filter(|p| self.extractor(**p)) {
            let normal = usual(p);
            let used = load.get(&p).copied().unwrap_or(normal) / or(self.lv(p), 1.0);
            let belt = self.base.net.down[p as usize]
                .iter()
                .map(|b| {
                    self.nodes
                        .path(*b)
                        .and_then(|b| b.capacity)
                        .unwrap_or(f64::INFINITY)
                })
                .fold(f64::INFINITY, f64::min);
            // Impure and pure nodes give half and double.
            digs.insert(p, belt.min((normal * 2.0).min((normal / 2.0).max(used))));
        }
        digs
    }
    // Hands out what makers offer. Each shares between the users still short.
    fn share(
        &self,
        edges: &[Vec<Edge>],
        offer: impl Fn(Id, &str) -> f64,
        want: impl Fn(Id, &str) -> f64,
    ) -> Shared {
        struct Row {
            key: Part,
            want: f64,
            got: f64,
            from: Vec<usize>,
        }
        let mut slots: HashMap<Part, usize> = HashMap::new();
        let mut left: Vec<f64> = Vec::new();
        let mut rows = Vec::new();
        for &p in &self.list {
            for e in &edges[p as usize] {
                let mut from: Vec<usize> = Vec::with_capacity(e.makers.len());
                for &m in &e.makers {
                    let slot = *slots.entry((m, e.item)).or_insert_with(|| {
                        left.push(offer(m, e.item));
                        left.len() - 1
                    });
                    if !from.contains(&slot) {
                        from.push(slot);
                    }
                }
                rows.push(Row {
                    key: (p, e.item),
                    want: want(p, e.item),
                    got: 0.0,
                    from,
                });
            }
        }
        for _ in 0..12 {
            let mut asked = vec![0.0; left.len()];
            let mut pulls = Vec::new();
            for (i, r) in rows.iter().enumerate() {
                let short = r.want - r.got;
                if short.is_nan() || short <= 1e-6 {
                    continue;
                }
                let open = || r.from.iter().copied().filter(|k| left[*k] > 1e-6);
                let total = open().fold(0.0, |n, k| n + left[k]);
                for k in open() {
                    let n = short * left[k] / total;
                    asked[k] += n;
                    pulls.push((i, k, n));
                }
            }
            if pulls.is_empty() {
                break;
            }
            let before = left.clone();
            for (i, k, n) in pulls {
                let give = n * (before[k] / asked[k]).min(1.0);
                rows[i].got += give;
                left[k] -= give;
            }
        }
        Shared {
            got: rows.into_iter().map(|r| (r.key, r.got)).collect(),
            left: slots.into_iter().map(|(k, i)| (k, left[i])).collect(),
        }
    }
    // The best every machine can do, given what reaches it and what it can pass on.
    fn settle(&self, s: &Side, off: &HashSet<Id>) -> Settled {
        let first = &self.base;
        let open = |p: Id| if off.contains(&p) { 0.0 } else { self.ready(p) };
        let mut can = vec![0.0; self.level.len()];
        for &p in &self.list {
            can[p as usize] = open(p);
        }
        let mut reason: HashMap<Id, Cut> = HashMap::new();
        let mut blocked: HashSet<Id> = HashSet::new();
        for _ in 0..60 {
            let shared = self.share(
                &s.supply,
                |p, item| self.rate_of(p, item) * can[p as usize],
                |p, item| self.wants(p, item) * open(p),
            );
            let mut moved: f64 = 0.0;
            for &p in &self.list {
                if off.contains(&p) {
                    continue;
                }
                let at = p as usize;
                let mut next = self.ready(p);
                // What already stopped it stays the reason.
                let rows = if blocked.contains(&p) {
                    &[][..]
                } else {
                    &s.supply[at][..]
                };
                for (n, e) in rows.iter().enumerate() {
                    let was = &first.supply[at][n];
                    let fed = was.docks || !was.makers.is_empty();
                    // A container nobody fills lasts as long as it is stocked.
                    let hoard = !fed && e.stores.iter().any(|v| self.held(*v, e.item) > 0.0);
                    // Filled by hand, or in a way the save does not show.
                    let by_hand = !fed && was.stores.is_empty();
                    if e.docks || hoard || by_hand {
                        continue;
                    }
                    let want = self.wants(p, e.item);
                    let have = shared.got.get(&(p, e.item)).copied().unwrap_or(0.0);
                    let part = if want > 0.0 {
                        (have / want).min(1.0)
                    } else {
                        1.0
                    };
                    if part < next - 1e-6 {
                        next = part;
                        reason.insert(
                            p,
                            Cut {
                                why: Reason::Supply,
                                item: e.item,
                                got: have,
                                want,
                            },
                        );
                    }
                }
                let outs = &s.outlets[at];
                let stuck = outs.iter().enumerate().find(|(n, o)| {
                    let was = &first.outlets[at][*n];
                    let had = was.open || was.users.iter().any(|u| self.ready(*u) > 0.0);
                    if !had || o.open {
                        return false;
                    }
                    // A user that waits for this very part still takes it.
                    !o.users.iter().any(|u| {
                        can[*u as usize] > 1e-3
                            || (!off.contains(u)
                                && reason
                                    .get(u)
                                    .is_some_and(|r| r.why == Reason::Supply && r.item == o.item))
                    })
                });
                if blocked.contains(&p) || (stuck.is_some() && next > 1e-3) {
                    if let Some((_, o)) = stuck
                        && !blocked.contains(&p)
                    {
                        let why = if outs.len() > 1 {
                            Reason::Blocked
                        } else {
                            Reason::Idle
                        };
                        reason.insert(
                            p,
                            Cut {
                                why,
                                item: o.item,
                                got: 0.0,
                                want: 0.0,
                            },
                        );
                    }
                    blocked.insert(p);
                    next = 0.0;
                }
                moved = moved.max((can[at] - next).abs());
                can[at] = next;
            }
            if moved < 1e-4 {
                break;
            }
        }
        Settled { can, reason }
    }
    fn usual(&self) -> &Settled {
        self.settled
            .get_or_init(|| self.settle(&self.base, &HashSet::new()))
    }
    fn held(&self, p: Id, item: &str) -> f64 {
        self.nodes
            .at(p)
            .output
            .as_ref()
            .and_then(|o| o.get(item))
            .copied()
            .unwrap_or(0.0)
    }
    fn circuits(&self, without: &HashSet<&str>) -> HashSet<&'a str> {
        let mut next: HashMap<&str, Vec<&'a str>> = HashMap::new();
        for w in self.nodes.world.wires.iter().flatten() {
            let (a, b) = (&*w.from.id, &*w.to.id);
            if without.contains(a) || without.contains(b) {
                continue;
            }
            next.entry(a).or_default().push(b);
            next.entry(b).or_default().push(a);
        }
        let plants = self.nodes.world.places.iter().enumerate();
        let mut queue: Vec<&'a str> = plants
            .filter(|(i, p)| self.nodes.info[*i].generator && !without.contains(&*p.id))
            .map(|(_, p)| &*p.id)
            .collect();
        let mut live: HashSet<&'a str> = queue.iter().copied().collect();
        while let Some(id) = queue.pop() {
            for b in next.get(id).into_iter().flatten() {
                if live.insert(b) {
                    queue.push(b);
                }
            }
        }
        live
    }
    // What one place makes, for adding up parts.
    fn made(&self, p: Id) -> Vec<&'static str> {
        match self.nodes.recipe(p) {
            Some(r) => r.outputs.keys().map(|k| k.as_str()).collect(),
            None if self.extractor(p) => self.nodes.product(p).into_iter().collect(),
            None => Vec::new(),
        }
    }

    pub fn remove(&self, names: &[String]) -> Removal {
        let gone: HashSet<&str> = names.iter().map(|n| &**n).collect();
        let ids: HashSet<Id> = names
            .iter()
            .filter_map(|n| self.nodes.index.get(&**n).copied())
            .collect();
        let usual = self.usual();
        let world = self.nodes.world;
        let (mut off, mut dark) = (ids.clone(), HashSet::new());
        if world.wires.as_ref().is_some_and(|w| !w.is_empty()) {
            let (before, after) = (self.circuits(&HashSet::new()), self.circuits(&gone));
            for &p in &self.list {
                let name = self.nodes.names[p as usize];
                if !self.generator(p)
                    && before.contains(name)
                    && !after.contains(name)
                    && !ids.contains(&p)
                {
                    dark.insert(p);
                    off.insert(p);
                }
            }
        }
        let now = side(self.nodes, &self.list, Some(&ids), Some(&self.base));
        let Settled { can, reason } = self.settle(&now, &off);
        let mut effects: Vec<Effect> = Vec::new();
        let mut level = self.level.clone();
        let mut drain: HashMap<Part, f64> = HashMap::new();
        for &p in &self.list {
            let at = p as usize;
            let from = self.level[at];
            if ids.contains(&p) {
                level[at] = 0.0;
                continue;
            }
            let (was, is) = (usual.can[at], can[at]);
            let cut = reason.get(&p).copied();
            let mut to = if was > 1e-6 {
                from * (is / was).min(1.0)
            } else {
                from
            };
            let mut why = cut.map_or(Reason::Supply, |r| r.why);
            if dark.contains(&p) {
                why = Reason::Power;
                to = 0.0;
            }
            // Only a machine that goes without can use what is set free.
            if is > was + 0.02 && from < 0.85 && self.nodes.state(p).why == Why::Short {
                let more = if was > 1e-6 { from * is / was } else { is };
                to = from.max(more).min(1.0);
                why = Reason::Gain;
            }
            level[at] = to;
            if (from - to).abs() < 0.01 {
                continue;
            }
            effects.push(Effect {
                id: self.nodes.names[at].to_owned(),
                from,
                to,
                why,
                item: cut.filter(|_| why != Reason::Gain).map(|r| r.item),
                minutes: 0.0,
                place: p,
            });
            if let Some(r) = cut.filter(|_| why == Reason::Supply) {
                for e in now.supply[at].iter().filter(|e| e.item == r.item) {
                    for v in &e.stores {
                        *drain.entry((*v, e.item)).or_insert(0.0) +=
                            (r.want * from - r.got).max(0.0);
                    }
                }
            }
        }
        // Stock along the way delays each machine, and so everything after it.
        if effects.len() < 400 {
            let by_id: HashMap<Id, usize> = effects
                .iter()
                .enumerate()
                .map(|(i, e)| (e.place, i))
                .collect();
            let delays: Vec<f64> = effects
                .iter()
                .map(|e| {
                    let mut seen = vec![e.place];
                    self.delay(e, &mut seen, &effects, &by_id, &now, &drain, &ids)
                })
                .collect();
            for (e, n) in effects.iter_mut().zip(delays) {
                e.minutes = n;
            }
        }
        let mut parts = Amounts::new();
        for &p in &self.list {
            let change = level[p as usize] - self.lv(p);
            if change.abs() < 1e-6 {
                continue;
            }
            for id in self.made(p) {
                *parts.entry(id).or_insert(0.0) += self.rate_of(p, id) * change;
            }
            for e in &self.base.supply[p as usize] {
                *parts.entry(e.item).or_insert(0.0) -= self.wants(p, e.item) * change;
            }
        }
        parts.retain(|_, n| n.abs() >= 0.05);
        let plants = ids
            .iter()
            .any(|i| self.nodes.place(*i).is_some() && self.generator(*i))
            || effects.iter().any(|e| self.generator(e.place));
        let all = || 0..world.places.len() as Id;
        let used = |p: Id| self.draw(p);
        let power = plants.then(|| Supply {
            made_before: all().fold(0.0, |n, p| n + capacity(self.nodes.at(p))),
            used_before: all().fold(0.0, |n, p| n + used(p)),
            made: all().filter(|p| !ids.contains(p)).fold(0.0, |n, p| {
                let share = if self.generator(p) && self.works(p) && self.lv(p) != 0.0 {
                    level[p as usize] / self.lv(p)
                } else {
                    1.0
                };
                n + capacity(self.nodes.at(p)) * share
            }),
            used: all()
                .filter(|p| !off.contains(p))
                .fold(0.0, |n, p| n + used(p)),
        });
        effects.sort_by(|a, b| (b.from - b.to).total_cmp(&(a.from - a.to)));
        Removal {
            effects,
            parts,
            power,
        }
    }
    #[allow(clippy::too_many_arguments)]
    fn delay(
        &self,
        e: &Effect,
        seen: &mut Vec<Id>,
        effects: &[Effect],
        by_id: &HashMap<Id, usize>,
        now: &Side,
        drain: &HashMap<Part, f64>,
        ids: &HashSet<Id>,
    ) -> f64 {
        if e.why != Reason::Supply {
            return 0.0;
        }
        let at = e.place as usize;
        let Some(row) = now.supply[at].iter().find(|v| Some(v.item) == e.item) else {
            return 0.0;
        };
        let own = row.stores.iter().fold(0.0, |n, v| {
            let pull = drain.get(&(*v, row.item)).copied().unwrap_or(0.0);
            n + if pull != 0.0 {
                self.held(*v, row.item) / pull
            } else {
                0.0
            }
        });
        let first = self.base.supply[at].iter().find(|v| v.item == row.item);
        let mut soonest: Option<f64> = None;
        for m in first.map_or(&[][..], |f| &f.makers) {
            let start = if ids.contains(m) || !row.makers.contains(m) {
                Some(0.0)
            } else {
                let next = by_id.get(m).map(|i| &effects[*i]);
                next.filter(|f| f.to < f.from && !seen.contains(m))
                    .map(|f| {
                        seen.push(*m);
                        let n = self.delay(f, seen, effects, by_id, now, drain, ids);
                        seen.pop();
                        n
                    })
            };
            if let Some(n) = start {
                soonest = Some(soonest.map_or(n, |s| s.min(n)));
            }
        }
        own + soonest.unwrap_or(0.0)
    }
    fn draw(&self, id: Id) -> f64 {
        let (p, info) = (self.nodes.at(id), &self.nodes.info[id as usize]);
        match info.machine {
            Some(m) if p.paused != Some(true) && (p.recipe.is_some() || info.extractor) => {
                m.power * (p.clock / 100.0).powf(m.exponent) * p.boost.powi(2)
            }
            _ => 0.0,
        }
    }

    // What moves right now, as opposed to what could.
    fn flowing(&self) -> Shared {
        self.share(
            &self.base.supply,
            |p, item| self.rate_of(p, item) * self.lv(p),
            |p, item| self.wants(p, item) * self.lv(p),
        )
    }
    // Parts that no machine uses: what goes to storage or the sink, and what
    // backed up machines would make if someone took it.
    pub fn spares(&self) -> Vec<Spare> {
        let usual = self.usual();
        let left = self.flowing().left;
        let mut list = Vec::new();
        for &p in &self.list {
            if self.nodes.at(p).paused == Some(true) || self.generator(p) {
                continue;
            }
            let made = match self.nodes.recipe(p) {
                Some(_) => self.made(p),
                None => self.nodes.product(p).into_iter().collect(),
            };
            let now = self.lv(p);
            for item in made {
                let full = self.rate_of(p, item);
                let idle = if self.nodes.state(p).why == Why::Full {
                    (usual.can[p as usize] - now).max(0.0) * full
                } else {
                    0.0
                };
                // Something outside what the save explains takes the rest.
                // What a train or truck takes away is used somewhere else.
                let ends = self.net().partners(p, item, false).list;
                let shipped = ends
                    .iter()
                    .any(|v| self.kind(v.place) == Some(Kind::Station));
                let loose = if shipped {
                    0.0
                } else {
                    left.get(&(p, item)).copied().unwrap_or(full * now)
                };
                let rate = idle + loose;
                if rate > 0.05 {
                    list.push(Spare {
                        place: p,
                        item,
                        rate,
                        idle,
                    });
                }
            }
        }
        list
    }
    fn kind(&self, p: Id) -> Option<Kind> {
        self.nodes.at(p).kind
    }
    // Where stock is heading if everything carries on as in the last five minutes.
    pub fn forecasts(&self) -> Vec<Forecast> {
        let Shared { got, left } = self.flowing();
        let (mut change, mut flow): (HashMap<Part, f64>, HashMap<Part, f64>) = Default::default();
        let mut vague: HashSet<Part> = HashSet::new();
        let stored = |k: Option<Kind>| matches!(k, Some(Kind::Storage | Kind::Station));
        for &p in &self.list {
            for item in self.made(p).into_iter().filter(|i| !fluid(i)) {
                let found = self.net().partners(p, item, false).list;
                let ends: Vec<Id> = found
                    .iter()
                    .map(|v| v.place)
                    .filter(|v| stored(self.kind(*v)) && self.nodes.at(*v).full != Some(true))
                    .collect();
                if ends.is_empty() {
                    continue;
                }
                let total = self.rate_of(p, item) * self.lv(p);
                let spare = left.get(&(p, item)).copied().unwrap_or(total);
                let other = ends
                    .iter()
                    .any(|v| self.kind(*v) == Some(Kind::Station) || sink(self.nodes.at(*v)));
                for v in &ends {
                    *change.entry((*v, item)).or_insert(0.0) += spare / ends.len() as f64;
                    *flow.entry((*v, item)).or_insert(0.0) += total / ends.len() as f64;
                    if other {
                        vague.insert((*v, item));
                    }
                }
            }
            for e in self.base.supply[p as usize]
                .iter()
                .filter(|e| !fluid(e.item))
            {
                let want = self.wants(p, e.item) * self.lv(p);
                let short = want - got.get(&(p, e.item)).copied().unwrap_or(0.0);
                let stocked: Vec<Id> = e
                    .stores
                    .iter()
                    .copied()
                    .filter(|v| self.held(*v, e.item) > 0.0)
                    .collect();
                for v in &stocked {
                    *change.entry((*v, e.item)).or_insert(0.0) += -short / stocked.len() as f64;
                    *flow.entry((*v, e.item)).or_insert(0.0) += want / stocked.len() as f64;
                    if e.docks {
                        vague.insert((*v, e.item));
                    }
                }
            }
        }
        let mut drift = Vec::new();
        for (i, p) in self.nodes.world.places.iter().enumerate() {
            let slots = p.slots.unwrap_or(0);
            if p.kind != Some(Kind::Storage) || sink(p) || slots == 0 {
                continue;
            }
            let id = i as Id;
            let held: Vec<(&'static str, f64)> =
                p.output.iter().flatten().map(|(k, n)| (*k, *n)).collect();
            // A belt or train beyond it may take stock the save gives no rate for.
            let linked = |up: bool| {
                held.iter().any(|(item, _)| {
                    let found = self.net().partners(id, item, up).list;
                    found.iter().any(|v| stored(self.kind(v.place)))
                })
            };
            let beyond = linked(false) || linked(true);
            for &(name, have) in &held {
                let stack = item(name).map_or(100.0, |i| i.stack);
                let room =
                    p.spare.unwrap_or(0) as f64 * stack + (have / stack).ceil() * stack - have;
                let rate = change.get(&(id, name)).copied().unwrap_or(0.0);
                let through = flow.get(&(id, name)).copied().unwrap_or(0.0);
                // Too close to call from rates that are themselves estimates.
                let even = rate.abs() < (0.05 * through).max(0.5);
                let (kind, minutes) = if p.full == Some(true) {
                    ("full", None)
                } else if vague.contains(&(id, name)) || beyond {
                    ("unknown", None)
                } else if even {
                    ("steady", None)
                } else if rate > 0.0 {
                    ("fills", Some(room / rate))
                } else {
                    ("empties", Some(have / -rate))
                };
                drift.push(Forecast {
                    id: p.id.clone(),
                    item: name,
                    have,
                    room,
                    rate,
                    kind,
                    minutes,
                });
            }
        }
        drift
    }
    pub fn power(&self) -> Power {
        let all = || 0..self.nodes.world.places.len() as Id;
        Power {
            made: all().fold(0.0, |n, p| n + capacity(self.nodes.at(p))),
            used: all().fold(0.0, |n, p| n + self.draw(p) * self.lv(p)),
        }
    }
}
fn level_of(nodes: &Nodes, id: Id) -> f64 {
    let (p, info) = (nodes.at(id), &nodes.info[id as usize]);
    if p.paused == Some(true) || p.tripped == Some(true) {
        return 0.0;
    }
    if let Some(n) = p.efficiency {
        return n / 100.0;
    }
    let idle = p.kind == Some(Kind::Machine) && p.recipe.is_none() && !info.extractor;
    if p.running == Some(false) || idle {
        0.0
    } else {
        1.0
    }
}
fn inputs(nodes: &Nodes, net: &Graph, p: Id) -> Vec<&'static str> {
    if let Some(r) = nodes.recipe(p) {
        return r.inputs.keys().map(|k| k.as_str()).collect();
    }
    if !nodes.info[p as usize].generator {
        return Vec::new();
    }
    let place = nodes.at(p);
    let loaded = place
        .input
        .iter()
        .flatten()
        .map(|v| *v.0)
        .find(|id| *id != WATER);
    let fuel = loaded.or_else(|| ENERGY.iter().map(|e| e.0).find(|id| net.takes(p, id)));
    fuel.into_iter()
        .chain((water(&place.class) > 0.0).then_some(WATER))
        .collect()
}
fn side<'a, 'n>(
    nodes: &'n Nodes<'a>,
    list: &[Id],
    without: Option<&HashSet<Id>>,
    first: Option<&Side>,
) -> Side<'a, 'n> {
    let net = Graph::new(nodes, without);
    let count = nodes.world.places.len();
    let mut supply: Vec<Vec<Edge>> = (0..count).map(|_| Vec::new()).collect();
    let mut outlets: Vec<Vec<Outlet>> = (0..count).map(|_| Vec::new()).collect();
    let works = |v: Id| nodes.info[v as usize].works;
    for &p in list {
        if without.is_some_and(|w| w.contains(&p)) {
            continue;
        }
        let at = p as usize;
        for (i, item) in inputs(nodes, &net, p).into_iter().enumerate() {
            let found = net.partners(p, item, true).list;
            // Cutting a belt never opens a new way in.
            let was = first.and_then(|f| f.supply[at].get(i));
            let (mut makers, mut stores, mut docks) = (Vec::new(), Vec::new(), false);
            for v in found.iter().map(|v| v.place) {
                let place = nodes.at(v);
                if works(v) && net.gives(v, item) && was.is_none_or(|w| w.makers.contains(&v)) {
                    makers.push(v);
                }
                if place.kind == Some(Kind::Storage)
                    && !sink(place)
                    && was.is_none_or(|w| w.stores.contains(&v))
                {
                    stores.push(v);
                }
                docks |= place.kind == Some(Kind::Station);
            }
            docks &= was.is_none_or(|w| w.docks);
            supply[at].push(Edge {
                item,
                makers,
                docks,
                stores,
            });
        }
        for item in nodes.recipe(p).iter().flat_map(|r| r.outputs.keys()) {
            let found = net.partners(p, item, false).list;
            let to = || found.iter().map(|v| v.place);
            outlets[at].push(Outlet {
                item,
                users: to().filter(|v| works(*v) && net.takes(*v, item)).collect(),
                open: to().any(|v| matches!(nodes.at(v).kind, Some(Kind::Storage | Kind::Station))),
            });
        }
    }
    Side {
        net,
        supply,
        outlets,
    }
}
