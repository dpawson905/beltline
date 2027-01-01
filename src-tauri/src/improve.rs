//! Looks over a whole world for things worth changing. It only advises.
//! The same rules as `src/world/improve.ts`.

use crate::catalog::{catalog, fluid, fmt, machine, name_of};
use crate::causes::{self, Cause, distance as gap, name_of_place};
use crate::flows::{Flows, Forecast, Power};
use crate::graph::{Id, Nodes, Why};
use crate::world::{End, Kind, Line as Track, Path, World, Xyz};
use indexmap::{IndexMap, IndexSet};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Serialize, Default)]
pub struct Advice {
    key: String,
    topic: &'static str,
    title: String,
    text: String,
    fix: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    item: Option<&'static str>,
    at: Xyz,
    reach: f64,
    trail: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    offers: Option<Vec<Offer>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    by: Option<&'static str>,
    weight: f64,
}
/// Machines that send the same part the same way.
#[derive(Serialize)]
pub struct Line {
    item: &'static str,
    rate: f64,
    idle: f64,
    makers: Vec<String>,
    at: Xyz,
}
#[derive(Serialize)]
struct Also {
    item: &'static str,
    rate: f64,
    line: usize,
}
/// A way to get more of a part. Lines are given by their number in the report.
#[derive(Serialize)]
pub struct Offer {
    kind: &'static str,
    line: usize,
    rate: f64,
    away: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    recipe: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    machine: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    count: Option<f64>,
    also: Vec<Also>,
}
#[derive(Serialize)]
struct Machines {
    all: usize,
    well: usize,
}
#[derive(Serialize)]
pub struct Report {
    advice: Vec<Advice>,
    lines: Vec<Line>,
    causes: Vec<Cause>,
    forecasts: Vec<Forecast>,
    power: Power,
    machines: Machines,
}

fn middle(list: &[Xyz]) -> Xyz {
    let mut sum = [0.0; 3];
    for v in list {
        for k in 0..3 {
            sum[k] += v[k];
        }
    }
    sum.map(|n| n / list.len() as f64)
}
fn spread<'x>(at: &Xyz, list: impl IntoIterator<Item = &'x Xyz>) -> f64 {
    list.into_iter().fold(24.0, |n: f64, v| n.max(gap(at, v)))
}
// Halves round up, as on the screens.
fn round(n: f64) -> f64 {
    (n + 0.5).floor()
}
fn meters(n: f64) -> String {
    format!("{} m", fmt(round(n), 2))
}
fn least<'x>(ids: impl Iterator<Item = &'x str>) -> &'x str {
    ids.min().unwrap_or("")
}
fn owned(ids: impl IntoIterator<Item = impl AsRef<str>>) -> Vec<String> {
    ids.into_iter().map(|s| s.as_ref().to_owned()).collect()
}
const NEAR: f64 = 600.0;

