from __future__ import annotations

import json
import uuid
import threading
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
DATA.mkdir(exist_ok=True)

app = FastAPI(title="MOT Annotation Platform", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
file_lock = threading.Lock()

def write_json_atomic(path: Path, payload: Any) -> None:
    with file_lock:
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)

class AnnotationUpdate(BaseModel):
    annotations: list[dict[str, Any]]

def parse_mot(text: str) -> dict[str, Any]:
    frames: dict[int, list[dict[str, Any]]] = {}
    max_frame = 0
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"): continue
        cols = [c.strip() for c in line.replace(";", ",").split(",")]
        if len(cols) < 6: cols = line.split()
        if len(cols) < 6: continue
        try:
            frame, track, x, y, w, h = int(float(cols[0])), str(cols[1]), float(cols[2]), float(cols[3]), float(cols[4]), float(cols[5])
        except ValueError: continue
        item = {"track_id": track, "label_id": track, "category": "player", "x": x, "y": y, "w": w, "h": h,
                "confidence": float(cols[6]) if len(cols) > 6 and cols[6] not in ("", "-1") else 1.0}
        frames.setdefault(frame, []).append(item); max_frame = max(max_frame, frame)
    return {"fps": 25, "frame_count": max_frame, "width": 0, "height": 0,
            "frames": [{"frame": n, "annotations": frames.get(n, [])} for n in range(1, max_frame + 1)]}

def parse_json(payload: dict[str, Any]) -> dict[str, Any]:
    if "frames" not in payload: raise ValueError("JSON must contain frames")
    meta = payload.get("meta", {})
    frame_count = int(meta.get("frameCount", payload.get("frame_count", len(payload["frames"]))))
    out = {"fps": meta.get("fps", payload.get("fps", 25)),
           "frame_count": frame_count,
           "width": meta.get("width", 0), "height": meta.get("height", 0), "frames": []}
    for i, src in enumerate(payload["frames"]):
        anns = []
        entities = src.get("annotations") or src.get("visiblePlayers") or src.get("entities") or []
        for e in entities:
            box = e.get("bbox_xyxy")
            if box and len(box) == 4: x, y, w, h = box[0], box[1], box[2]-box[0], box[3]-box[1]
            else: x, y, w, h = e.get("x", 0), e.get("y", 0), e.get("w", e.get("width", 0)), e.get("h", e.get("height", 0))
            annotation = {"track_id": str(e.get("track_id", e.get("entity_id", e.get("id", "")))), "label_id": str(e.get("label_id", e.get("track_id", e.get("entity_id", e.get("id", ""))))), "category": e.get("category", "ball" if e.get("class_name") == "ball" else "player"), "x": x, "y": y, "w": w, "h": h, "confidence": e.get("confidence", 1)}
            if e.get("fill_method") in ("interpolation", "manual"):
                annotation["fill_method"] = e["fill_method"]
            anns.append(annotation)
        if "frame" in src:
            frame = int(src["frame"])
        elif "frameIndex" in src:
            frame = int(src["frameIndex"])
        elif "frame_index" in src:
            frame = int(src["frame_index"]) + 1
        else:
            frame = i + 1
        out["frames"].append({"frame": frame, "annotations": anns})
        out["frame_count"] = max(out["frame_count"], frame)
    out["frames"].sort(key=lambda item: item["frame"])
    return out

@app.post("/api/tasks/import")
async def import_task(video: UploadFile = File(...), mot: UploadFile = File(...), fps: float | None = Form(None), name: str = Form("")):
    task = uuid.uuid4().hex[:12]; folder = DATA / task; folder.mkdir()
    video_path = folder / (video.filename or "video.mp4"); mot_path = folder / (mot.filename or "annotations.txt")
    video_path.write_bytes(await video.read()); raw = (await mot.read()).decode("utf-8-sig")
    try: parsed = parse_json(json.loads(raw)) if (mot.filename or "").lower().endswith(".json") else parse_mot(raw)
    except Exception as exc: raise HTTPException(400, f"invalid annotation file: {exc}")
    parsed["fps"] = fps or parsed.get("fps", 25)
    parsed["name"] = (name or "").strip() or f"{datetime.now().strftime('%Y-%m-%d %H:%M')} - {Path(video.filename or 'video').stem}"
    write_json_atomic(folder / "annotations.json", parsed)
    return {"id": task, "video_url": f"/api/tasks/{task}/video", "data": parsed}

