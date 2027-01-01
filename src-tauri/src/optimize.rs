//! Tries many recipe choices for a plan and keeps the best ones.
//! The same rules as `src/core/optimize.ts` and `src/core/plan.ts`. Only the
//! choices go back. The screens work out the full plan for the few they show.

use crate::catalog::{Machine, Recipe, catalog, fluid, item, machine, name_of, recipe};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

const EPSILON: f64 = 1e-7;
type Choice = BTreeMap<String, String>;
#[derive(Deserialize, Clone)]
pub struct Settings {
    product: String,
    rate: f64,
    belt: usize,
    pipe: usize,
    miner: u8,
    purity: f64,
    clock: f64,
    power: Option<f64>,
    overrides: Choice,
    amplified: Vec<String>,
    limits: HashMap<String, f64>,
    lanes: HashMap<String, f64>,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Alternates {
    Rule(String),
    List(HashSet<String>),
}
#[derive(Deserialize)]
pub struct Search {
    objective: String,
    resource: Option<String>,
    alternates: Alternates,
    clocks: Option<Vec<f64>>,
    trials: Option<usize>,
}
#[derive(Serialize)]
struct Pick {
    overrides: Choice,
    clock: f64,
}
#[derive(Serialize)]
pub struct Found {
    choices: Vec<Pick>,
    evaluated: usize,
    rejected: usize,
    limited: bool,
}

static OPTIONS: LazyLock<HashMap<&str, Vec<&Recipe>>> = LazyLock::new(|| {
    let mut map: HashMap<&str, Vec<&Recipe>> = HashMap::new();
    for r in &catalog().recipes {
        map.entry(r.primary()).or_default().push(r);
    }
    for (id, list) in &mut map {
        let name = name_of(id);
        list.sort_by_key(|r| {
            if r.name == name {
                0
            } else if r.name.starts_with("Unpackage ") {
                4
            } else if r.name.starts_with("Alternate: ") {
                3
            } else if r.name.starts_with("Residual ") {
                2
            } else {
                1
            }
        });
    }
    map
});
fn options(id: &str) -> &'static [&'static Recipe] {
    OPTIONS.get(id).map_or(&[], |v| v)
}
fn usual(id: &str) -> Option<&'static Recipe> {
    if item(id).is_some_and(|i| i.resource) {
        None
    } else {
        options(id).first().copied()
    }
}
fn round(n: f64) -> f64 {
    (n + 0.5).floor()
}
fn clean(n: f64) -> f64 {
    round(n * 1e9) / 1e9
}
fn whole(n: f64) -> f64 {
    (n - EPSILON).ceil().max(1.0)
}

// A plain simplex. It takes the same steps as the solver on the screens, so
// plans with several equally good answers come out the same.
struct Table {
    width: usize,
    height: usize,
    cells: Vec<f64>,
    position: Vec<usize>,
    variable: Vec<usize>,
}
const PRECISION: f64 = 1e-10;
impl Table {
    fn at(&self, row: usize, col: usize) -> f64 {
        self.cells[row * self.width + col]
    }
    fn pivot(&mut self, row: usize, col: usize) {
        let w = self.width;
        let quotient = self.at(row, col);
        let (leaving, entering) = (self.variable[w + row], self.variable[col]);
        self.variable[w + row] = entering;
        self.variable[col] = leaving;
        self.position[leaving] = col;
        self.position[entering] = w + row;
        let mut used = Vec::new();
        for c in 0..w {
            let v = self.at(row, c);
            self.cells[row * w + c] = if v.abs() > 1e-16 {
                used.push(c);
                v / quotient
            } else {
                0.0
            };
        }
        self.cells[row * w + col] = 1.0 / quotient;
        for r in (0..self.height).filter(|r| *r != row) {
            let k = self.at(r, col);
            if k.abs() > 1e-16 {
                for &c in &used {
                    self.cells[r * w + c] -= k * self.cells[row * w + c];
                }
                self.cells[r * w + col] = -k / quotient;
            }
        }
    }
    fn solve(&mut self) -> bool {
        for _ in 0..8192 {
            let (mut row, mut low) = (0, -PRECISION);
            for r in 1..self.height {
                if self.at(r, 0) < low {
                    low = self.at(r, 0);
                    row = r;
                }
            }
            if row == 0 {
                return self.improve();
            }
            let (mut col, mut best) = (0, f64::NEG_INFINITY);
            for c in 1..self.width {
                let k = self.at(row, c);
                if k < -PRECISION && -self.at(0, c) / k > best {
                    best = -self.at(0, c) / k;
                    col = c;
                }
            }
            if col == 0 {
                return false;
            }
            self.pivot(row, col);
        }
        false
    }
    fn improve(&mut self) -> bool {
        for _ in 0..8192 {
            let (mut col, mut value) = (0, PRECISION);
            for c in 1..self.width {
                if self.at(0, c) > value {
                    value = self.at(0, c);
                    col = c;
                }
            }
            if col == 0 {
                return true;
            }
            let (mut row, mut least) = (0, f64::INFINITY);
            for r in 1..self.height {
                let v = self.at(r, col);
                if v <= PRECISION {
                    continue;
                }
                let ratio = self.at(r, 0) / v;
                if ratio < least {
                    row = r;
                    least = ratio;
                    if ratio <= PRECISION {
                        break;
                    }
                }
            }
            if row == 0 {
                return false;
            }
            self.pivot(row, col);
        }
        false
    }
}

