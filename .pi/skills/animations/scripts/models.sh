#!/bin/sh
set -e
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../../.." && pwd)"
home="$root/artifacts/poster-node"
py_home="$root/artifacts/poster-decompression"
python="$py_home/.venv/bin/python"
weights="$py_home/weights"
export YOLO_CONFIG_DIR="$py_home/.cache/yolo"
export HF_HOME="$py_home/hf-cache"

mkdir -p "$home/models"
cd "$home"
[ -f package.json ] || printf '{\n  "name": "poster-node",\n  "private": true,\n  "type": "module"\n}\n' > package.json
npm i @huggingface/transformers@3.8.1 onnxruntime-node@1.21.0 sharp@0.34.5 @techstark/opencv-js 2>&1 | tail -1

cd "$home/models"
[ -f geocalib_fields.onnx ] || curl -fsSL -o geocalib_fields.onnx https://huggingface.co/mprib/geocalib-fields-onnx/resolve/main/geocalib_fields.onnx

[ -f yolo-world.onnx ] || "$python" - "$weights/yolov8x-worldv2.pt" <<'E' 2>&1 | grep -vE "Warning|warn" | tail -2
import sys, torch
from ultralytics import YOLO
N = 80
m = YOLO(sys.argv[1]).model.eval().float()
head = m.model[-1]; head.export = True; head.format = "onnx"; head.dynamic = True; head.nc = N; head.no = N + head.reg_max * 4
class W(torch.nn.Module):
  def __init__(s, m): super().__init__(); s.m = m
  def forward(s, x, t): return s.m.predict(x, txt_feats=t)
with torch.no_grad():
  torch.onnx.export(W(m).eval(), (torch.zeros(1, 3, 640, 480), torch.zeros(1, N, 512)), "yolo-world.onnx", input_names=["images", "txt_feats"], output_names=["output0"], dynamic_axes={"images": {2: "h", 3: "w"}, "output0": {2: "anchors"}}, opset_version=17, dynamo=False)
print("yolo-world.onnx")
E

[ -f sam-decoder-box-points.onnx ] || "$python" - <<'E' 2>&1 | grep -vE "Warning|warn|_C\._jit|is_causal|^\s*$" | tail -2
import torch
from transformers import Sam2Model
m = Sam2Model.from_pretrained("facebook/sam2.1-hiera-base-plus").eval()
class One(torch.nn.Module):
  def __init__(s, m, kind): super().__init__(); s.m = m; s.kind = kind
  def forward(s, prompt, labels, e0, e1, e2):
    kw = dict(input_boxes=prompt) if s.kind == "box" else dict(input_points=prompt, input_labels=labels)
    o = s.m(image_embeddings=[e0, e1, e2], multimask_output=False, **kw)
    return o.iou_scores, o.pred_masks
class Both(torch.nn.Module):
  def __init__(s, m): super().__init__(); s.m = m
  def forward(s, box, points, labels, e0, e1, e2):
    o = s.m(image_embeddings=[e0, e1, e2], multimask_output=False, input_boxes=box, input_points=points, input_labels=labels)
    return o.iou_scores, o.pred_masks
e = [torch.zeros(1, 32, 256, 256), torch.zeros(1, 64, 128, 128), torch.zeros(1, 256, 64, 64)]
with torch.no_grad():
  for kind, prompt, labels in [("box", torch.tensor([[[10., 10., 200., 200.]]]), torch.zeros(1, 1, 1, dtype=torch.int64)), ("point", torch.tensor([[[[100., 100.]]]]), torch.ones(1, 1, 1, dtype=torch.int64))]:
    torch.onnx.export(One(m, kind).eval(), (prompt, labels, *e), f"sam-decoder-{kind}.onnx", input_names=["prompt", "labels", "e0", "e1", "e2"], output_names=["iou_scores", "pred_masks"], opset_version=17, dynamo=False)
  box = torch.tensor([[[10., 10., 200., 200.]]]); pts = torch.tensor([[[[100., 100.], [50., 50.], [60., 60.], [70., 70.]]]]); lab = torch.tensor([[[1, 0, 0, 0]]])
  torch.onnx.export(Both(m).eval(), (box, pts, lab, *e), "sam-decoder-box-points.onnx", input_names=["box", "points", "labels", "e0", "e1", "e2"], output_names=["iou_scores", "pred_masks"], dynamic_axes={"points": {2: "n"}, "labels": {2: "n"}}, opset_version=17, dynamo=False)
print("sam decoders")
E

cd "$home"
node --input-type=module - <<'E' 2>&1 | grep -v objc | tail -1
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const require = createRequire(join(process.cwd(), 'package.json'))
const m = await import(pathToFileURL(require.resolve('@huggingface/transformers')).href)
const hf = m.env ? m : m.default
hf.env.cacheDir = join(process.cwd(), 'hf')
await hf.AutoTokenizer.from_pretrained('Xenova/clip-vit-base-patch32')
await hf.CLIPTextModelWithProjection.from_pretrained('Xenova/clip-vit-base-patch32', { dtype: 'fp32' })
await hf.Sam2Model.from_pretrained('onnx-community/sam2.1-hiera-base-plus-ONNX', { dtype: 'fp32', device: 'cpu' })
await hf.pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small', { dtype: 'fp32', device: 'cpu' })
console.log('hugging face models')
E

find models hf -type f | sort | while read -r f; do
  printf '%s  %s  %s\n' "$(du -h "$f" | cut -f1)" "$(shasum -a 256 "$f" | cut -c1-12)" "$f"
done
du -sh models hf node_modules