fn spare_lines(nodes: &Nodes, flows: &Flows) -> Vec<Line> {
    struct Group {
        makers: Vec<Id>,
        rate: f64,
        idle: f64,
    }
    let mut groups: IndexMap<&'static str, Vec<Group>> = IndexMap::new();
    for s in flows.spares() {
        let ends = flows.net().partners(s.place, s.item, false).list;
        let here = &nodes.at(s.place).at;
        let joins = |m: Id| {
            let other = flows.net().partners(m, s.item, false).list;
            if other.is_empty() {
                return gap(&nodes.at(m).at, here) < 30.0;
            }
            other.iter().any(|v| {
                if ends.is_empty() {
                    v.place == s.place
                } else {
                    ends.iter().any(|e| e.place == v.place)
                }
            })
        };
        let rows = groups.entry(s.item).or_default();
        let mut all = Group {
            makers: vec![s.place],
            rate: s.rate,
            idle: s.idle,
        };
        let mut rest = Vec::new();
        for g in rows.drain(..) {
            if g.makers.iter().any(|m| joins(*m)) {
                all.makers.extend(g.makers);
                all.rate += g.rate;
                all.idle += g.idle;
            } else {
                rest.push(g);
            }
        }
        rest.push(all);
        *rows = rest;
    }
    let mut lines: Vec<Line> = groups
        .into_iter()
        .flat_map(|(item, rows)| rows.into_iter().map(move |g| (item, g)))
        .filter(|(_, g)| g.rate >= 1.0)
        .map(|(item, g)| Line {
            item,
            rate: g.rate,
            idle: g.idle,
            at: middle(&g.makers.iter().map(|m| nodes.at(*m).at).collect::<Vec<_>>()),
            makers: owned(nodes.text(&g.makers)),
        })
        .collect();
    lines.sort_by(|a, b| b.rate.total_cmp(&a.rate));
    lines
}
// Ways to get more of a part from lines that have some to spare.
fn offers_for(known: &HashSet<&str>, lines: &[Line], item: &str, at: &Xyz) -> Vec<Offer> {
    let away = |i: usize| gap(at, &lines[i].at);
    let near: Vec<usize> = (0..lines.len()).filter(|i| away(*i) <= NEAR).collect();
    let mut list: Vec<Offer> = near
        .iter()
        .filter(|i| lines[**i].item == item)
        .map(|&i| Offer {
            kind: "direct",
            line: i,
            rate: lines[i].rate,
            away: away(i),
            recipe: None,
            machine: None,
            count: None,
            also: Vec::new(),
        })
        .collect();
    for r in &catalog().recipes {
        let gives = r.outputs.get(item).copied().unwrap_or(0.0);
        if gives == 0.0 || r.primary() != item {
            continue;
        }
        let locked = if known.is_empty() {
            r.id.contains("Alternate")
        } else {
            !known.contains(&*r.id)
        };
        if locked || machine(&r.machine).is_none() {
            continue;
        }
        // Only its main ingredient decides where the new machines go.
        let mut ranked: Vec<(&'static str, f64, usize)> = Vec::new();
        for (id, n) in &r.inputs {
            let best = near
                .iter()
                .copied()
                .filter(|i| lines[*i].item == id)
                .min_by(|a, b| {
                    let (x, y) = (away(*a), away(*b));
                    x.total_cmp(&y)
                        .then(lines[*b].rate.total_cmp(&lines[*a].rate))
                });
            if let Some(line) = best {
                ranked.push((id, *n, line));
            }
        }
        if ranked.len() < r.inputs.len() || ranked.is_empty() {
            continue;
        }
        let share = |v: &(&str, f64, usize)| lines[v.2].rate / v.1;
        ranked.sort_by(|a, b| share(a).total_cmp(&share(b)));
        let cycles = share(&ranked[0]);
        let rate = cycles * gives;
        if rate < 1.0 {
            continue;
        }
        list.push(Offer {
            kind: "make",
            line: ranked[0].2,
            rate,
            away: away(ranked[0].2),
            recipe: Some(&r.id),
            machine: Some(&r.machine),
            count: Some((cycles / (60.0 / r.seconds) - 0.02).ceil().max(1.0)),
            also: ranked[1..]
                .iter()
                .map(|&(item, n, line)| Also {
                    item,
                    rate: cycles * n,
                    line,
                })
                .collect(),
        });
    }
    list.sort_by(|a, b| {
        (a.kind == "make")
            .cmp(&(b.kind == "make"))
            .then(a.also.len().cmp(&b.also.len()))
            .then(a.away.total_cmp(&b.away))
            .then(b.rate.total_cmp(&a.rate))
    });
    list
}

// A run of belts and lifts without a splitter, merger or machine in between.
struct Run<'a> {
    ids: Vec<&'a str>,
    from: Option<&'a str>,
    to: Option<&'a str>,
    start: Xyz,
    end: Xyz,
    length: f64,
    direct: f64,
    points: Vec<Xyz>,
    item: Option<&'static str>,
}
fn length_of(p: &Path) -> f64 {
    p.points.windows(2).fold(0.0, |n, v| n + gap(&v[1], &v[0]))
}
fn belt_runs(world: &World) -> Vec<Run<'_>> {
    let paths: IndexMap<&str, &Path> = world
        .paths
        .iter()
        .filter(|p| p.kind == Track::Belt)
        .map(|p| (&*p.id, p))
        .collect();
    let (mut up, mut down): (HashMap<&str, &str>, HashMap<&str, &str>) = Default::default();
    for (a, b) in &world.links {
        if paths.contains_key(&**a) {
            down.insert(a, b);
        }
        if paths.contains_key(&**b) {
            up.insert(b, a);
        }
    }
    let mut runs = Vec::new();
    let mut seen: HashSet<&str> = HashSet::new();
    let mut follow = |head: &str| {
        let mut list: Vec<&Path> = Vec::new();
        let mut at = Some(head);
        while let Some((id, p)) = at.and_then(|id| paths.get_key_value(id)) {
            if !seen.insert(id) {
                break;
            }
            list.push(p);
            at = down.get(id).copied();
        }
        let points: Vec<Xyz> = list.iter().flat_map(|p| p.points.iter().copied()).collect();
        if points.len() < 2 {
            return;
        }
        let (start, end) = (points[0], points[points.len() - 1]);
        runs.push(Run {
            from: up.get(&*list[0].id).copied(),
            to: down.get(&*list[list.len() - 1].id).copied(),
            start,
            end,
            points,
            length: list.iter().fold(0.0, |n, p| n + length_of(p)),
            // Belts are mostly laid along the grid, so that is the fair comparison.
            direct: (start[0] - end[0]).abs()
                + (start[1] - end[1]).abs()
                + (start[2] - end[2]).abs(),
            item: list
                .iter()
                .find_map(|p| p.items.as_ref()?.get_index(0).map(|v| *v.0)),
            ids: list.iter().map(|p| &*p.id).collect(),
        });
    };
    for id in paths.keys() {
        if up.get(id).is_none_or(|u| !paths.contains_key(u)) {
            follow(id);
        }
    }
    for id in paths.keys() {
        follow(id);
    }
    runs
}
#[derive(Clone, Copy)]
struct Cross {
    a: usize,
    b: usize,
    at: Xyz,
    clash: bool,
}
// Where two runs pass over, under or through each other.
fn crossings(runs: &[Run]) -> Vec<Cross> {
    const CELL: f64 = 16.0;
    type Piece = (usize, Xyz, Xyz);
    let mut grid: HashMap<(i64, i64), Vec<Piece>> = HashMap::new();
    let mut found: IndexMap<(usize, usize), Cross> = IndexMap::new();
    for (n, run) in runs.iter().enumerate() {
        for v in run.points.windows(2) {
            let (a, b) = (v[0], v[1]);
            if (a[0] - b[0]).hypot(a[1] - b[1]) < 0.05 {
                continue;
            }
            let span = |k: usize| {
                let low = (a[k].min(b[k]) / CELL).floor() as i64;
                low..=(a[k].max(b[k]) / CELL).floor() as i64
            };
            for x in span(0) {
                for y in span(1) {
                    let row = grid.entry((x, y)).or_default();
                    for &(run, oa, ob) in row.iter() {
                        if run == n || found.get(&(run, n)).is_some_and(|c| c.clash) {
                            continue;
                        }
                        let d = (b[0] - a[0]) * (ob[1] - oa[1]) - (b[1] - a[1]) * (ob[0] - oa[0]);
                        if d.abs() < 1e-6 {
                            continue;
                        }
                        let t = ((oa[0] - a[0]) * (ob[1] - oa[1])
                            - (oa[1] - a[1]) * (ob[0] - oa[0]))
                            / d;
                        let u =
                            ((oa[0] - a[0]) * (b[1] - a[1]) - (oa[1] - a[1]) * (b[0] - a[0])) / d;
                        if !(0.001..=0.999).contains(&t) || !(0.001..=0.999).contains(&u) {
                            continue;
                        }
                        let z = a[2] + (b[2] - a[2]) * t;
                        let tall = (z - (oa[2] + (ob[2] - oa[2]) * u)).abs();
                        if tall > 8.0 {
                            continue;
                        }
                        // A belt is about half a meter thick and carries parts of up to one.
                        let clash = tall < 0.4;
                        if clash || !found.contains_key(&(run, n)) {
                            let at = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z];
                            found.insert(
                                (run, n),
                                Cross {
                                    a: run,
                                    b: n,
                                    at,
                                    clash,
                                },
                            );
                        }
                    }
                    row.push((n, a, b));
                }
            }
        }
    }
    found.into_values().collect()
}
fn clusters<T: Copy>(list: &[T], spot: impl Fn(T) -> Xyz, reach: f64) -> Vec<Vec<T>> {
    let spots: Vec<Xyz> = list.iter().map(|v| spot(*v)).collect();
    let mut left = vec![true; list.len()];
    let mut result = Vec::new();
    for first in 0..list.len() {
        if !std::mem::take(&mut left[first]) {
            continue;
        }
        let mut group = vec![first];
        let mut i = 0;
        while i < group.len() {
            for o in 0..list.len() {
                if left[o]
                    && gap(&spots[group[i]], &spots[o]) < reach
                    && gap(&spots[first], &spots[o]) < reach * 2.0
                {
                    left[o] = false;
                    group.push(o);
                }
            }
            i += 1;
        }
        result.push(group.into_iter().map(|i| list[i]).collect());
    }
    result
}