struct Process {
    item: &'static str,
    recipe: Option<&'static Recipe>,
    machine: Option<(&'static str, &'static Machine)>,
    factor: f64,
    per_minute: f64,
    output: Vec<(&'static str, f64)>,
}
struct Step {
    item: &'static str,
    recipe: Option<&'static Recipe>,
    machine: Option<(&'static str, &'static Machine)>,
    count: f64,
    power: f64,
    inputs: IndexMap<&'static str, f64>,
    outputs: IndexMap<&'static str, f64>,
    rank: usize,
}
struct Plan {
    steps: Vec<Step>,
    imports: Vec<&'static str>,
    required: HashMap<&'static str, f64>,
    issues: usize,
    possible: f64,
    count: f64,
    power: f64,
    area: f64,
}
fn known(id: &str) -> Option<&'static str> {
    crate::catalog::item_id(id)
}
fn chain(s: &Settings, item_id: &'static str, all: &mut IndexMap<&'static str, Process>) {
    if all.contains_key(item_id) {
        return;
    }
    let choice = s.overrides.get(item_id).filter(|v| !v.is_empty());
    let found = match choice {
        Some(id) => recipe(id),
        None => usual(item_id),
    };
    let external = choice.is_some_and(|v| v == "external");
    let resource = item(item_id).is_some_and(|i| i.resource);
    let dug = match item_id {
        "Desc_Water_C" => "Build_WaterPump_C".to_owned(),
        "Desc_LiquidOil_C" => "Build_OilPump_C".to_owned(),
        "Desc_NitrogenGas_C" => "Build_FrackingExtractor_C".to_owned(),
        _ => format!("Build_MinerMk{}_C", s.miner),
    };
    let id = match found {
        Some(r) => Some(r.machine.as_str()),
        None => (!external && resource).then_some(dug.as_str()),
    };
    let machine = id
        .and_then(|id| catalog().machines.get_key_value(id))
        .map(|(k, v)| (k.as_str(), v));
    let slots = machine.map_or(0.0, |m| m.1.slots);
    let doubled = found.is_some() && slots > 0.0 && s.amplified.iter().any(|a| a == item_id);
    let factor = if doubled { 2.0 } else { 1.0 };
    let purity = if item_id == "Desc_Water_C" {
        1.0
    } else {
        s.purity
    };
    let per_minute = match found {
        Some(r) => 60.0 / r.seconds,
        None => machine.and_then(|m| m.1.rate).unwrap_or(1.0) * purity,
    };
    let output = match found {
        Some(r) => r
            .outputs
            .iter()
            .map(|(k, n)| (k.as_str(), factor * n))
            .collect(),
        None => vec![(item_id, 1.0)],
    };
    all.insert(
        item_id,
        Process {
            item: item_id,
            recipe: found,
            machine,
            factor,
            per_minute,
            output,
        },
    );
    for id in found.iter().flat_map(|r| r.inputs.keys()) {
        if let Some(id) = known(id) {
            chain(s, id, all);
        }
    }
}
fn balance(s: &Settings, product: &'static str) -> Option<Vec<Step>> {
    let mut all = IndexMap::new();
    chain(s, product, &mut all);
    let size = all.len() + 1;
    let mut t = Table {
        width: size,
        height: size,
        cells: vec![0.0; size * size],
        position: (0..size * 2).collect(),
        variable: (0..size * 2).collect(),
    };
    for (i, p) in all.values().enumerate() {
        let col = i + 1;
        t.cells[col] = -(1.0 / p.per_minute);
        let mut sum: IndexMap<&str, f64> = p.output.iter().copied().collect();
        for (id, n) in p.recipe.iter().flat_map(|r| &r.inputs) {
            *sum.entry(id).or_insert(0.0) += -n;
        }
        for (id, n) in sum {
            if let Some(row) = all.get_index_of(id) {
                t.cells[(row + 1) * size + col] = -n;
            }
        }
    }
    let target = all.get_index_of(product)? + 1;
    t.cells[target * size] = -s.rate;
    if !t.solve() {
        return None;
    }
    let mut steps = Vec::new();
    for (i, p) in all.values().enumerate() {
        let row = t.position[i + 1].checked_sub(size);
        let value = row.map_or(0.0, |r| t.at(r, 0));
        if value <= PRECISION {
            continue;
        }
        let amount = round((value + f64::EPSILON) * 1e10) / 1e10;
        if amount <= 1e-10 {
            continue;
        }
        let info = p.machine.map(|m| m.1);
        let count = info.map_or(0.0, |_| whole(amount / p.per_minute / (s.clock / 100.0)));
        let clock = if count > 0.0 {
            clean(100.0 * amount / p.per_minute / count)
        } else {
            0.0
        };
        // A clock below 1% is approximated by running at 1% intermittently.
        let load = info.map_or(0.0, |m| {
            count * (clock.max(1.0) / 100.0).powf(m.exponent) * clock.min(1.0) * p.factor.powi(2)
        });
        let plain = info.map_or(0.0, |m| m.power);
        let [low, high] = p.recipe.and_then(|r| r.power).unwrap_or([plain, plain]);
        let inputs = p.recipe.iter().flat_map(|r| &r.inputs);
        steps.push(Step {
            item: p.item,
            recipe: p.recipe,
            machine: p.machine,
            count,
            power: (low + high) / 2.0 * load,
            inputs: inputs.map(|(k, n)| (k.as_str(), amount * n)).collect(),
            outputs: p.output.iter().map(|(k, n)| (*k, amount * n)).collect(),
            rank: 0,
        });
    }
    Some(steps)
}
// Sorts the steps so that each comes after what it needs. Returns all totals.
fn connect(steps: &mut [Step]) -> IndexMap<&'static str, f64> {
    let mut totals: IndexMap<&'static str, f64> = IndexMap::new();
    for s in steps.iter() {
        for (id, n) in &s.outputs {
            *totals.entry(id).or_insert(0.0) += n;
        }
    }
    // Only an item's own step counts for the order, not by-products.
    let mut needs: Vec<Vec<usize>> = vec![Vec::new(); steps.len()];
    for id in totals.keys() {
        let mut sources: Vec<(usize, f64)> = steps
            .iter()
            .enumerate()
            .filter_map(|(i, s)| s.outputs.get(id).filter(|n| **n != 0.0).map(|n| (i, *n)))
            .collect();
        sources.sort_by_key(|(i, _)| steps[*i].item == *id);
        for (to, s) in steps.iter().enumerate() {
            let mut need = s.inputs.get(id).copied().unwrap_or(0.0);
            for (from, left) in &mut sources {
                let rate = need.min(*left);
                if rate > EPSILON && steps[*from].item == *id {
                    needs[to].push(*from);
                }
                need -= rate;
                *left -= rate;
                if need <= EPSILON {
                    break;
                }
            }
        }
    }
    // Returned by-products can run backwards, so stop at what is already on the way.
    fn rank(i: usize, needs: &[Vec<usize>], done: &mut [bool], ranks: &mut [usize]) -> usize {
        if done[i] {
            return ranks[i];
        }
        done[i] = true;
        let mut most = 0;
        for &n in &needs[i] {
            most = most.max(rank(n, needs, done, ranks) + 1);
        }
        ranks[i] = most;
        most
    }
    let (mut done, mut ranks) = (vec![false; steps.len()], vec![0; steps.len()]);
    for i in 0..steps.len() {
        rank(i, &needs, &mut done, &mut ranks);
    }
    for (s, r) in steps.iter_mut().zip(ranks) {
        s.rank = r;
    }
    steps.sort_by_key(|s| s.rank);
    totals
}
fn plan(s: &Settings) -> Option<Plan> {
    let product = known(&s.product).filter(|_| s.rate.is_finite() && s.rate > 0.0)?;
    let mut steps = balance(s, product)?;
    let totals = connect(&mut steps);
    let (mut count, mut power, mut area, mut wells) = (0.0, 0.0, 0.0, 0.0);
    let (mut imports, mut required) = (Vec::new(), HashMap::new());
    let space = |m: &Machine, n: f64| m.size[0] * m.size[1] * n;
    for t in &steps {
        if t.recipe.is_none() {
            required.insert(t.item, t.outputs[t.item]);
        }
        let Some((id, info)) = t.machine else {
            imports.push(t.item);
            continue;
        };
        count += t.count;
        power += t.power;
        area += space(info, t.count);
        if id == "Build_FrackingExtractor_C" {
            wells += t.count;
        }
    }
    // Assume one pressurizer for up to twelve wells.
    if wells > 0.0
        && let Some(m) = machine("Build_FrackingSmasher_C")
    {
        let n = whole(wells / 12.0);
        count += n;
        power += n * m.power;
        area += space(m, n);
    }
    let (mut issues, mut share) = (0, 1.0f64);
    let mut check = |need: f64, have: f64| {
        if need > have + EPSILON {
            issues += 1;
            share = share.min(have / need);
        }
    };
    for (id, need) in &required {
        if let Some(have) = s.limits.get(*id) {
            check(*need, *have);
        }
    }
    for (id, need) in &totals {
        let speeds = if fluid(id) {
            (&catalog().pipes, s.pipe)
        } else {
            (&catalog().belts, s.belt)
        };
        let speed = speeds
            .0
            .get(speeds.1.wrapping_sub(1))
            .copied()
            .unwrap_or(f64::NAN);
        check(*need, speed * s.lanes.get(*id).copied().unwrap_or(1.0));
        let port = steps
            .iter()
            .filter(|t| t.count > 0.0)
            .fold(0.0, |n: f64, t| {
                let of = |m: &IndexMap<&str, f64>| m.get(id).copied().unwrap_or(0.0);
                n.max(of(&t.inputs).max(of(&t.outputs)) / t.count)
            });
        check(port, speed);
    }
    if let Some(have) = s.power {
        check(power, have);
    }
    let possible = clean(s.rate * share);
    Some(Plan {
        steps,
        imports,
        required,
        issues,
        possible,
        count,
        power,
        area,
    })
}

