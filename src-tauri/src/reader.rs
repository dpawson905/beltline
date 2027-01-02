//! Reads Satisfactory saves and blueprints. Only the parts Beltline shows are
//! unpacked. Everything else is stepped over by the size the file gives for it.

use flate2::read::ZlibDecoder;
use std::borrow::Cow;
use std::io::Read;

pub type Res<T> = Result<T, &'static str>;
const SHORT: &str = "The file ends too early.";
const ODD: &str = "The file does not follow the expected layout.";
pub type Text<'a> = Cow<'a, str>;

// Versions at which the layout changed.
const COMPRESSED: i32 = 21;
const SUBLEVELS: i32 = 29;
const UE5: i32 = 37;
const PARTITION: i32 = 38;
const WIDE: i32 = 41;
const ITEM_STATE: i32 = 43;
const LIGHT_VERSION: i32 = 48;
const FLAGS: i32 = 49;
const LEVEL_VERSION: i32 = 51;
const PACKAGE: i32 = 53;
const PLAYER_INFO: i32 = 57;
const FULL_TAGS: i32 = 1012;

#[derive(Clone)]
pub struct Reader<'a> {
    b: &'a [u8],
    at: usize,
}
impl<'a> Reader<'a> {
    pub fn new(b: &'a [u8]) -> Self {
        Self { b, at: 0 }
    }
    pub fn take(&mut self, n: usize) -> Res<&'a [u8]> {
        let end = self
            .at
            .checked_add(n)
            .filter(|e| *e <= self.b.len())
            .ok_or(SHORT)?;
        let part = &self.b[self.at..end];
        self.at = end;
        Ok(part)
    }
    fn size(&mut self) -> Res<usize> {
        usize::try_from(self.i32()?).map_err(|_| ODD)
    }
    // A count can never exceed the bytes that are left.
    fn count(&mut self) -> Res<usize> {
        let n = self.size()?;
        if n > self.b.len() - self.at {
            Err(ODD)
        } else {
            Ok(n)
        }
    }
    fn bytes<const N: usize>(&mut self) -> Res<[u8; N]> {
        Ok(self.take(N)?.try_into().unwrap())
    }
    pub fn u8(&mut self) -> Res<u8> {
        Ok(self.take(1)?[0])
    }
    pub fn i32(&mut self) -> Res<i32> {
        Ok(i32::from_le_bytes(self.bytes()?))
    }
    fn i64(&mut self) -> Res<i64> {
        Ok(i64::from_le_bytes(self.bytes()?))
    }
    fn f32(&mut self) -> Res<f64> {
        Ok(f32::from_le_bytes(self.bytes()?) as f64)
    }
    fn f64(&mut self) -> Res<f64> {
        Ok(f64::from_le_bytes(self.bytes()?))
    }
    pub fn text(&mut self) -> Res<Text<'a>> {
        let n = self.i32()?;
        if n == 0 {
            return Ok(Cow::Borrowed(""));
        }
        if n < 0 {
            let raw = self.take((n.unsigned_abs() as usize).checked_mul(2).ok_or(ODD)?)?;
            let units: Vec<u16> = raw[..raw.len() - 2]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .collect();
            return Ok(Cow::Owned(String::from_utf16_lossy(&units)));
        }
        let raw = self.take(n as usize)?;
        let raw = &raw[..raw.len() - 1];
        Ok(match std::str::from_utf8(raw) {
            Ok(s) if raw.is_ascii() => Cow::Borrowed(s),
            _ => Cow::Owned(raw.iter().map(|b| *b as char).collect()),
        })
    }
    // A level name followed by the path that matters.
    pub fn reference(&mut self) -> Res<Text<'a>> {
        self.text()?;
        self.text()
    }
    pub fn vector(&mut self, wide: bool) -> Res<[f64; 3]> {
        Ok(if wide {
            [self.f64()?, self.f64()?, self.f64()?]
        } else {
            [self.f32()?, self.f32()?, self.f32()?]
        })
    }
    fn quat(&mut self, wide: bool) -> Res<[f64; 4]> {
        Ok(if wide {
            [self.f64()?, self.f64()?, self.f64()?, self.f64()?]
        } else {
            [self.f32()?, self.f32()?, self.f32()?, self.f32()?]
        })
    }
    fn transform(&mut self, wide: bool) -> Res<Transform> {
        let rotation = self.quat(wide)?;
        let translation = self.vector(wide)?;
        self.vector(wide)?;
        Ok(Transform {
            rotation,
            translation,
        })
    }
    // Returns the version of Unreal's own file layout.
    fn package(&mut self) -> Res<i32> {
        self.take(8)?;
        let ue5 = self.i32()?;
        self.take(4 + 10)?;
        self.text()?;
        let n = self.count()?;
        self.take(n.checked_mul(20).ok_or(ODD)?)?;
        Ok(ue5)
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Transform {
    pub rotation: [f64; 4],
    pub translation: [f64; 3],
}
#[derive(Clone, Copy)]
struct Layout {
    version: i32,
    ue5: i32,
}
impl Layout {
    fn full(self) -> bool {
        self.version >= PACKAGE && self.ue5 >= FULL_TAGS
    }
    fn wide(self) -> bool {
        self.version >= WIDE
    }
}

pub struct Prop<'a> {
    pub name: Text<'a>,
    kind: Text<'a>,
    // What a list or structure holds.
    inner: Text<'a>,
    flag: bool,
    data: &'a [u8],
    layout: Layout,
}
fn tag_node<'a>(r: &mut Reader<'a>, depth: u8) -> Res<[Text<'a>; 2]> {
    if depth > 8 {
        return Err(ODD);
    }
    let name = r.text()?;
    let mut inner = Cow::Borrowed("");
    for i in 0..r.count()? {
        let [child, _] = tag_node(r, depth + 1)?;
        if i == 0 {
            inner = child;
        }
    }
    Ok([name, inner])
}
// The description in front of a value, and how many bytes the value takes.
fn tag<'a>(r: &mut Reader<'a>, layout: Layout) -> Res<Option<(Prop<'a>, usize)>> {
    let name = r.text()?;
    if name == "None" {
        return Ok(None);
    }
    if layout.full() {
        let [kind, inner] = tag_node(r, 0)?;
        let size = r.size()?;
        let flags = r.u8()?;
        if flags & 1 != 0 {
            r.i32()?;
        }
        if flags & 2 != 0 {
            r.take(16)?;
        }
        let flag = flags & 16 != 0;
        return Ok(Some((
            Prop {
                name,
                kind,
                inner,
                flag,
                data: &[],
                layout,
            },
            size,
        )));
    }
    let kind = r.text()?;
    let size = r.size()?;
    r.i32()?;
    let (mut inner, mut flag) = (Cow::Borrowed(""), false);
    match &*kind {
        "ArrayProperty" | "SetProperty" | "ByteProperty" | "EnumProperty" => inner = r.text()?,
        "StructProperty" => {
            inner = r.text()?;
            r.take(16)?;
        }
        "BoolProperty" => flag = r.u8()? as i8 > 0,
        "MapProperty" => {
            r.text()?;
            r.text()?;
        }
        _ => {}
    }
    if r.u8()? == 1 {
        r.take(16)?;
    }
    Ok(Some((
        Prop {
            name,
            kind,
            inner,
            flag,
            data: &[],
            layout,
        },
        size,
    )))
}
fn property<'a>(r: &mut Reader<'a>, layout: Layout) -> Res<Option<Prop<'a>>> {
    let Some((mut p, size)) = tag(r, layout)? else {
        return Ok(None);
    };
    p.data = r.take(size)?;
    Ok(Some(p))
}

