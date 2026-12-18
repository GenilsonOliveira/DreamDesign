//! Dream Design's image engine: one PhotoCraft session behind a small API the web app calls
//! through wasm-bindgen. Everything crosses the boundary as bytes or JSON text, so the
//! TypeScript side never mirrors PhotoCraft's types. The same API is plain Rust for native tests.
#![forbid(unsafe_code)]

use photocraft_engine::{Session, command_specs, commands, inspect};
use serde_json::{Value, json};

/// A failure to hand back to the caller as text.
#[derive(Debug)]
pub struct EngineFailure(pub String);

impl<E: std::fmt::Display> From<E> for EngineFailure {
    fn from(error: E) -> Self {
        Self(error.to_string())
    }
}

type Result<T> = std::result::Result<T, EngineFailure>;

/// One editing session: the open documents, their history and the command registry.
pub struct PhotoSession {
    session: Session,
}

impl Default for PhotoSession {
    fn default() -> Self {
        Self::new()
    }
}

impl PhotoSession {
    pub fn new() -> Self {
        Self { session: Session::new() }
    }

    /// Opens an image or document from its bytes (`name` carries the extension: png, jpg, psd,
    /// pcraft, ...) and makes it the active document. Returns `{index, name, width, height, layers, warnings}`.
    pub fn open(&mut self, name: &str, bytes: &[u8]) -> Result<Value> {
        let is_pcraft = std::path::Path::new(name).extension().is_some_and(|e| e.eq_ignore_ascii_case(photocraft_format::EXTENSION));
        let (mut document, warnings) = if is_pcraft {
            let document = photocraft_format::load_from_bytes(bytes)?;
            let warnings = photocraft_io::open_warnings(&document);
            (document, warnings)
        } else {
            let opened = photocraft_io::import_with_options(name, bytes, &photocraft_io::ImportOptions::default())?;
            (opened.document, opened.warnings)
        };
        document.name = name.to_owned();
        let index = self.session.add_document(document, None);
        let d = &self.session.documents()[index];
        Ok(json!({
            "index": index,
            "name": d.doc.name,
            "width": d.doc.size.width,
            "height": d.doc.size.height,
            "layers": d.doc.layer_count(),
            "warnings": warnings,
        }))
    }

    /// Every engine command with its parameters and whether it can run now.
    pub fn commands(&self) -> Value {
        Value::Array(command_specs().iter().map(|c| commands::list_entry(&self.session, c, self.session.disabled_reason(c.id))).collect())
    }

    /// Runs engine command `id` with JSON `params` on the active document, to completion.
    pub fn run(&mut self, id: &str, params: Value) -> Result<Value> {
        Ok(self.session.execute(id, params)?)
    }

    /// The active document's structure: layers front first, sizes, selection, history.
    pub fn inspect(&self) -> Result<Value> {
        let index = self.active()?;
        Ok(inspect::document(&self.session.documents()[index]))
    }

    /// The open documents and which one is active.
    pub fn documents(&self) -> Value {
        inspect::session(&self.session)
    }

    /// Makes document `index` the active one.
    pub fn select(&mut self, index: usize) -> bool {
        self.session.set_active(index)
    }

    pub fn undo(&mut self) -> bool {
        self.session.undo()
    }

    pub fn redo(&mut self) -> bool {
        self.session.redo()
    }

    /// The active document flattened to a PNG whose longer side is at most `max_side` (0: full size).
    pub fn render_png(&self, max_side: u32) -> Result<Vec<u8>> {
        let doc = &self.session.documents()[self.active()?].doc;
        let side = if max_side == 0 { doc.size.width.max(doc.size.height) } else { max_side };
        let img = photocraft_compose::thumbnail(doc, side.max(1));
        let image = photocraft_codecs::Image::from_u8(img.width, img.height, photocraft_codecs::ChannelLayout::Rgba, img.pixels)?;
        Ok(photocraft_codecs::encode(&image, photocraft_codecs::Format::Png, &Default::default())?)
    }

    /// The active document encoded as `format`: `pcraft` keeps every layer and edit; `psd`, `png`,
    /// `jpg`, `webp`, `tiff`, ... go through PhotoCraft's exporters.
    pub fn save(&self, format: &str) -> Result<Vec<u8>> {
        let doc = &self.session.documents()[self.active()?].doc;
        if format.eq_ignore_ascii_case(photocraft_format::EXTENSION) {
            return Ok(photocraft_format::save_to_bytes(doc, &photocraft_format::SaveOptions::default())?);
        }
        Ok(photocraft_io::export(doc, format, &photocraft_io::ExportOptions::default())?.bytes)
    }

    fn active(&self) -> Result<usize> {
        self.session.active_index().ok_or_else(|| EngineFailure("no document open".into()))
    }
}

#[cfg(target_arch = "wasm32")]
mod web {
    use super::{EngineFailure, PhotoSession};
    use wasm_bindgen::prelude::*;

    fn js(error: EngineFailure) -> JsError {
        JsError::new(&error.0)
    }

    fn text(value: serde_json::Value) -> String {
        value.to_string()
    }

    /// The engine as JavaScript sees it. JSON goes in and out as strings.
    #[wasm_bindgen]
    pub struct PhotoEngine(PhotoSession);

    #[wasm_bindgen]
    impl PhotoEngine {
        #[wasm_bindgen(constructor)]
        pub fn new() -> PhotoEngine {
            PhotoEngine(PhotoSession::new())
        }

        pub fn open(&mut self, name: &str, bytes: &[u8]) -> Result<String, JsError> {
            self.0.open(name, bytes).map(text).map_err(js)
        }

        pub fn commands(&self) -> String {
            text(self.0.commands())
        }

        pub fn run(&mut self, id: &str, params_json: &str) -> Result<String, JsError> {
            let params = if params_json.trim().is_empty() { serde_json::Value::Object(Default::default()) } else { serde_json::from_str(params_json).map_err(|e| JsError::new(&e.to_string()))? };
            self.0.run(id, params).map(text).map_err(js)
        }

        pub fn inspect(&self) -> Result<String, JsError> {
            self.0.inspect().map(text).map_err(js)
        }

        pub fn documents(&self) -> String {
            text(self.0.documents())
        }

        pub fn select(&mut self, index: usize) -> bool {
            self.0.select(index)
        }

        pub fn undo(&mut self) -> bool {
            self.0.undo()
        }

        pub fn redo(&mut self) -> bool {
            self.0.redo()
        }

        #[wasm_bindgen(js_name = renderPng)]
        pub fn render_png(&self, max_side: u32) -> Result<Vec<u8>, JsError> {
            self.0.render_png(max_side).map_err(js)
        }

        pub fn save(&self, format: &str) -> Result<Vec<u8>, JsError> {
            self.0.save(format).map_err(js)
        }
    }

    impl Default for PhotoEngine {
        fn default() -> Self {
            Self::new()
        }
    }
}