struct Candidate {
    settings: Settings,
    plan: Plan,
    value: f64,
}
// Hard limits outrank the goal.
fn compare(a: &Candidate, b: &Candidate) -> Ordering {
    let (p, q) = (&a.plan, &b.plan);
    (p.issues > 0)
        .cmp(&(q.issues > 0))
        .then(q.possible.total_cmp(&p.possible))
        .then(p.issues.cmp(&q.issues))
        .then(a.value.total_cmp(&b.value))
        .then(p.count.total_cmp(&q.count))
        .then(p.power.total_cmp(&q.power))
        .then(p.area.total_cmp(&q.area))
}
pub fn optimize(project: &Settings, search: &Search) -> Result<Found, String> {
    let original = plan(project).ok_or("These recipes cannot supply the target.")?;
    let resource = search.resource.as_deref().unwrap_or("");
    if search.objective == "resource" && original.required.get(resource).is_none_or(|n| *n == 0.0) {
        return Err("Choose an input used by the baseline plan to minimize.".into());
    }
    let candidate = |settings: Settings, plan: Plan| {
        let value = match search.objective.as_str() {
            "power" => plan.power,
            "space" => plan.area,
            "resource" => plan.required.get(resource).copied().unwrap_or(0.0),
            _ => plan.count,
        };
        Candidate {
            settings,
            plan,
            value,
        }
    };
    let (none, every) = match &search.alternates {
        Alternates::Rule(r) => (r == "none", r == "all"),
        Alternates::List(_) => (false, false),
    };
    let allowed = |r: &Recipe| match &search.alternates {
        Alternates::List(l) => l.contains(&r.id),
        Alternates::Rule(_) => every && r.name.starts_with("Alternate: "),
    };
    let sources = original.imports.clone();
    let signature = |s: &Settings| (s.clock.to_bits(), s.overrides.clone());
    let mut seen = HashSet::from([signature(project)]);
    let budget = match search.trials {
        Some(0) => 1,
        n => n.unwrap_or(180).min(800),
    };
    let (mut rejected, mut limited, mut pruned) = (0, false, false);
    let mut results = vec![candidate(project.clone(), original)];
    let mut test = |overrides: Choice, clock: f64, results: &mut Vec<Candidate>| {
        if seen.len() >= budget {
            return false;
        }
        let mut s = Settings {
            overrides,
            clock,
            ..project.clone()
        };
        if !seen.insert(signature(&s)) {
            return true;
        }
        // Do not "improve" a plan by quietly sourcing a new end product elsewhere.
        match plan(&s).filter(|p| p.imports.iter().all(|id| sources.contains(id))) {
            None => rejected += 1,
            Some(p) => {
                s.overrides.retain(|id, _| {
                    project.overrides.contains_key(id) || p.steps.iter().any(|t| t.item == id)
                });
                results.push(candidate(s, p));
            }
        }
        true
    };
    let mut clocks = vec![project.clock];
    clocks.extend(search.clocks.iter().flatten());
    for c in clocks {
        limited |= !test(project.overrides.clone(), c, &mut results);
    }
    let mut frontier: Vec<usize> = (0..results.len()).collect();
    // Each round changes one more item, then explores how the changes combine.
    for round in 0..6 {
        if frontier.is_empty() || none {
            break;
        }
        let cursor = results.len();
        'all: for &at in &frontier {
            let steps: Vec<_> = results[at]
                .plan
                .steps
                .iter()
                .rev()
                .map(|t| (t.item, t.recipe))
                .collect();
            let (now, clock) = (
                results[at].settings.overrides.clone(),
                results[at].settings.clock,
            );
            for (item, current) in steps {
                let Some(current) = current else { continue };
                if project.overrides.get(item).is_some_and(|v| !v.is_empty()) {
                    continue;
                }
                let standard = usual(item);
                for r in options(item) {
                    let plain = standard.is_some_and(|d| d.id == r.id);
                    if r.id == current.id || (!allowed(r) && !plain) {
                        continue;
                    }
                    let mut overrides = now.clone();
                    if plain {
                        overrides.remove(item);
                    } else {
                        overrides.insert(item.to_owned(), r.id.clone());
                    }
                    if !test(overrides, clock, &mut results) {
                        limited = true;
                        break 'all;
                    }
                }
            }
        }
        if limited {
            break;
        }
        let mut next: Vec<usize> = (cursor..results.len()).collect();
        next.sort_by(|a, b| compare(&results[*a], &results[*b]));
        if next.len() > 12 || (round == 5 && !next.is_empty()) {
            pruned = true;
        }
        next.truncate(12);
        frontier = next;
    }
    let evaluated = seen.len();
    limited |= evaluated >= budget;
    results.sort_by(compare);
    let mut unique = HashSet::new();
    let choices = results
        .into_iter()
        .filter(|r| unique.insert(signature(&r.settings)))
        .take(4)
        .map(|r| Pick {
            overrides: r.settings.overrides,
            clock: r.settings.clock,
        })
        .collect();
    Ok(Found {
        choices,
        evaluated,
        rejected,
        limited: limited || pruned,
    })
}