#[derive(Default)]
pub struct Props<'a>(Vec<Prop<'a>>);
impl<'a> Props<'a> {
    fn read(r: &mut Reader<'a>, layout: Layout) -> Res<Self> {
        let mut list = Vec::new();
        while let Some(p) = property(r, layout)? {
            list.push(p);
        }
        Ok(Self(list))
    }
    pub fn get(&self, name: &str) -> Option<&Prop<'a>> {
        let mut found = self.0.iter().filter(|p| p.name == name);
        // A fixed array repeats the name. Beltline uses none of those.
        found.next().filter(|_| found.next().is_none())
    }
    pub fn num(&self, name: &str) -> Option<f64> {
        self.get(name)?.num()
    }
    pub fn flag(&self, name: &str) -> bool {
        self.get(name)
            .is_some_and(|p| p.kind == "BoolProperty" && p.flag)
    }
    pub fn path(&self, name: &str) -> Option<Text<'a>> {
        self.get(name)?.path()
    }
    pub fn paths(&self, name: &str) -> Option<Vec<Text<'a>>> {
        self.get(name)?.paths()
    }
    pub fn text(&self, name: &str) -> Option<String> {
        self.get(name)?.text()
    }
    pub fn vector(&self, name: &str) -> Option<[f64; 3]> {
        self.get(name)?.vector()
    }
    pub fn group(&self, name: &str) -> Option<Props<'a>> {
        self.get(name)?.group()
    }
    pub fn groups(&self, name: &str) -> Option<Vec<Props<'a>>> {
        self.get(name)?.groups()
    }
}
impl<'a> Prop<'a> {
    fn open(&self) -> Reader<'a> {
        Reader::new(self.data)
    }
    pub fn num(&self) -> Option<f64> {
        let mut r = self.open();
        let n = match &*self.kind {
            "IntProperty" => r.i32().ok()? as f64,
            "UInt32Property" => r.i32().ok()? as u32 as f64,
            "Int8Property" => r.u8().ok()? as i8 as f64,
            "UInt8Property" => r.u8().ok()? as f64,
            "FloatProperty" | "SingleProperty" => r.f32().ok()?,
            "DoubleProperty" => r.f64().ok()?,
            _ => return None,
        };
        n.is_finite().then_some(n)
    }
    pub fn path(&self) -> Option<Text<'a>> {
        matches!(&*self.kind, "ObjectProperty" | "InterfaceProperty")
            .then(|| self.open().reference().ok())?
    }
    pub fn text(&self) -> Option<String> {
        let mut r = self.open();
        let found = match &*self.kind {
            "StrProperty" | "NameProperty" | "EnumProperty" => r.text().ok()?,
            "ByteProperty" if self.data.len() > 1 => r.text().ok()?,
            "TextProperty" => {
                r.i32().ok()?;
                match r.u8().ok()? as i8 {
                    0 => {
                        r.text().ok()?;
                        r.text().ok()?;
                        r.text().ok()?
                    }
                    -1 if r.i32().ok()? == 1 => r.text().ok()?,
                    _ => return None,
                }
            }
            _ => return None,
        };
        Some(found.into_owned())
    }
    pub fn vector(&self) -> Option<[f64; 3]> {
        (self.kind == "StructProperty" && matches!(&*self.inner, "Vector" | "Rotator"))
            .then(|| self.open().vector(self.layout.wide()).ok())?
    }
    pub fn rotation(&self) -> Option<[f64; 4]> {
        (self.kind == "StructProperty" && matches!(&*self.inner, "Quat" | "Vector4" | "Vector4D"))
            .then(|| self.open().quat(self.layout.wide()).ok())?
    }
    // The item in an inventory slot, and whether it carries its own state.
    pub fn item(&self) -> Option<(Text<'a>, bool)> {
        if self.kind != "StructProperty" || self.inner != "InventoryItem" {
            return None;
        }
        let mut r = self.open();
        let path = r.reference().ok()?;
        let state = self.layout.version >= ITEM_STATE && r.i32().ok()? >= 1;
        Some((path, state))
    }
    pub fn group(&self) -> Option<Props<'a>> {
        (self.kind == "StructProperty").then(|| Props::read(&mut self.open(), self.layout).ok())?
    }
    fn list(&self, kind: &str) -> Option<(usize, Reader<'a>)> {
        if self.kind != "ArrayProperty" || self.inner != kind {
            return None;
        }
        let mut r = self.open();
        let n = r.count().ok()?;
        Some((n, r))
    }
    pub fn paths(&self) -> Option<Vec<Text<'a>>> {
        let (n, mut r) = self
            .list("ObjectProperty")
            .or_else(|| self.list("InterfaceProperty"))?;
        (0..n).map(|_| r.reference().ok()).collect()
    }
    pub fn groups(&self) -> Option<Vec<Props<'a>>> {
        let (n, mut r) = self.list("StructProperty")?;
        if self.layout.version < PACKAGE {
            // An older layout repeats the description in front of the list. Some
            // tools write a wrong size there, so only step over the text.
            tag(&mut r, self.layout).ok()??;
        }
        (0..n)
            .map(|_| Props::read(&mut r, self.layout).ok())
            .collect()
    }
    pub fn raw(&self) -> Option<&'a [u8]> {
        let (n, mut r) = self.list("ByteProperty")?;
        r.take(n).ok()
    }
    pub fn whole_numbers(&self) -> Option<Vec<i32>> {
        let (n, mut r) = self.list("IntProperty")?;
        (0..n).map(|_| r.i32().ok()).collect()
    }
}

