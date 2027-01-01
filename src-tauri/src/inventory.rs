//! Reads what the players of a save carry, store and have unlocked. Names and
//! rules for items and milestones are added by `src/desktop/inventory.ts`.

use crate::reader::{Object, Prop, Props, Res, Save};
use indexmap::IndexMap;
use serde::Serialize;
use std::collections::HashMap;

type Sums = IndexMap<String, f64>;
#[derive(Serialize)]
struct Slot {
    id: String,
    count: f64,
    /// Holds something more than a plain number of items.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    fixed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    size: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    only: Option<String>,
}
#[derive(Serialize)]
struct Player {
    id: String,
    name: String,
    slots: Vec<Slot>,
}
#[derive(Serialize)]
pub struct Inventory {
    session: String,
    players: Vec<Player>,
    recipes: Vec<String>,
    known: Vec<String>,
    storage: Sums,
    depot: Sums,
    bought: Vec<String>,
    active: String,
    paid: IndexMap<String, Sums>,
    phase: String,
}
fn last(path: &str) -> String {
    path.rsplit('.').next().unwrap_or("").to_owned()
}
fn ids(p: &Props, name: &str) -> Vec<String> {
    p.paths(name).iter().flatten().map(|v| last(v)).collect()
}
fn id(p: &Props, name: &str) -> String {
    p.path(name).map_or(String::new(), |v| last(&v))
}
fn amounts(list: Option<Vec<Props>>) -> Sums {
    let mut sum = Sums::new();
    for v in list.iter().flatten() {
        let n = v.num("amount").or_else(|| v.num("Amount")).unwrap_or(0.0);
        let id = id(v, "ItemClass");
        if !id.is_empty() && n > 0.0 {
            *sum.entry(id).or_insert(0.0) += n;
        }
    }
    sum
}
fn slots(held: &Props, stacks: &[Props]) -> Vec<Slot> {
    let sizes = held
        .get("mArbitrarySlotSizes")
        .and_then(Prop::whole_numbers)
        .unwrap_or_default();
    let mut allowed = ids(held, "mAllowedItemDescriptors").into_iter();
    let mut sizes = sizes.into_iter();
    let slot = |s: &Props| {
        let item = s.get("Item").and_then(|p| p.item());
        let count = s.num("NumItems");
        let state = item.as_ref().is_some_and(|v| v.1);
        let fixed = item.is_none() || count.is_none();
        let id = item.map_or(String::new(), |v| last(&v.0));
        Slot {
            fixed: fixed || (!id.is_empty() && state),
            count: if id.is_empty() {
                0.0
            } else {
                count.unwrap_or(0.0)
            },
            size: sizes.next().filter(|n| *n > 0),
            only: allowed.next().filter(|v| !v.is_empty()),
            id,
        }
    };
    stacks.iter().map(slot).collect()
}
fn props<'a>(o: Option<&Object<'a>>) -> Props<'a> {
    o.and_then(|o| o.props().ok()).unwrap_or_default()
}
pub fn read(file: &[u8]) -> Res<Inventory> {
    let save = Save::open(file)?;
    let all = save.objects()?;
    let by_name: HashMap<&str, &Object> = all.iter().map(|o| (&*o.name, o)).collect();
    let named = |name: &str| by_name.get(name).copied();
    let find = |end: &str| {
        all.iter().find(|o| {
            o.class
                .strip_suffix("_C")
                .unwrap_or(&o.class)
                .ends_with(end)
        })
    };

    let (mut players, mut storage) = (Vec::new(), Sums::new());
    for o in &all {
        let class = last(&o.class);
        if class == "Char_Player_C" {
            let p = props(Some(o));
            let held = props(p.path("mInventory").and_then(|n| named(&n)));
            let stacks = held.groups("mInventoryStacks").unwrap_or_default();
            if stacks.is_empty() {
                continue;
            }
            let name = p.text("mCachedPlayerName").filter(|n| !n.is_empty());
            players.push(Player {
                id: last(&o.name),
                name: name.map_or_else(
                    || format!("Player {}", players.len() + 1),
                    |n| n.chars().take(80).collect(),
                ),
                slots: slots(&held, &stacks),
            });
        } else if class.starts_with("Build_Storage") && class.ends_with("_C") {
            // Stations and machines are left out because their contents are in use.
            let p = props(Some(o));
            let held = p.path("mStorageInventory").and_then(|n| named(&n));
            let held = held.or_else(|| named(&format!("{}.StorageInventory", o.name)));
            for s in props(held).groups("mInventoryStacks").iter().flatten() {
                let Some((path, _)) = s.get("Item").and_then(|p| p.item()) else {
                    continue;
                };
                let (id, n) = (last(&path), s.num("NumItems").unwrap_or(0.0));
                if !id.is_empty() && n != 0.0 {
                    *storage.entry(id).or_insert(0.0) += n;
                }
            }
        }
    }
    if players.is_empty() {
        return Err("No player inventory was found in this save.");
    }
    let recipes = props(find("RecipeManager"));
    let state = props(all.iter().find(|o| o.class.ends_with(".BP_GameState_C")));
    let bought = props(find("SchematicManager"));
    let mut known = ids(&recipes, "mAvailableItemDescriptors");
    known.extend(ids(&state, "mPickedUpItems"));
    Ok(Inventory {
        session: save.header.session.clone(),
        recipes: ids(&recipes, "mAvailableRecipes"),
        known,
        storage,
        depot: amounts(props(find("CentralStorageSubsystem")).groups("mStoredItems")),
        active: id(&bought, "mActiveSchematic"),
        paid: bought
            .groups("mPaidOffSchematic")
            .iter()
            .flatten()
            .map(|v| (id(v, "schematic"), amounts(v.groups("ItemCost"))))
            .collect(),
        bought: ids(&bought, "mPurchasedSchematics"),
        phase: id(&props(find("GamePhaseManager")), "mCurrentGamePhase"),
        players,
    })
}