fn belt_advice(nodes: &Nodes, flows: &Flows) -> Vec<Advice> {
    let world = nodes.world;
    let runs = belt_runs(world);
    let mut list = Vec::new();
    let place = |id: &str| {
        nodes
            .index
            .get(id)
            .copied()
            .filter(|i| nodes.place(*i).is_some())
    };
    let name = |id: &str| match place(id) {
        Some(p) => name_of_place(nodes.at(p)),
        None => "an open end".into(),
    };
    for r in &runs {
        let extra = r.length - r.direct;
        let (Some(from), Some(to)) = (r.from, r.to) else {
            continue;
        };
        if extra < 30.0 || r.length < r.direct * 1.7 {
            continue;
        }
        let at = middle(&[r.start, r.end]);
        list.push(Advice {
            key: format!("detour:{}", r.ids[0]),
            topic: "belts",
            title: format!("A belt takes a {} detour", meters(extra)),
            text: format!(
                "It runs {} from {} to {}, but along the grid they are only {} apart.",
                meters(r.length),
                name(from),
                name(to),
                meters(r.direct)
            ),
            fix: "Lay it straight, or use a lift to pass over what is in the way.".into(),
            item: r.item,
            at,
            reach: spread(&at, &r.points),
            trail: owned(r.ids.iter().copied().chain([from, to])),
            weight: 12.0 + extra / 20.0,
            ..Default::default()
        });
    }
    // Several belts side by side that one could carry.
    let belts = world.paths.iter().filter(|p| p.kind == Track::Belt);
    let best = belts.fold(0.0, |n: f64, p| n.max(p.capacity.unwrap_or(0.0)));
    let long: Vec<&Run> = runs
        .iter()
        .filter(|r| r.item.is_some() && r.length >= 40.0 && r.from.is_some() && r.to.is_some())
        .collect();
    let mut used = vec![false; long.len()];
    for i in 0..long.len() {
        if used[i] {
            continue;
        }
        let (r, item) = (long[i], long[i].item.unwrap());
        let twin = |o: &Run| {
            o.item == r.item && gap(&o.start, &r.start) < 30.0 && gap(&o.end, &r.end) < 30.0
        };
        let ids: Vec<usize> = (0..long.len())
            .filter(|o| !used[*o] && twin(long[*o]))
            .collect();
        if ids.len() < 2 {
            continue;
        }
        ids.iter().for_each(|o| used[*o] = true);
        let same: Vec<&Run> = ids.iter().map(|o| long[*o]).collect();
        let mut makers: IndexSet<Id> = IndexSet::new();
        let mut sum = 0.0;
        for o in &same {
            // What could ever enter these belts is the safe upper limit.
            let Some(from) = place(o.from.unwrap()) else {
                continue;
            };
            let found: Vec<Id> = if flows.net().gives(from, item) {
                vec![from]
            } else {
                flows
                    .net()
                    .partners(from, item, true)
                    .list
                    .iter()
                    .map(|v| v.place)
                    .collect()
            };
            let stored = |m: &Id| matches!(nodes.at(*m).kind, Some(Kind::Storage | Kind::Station));
            if found.is_empty() || found.iter().any(stored) {
                sum = f64::INFINITY;
            }
            makers.extend(found);
        }
        for m in &makers {
            sum += flows.rate_of(*m, item);
        }
        if sum == 0.0 || sum.is_nan() || sum > best {
            continue;
        }
        let level = catalog().belts.iter().position(|rate| *rate >= sum);
        let at = middle(
            &same
                .iter()
                .flat_map(|o| [o.start, o.end])
                .collect::<Vec<_>>(),
        );
        let spared = same.iter().fold(0.0, |n, o| n + o.length)
            - same
                .iter()
                .fold(f64::NEG_INFINITY, |n: f64, o| n.max(o.length));
        list.push(Advice {
            key: format!("merge:{}", least(same.iter().map(|o| o.ids[0]))),
            topic: "belts",
            title: format!("{} belts of {} could be one", same.len(), name_of(item)),
            text: format!(
                "They run side by side, and everything that feeds them makes at most {}/min together. One {}belt carries that.",
                fmt(sum, 1),
                level.map_or(String::new(), |l| format!("Mk.{} ", l + 1))
            ),
            fix: format!(
                "Merge them at the start and split again at the end. That removes about {} of belt.",
                meters(spared)
            ),
            item: Some(item),
            at,
            reach: spread(&at, same.iter().flat_map(|o| &o.points)),
            trail: owned(same.iter().flat_map(|o| &o.ids)),
            weight: 14.0 + spared / 20.0,
            ..Default::default()
        });
    }
    // Busy spots, each looked at once.
    let mut open = crossings(&runs);
    for _ in 0..12 {
        let mut top: Vec<usize> = Vec::new();
        for c in &open {
            let close: Vec<usize> = (0..open.len())
                .filter(|o| gap(&open[*o].at, &c.at) < 24.0)
                .collect();
            if close.len() > top.len() {
                top = close;
            }
        }
        if top.len() < 6 {
            break;
        }
        let taken: Vec<Cross> = top.iter().map(|i| open[*i]).collect();
        let top: HashSet<usize> = top.into_iter().collect();
        let mut i = 0;
        open.retain(|_| {
            i += 1;
            !top.contains(&(i - 1))
        });
        let at = middle(&taken.iter().map(|c| c.at).collect::<Vec<_>>());
        let involved: IndexSet<usize> = taken.iter().flat_map(|c| [c.a, c.b]).collect();
        let clash = taken.iter().filter(|c| c.clash).count();
        let through = match clash {
            0 => String::new(),
            1 => " One crossing goes straight through another belt.".into(),
            n => format!(" {n} crossings go straight through another belt."),
        };
        list.push(Advice {
            key: format!("tangle:{}", at.map(|n| format!("{}", round(n / 24.0) + 0.0)).join(",")),
            topic: "belts",
            title: format!("{} belts cross in one spot", involved.len()),
            text: format!("They cross {} times within a few steps.{through}", taken.len()),
            fix: "Line them up side by side on one shared route, and use lifts where one has to change sides.".into(),
            at,
            reach: 30.0,
            trail: owned(involved.iter().flat_map(|n| &runs[*n].ids)),
            weight: (10.0 + taken.len() as f64).min(30.0),
            ..Default::default()
        });
    }
    let loose: Vec<&Run> = runs
        .iter()
        .filter(|r| (r.to.is_none() || r.from.is_none()) && r.length > 2.0)
        .collect();
    for group in clusters(&loose, |r| middle(&[r.start, r.end]), 80.0) {
        let at = middle(
            &group
                .iter()
                .map(|r| middle(&[r.start, r.end]))
                .collect::<Vec<_>>(),
        );
        list.push(Advice {
            key: format!("loose:{}", least(group.iter().map(|r| r.ids[0]))),
            topic: "belts",
            title: if group.len() == 1 {
                "A belt leads nowhere".into()
            } else {
                format!("{} belts lead nowhere", group.len())
            },
            text: "One end is not connected to anything.".into(),
            fix: "Connect the open end, or take the belt down.".into(),
            item: if group.len() == 1 {
                group[0].item
            } else {
                None
            },
            at,
            reach: spread(&at, group.iter().flat_map(|r| [&r.start, &r.end])),
            trail: owned(group.iter().flat_map(|r| &r.ids)),
            weight: 5.0 + group.len() as f64,
            ..Default::default()
        });
    }
    list
}