pub struct Object<'a> {
    pub entity: bool,
    pub class: Text<'a>,
    pub name: Text<'a>,
    pub parent: Text<'a>,
    pub transform: Option<Transform>,
    layout: Layout,
    data: &'a [u8],
}
pub struct Chain<'a> {
    pub belts: Vec<(Text<'a>, f64, f64)>,
    pub items: Vec<(Text<'a>, f64)>,
}
impl<'a> Object<'a> {
    pub fn is(&self, end: &str) -> bool {
        self.class.ends_with(end)
    }
    fn body(&self) -> Res<(Props<'a>, Reader<'a>)> {
        let mut r = Reader::new(self.data);
        if self.entity {
            r.reference()?;
            for _ in 0..r.count()? {
                r.reference()?;
            }
        }
        if self.layout.full() {
            r.u8()?;
        }
        let props = Props::read(&mut r, self.layout)?;
        if r.i32()? > 0 {
            r.take(16)?;
        }
        Ok((props, r))
    }
    pub fn props(&self) -> Res<Props<'a>> {
        Ok(self.body()?.0)
    }
    pub fn wire(&self) -> Res<(Text<'a>, Text<'a>)> {
        let (_, mut r) = self.body()?;
        Ok((r.reference()?, r.reference()?))
    }
    pub fn vehicle_behind(&self) -> Option<Text<'a>> {
        let (_, mut r) = self.body().ok()?;
        for _ in 0..r.count().ok()? {
            r.text().ok()?;
            r.take(8 * 13 + 1).ok()?;
        }
        r.reference().ok()?;
        r.reference().ok()
    }
    fn carried(&self, r: &mut Reader<'a>) -> Res<Text<'a>> {
        let path = r.reference()?;
        if self.layout.version < ITEM_STATE {
            r.reference()?;
        } else {
            self.state(r)?;
        }
        Ok(path)
    }
    fn state(&self, r: &mut Reader<'a>) -> Res<Option<&'a [u8]>> {
        if r.i32()? < 1 {
            return Ok(None);
        }
        r.reference()?;
        let n = r.size()?;
        Ok(Some(r.take(n)?))
    }
    pub fn chain(&self) -> Res<Chain<'a>> {
        let (_, mut r) = self.body()?;
        r.reference()?;
        r.reference()?;
        let mut belts = Vec::new();
        for _ in 0..r.count()? {
            r.reference()?;
            let belt = r.reference()?;
            let n = r.count()?;
            r.take(n.checked_mul(72).ok_or(ODD)?)?;
            r.f32()?;
            belts.push((belt, r.f32()?, r.f32()?));
            r.take(12)?;
        }
        r.take(16)?;
        let mut items = Vec::new();
        for _ in 0..r.count()? {
            items.push((self.carried(&mut r)?, r.f32()?));
        }
        Ok(Chain { belts, items })
    }
    // Foundations and other parts the game stores together, by type. Beams say how long
    // they are. For everything else that is 0.
    pub fn light(&self) -> Res<Vec<Light<'a>>> {
        let (_, mut r) = self.body()?;
        let version = if self.layout.version >= LIGHT_VERSION {
            r.i32()?
        } else {
            0
        };
        let mut list = Vec::new();
        for _ in 0..r.count()? {
            let class = r.reference()?;
            let mut rows = Vec::new();
            for _ in 0..r.count()? {
                let place = r.transform(true)?;
                let mut length = 0.0;
                for _ in 0..4 {
                    r.reference()?;
                }
                r.take(32)?;
                r.reference()?;
                r.u8()?;
                r.reference()?;
                r.reference()?;
                if version >= 2
                    && let Some(data) = self.state(&mut r)?
                    && class.contains("Beam")
                {
                    length = Props::read(&mut Reader::new(data), self.layout)?
                        .num("BeamLength")
                        .unwrap_or(0.0);
                }
                rows.push((place, length));
                if version >= 3 {
                    r.take(if self.layout.version >= PLAYER_INFO {
                        5
                    } else {
                        2
                    })?;
                }
            }
            list.push((class, rows));
        }
        Ok(list)
    }
}

