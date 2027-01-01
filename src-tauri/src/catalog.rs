//! The game's items, recipes and machines, shared with the screens.

use indexmap::IndexMap;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::LazyLock;

pub type Amounts = IndexMap<&'static str, f64>;
#[derive(Deserialize)]
pub struct Item {
    pub name: String,
    #[serde(default)]
    pub fluid: bool,
    #[serde(default)]
    pub resource: bool,
    pub stack: f64,
}
#[derive(Deserialize)]
pub struct Recipe {
    pub id: String,
    pub name: String,
    pub machine: String,
    pub seconds: f64,
    pub inputs: IndexMap<String, f64>,
    pub outputs: IndexMap<String, f64>,
    pub power: Option<[f64; 2]>,
}
impl Recipe {
    pub fn primary(&self) -> &str {
        self.outputs.get_index(0).map_or("", |v| v.0)
    }
}
#[derive(Deserialize)]
pub struct Machine {
    pub name: String,
    #[serde(default)]
    pub power: f64,
    #[serde(default)]
    pub exponent: f64,
    #[serde(default)]
    pub slots: f64,
    pub size: Vec<f64>,
    pub center: Vec<f64>,
    pub rate: Option<f64>,
}
#[derive(Deserialize)]
pub struct Catalog {
    pub belts: Vec<f64>,
    pub pipes: Vec<f64>,
    pub items: IndexMap<String, Item>,
    pub machines: IndexMap<String, Machine>,
    pub structures: IndexMap<String, Machine>,
    pub recipes: Vec<Recipe>,
}
pub const TEXT: &str = include_str!("../../src/core/catalog.json");
static DATA: LazyLock<Catalog> = LazyLock::new(|| serde_json::from_str(TEXT).expect("catalog"));
static RECIPES: LazyLock<HashMap<&'static str, &'static Recipe>> =
    LazyLock::new(|| DATA.recipes.iter().map(|r| (r.id.as_str(), r)).collect());

pub fn catalog() -> &'static Catalog {
    &DATA
}
pub fn recipe(id: &str) -> Option<&'static Recipe> {
    RECIPES.get(id).copied()
}
pub fn item(id: &str) -> Option<&'static Item> {
    DATA.items.get(id)
}
/// The catalog's own copy of an item name, for items it knows.
pub fn item_id(id: &str) -> Option<&'static str> {
    DATA.items.get_key_value(id).map(|v| v.0.as_str())
}
pub fn fluid(id: &str) -> bool {
    item(id).is_some_and(|i| i.fluid)
}
pub fn machine(id: &str) -> Option<&'static Machine> {
    DATA.machines.get(id)
}
pub fn envelope(id: &str) -> Option<&'static Machine> {
    machine(id).or_else(|| DATA.structures.get(id))
}
pub fn name_of(id: &str) -> String {
    item(id)
        .map(|v| v.name.clone())
        .or_else(|| envelope(id).map(|v| v.name.clone()))
        .or_else(|| recipe(id).map(|v| v.name.clone()))
        .unwrap_or_else(|| humanize(id))
}
pub fn humanize(id: &str) -> String {
    let id = id.rsplit('.').next().unwrap_or("");
    let id = ["Build_", "Desc_", "BP_", "Recipe_"]
        .iter()
        .find_map(|p| id.strip_prefix(p))
        .unwrap_or(id);
    let id = match id.rfind("_C") {
        Some(at) => {
            let rest = &id[at + 2..];
            let counted = rest
                .strip_prefix('_')
                .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
            if rest.is_empty() || counted {
                &id[..at]
            } else {
                id
            }
        }
        None => id,
    };
    let mut out = String::new();
    let mut last = ' ';
    for c in id.chars() {
        let c = if c == '_' { ' ' } else { c };
        if last.is_ascii_lowercase() && c.is_ascii_uppercase() {
            out.push(' ');
        }
        if c.is_ascii_digit() && out.ends_with("Mk") {
            out.push('.');
        }
        out.push(c);
        last = c;
    }
    if out.is_empty() {
        "Unknown".into()
    } else {
        out
    }
}
/// Numbers as the screens write them: 1,234.5
pub fn fmt(n: f64, decimals: usize) -> String {
    if !n.is_finite() {
        return "—".into();
    }
    if n > 0.0 && n < 0.5 * 0.1f64.powi(decimals as i32) {
        return format!("<{:.*}", decimals, 0.1f64.powi(decimals as i32));
    }
    let plain = format!("{}", n.abs());
    let (whole, part) = plain.split_once('.').unwrap_or((&plain, ""));
    let mut digits: Vec<u8> = whole.bytes().chain(part.bytes().take(decimals)).collect();
    if part.as_bytes().get(decimals).is_some_and(|d| *d >= b'5') {
        let mut at = digits.len();
        loop {
            if at == 0 {
                digits.insert(0, b'1');
                break;
            }
            at -= 1;
            if digits[at] == b'9' {
                digits[at] = b'0';
            } else {
                digits[at] += 1;
                break;
            }
        }
    }
    let kept = part.len().min(decimals);
    let text = String::from_utf8(digits).unwrap();
    let (whole, part) = text.split_at(text.len() - kept);
    let mut out = String::from(if n.is_sign_negative() { "-" } else { "" });
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    let part = part.trim_end_matches('0');
    if !part.is_empty() {
        out.push('.');
        out.push_str(part);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn writes_numbers_like_the_screens() {
        for (n, d, want) in [
            (1234567.891, 2, "1,234,567.89"),
            (999.995, 2, "1,000"),
            (1.005, 2, "1.01"),
            (0.001, 2, "<0.01"),
            (0.0, 2, "0"),
            (-12.5, 0, "-13"),
            (37.5, 1, "37.5"),
        ] {
            assert_eq!(fmt(n, d), want);
        }
    }
    #[test]
    fn reads_names_out_of_ids() {
        assert_eq!(humanize("/Game/X.Build_PowerPoleMk1_C"), "Power Pole Mk.1");
        assert_eq!(humanize("Build_Wall_8x4_01_C_12"), "Wall 8x4 01");
    }
}