fn power_advice(world: &World) -> Vec<Advice> {
    let none = Vec::new();
    let wires = world.wires.as_ref().unwrap_or(&none);
    let mut list = Vec::new();
    let places: HashMap<&str, &crate::world::Place> =
        world.places.iter().map(|p| (&*p.id, p)).collect();
    let mut degree: HashMap<&str, usize> = HashMap::new();
    let mut next: HashMap<&str, Vec<&str>> = HashMap::new();
    for w in wires {
        for (a, b) in [(&w.from, &w.to), (&w.to, &w.from)] {
            *degree.entry(&a.id).or_default() += 1;
            next.entry(&a.id).or_default().push(&b.id);
        }
    }
    // Shortest wires first. Whatever joins two ends that already share a circuit is extra.
    // A switch keeps its two sides apart.
    let key = |e: &End| {
        if e.class.contains("Switch") {
            format!("{}.{}", e.id, e.socket)
        } else {
            e.id.clone()
        }
    };
    let mut numbers: HashMap<String, usize> = HashMap::new();
    let mut ends = |e: &End| {
        let n = numbers.len();
        *numbers.entry(key(e)).or_insert(n)
    };
    let mut sized: Vec<(usize, usize, f64, &crate::world::Wire)> = wires
        .iter()
        .map(|w| (ends(&w.from), ends(&w.to), gap(&w.from.at, &w.to.at), w))
        .collect();
    sized.sort_by(|a, b| a.2.total_cmp(&b.2));
    let mut parent: Vec<usize> = (0..numbers.len()).collect();
    fn top(parent: &mut [usize], mut at: usize) -> usize {
        while parent[at] != at {
            parent[at] = parent[parent[at]];
            at = parent[at];
        }
        at
    }
    let mut extra = Vec::new();
    for &(a, b, length, w) in &sized {
        let (a, b) = (top(&mut parent, a), top(&mut parent, b));
        if a == b {
            extra.push((w, length));
        } else {
            parent[a] = b;
        }
    }
    let spot = |w: &crate::world::Wire| middle(&[w.from.at, w.to.at]);
    for group in clusters(&extra, |v| spot(v.0), 80.0) {
        let at = middle(&group.iter().map(|v| spot(v.0)).collect::<Vec<_>>());
        list.push(Advice {
            key: format!("loop:{}", least(group.iter().map(|v| &*v.0.id))),
            topic: "power",
            title: format!(
                "{} power {} not needed",
                group.len(),
                if group.len() == 1 { "line is" } else { "lines are" }
            ),
            text: format!(
                "Both ends already share a circuit through other lines. Together they are {} long.",
                meters(group.iter().fold(0.0, |n, v| n + v.1))
            ),
            fix: "You can take them down and everything stays powered. Keep one if you want a backup.".into(),
            at,
            reach: spread(&at, group.iter().flat_map(|v| [&v.0.from.at, &v.0.to.at])),
            trail: owned(group.iter().flat_map(|v| [&v.0.id, &v.0.from.id, &v.0.to.id])),
            weight: 6.0 + group.len() as f64,
            ..Default::default()
        });
    }
    let wired = |id: &str| degree.get(id).copied().unwrap_or(0);
    let pole = |c: &str| c.starts_with("Build_PowerPole") || c.starts_with("Build_PowerTower");
    let idle: Vec<_> = world
        .places
        .iter()
        .filter(|p| pole(&p.class) && wired(&p.id) <= 1)
        .collect();
    for group in clusters(&idle, |p| p.at, 200.0) {
        let at = middle(&group.iter().map(|p| p.at).collect::<Vec<_>>());
        list.push(Advice {
            key: format!("pole:{}", least(group.iter().map(|p| &*p.id))),
            topic: "power",
            title: format!(
                "{} power {} nothing",
                group.len(),
                if group.len() == 1 {
                    "pole powers"
                } else {
                    "poles power"
                }
            ),
            text: if group.iter().all(|p| wired(&p.id) == 0) {
                "No line is connected."
            } else {
                "A line ends there, and no machine is connected."
            }
            .into(),
            fix: "Take them down, or keep them for your next machines.".into(),
            at,
            reach: spread(&at, group.iter().map(|p| &p.at)),
            trail: owned(group.iter().map(|p| &p.id)),
            weight: 3.0 + group.len() as f64 / 2.0,
            ..Default::default()
        });
    }
    // Long rows of poles that only pass power on.
    let passes = |id: &str| {
        wired(id) == 2
            && places
                .get(id)
                .is_some_and(|p| p.class.starts_with("Build_PowerPole"))
    };
    let mut seen: HashSet<&str> = HashSet::new();
    for p in &world.places {
        if !passes(&p.id) || !seen.insert(&p.id) {
            continue;
        }
        let mut row: std::collections::VecDeque<&str> = [&*p.id].into();
        for front in [true, false] {
            loop {
                let at = if front { row[0] } else { row[row.len() - 1] };
                let more = next[at]
                    .iter()
                    .copied()
                    .find(|id| passes(id) && !seen.contains(id));
                let Some(more) = more else { break };
                seen.insert(more);
                if front {
                    row.push_front(more);
                } else {
                    row.push_back(more);
                }
            }
        }
        let spots: Vec<Xyz> = row.iter().map(|id| places[id].at).collect();
        let span = gap(&spots[0], &spots[spots.len() - 1]);
        if row.len() < 6 || span < 150.0 {
            continue;
        }
        let at = middle(&spots);
        list.push(Advice {
            key: format!("row:{}", least(row.iter().copied())),
            topic: "power",
            title: format!("{} poles carry one line {}", row.len(), meters(span)),
            text: "They only pass power along.".into(),
            fix: format!(
                "{} Power Towers would cover the same distance.",
                (span / 280.0).ceil() + 1.0
            ),
            at,
            reach: spread(&at, &spots),
            weight: (4.0 + row.len() as f64 / 2.0).min(16.0),
            trail: owned(row),
            ..Default::default()
        });
    }
    list
}