#[derive(Debug, Default)]
pub struct Header {
    pub version: i32,
    pub build: i32,
    pub map: String,
    pub session: String,
    pub seconds: i32,
}
// A plain section in front of the packed part, so the name is quick to read.
fn header(r: &mut Reader) -> Res<Header> {
    let kind = r.i32()?;
    let (version, build) = (r.i32()?, r.i32()?);
    if kind >= 14 {
        r.text()?;
    }
    let map = r.text()?.into_owned();
    r.text()?;
    let session = r.text()?.into_owned();
    let seconds = r.i32()?;
    r.i64()?;
    r.u8()?;
    if kind >= 7 {
        r.i32()?;
    }
    if kind >= 8 {
        r.text()?;
        r.i32()?;
    }
    if kind >= 10 {
        r.text()?;
    }
    if kind >= 11 {
        r.i32()?;
    }
    if kind >= 12 && r.i32()? == 1 {
        r.take(16)?;
    }
    if kind >= 13 {
        r.i32()?;
    }
    if version < SUBLEVELS.max(COMPRESSED) {
        return Err("This save is from a game version before Update 6.");
    }
    Ok(Header {
        version,
        build,
        map,
        session,
        seconds,
    })
}
pub fn session_name(head: &[u8]) -> Option<String> {
    let mut r = Reader::new(head);
    let kind = r.i32().ok()?;
    r.take(8).ok()?;
    for _ in 0..if kind >= 14 { 3 } else { 2 } {
        r.text().ok()?;
    }
    let name = r.text().ok()?;
    (!name.is_empty()).then(|| name.into_owned())
}

