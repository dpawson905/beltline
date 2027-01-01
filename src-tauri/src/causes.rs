//! Follows a machine that is waiting back to whatever it is really waiting for.
//! The same rules as `src/world/causes.ts`.

use crate::catalog::{catalog, envelope, fluid, fmt, humanize, name_of};
use crate::graph::{Graph, Id, Nodes, Reach, Why};
use crate::world::{Kind, Place};
use indexmap::IndexMap;
use serde::Serialize;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

#[derive(Serialize, Clone)]
pub struct Step {
    id: String,
    title: String,
    text: String,
}
#[derive(Serialize)]
pub struct Route {
    steps: Vec<Step>,
    pub trail: Vec<String>,
}
#[derive(Serialize)]
pub struct Cause {
    pub key: String,
    pub kind: &'static str,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<&'static str>,
    pub title: String,
    pub text: String,
    pub fix: String,
    pub sure: bool,
    pub calm: bool,
    pub affected: Vec<String>,
    pub routes: IndexMap<String, Route>,
}
#[derive(Clone, Default)]
struct Root {
    key: String,
    kind: &'static str,
    id: Option<Id>,
    item: Option<&'static str>,
    title: String,
    text: String,
    fix: String,
    sure: bool,
}
#[derive(Clone)]
struct Trace {
    root: Rc<Root>,
    steps: Vec<Step>,
    trail: Vec<Id>,
    short: bool,
}

pub fn name_of_place(p: &Place) -> String {
    if let Some(l) = &p.label {
        return l.clone();
    }
    if let Some(e) = envelope(&p.class) {
        return e.name.clone();
    }
    if p.class.contains("ConveyorAttachment") {
        for (part, name) in [
            ("SplitterProgrammable", "Programmable Splitter"),
            ("SplitterSmart", "Smart Splitter"),
            ("Splitter", "Splitter"),
            ("MergerPriority", "Priority Merger"),
            ("Merger", "Merger"),
        ] {
            if p.class.contains(part) {
                return name.into();
            }
        }
    }
    humanize(&p.class)
}
fn gap(a: &Place, b: &Place) -> f64 {
    distance(&a.at, &b.at)
}
pub fn distance(a: &[f64; 3], b: &[f64; 3]) -> f64 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt()
}
fn many(n: usize, one: &str, more: &str) -> String {
    if n == 1 {
        format!("One {one}")
    } else {
        format!("{n} {more}")
    }
}
// Names in the order the screens sort them: signs, then digits, then letters.
fn collate(s: &str) -> Vec<(u8, char)> {
    s.chars()
        .map(|c| {
            let group = if c.is_alphabetic() {
                2
            } else {
                c.is_ascii_digit() as u8
            };
            (group, c.to_ascii_lowercase())
        })
        .collect()
}