@app.get("/api/tasks")
def list_tasks():
    result = []
    for p in sorted(DATA.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
        if p.is_dir() and (p / "annotations.json").exists():
            try:
                d = json.loads((p / "annotations.json").read_text(encoding="utf-8"))
                result.append({"id": p.name, "name": d.get("name", p.name), "frame_count": d.get("frame_count", len(d.get("frames", []))), "fps": d.get("fps", 25)})
            except Exception:
                continue
    return result

def folder(task_id: str) -> Path:
    p = DATA / task_id
    if not p.exists(): raise HTTPException(404, "task not found")
    return p

@app.get("/api/tasks/{task_id}")
def get_task(task_id: str):
    p = folder(task_id); return json.loads((p / "annotations.json").read_text(encoding="utf-8")) | {"id": task_id, "video_url": f"/api/tasks/{task_id}/video"}

@app.get("/api/tasks/{task_id}/video")
def video(task_id: str):
    p = folder(task_id)
    # Exported MOT/JSON files may coexist with the source video.  Never pick
    # an arbitrary directory entry: only return a recognised video asset.
    video_exts = {".mp4", ".webm", ".mov", ".m4v", ".avi", ".mkv", ".ogv"}
    files = [x for x in p.iterdir() if x.is_file() and x.suffix.lower() in video_exts]
    if not files: raise HTTPException(404, "video not found")
    files.sort(key=lambda x: x.stat().st_mtime)
    return FileResponse(files[0])

@app.put("/api/tasks/{task_id}/frames/{frame}")
def save_frame(task_id: str, frame: int, body: AnnotationUpdate):
    p = folder(task_id); path = p / "annotations.json"
    with file_lock:
        raw = path.read_text(encoding="utf-8")
        if not raw.strip(): raise HTTPException(409, "task annotation file is empty; re-import the task")
        data = json.loads(raw); target = next((f for f in data["frames"] if int(f["frame"]) == frame), None)
        if target is None: target = {"frame": frame, "annotations": []}; data["frames"].append(target); data["frames"].sort(key=lambda f: int(f["frame"]))
        target["annotations"] = body.annotations
        tmp = path.with_suffix(path.suffix + ".tmp"); tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"); tmp.replace(path)
    return target

@app.post("/api/tasks/{task_id}/tracks/split")
def split_track(task_id: str, body: dict[str, Any]):
    p = folder(task_id); path = p / "annotations.json"
    with file_lock:
        data = json.loads(path.read_text(encoding="utf-8"))
        old_id, new_id = str(body.get("old_id", "")), str(body.get("new_id", ""))
        from_frame = int(body.get("from_frame", 1)); to_frame = int(body.get("to_frame", 10**12))
        if not old_id or not new_id or old_id == new_id: raise HTTPException(400, "invalid track split")
        changed = 0
        for f in data.get("frames", []):
            if from_frame <= int(f.get("frame", 0)) <= to_frame:
                for a in f.get("annotations", []):
                    if str(a.get("track_id", "")) == old_id: a["track_id"] = new_id; changed += 1
        tmp = path.with_suffix(path.suffix + ".tmp"); tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"); tmp.replace(path)
    return {"ok": True, "changed": changed}

@app.delete("/api/tasks/{task_id}/tracks/segment")
def delete_track_segment(task_id: str, body: dict[str, Any]):
    p = folder(task_id); path = p / "annotations.json"
    track_id = str(body.get("track_id", "")); start = int(body.get("from_frame", 1)); end = int(body.get("to_frame", start))
    if not track_id or end < start: raise HTTPException(400, "invalid segment")
    changed = 0
    with file_lock:
        data = json.loads(path.read_text(encoding="utf-8"))
        for f in data.get("frames", []):
            if start <= int(f.get("frame", 0)) <= end:
                before = len(f.get("annotations", [])); f["annotations"] = [a for a in f.get("annotations", []) if str(a.get("track_id", "")) != track_id]; changed += before - len(f["annotations"])
        tmp = path.with_suffix(path.suffix + ".tmp"); tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"); tmp.replace(path)
    return {"ok": True, "changed": changed}

@app.get("/api/tasks/{task_id}/export")
def export_task(task_id: str, format: str = "json"):
    p = folder(task_id); data = json.loads((p / "annotations.json").read_text(encoding="utf-8"))
    if format == "mot":
        lines = [f"{f['frame']},{a['label_id']},{a['x']:.3f},{a['y']:.3f},{a['w']:.3f},{a['h']:.3f},{a.get('confidence',1):.4f},-1,-1,-1" for f in data["frames"] for a in f["annotations"]]
        out = p / "export.txt"; out.write_text("\n".join(lines), encoding="utf-8"); return FileResponse(out, filename="annotations.txt")
    out = p / "export.json"; out.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"); return FileResponse(out, filename="annotations.json")

@app.post("/api/tasks/{task_id}/draft")
def save_draft(task_id: str, payload: dict[str, Any]):
    p = folder(task_id); write_json_atomic(p / "annotations.draft.json", payload); return {"ok": True}

@app.post("/api/tasks/{task_id}/draft/commit")
def commit_draft(task_id: str):
    p = folder(task_id); draft = p / "annotations.draft.json"
    if draft.exists(): write_json_atomic(p / "annotations.json", json.loads(draft.read_text(encoding="utf-8"))); draft.unlink()
    return {"ok": True}

@app.delete("/api/tasks/{task_id}/draft")
def discard_draft(task_id: str):
    p = folder(task_id); draft = p / "annotations.draft.json"
    if draft.exists(): draft.unlink()
    return {"ok": True}

@app.get("/api/health")
def health(): return {"status": "ok"}