const CHUNK: usize = 64 << 20;
const BODY: usize = 2 << 30;
fn inflate(mut r: Reader) -> Res<Vec<u8>> {
    let mut parts = Vec::new();
    let mut total = 0usize;
    let mut old = false;
    while r.at < r.b.len() {
        let head = r.clone();
        if parts.is_empty() {
            old = u32::from_le_bytes(r.clone().take(8)?[4..].try_into().unwrap()) == 0;
        }
        r = head;
        r.take(if old { 24 } else { 25 })?;
        let full = r.size()?;
        r.take(4)?;
        let packed = r.size()?;
        r.take(12)?;
        total += full;
        if full > CHUNK || total > BODY {
            return Err("This file unpacks to more than Beltline can read.");
        }
        parts.push((r.take(packed)?, full));
    }
    let mut body = vec![0u8; total];
    let mut slots = Vec::new();
    let mut rest = &mut body[..];
    for (packed, full) in parts {
        let (slot, more) = rest.split_at_mut(full);
        slots.push((packed, slot));
        rest = more;
    }
    let workers = std::thread::available_parallelism()
        .map_or(2, |n| n.get())
        .clamp(1, 6);
    let each = slots.len().div_ceil(workers).max(1);
    let fine = std::thread::scope(|s| {
        let jobs: Vec<_> = slots
            .chunks_mut(each)
            .map(|rows| {
                s.spawn(move || {
                    rows.iter_mut()
                        .all(|(packed, slot)| ZlibDecoder::new(*packed).read_exact(slot).is_ok())
                })
            })
            .collect();
        jobs.into_iter().all(|j| j.join().unwrap_or(false))
    });
    if fine {
        Ok(body)
    } else {
        Err("Part of this file could not be unpacked.")
    }
}

