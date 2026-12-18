//! The facade end to end on a tiny image: open, edit, undo, render and save.
use dream_photo_engine::PhotoSession;
use serde_json::json;

fn png(width: u32, height: u32, rgba: [u8; 4]) -> Vec<u8> {
    let pixels = rgba.repeat((width * height) as usize);
    let image = photocraft_codecs::Image::from_u8(width, height, photocraft_codecs::ChannelLayout::Rgba, pixels).unwrap();
    photocraft_codecs::encode(&image, photocraft_codecs::Format::Png, &Default::default()).unwrap()
}

fn first_pixel(png_bytes: &[u8]) -> Vec<u8> {
    let image = photocraft_codecs::decode(png_bytes).unwrap();
    image.to_rgba8()[..4].to_vec()
}

#[test]
fn opens_edits_undoes_renders_and_saves() {
    let mut s = PhotoSession::new();
    let opened = s.open("red.png", &png(4, 3, [255, 0, 0, 255])).unwrap();
    assert_eq!(opened["width"], 4);
    assert_eq!(opened["height"], 3);

    assert!(s.commands().as_array().unwrap().iter().any(|c| c["id"] == "image.adjustments.invert"));

    s.run("image.adjustments.invert", json!({})).unwrap();
    assert_eq!(first_pixel(&s.render_png(0).unwrap()), [0, 255, 255, 255]);

    assert!(s.undo());
    assert_eq!(first_pixel(&s.render_png(0).unwrap()), [255, 0, 0, 255]);
    assert!(s.redo());

    s.run("layer.new.layer", json!({})).unwrap();
    let layers = s.inspect().unwrap();
    assert!(layers.to_string().contains("Layer 1"), "{layers}");

    let bundle = s.save("pcraft").unwrap();
    let mut again = PhotoSession::new();
    let reopened = again.open("copy.pcraft", &bundle).unwrap();
    assert_eq!(reopened["layers"], opened["layers"].as_u64().unwrap() + 1);
    assert_eq!(first_pixel(&again.render_png(0).unwrap()), [0, 255, 255, 255]);

    assert!(!s.save("psd").unwrap().is_empty());
}
