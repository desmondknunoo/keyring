//! QR export (SVG data URL) and QR import (RGBA image decode).

use base64::{engine::general_purpose::STANDARD, Engine as _};
use qrcode::{EcLevel, QrCode};

pub fn generate(text: &str) -> Result<String, String> {
    let code =
        QrCode::with_error_correction_level(text.as_bytes(), EcLevel::M).map_err(|e| e.to_string())?;
    let svg = code
        .render::<qrcode::render::svg::Color>()
        .quiet_zone(true)
        .min_dimensions(240, 240)
        .build();
    Ok(format!(
        "data:image/svg+xml;base64,{}",
        STANDARD.encode(svg)
    ))
}

pub fn decode(data: &[u8], width: usize, height: usize) -> Result<String, String> {
    if width == 0 || height == 0 {
        return Err("Empty image".into());
    }
    if data.len() < width * height * 4 {
        return Err("Image data size mismatch".into());
    }

    let mut gray = Vec::with_capacity(width * height);
    for px in data.chunks_exact(4).take(width * height) {
        let luma = 0.299 * px[0] as f32 + 0.587 * px[1] as f32 + 0.114 * px[2] as f32;
        gray.push(luma.round() as u8);
    }

    let mut img = rqrr::PreparedImage::prepare_from_greyscale(width, height, |x, y| {
        gray[y * width + x]
    });
    for grid in img.detect_grids() {
        if let Ok((_meta, content)) = grid.decode() {
            return Ok(content);
        }
    }
    Err("No QR code found in image".into())
}