struct Finder<'a, 'n> {
    net: &'n Graph<'a, 'n>,
    nodes: &'n Nodes<'a>,
    memo: RefCell<HashMap<Id, Trace>>,
}
type Stack = HashSet<Id>;
impl Finder<'_, '_> {
    fn label(&self, p: Id) -> String {
        let place = self.nodes.at(p);
        let name = name_of_place(place);
        match self.nodes.product(p) {
            Some(item)
                if place.kind == Some(Kind::Machine) && !self.nodes.info[p as usize].extractor =>
            {
                format!("{name} ({})", name_of(item))
            }
            _ => name,
        }
    }
    fn place_name(&self, p: Id) -> String {
        name_of_place(self.nodes.at(p))
    }
    fn near(&self, p: Id, list: &[Reach], keep: impl Fn(Id) -> bool) -> Vec<Reach> {
        let here = self.nodes.at(p);
        let mut rows: Vec<Reach> = list.iter().filter(|v| keep(v.place)).cloned().collect();
        rows.sort_by(|a, b| {
            let away = |v: &Reach| gap(here, self.nodes.at(v.place));
            a.trail
                .len()
                .cmp(&b.trail.len())
                .then(away(a).total_cmp(&away(b)))
        });
        rows
    }
    fn step(&self, p: Id, text: &str) -> Step {
        Step {
            id: self.nodes.names[p as usize].to_owned(),
            title: self.label(p),
            text: text.to_owned(),
        }
    }
    fn finish(&self, p: Id, mut root: Root, step: &str, trail: &[Id]) -> Trace {
        let id = root.id.unwrap_or(p);
        root.id = Some(id);
        if root.key.is_empty() {
            root.key = format!("{}:{}", root.kind, self.nodes.names[id as usize]);
        }
        let mut steps = vec![self.step(p, step)];
        if id != p {
            steps.push(self.step(id, &root.text));
        }
        Trace {
            root: Rc::new(root),
            steps,
            trail: trail.to_vec(),
            short: false,
        }
    }
    fn trace(&self, p: Id, stack: &Stack) -> Trace {
        if let Some(known) = self.memo.borrow().get(&p) {
            return known.clone();
        }
        let mut inner = stack.clone();
        inner.insert(p);
        let result = self.solve(p, &inner);
        // A result found while inside a loop depends on where the loop was entered.
        if result.root.kind != "loop" || stack.is_empty() {
            self.memo.borrow_mut().insert(p, result.clone());
        }
        result
    }
    fn then(&self, p: Id, step: &str, next: &Reach, stack: &Stack, short: bool) -> Trace {
        let t = self.trace(next.place, stack);
        let mut steps = vec![self.step(p, step)];
        steps.extend(t.steps);
        let mut trail = next.trail.to_vec();
        trail.extend(t.trail);
        Trace {
            root: t.root,
            steps,
            trail,
            short: short || t.short,
        }
    }
    fn solve(&self, p: Id, stack: &Stack) -> Trace {
        let name = self.label(p);
        let s = self.nodes.state(p);
        let (root, step) = match s.why {
            Why::Short => {
                let mut t = self.short(p, s.item, stack);
                t.short = true;
                return t;
            }
            Why::Full => return self.full(p, s.item, stack),
            Why::Paused => (
                Root {
                    kind: "paused",
                    title: format!("{name} is switched off"),
                    text: "It is on standby, so it makes nothing.".into(),
                    fix: "Turn standby off in game if it should run.".into(),
                    sure: true,
                    ..Default::default()
                },
                "On standby.",
            ),
            Why::NoRecipe => (
                Root {
                    kind: "no-recipe",
                    title: format!("{name} has no recipe"),
                    text: "Parts may arrive, but it does not know what to make.".into(),
                    fix: "Choose its recipe in game.".into(),
                    sure: true,
                    ..Default::default()
                },
                "No recipe chosen.",
            ),
            Why::Fuse => (
                Root {
                    kind: "fuse",
                    // One fuse stops a whole circuit, so it counts as one cause.
                    key: "fuse".into(),
                    title: "A fuse has tripped".into(),
                    text: "The circuit used more power than it makes, so everything on it stopped."
                        .into(),
                    fix: "Add power or switch something off. Then reset the fuse at a generator or switch."
                        .into(),
                    sure: true,
                    ..Default::default()
                },
                "Its circuit has no power.",
            ),
            Why::Power => (
                Root {
                    kind: "power",
                    title: format!("{name} has no power line"),
                    text: "No wire is connected to it in this save.".into(),
                    fix: "Connect it to a power pole.".into(),
                    sure: true,
                    ..Default::default()
                },
                "No power line.",
            ),
            Why::Well | Why::Unclear => (
                Root {
                    kind: "unclear",
                    title: format!(
                        "{name} runs at {}%",
                        fmt(self.nodes.at(p).efficiency.unwrap_or(0.0), 0)
                    ),
                    text: "It has parts and room right now. It may have just recovered, or its supply comes in bursts."
                        .into(),
                    fix: "Watch it for a few minutes, or check a later save.".into(),
                    ..Default::default()
                },
                "Waiting now and then, for no reason this save shows.",
            ),
        };
        self.finish(p, root, step, &[])
    }
    fn short(&self, p: Id, item: &'static str, stack: &Stack) -> Trace {
        let (nodes, what, name) = (self.nodes, name_of(item), self.label(p));
        let step = format!("Short of {what}.");
        // Something it cannot use sits on a belt that leads only to it.
        if let Some(r) = nodes.recipe(p) {
            for &b in &self.net.up[p as usize] {
                let Some(load) = nodes.path(b).and_then(|v| v.items.as_ref()) else {
                    continue;
                };
                if let Some(wrong) = load.keys().find(|id| !r.inputs.contains_key(**id)) {
                    let it = name_of(wrong);
                    return self.finish(
                        p,
                        Root {
                            kind: "wrong-part",
                            item: Some(wrong),
                            title: format!("{it} blocks {name}"),
                            text: format!("{it} lies on the belt into it, and it cannot use that. Nothing behind it gets through."),
                            fix: format!("Clear the belt, then keep {it} off it with a smart splitter or a separate belt."),
                            sure: true,
                            ..Default::default()
                        },
                        &format!("{it} is stuck at its input."),
                        &[b],
                    );
                }
            }
        }
        let found = self.net.partners(p, item, true);
        if !found.joined {
            return self.finish(
                p,
                Root {
                    kind: "no-feed",
                    item: Some(item),
                    title: format!("Nothing feeds {name}"),
                    text: format!(
                        "No {} brings {what} to it.",
                        if fluid(item) { "pipe" } else { "belt" }
                    ),
                    fix: format!("Connect a supply of {what}, or fill it by hand."),
                    sure: true,
                    ..Default::default()
                },
                &step,
                &[],
            );
        }
        let works = |v: Id| nodes.info[v as usize].works;
        let why = |v: &Reach| nodes.state(v.place).why;
        let makers = self.near(p, &found.list, |v| works(v) && self.net.gives(v, item));
        let sick: Vec<&Reach> = makers
            .iter()
            .filter(|m| !matches!(why(m), Why::Well | Why::Full))
            .collect();
        // Most lost output first. Nearest among equals.
        let lost = |m: &Reach| {
            (100.0 - nodes.at(m.place).efficiency.unwrap_or(0.0))
                * nodes.yields(m.place, item).unwrap_or(1.0)
        };
        let open = sick.iter().filter(|m| !stack.contains(&m.place)).copied();
        if let Some(worst) = open.reduce(|a, b| if lost(b) > lost(a) + 1e-6 { b } else { a }) {
            let also = match sick.len() {
                1 => String::new(),
                n => format!(
                    " {} more that make it {} held up too.",
                    n - 1,
                    if n == 2 { "is" } else { "are" }
                ),
            };
            let maker = self.place_name(worst.place).to_lowercase();
            let text = format!("Short of {what}. The {maker} making it is held up.{also}");
            return self.then(p, &text, worst, stack, true);
        }
        if !sick.is_empty() {
            return self.finish(
                p,
                Root {
                    kind: "loop",
                    item: Some(item),
                    title: format!("A loop around {name} ran dry"),
                    text: format!(
                        "It needs {what}, and the machines making {what} need what it makes."
                    ),
                    fix: format!("Put some {what} in by hand to start the loop again."),
                    ..Default::default()
                },
                &step,
                &[],
            );
        }
        let of = |k: Kind| self.near(p, &found.list, |v| nodes.at(v).kind == Some(k));
        let Some(maker) = makers.first() else {
            let (stores, docks) = (of(Kind::Storage), of(Kind::Station));
            let stock = |v: &Reach| {
                nodes
                    .at(v.place)
                    .output
                    .as_ref()
                    .and_then(|o| o.get(item))
                    .is_some_and(|n| *n > 0.0)
            };
            if let Some(stocked) = stores.iter().find(|v| stock(v)) {
                return self.between(p, item, stocked.place, &stocked.trail, &step);
            }
            if let Some(dock) = docks.first() {
                return self.finish(
                    p,
                    Root {
                        kind: "station-empty",
                        id: Some(dock.place),
                        item: Some(item),
                        title: format!("No {what} arriving at {}", self.place_name(dock.place)),
                        text: format!("The platform is the only source of {what} here, and it does not bring enough."),
                        fix: format!("Check that a train or truck loads {what} and stops here. Add one if they already run full."),
                        ..Default::default()
                    },
                    &step,
                    &dock.trail,
                );
            }
            if let Some(store) = stores.first() {
                return self.finish(
                    p,
                    Root {
                        kind: "empty-storage",
                        id: Some(store.place),
                        item: Some(item),
                        title: format!("The {what} container ran empty"),
                        text: "It feeds this line, but nothing refills it.".into(),
                        fix: format!(
                            "Connect a machine that makes {what}, or fill the container again."
                        ),
                        sure: true,
                        ..Default::default()
                    },
                    &step,
                    &store.trail,
                );
            }
            return self.finish(
                p,
                Root {
                    kind: "no-source",
                    item: Some(item),
                    title: format!("No source of {what} for {name}"),
                    text: format!("Its belts lead back to nothing that makes {what}."),
                    fix: format!("Follow its input belt. Look for a gap, or connect something that makes {what}."),
                    ..Default::default()
                },
                &step,
                &[],
            );
        };
        // Every maker does its job. Either that is too little, or it gets lost on the way.
        if let Some(own) = nodes.need(p, item).filter(|n| *n != 0.0) {
            let caps = maker
                .trail
                .iter()
                .filter_map(|id| nodes.path(*id)?.capacity);
            if let Some(cap) = caps.into_iter().find(|c| *c < own - 0.01) {
                let tier = catalog().belts.iter().position(|n| *n >= own - 0.01);
                return self.finish(
                    p,
                    Root {
                        kind: "slow-belt",
                        item: Some(item),
                        title: format!(
                            "The {} to {name} is too slow",
                            if fluid(item) { "pipe" } else { "belt" }
                        ),
                        text: format!(
                            "It needs {} {what}/min, but one piece on the way carries only {}.",
                            fmt(own, 2),
                            fmt(cap, 2)
                        ),
                        fix: match tier {
                            Some(t) if !fluid(item) => {
                                format!("Upgrade that line to Mk.{}.", t + 1)
                            }
                            _ => "Split the work over more machines.".into(),
                        },
                        sure: true,
                        ..Default::default()
                    },
                    &step,
                    &maker.trail,
                );
            }
        }
        if let Some(w) = makers.iter().find(|m| why(m) == Why::Full) {
            return self.between(p, item, w.place, &w.trail, &step);
        }
        let mut users: indexmap::IndexSet<Id> = Default::default();
        for m in &makers {
            for u in self.net.partners(m.place, item, false).list.iter() {
                if works(u.place) && self.net.takes(u.place, item) {
                    users.insert(u.place);
                }
            }
        }
        let made = makers.iter().fold(0.0, |n, m| {
            n + nodes.yields(m.place, item).unwrap_or(f64::NAN)
        });
        let wanted = users
            .iter()
            .fold(0.0, |n, u| n + nodes.need(*u, item).unwrap_or(f64::NAN));
        let counted = made.is_finite() && wanted.is_finite();
        if counted && made >= wanted * 0.995 {
            return self.between(p, item, maker.place, &maker.trail, &step);
        }
        let anchor = makers
            .iter()
            .map(|m| nodes.names[m.place as usize])
            .min_by_key(|n| collate(n))
            .unwrap_or("");
        let n = makers.len();
        self.finish(
            p,
            Root {
                kind: "short-supply",
                key: format!("short-supply:{item}:{anchor}"),
                id: Some(maker.place),
                item: Some(item),
                title: format!("Not enough {what}"),
                text: if counted {
                    format!(
                        "{} {}/min at full speed. Everything connected wants {}/min.",
                        many(n, "machine makes", "machines make"),
                        fmt(made, 2),
                        fmt(wanted, 2)
                    )
                } else {
                    format!(
                        "{} at full speed, and the machines on that line still want more.",
                        many(n, "source runs", "sources run")
                    )
                },
                fix: if counted {
                    format!(
                        "Add {}/min more {what}, or lower the clock on the machines that use it.",
                        fmt(wanted - made, 2)
                    )
                } else {
                    format!("Add another source of {what}, or raise its clock.")
                },
                sure: false,
            },
            &step,
            &maker.trail,
        )
    }
    fn between(&self, p: Id, item: &'static str, source: Id, trail: &[Id], step: &str) -> Trace {
        let (what, from) = (name_of(item), self.label(source));
        let direct = !fluid(item) && trail.iter().all(|id| self.nodes.path(*id).is_some());
        self.finish(
            p,
            Root {
                kind: "between",
                // Neighbors on the same line share one cause.
                key: format!("between:{item}:{}", self.nodes.names[source as usize]),
                item: Some(item),
                title: format!("{what} does not get through to {}", self.label(p)),
                text: if direct {
                    format!("{from} makes enough, and its line leads straight here. It may have started again just before this save.")
                } else {
                    format!("{from} has {what} to give, but too little reaches it. Something on the way holds it back.")
                },
                fix: if direct {
                    "Look for a gap in the line. If parts are moving again, nothing is left to fix."
                } else {
                    "Follow the highlighted line. Look for a belt slower than the rest, a splitter that favors another branch, or a mixed belt."
                }
                .into(),
                ..Default::default()
            },
            step,
            trail,
        )
    }
    fn full(&self, p: Id, item: &'static str, stack: &Stack) -> Trace {
        let (nodes, what, name) = (self.nodes, name_of(item), self.label(p));
        let step = format!("Full of {what}.");
        let found = self.net.partners(p, item, false);
        if !found.joined || found.list.is_empty() {
            return self.finish(
                p,
                Root {
                    kind: "no-exit",
                    item: Some(item),
                    title: format!("{what} has nowhere to go"),
                    text: format!(
                        "{name} is full, and its output leads to no machine or container."
                    ),
                    fix: format!("Connect the {what} output to something that uses or stores it."),
                    sure: !found.joined,
                    ..Default::default()
                },
                &step,
                &[],
            );
        }
        let users = self.near(p, &found.list, |v| {
            nodes.info[v as usize].works && self.net.takes(v, item)
        });
        let hungry = |u: &Reach| {
            let s = nodes.state(u.place);
            s.why == Why::Short && s.item == item
        };
        let held: Vec<&Reach> = users
            .iter()
            // One that waits for this very item means the trouble lies in between.
            .filter(|u| {
                !stack.contains(&u.place)
                    && !matches!(nodes.state(u.place).why, Why::Well | Why::Unclear)
                    && !hungry(u)
            })
            .collect();
        // A stopped user explains more than one that is only full itself.
        let first = held
            .iter()
            .find(|u| nodes.state(u.place).why != Why::Full)
            .or(held.first());
        if let Some(first) = first {
            let taker = self.place_name(first.place).to_lowercase();
            let text = format!("Full of {what}. The {taker} that takes it is held up.");
            return self.then(p, &text, first, stack, false);
        }
        if let Some(u) = users.iter().find(|u| hungry(u)) {
            let mut t = self.between(u.place, item, p, &u.trail, &format!("Short of {what}."));
            t.steps.insert(0, self.step(p, &step));
            t.short = true;
            return t;
        }
        let of = |k: Kind| self.near(p, &found.list, |v| nodes.at(v).kind == Some(k));
        let (stores, docks) = (of(Kind::Storage), of(Kind::Station));
        let packed = stores.iter().find(|v| nodes.at(v.place).full == Some(true));
        if let (true, None, Some(dock)) = (users.is_empty(), packed, docks.first()) {
            return self.finish(
                p,
                Root {
                    kind: "station-full",
                    id: Some(dock.place),
                    item: Some(item),
                    title: format!("Too much {what} at {}", self.place_name(dock.place)),
                    text: "Parts reach the platform faster than they are taken away.".into(),
                    fix: "Check that the train or truck still runs. Add another if it always leaves full.".into(),
                    sure: nodes.at(dock.place).full == Some(true),
                    ..Default::default()
                },
                &step,
                &dock.trail,
            );
        }
        if let Some(store) = packed {
            return self.finish(
                p,
                Root {
                    kind: "full-storage",
                    id: Some(store.place),
                    item: Some(item),
                    title: format!("Storage is full of {what}"),
                    text: format!(
                        "{} has no room left, so the line behind it waits.",
                        self.place_name(store.place)
                    ),
                    fix: format!(
                        "Use some {what}, add storage, or send the extra to an AWESOME Sink."
                    ),
                    sure: true,
                    ..Default::default()
                },
                &step,
                &store.trail,
            );
        }
        self.finish(
            p,
            Root {
                kind: "surplus",
                // Makers of one item for the same users are one story.
                key: format!("surplus:{item}"),
                item: Some(item),
                title: format!("More {what} than needed"),
                text:
                    "Everything that uses it has enough, so the machines making it wait their turn."
                        .into(),
                fix: format!("Nothing is wrong. You have {what} to spare for something new."),
                ..Default::default()
            },
            &step,
            &found.list[0].trail,
        )
    }
}