pub fn improve(world: &World) -> Report {
    let nodes = Nodes::new(world);
    let flows = Flows::new(&nodes);
    let lines = spare_lines(&nodes, &flows);
    let causes = causes::find(flows.net());
    let known: HashSet<&str> = world.recipes.iter().flatten().map(|s| &**s).collect();
    let place = |id: &str| nodes.index.get(id).and_then(|i| nodes.place(*i));
    let mut advice: Vec<Advice> = Vec::new();
    for c in &causes {
        let Some(p) = place(&c.id).filter(|_| !c.calm) else {
            continue;
        };
        // Parts are needed where machines wait, not where the trouble starts.
        let waits = c.affected.iter().find_map(|id| place(id));
        let short = matches!(
            c.kind,
            "short-supply" | "no-source" | "no-feed" | "empty-storage"
        );
        let offers = match c.item {
            Some(item) if short && !fluid(item) => {
                offers_for(&known, &lines, item, &waits.unwrap_or(p).at)
                    .into_iter()
                    .filter(|o| !lines[o.line].makers.contains(&c.id))
                    .take(3)
                    .collect()
            }
            _ => Vec::new(),
        };
        let routes = c.routes.values().flat_map(|r| &r.trail);
        let trail: IndexSet<&String> = std::iter::once(&c.id)
            .chain(&c.affected)
            .chain(routes)
            .collect();
        advice.push(Advice {
            key: format!("cause:{}", c.key),
            topic: "problem",
            title: c.title.clone(),
            text: c.text.clone(),
            fix: c.fix.clone(),
            item: c.item,
            at: p.at,
            reach: 48.0,
            trail: owned(trail),
            offers: Some(offers),
            weight: 40.0 + c.affected.len() as f64 * 4.0 + if c.sure { 6.0 } else { 0.0 },
            by: None,
        });
    }
    for l in &lines {
        if l.rate < 5.0 || fluid(l.item) {
            continue;
        }
        advice.push(Advice {
            key: format!("spare:{}:{}", l.item, least(l.makers.iter().map(|m| &**m))),
            topic: "spare",
            title: format!("About {}/min {} to spare", fmt(l.rate, 1), name_of(l.item)),
            text: if l.idle > l.rate * 0.6 {
                let who = match l.makers.len() {
                    1 => "This machine often waits".into(),
                    n => format!("These {n} machines often wait"),
                };
                format!("{who} because nothing takes the rest.")
            } else {
                "No machine uses it. It goes to storage or a sink.".into()
            },
            fix: "Use it before you build a new line for the same part.".into(),
            item: Some(l.item),
            at: l.at,
            reach: spread(
                &l.at,
                l.makers.iter().filter_map(|m| place(m)).map(|p| &p.at),
            ),
            trail: l.makers.clone(),
            weight: 8.0 + (l.rate / 30.0).min(10.0),
            ..Default::default()
        });
    }
    advice.extend(belt_advice(&nodes, &flows));
    advice.extend(power_advice(world));
    let staff: Vec<Id> = (0..world.places.len() as Id)
        .filter(|i| nodes.at(*i).kind == Some(Kind::Machine))
        .collect();
    for a in &mut advice {
        let mut best = 80.0;
        for p in &staff {
            let d = gap(&nodes.at(*p).at, &a.at);
            if d < best
                && let Some(item) = nodes.product(*p)
            {
                best = d;
                a.by = Some(item);
            }
        }
    }
    advice.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    Report {
        advice,
        lines,
        causes,
        forecasts: flows.forecasts(),
        power: flows.power(),
        machines: Machines {
            all: staff.len(),
            well: staff
                .iter()
                .filter(|p| nodes.state(**p).why == Why::Well)
                .count(),
        },
    }
}
pub fn remove(world: &World, ids: &[String]) -> crate::flows::Removal {
    let nodes = Nodes::new(world);
    Flows::new(&nodes).remove(ids)
}
pub fn forecasts(world: &World) -> Vec<Forecast> {
    let nodes = Nodes::new(world);
    Flows::new(&nodes).forecasts()
}
