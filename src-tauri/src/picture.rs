//! Opens the map's AVIF tiles. The web view on many Linux systems cannot, so the
//! app does it on every system in the same way.

use re_rav1d::{Decoder, PixelLayout, PlanarImageComponent as Part, Settings, pixel};
use std::io;

pub struct Picture {
    pub width: usize,
    pub height: usize,
    /// Red, green and blue, row by row.
    pub rgb: Vec<u8>,
}
fn odd() -> io::Error {
    io::Error::other("This map tile cannot be shown.")
}
pub fn open(file: &[u8]) -> io::Result<Picture> {
    let data = avif_parse::AvifData::from_reader(&mut &file[..]).map_err(|_| odd())?;
    let mut settings = Settings::new();
    settings.set_n_threads(1);
    settings.set_max_frame_delay(1);
    settings.set_frame_size_limit(4096 * 4096);
    let mut decoder = Decoder::with_settings(&settings).map_err(|_| odd())?;
    decoder
        .send_data(data.primary_item.to_vec(), None, None, None)
        .map_err(|_| odd())?;
    let p = decoder.get_picture().map_err(|_| odd())?;
    if p.bit_depth() != 8 {
        return Err(odd());
    }
    let (width, height) = (p.width() as usize, p.height() as usize);
    let (kr, kb) = match p.matrix_coefficients() {
        pixel::MatrixCoefficients::BT709 => (0.2126, 0.0722),
        pixel::MatrixCoefficients::BT2020NonConstantLuminance => (0.2627, 0.0593),
        // What a browser assumes when a file does not say.
        _ => (0.299, 0.114),
    };
    let full = matches!(p.color_range(), pixel::YUVRange::Full);
    let (low, gain, color) = if full {
        (0., 1., 1.)
    } else {
        (16., 255. / 219., 255. / 224.)
    };
    let (wide, tall) = match p.pixel_layout() {
        PixelLayout::I444 => (0, 0),
        PixelLayout::I422 => (1, 0),
        PixelLayout::I420 => (1, 1),
        PixelLayout::I400 => return Err(odd()),
    };
    let plain = matches!(p.matrix_coefficients(), pixel::MatrixCoefficients::Identity);
    if plain && (wide, tall) != (0, 0) {
        return Err(odd());
    }
    let plane = |part| (p.plane(part), p.stride(part) as usize);
    let (luma, across) = plane(Part::Y);
    let (blue, aside) = plane(Part::U);
    let (red, _) = plane(Part::V);
    let kg = 1. - kr - kb;
    let fixed = |v: f64| (v * 65536.).round() as i32;
    let scale = fixed(gain);
    let (rv, bu) = (fixed(2. * (1. - kr) * color), fixed(2. * (1. - kb) * color));
    let gu = fixed(-2. * (1. - kb) * kb / kg * color);
    let gv = fixed(-2. * (1. - kr) * kr / kg * color);
    let mut rgb = Vec::with_capacity(width * height * 3);
    let last = ((width - 1) >> wide, (height - 1) >> tall);
    let mut near = vec![(0i32, 0i32); width];
    for y in 0..height {
        // Color is stored at half the size. Blend neighbors, or edges get blocky.
        let row = y >> tall;
        let other = match (tall, y & 1) {
            (0, _) => row,
            (_, 0) => row.saturating_sub(1),
            _ => (row + 1).min(last.1),
        };
        for (x, out) in near.iter_mut().enumerate() {
            let col = x >> wide;
            let side = match (wide, x & 1) {
                (0, _) => col,
                (_, 0) => col.saturating_sub(1),
                _ => (col + 1).min(last.0),
            };
            let blend = |plane: &[u8]| {
                let at = |r: usize, c: usize| plane[r * aside + c] as i32;
                (9 * at(row, col) + 3 * at(row, side) + 3 * at(other, col) + at(other, side) + 8)
                    >> 4
            };
            *out = (blend(&blue) - 128, blend(&red) - 128);
        }
        let line = &luma[y * across..][..width];
        if plain {
            // Empty areas hold green, blue and red as they are.
            let (b, r) = (&blue[y * aside..][..width], &red[y * aside..][..width]);
            for ((g, b), r) in line.iter().zip(b).zip(r) {
                rgb.extend([*r, *g, *b]);
            }
            continue;
        }
        for (l, (u, v)) in line.iter().zip(&near) {
            let l = (*l as i32 - low as i32) * scale + 32768;
            let to = |n: i32| (n >> 16).clamp(0, 255) as u8;
            rgb.extend([to(l + rv * v), to(l + gu * u + gv * v), to(l + bu * u)]);
        }
    }
    Ok(Picture { width, height, rgb })
}
impl Picture {
    /// Averages every four pixels into one.
    pub fn half(&self) -> Picture {
        let (width, height) = (self.width / 2, self.height / 2);
        let mut rgb = Vec::with_capacity(width * height * 3);
        for y in 0..height {
            let row = &self.rgb[y * 2 * self.width * 3..][..self.width * 6];
            let (a, b) = row.split_at(self.width * 3);
            for (p, q) in a.as_chunks::<6>().0.iter().zip(b.as_chunks::<6>().0) {
                for c in 0..3 {
                    let sum = p[c] as u16 + p[c + 3] as u16 + q[c] as u16 + q[c + 3] as u16;
                    rgb.push(((sum + 2) >> 2) as u8);
                }
            }
        }
        Picture { width, height, rgb }
    }
    pub fn blank(size: usize) -> Picture {
        Picture {
            width: size,
            height: size,
            rgb: vec![0; size * size * 3],
        }
    }
    pub fn paste(&mut self, from: &Picture, x: usize, y: usize) {
        for (i, row) in from.rgb.chunks_exact(from.width * 3).enumerate() {
            let at = ((y + i) * self.width + x) * 3;
            self.rgb[at..at + row.len()].copy_from_slice(row);
        }
    }
    pub fn cut(&self, x: usize, y: usize, size: usize) -> Picture {
        let mut rgb = Vec::with_capacity(size * size * 3);
        for row in y..y + size {
            rgb.extend_from_slice(&self.rgb[(row * self.width + x) * 3..][..size * 3]);
        }
        Picture {
            width: size,
            height: size,
            rgb,
        }
    }
    pub fn jpeg(&self) -> io::Result<Vec<u8>> {
        let mut out = Vec::new();
        jpeg_encoder::Encoder::new(&mut out, 88)
            .encode(
                &self.rgb,
                self.width as u16,
                self.height as u16,
                jpeg_encoder::ColorType::Rgb,
            )
            .map_err(io::Error::other)?;
        Ok(out)
    }
    /// A plain bitmap. Large, but it never leaves the app and opens at once.
    pub fn bitmap(&self) -> Vec<u8> {
        let line = (self.width * 3).next_multiple_of(4);
        let size = 54 + line * self.height;
        let mut out = Vec::with_capacity(size);
        out.extend(b"BM");
        for n in [size as u32, 0, 54, 40, self.width as u32] {
            out.extend(n.to_le_bytes());
        }
        // A negative height means the first row is at the top.
        out.extend((-(self.height as i32)).to_le_bytes());
        out.extend([1, 0, 24, 0]);
        out.extend([0; 24]);
        for row in self.rgb.chunks_exact(self.width * 3) {
            for p in row.as_chunks::<3>().0 {
                out.extend([p[2], p[1], p[0]]);
            }
            out.extend(std::iter::repeat_n(0, line - self.width * 3));
        }
        out
    }
}