pub fn find(net: &Graph) -> Vec<Cause> {
    let nodes = net.nodes;
    if nodes.world.source == "blueprint" {
        return Vec::new();
    }
    let finder = Finder {
        net,
        nodes,
        memo: RefCell::default(),
    };
    let mut groups: IndexMap<String, Cause> = IndexMap::new();
    for p in 0..nodes.world.places.len() as Id {
        if !nodes.info[p as usize].works || nodes.state(p).why == Why::Well {
            continue;
        }
        let id = nodes.names[p as usize].to_owned();
        let t = finder.trace(p, &Stack::new());
        let calm = !t.short && matches!(t.root.kind, "surplus" | "full-storage" | "station-full");
        let mut seen = HashSet::new();
        let trail: Vec<Id> = t.trail.into_iter().filter(|i| seen.insert(*i)).collect();
        let trail = nodes.text(&trail).into_iter().map(str::to_owned).collect();
        let g = groups.entry(t.root.key.clone()).or_insert_with(|| {
            let r = (*t.root).clone();
            Cause {
                key: r.key,
                kind: r.kind,
                id: nodes.names[r.id.unwrap() as usize].to_owned(),
                item: r.item,
                title: r.title,
                text: r.text,
                fix: r.fix,
                sure: r.sure,
                calm,
                affected: Vec::new(),
                routes: IndexMap::new(),
            }
        });
        g.calm &= calm;
        g.affected.push(id.clone());
        g.routes.insert(
            id,
            Route {
                steps: t.steps,
                trail,
            },
        );
    }
    // A full platform matters when the other end of the track goes without.
    let starved: HashSet<_> = groups
        .values()
        .filter(|g| g.kind == "station-empty")
        .map(|g| g.item)
        .collect();
    let mut list: Vec<Cause> = groups.into_values().collect();
    for g in &mut list {
        if g.kind == "station-full" && starved.contains(&g.item) {
            g.calm = false;
        }
    }
    let rank = |c: &Cause| {
        let weight = match c.kind {
            "fuse" => 1000.0,
            "unclear" => -1000.0,
            _ => 0.0,
        };
        c.affected.len() as f64 + weight + if c.sure { 0.5 } else { 0.0 }
            - if c.calm { 5000.0 } else { 0.0 }
    };
    list.sort_by(|a, b| rank(b).total_cmp(&rank(a)));
    list
}