fn headers<'a>(r: &mut Reader<'a>, layout: Layout) -> Res<Vec<Object<'a>>> {
    let mut list = Vec::new();
    for _ in 0..r.count()? {
        let entity = match r.i32()? {
            0 => false,
            1 => true,
            _ => return Err(ODD),
        };
        let class = r.text()?;
        r.text()?;
        let name = r.text()?;
        if layout.version >= FLAGS {
            r.i32()?;
        }
        let (mut parent, mut transform) = ("".into(), None);
        if entity {
            r.i32()?;
            transform = Some(r.transform(false)?);
            r.i32()?;
        } else {
            parent = r.text()?;
        }
        list.push(Object {
            entity,
            class,
            name,
            parent,
            transform,
            layout,
            data: &[],
        });
    }
    Ok(list)
}
fn references(r: &mut Reader) -> Res<()> {
    for _ in 0..r.count()? {
        r.reference()?;
    }
    Ok(())
}
fn level<'a>(r: &mut Reader<'a>, top: Layout, main: bool, all: &mut Vec<Object<'a>>) -> Res<()> {
    let blob = |r: &mut Reader<'a>| -> Res<&'a [u8]> {
        let n = r.size()?;
        if top.version >= UE5 {
            r.i32()?;
        }
        r.take(n)
    };
    let (contents, data) = (blob(r)?, blob(r)?);
    let mut layout = top;
    if main {
        for _ in 0..r.count()? {
            r.text()?;
            references(r)?;
        }
    } else {
        if top.version >= LEVEL_VERSION {
            layout.version = r.i32()?;
        }
        references(r)?;
        if top.version >= PACKAGE && r.i32()? >= 1 {
            layout.ue5 = r.package()?;
        }
    }
    let mut list = headers(&mut Reader::new(contents), layout)?;
    let mut r = Reader::new(data);
    if r.size()? != list.len() {
        return Err(ODD);
    }
    for o in &mut list {
        o.layout.version = 0;
        if layout.version >= PARTITION {
            o.layout.version = r.i32()?;
            r.i32()?;
        }
        let n = r.size()?;
        o.data = r.take(n)?;
        if o.layout.version >= PACKAGE && r.i32()? == 1 {
            o.layout.ue5 = r.package()?;
        }
    }
    all.append(&mut list);
    Ok(())
}

/// One type of part without an object of its own: where each is, and how long.
pub type Light<'a> = (Text<'a>, Vec<(Transform, f64)>);

/// The unpacked part of a save. It owns the bytes the objects point into.
pub struct Save {
    pub header: Header,
    body: Vec<u8>,
}
impl Save {
    pub fn open(file: &[u8]) -> Res<Self> {
        let mut r = Reader::new(file);
        let header = header(&mut r)?;
        let body = inflate(r)?;
        Ok(Self { header, body })
    }
    pub fn objects(&self) -> Res<Vec<Object<'_>>> {
        let version = self.header.version;
        let mut r = Reader::new(&self.body);
        let extra = if version >= UE5 { 8 } else { 4 };
        if r.size()? + extra != self.body.len() {
            return Err("This save is not complete.");
        }
        if version >= UE5 {
            r.i32()?;
        }
        let mut layout = Layout { version, ue5: 1000 };
        if version >= PACKAGE {
            layout.ue5 = r.package()?;
        }
        if version >= PARTITION {
            for _ in 0..r.count()? {
                r.text()?;
                r.take(8)?;
                for _ in 0..r.count()? {
                    r.text()?;
                    r.take(4)?;
                }
            }
        }
        let mut all = Vec::new();
        for _ in 0..r.count()? {
            let name = r.text()?;
            level(&mut r, layout, name == self.header.map, &mut all)?;
        }
        level(&mut r, layout, true, &mut all)?;
        Ok(all)
    }
}

pub struct Blueprint {
    pub version: i32,
    pub build: i32,
    pub size: [i32; 3],
    pub cost: Vec<(String, i32)>,
    layout: Layout,
    body: Vec<u8>,
}
impl Blueprint {
    pub fn open(file: &[u8]) -> Res<Self> {
        let mut r = Reader::new(file);
        r.i32()?;
        let (version, build) = (r.i32()?, r.i32()?);
        let size = [r.i32()?, r.i32()?, r.i32()?];
        let mut cost = Vec::new();
        for _ in 0..r.count()? {
            cost.push((r.reference()?.into_owned(), r.i32()?));
        }
        references(&mut r)?;
        let mut layout = Layout { version, ue5: 1000 };
        if version >= PACKAGE {
            layout.ue5 = r.package()?;
        }
        let body = inflate(r)?;
        Ok(Self {
            version,
            build,
            size,
            cost,
            layout,
            body,
        })
    }
    pub fn objects(&self) -> Res<Vec<Object<'_>>> {
        let mut r = Reader::new(&self.body);
        if r.size()? + 4 != self.body.len() {
            return Err("This blueprint is not complete.");
        }
        r.i32()?;
        let mut list = headers(&mut r, self.layout)?;
        r.i32()?;
        if r.size()? != list.len() {
            return Err(ODD);
        }
        for o in &mut list {
            let n = r.size()?;
            if n == 0 {
                return Err(ODD);
            }
            o.data = r.take(n)?;
        }
        Ok(list)
    }
}
