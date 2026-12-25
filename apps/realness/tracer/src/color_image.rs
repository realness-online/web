use serde::{Deserialize, Serialize};
use vtracer::{ColorImage, Config, Hierarchical, Pipeline, Segmentation, VectorDoc};
use wasm_bindgen::prelude::*;
use web_sys::ImageData;

const SEGMENTED: i32 = 40;
const COMPOSED: i32 = 50;

#[derive(Debug, Deserialize)]
pub struct ColorImageConverterParams {
    pub filter_speckle: usize,
    pub color_precision: i32,
    pub layer_difference: i32,
    pub simplify: f64,
    pub optimize: u8,
    pub path_precision: u32,
}

#[derive(Debug, Serialize)]
pub struct PathData {
    pub d: String,
    pub color: ColorData,
    pub offset: PointData,
}

#[derive(Debug, Serialize)]
pub struct ColorData {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

#[derive(Debug, Serialize)]
pub struct PointData {
    pub x: f64,
    pub y: f64,
}

pub enum Stage {
    New,
    Ready(ColorImage),
    Segmented(Segmentation),
    Composed(VectorDoc),
}

#[wasm_bindgen]
pub struct ColorImageConverter {
    stage: Stage,
    counter: usize,
    pipeline: Pipeline,
}

impl ColorImageConverter {
    pub fn new(params: ColorImageConverterParams) -> Result<Self, JsValue> {
        let config = Config {
            hierarchical: Hierarchical::Cutout,
            filter_speckle: params.filter_speckle,
            color_precision: params.color_precision,
            layer_difference: params.layer_difference,
            simplify: Some(params.simplify),
            optimize: params.optimize,
            path_precision: Some(params.path_precision),
            ..Config::default()
        };
        let pipeline = config
            .build()
            .map_err(|error| JsValue::from_str(&error.to_string()))?;
        Ok(Self {
            stage: Stage::New,
            counter: 0,
            pipeline,
        })
    }

    fn path_data(&self, doc: &VectorDoc, index: usize) -> PathData {
        let shape = &doc.shapes[index];
        let single = VectorDoc {
            width: doc.width,
            height: doc.height,
            shapes: vec![shape.clone()],
        };
        let svg = self.pipeline.writer.write(&single);
        let d = svg
            .split_once(" d=\"")
            .and_then(|(_, rest)| rest.split_once('"'))
            .map(|(d, _)| d.to_string())
            .unwrap_or_default();
        let color = shape.paint.color();
        PathData {
            d,
            color: ColorData {
                r: color.r,
                g: color.g,
                b: color.b,
            },
            offset: PointData { x: 0.0, y: 0.0 },
        }
    }
}

#[wasm_bindgen]
impl ColorImageConverter {
    pub fn new_with_string(params: String) -> Result<ColorImageConverter, JsValue> {
        let params: ColorImageConverterParams = serde_json::from_str(params.as_str())
            .map_err(|error| JsValue::from_str(&error.to_string()))?;
        Self::new(params)
    }

    pub fn init(&mut self, image_data: ImageData) -> Result<(), JsValue> {
        self.stage = Stage::Ready(ColorImage {
            pixels: image_data.data().to_vec(),
            width: image_data.width() as usize,
            height: image_data.height() as usize,
        });
        self.counter = 0;
        Ok(())
    }

    pub fn tick(&mut self) -> Result<Option<String>, JsValue> {
        let fail = |error: vtracer::Error| JsValue::from_str(&error.to_string());
        match &self.stage {
            Stage::New => Err(JsValue::from_str("uninitialized")),
            Stage::Ready(image) => {
                let segmentation = self.pipeline.segment(image).map_err(fail)?;
                self.stage = Stage::Segmented(segmentation);
                Ok(None)
            }
            Stage::Segmented(segmentation) => {
                let doc = self.pipeline.finish(segmentation).map_err(fail)?;
                self.stage = Stage::Composed(doc);
                Ok(None)
            }
            Stage::Composed(doc) => {
                if self.counter >= doc.shapes.len() {
                    return Ok(Some("complete".to_string()));
                }
                let path_data = self.path_data(doc, self.counter);
                self.counter += 1;
                serde_json::to_string(&path_data)
                    .map(Some)
                    .map_err(|error| JsValue::from_str(&error.to_string()))
            }
        }
    }

    pub fn progress(&self) -> i32 {
        match &self.stage {
            Stage::New | Stage::Ready(_) => 0,
            Stage::Segmented(_) => SEGMENTED,
            Stage::Composed(doc) => {
                let total = doc.shapes.len().max(1);
                COMPOSED + (100 - COMPOSED) * self.counter as i32 / total as i32
            }
        }
    }
}
