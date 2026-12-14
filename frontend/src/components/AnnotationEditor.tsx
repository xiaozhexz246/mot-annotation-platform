import React, { useEffect, useMemo, useRef, useState } from 'react';
import ImportModal from './ImportModal';
import ExportModal from './ExportModal';
import RangeSplitModal from './RangeSplitModal';
import Dialog from './Dialog';
import ConfirmModal from './ConfirmModal';
import { showNotice } from '../utils/notice';
import {
  addTrackBoxes,
  getTrackGaps,
  getTrackPoints,
  interpolateTrackGaps,
  trackColor,
  type TrackGap,
} from '../utils/track';
import type { Annotation, Frame, Task } from '../types';

type Point = { x: number; y: number };
type Box = Pick<Annotation, 'x' | 'y' | 'w' | 'h'>;
const edges = {
  top: '上边',
  right: '右边',
  bottom: '下边',
  left: '左边',
};
type Edge = keyof typeof edges;
type PendingBox = {
  frame: number;
  box: Box;
  track: Annotation | undefined;
  category: Annotation['category'];
};
type BoxGesture = { pointer: number; frame: number; start: Point; index: number | null; box: Box };
type Gesture =
  | { kind: 'draw'; pointer: number; frame: number; start: Point }
  | { kind: 'pan'; pointer: number; start: Point; origin: Point }
  | (BoxGesture & { kind: 'move' })
  | (BoxGesture & { kind: 'resize'; edge: Edge });
type Snapshot = { task: Task; selectedTrack: string | null; tracks: string[] };

const fillLabels = { interpolation: '插值补齐', manual: '手绘补齐' };

function boxStyle(box: Box, width: number, height: number) {
  return {
    left: `${(box.x / width) * 100}%`,
    top: `${(box.y / height) * 100}%`,
    width: `${(box.w / width) * 100}%`,
    height: `${(box.h / height) * 100}%`,
  };
}

export default function App() {
  const [task, setTask] = useState<Task | null>(null),
    [open, setOpen] = useState(false),
    [exportOpen, setExportOpen] = useState(false),
    [dialog, setDialog] = useState<{
      message: string;
      value: string;
      resolve: (v: string | null) => void;
    } | null>(null),
    [rangeOpen, setRangeOpen] = useState(false),
    [confirm, setConfirm] = useState<{ message: string; resolve: (v: boolean) => void } | null>(
      null
    ),
    [frame, setFrame] = useState(1),
    [selTrack, setSelTrack] = useState<string | null>(null),
    [drawMode, setDrawMode] = useState(false),
    [pendingBox, setPendingBox] = useState<PendingBox | null>(null),
    [drawTarget, setDrawTarget] = useState<'new' | 'selected'>('new'),
    [drawCategory, setDrawCategory] = useState<Annotation['category']>('player'),
    [gapOpen, setGapOpen] = useState(false),
    [preview, setPreview] = useState<{ box: Box; index: number | null } | null>(null),
    [zoom, setZoom] = useState(1),
    [playing, setPlaying] = useState(false),
    [history, setHistory] = useState<Snapshot[]>([]),
    [tracks, setTracks] = useState<string[]>([]),
    [picker, setPicker] = useState(false),
    [only, setOnly] = useState(false),
    [head, setHead] = useState(false),
    [panel, setPanel] = useState(false),
    [pan, setPan] = useState({ x: 0, y: 0 }),
    [videoSize, setVideoSize] = useState({ w: 0, h: 0 }),
    [ops, setOps] = useState(0),
    [dirty, setDirty] = useState(false),
    [saving, setSaving] = useState(false),
    [windowStart, setWindowStart] = useState(1),
    [opLog, setOpLog] = useState<string[]>([]);
  const log = (m: string) =>
    setOpLog((x) => [...x, `${new Date().toLocaleTimeString()} ${m}`].slice(-8));
  const v = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const saveQueue = useRef(Promise.resolve());
  const lastAutoSave = useRef(0);
  const currentTask = useRef(task);
  const frameByNumber = useMemo(
    () => new Map(task?.frames.map((item) => [item.frame, item])),
    [task]
  );
  const cur: Frame = frameByNumber.get(frame) ?? { frame, annotations: [] };
  const selected = cur.annotations.find((a) => a.track_id === selTrack);
  const trackPoints = useMemo(
    () => (task && selTrack !== null ? getTrackPoints(task.frames, selTrack) : []),
    [task, selTrack]
  );
  const gaps = useMemo(() => getTrackGaps(trackPoints), [trackPoints]);
  const drawTrack = drawTarget === 'selected' ? trackPoints[0]?.box : undefined;
  const visibleDraft = pendingBox?.frame === frame ? pendingBox : null;
  const trackCategories = useMemo(() => {
    const categories = new Map<string, Annotation['category']>();
    task?.frames.forEach((f) =>
      f.annotations.forEach((a) => {
        if (!categories.has(a.track_id)) categories.set(a.track_id, a.category);
      })
    );
    return categories;
  }, [task]);
  const all = useMemo(
    () =>
      [...trackCategories.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    [trackCategories]
  );
  const requestConfirm = (message: string) =>
    new Promise<boolean>((resolve) => setConfirm({ message, resolve }));
  const requestInput = (message: string, value = '') =>
    new Promise<string | null>((resolve) => setDialog({ message, value, resolve }));
  const updateTask = (next: Task) => {
    currentTask.current = next;
    setTask(next);
  };
  const applyEdit = (frames: Frame[]) => {
    if (!task) return;
    setHistory((h) => [...h, { task, selectedTrack: selTrack, tracks }]);
    updateTask({ ...task, frames });
    setDirty(true);
    setOps((n) => n + 1);
  };
  const replaceCurrentFrame = (annotations: Annotation[]) => {
    if (!task) return;
    applyEdit(task.frames.map((item) => (item.frame === frame ? { ...item, annotations } : item)));
  };
  const splitTrack = async () => {
    if (!task || !selected) return;
    const next = await requestInput('请输入切割后新的轨迹 ID', selected.track_id + '_2');
    if (!next || next === selected.track_id) return;
    const old = selected.track_id;
    applyEdit(
      task.frames.map((f) =>
        f.frame >= frame && f.frame <= (selectedSegment?.end || frame)
          ? {
              ...f,
              annotations: f.annotations.map((a) =>
                a.track_id === old ? { ...a, track_id: next, label_id: next } : a
              ),
            }
          : f
      )
    );
    setSelTrack(next);
    log('切割轨迹 ' + old + ' 为 ' + next);
  };
  const mergeTracks = async () => {
    if (!task || tracks.length < 2) {
      showNotice('请先选择至少两条轨迹');
      return;
    }
    const ids = [...tracks];
    const conflicts = task.frames
      .filter((f) => f.annotations.filter((a) => ids.includes(a.track_id)).length > 1)
      .map((f) => f.frame);
    if (conflicts.length) {
      showNotice(
        '无法合并：以下帧存在多个框（最多显示5个）：\n' +
          conflicts.slice(0, 5).join('、') +
          (conflicts.length > 5 ? '\n其余冲突帧未显示。' : '')
      );
      return;
    }
    const next = await requestInput('请输入合并后的轨迹 ID', ids[0]);
    if (!next || !(await requestConfirm('确认将轨迹 ' + ids.join('、') + ' 合并为 ' + next + '？')))
      return;
    applyEdit(
      task.frames.map((f) => ({
        ...f,
        annotations: f.annotations.map((a) =>
          ids.includes(a.track_id) ? { ...a, track_id: next } : a
        ),
      }))
    );
    setTracks([next]);
    setSelTrack(next);
    log('轨迹合并为 ' + next);
    showNotice('轨迹合并完成');
  };
  const deleteSegment = async () => {
    if (!task || !selected || !selectedSegment) return;
    if (
      !(await requestConfirm(
        '确认删除轨迹段？\n轨迹 ID：' +
          selected.track_id +
          '\n起始帧：' +
          selectedSegment.start +
          '\n结束帧：' +
          selectedSegment.end +
          '\n该连续段内的标注框将被删除。'
      ))
    )
      return;
    applyEdit(
      task.frames.map((f) =>
        f.frame >= selectedSegment.start && f.frame <= selectedSegment.end
          ? { ...f, annotations: f.annotations.filter((a) => a.track_id !== selected.track_id) }
          : f
      )
    );
    setSelTrack(null);
    log('删除轨迹段 ' + selected.track_id);
    showNotice('轨迹段已删除');
  };
  const persistTask = (t: Task) => {
    const save = saveQueue.current.then(async () => {
      const draft = await fetch(`/api/tasks/${t.id}/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(t),
      });
      if (!draft.ok) throw new Error('draft');
      const commit = await fetch(`/api/tasks/${t.id}/draft/commit`, { method: 'POST' });
      if (!commit.ok) throw new Error('commit');
    });
    saveQueue.current = save.catch(() => {});
    return save;
  };
  const edit = (index: number, box: Partial<Box>) => {
    replaceCurrentFrame(cur.annotations.map((a, i) => (i === index ? { ...a, ...box } : a)));
  };
  const seek = (n: number) => {
    const x = Math.max(1, Math.min(task?.frame_count || 1, Math.trunc(n)));
    cancelGesture();
    setFrame(x);
    if (v.current) v.current.currentTime = (x - 1) / (task?.fps || 25);
  };
  const toggle = () => {
    const video = v.current;
    if (!video || pendingBox) return;
    if (video.paused) {
      cancelGesture();
      setDrawMode(false);
      void video.play().catch(() => {});
    } else video.pause();
  };
  const cancelGesture = () => {
    const active = gesture.current;
    gesture.current = null;
    setPreview(null);
    if (active && canvas.current?.hasPointerCapture(active.pointer)) {
      canvas.current.releasePointerCapture(active.pointer);
    }
  };
  const videoPoint = (e: React.PointerEvent): Point | null => {
    const video = v.current;
    if (!video?.videoWidth || !video.videoHeight) return null;
    const rect = video.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((e.clientX - rect.left) * video.videoWidth) / rect.width,
      y: ((e.clientY - rect.top) * video.videoHeight) / rect.height,
    };
  };
  const startGesture = (e: React.PointerEvent, active: Gesture) => {
    e.preventDefault();
    gesture.current = active;
    canvas.current?.setPointerCapture(e.pointerId);
  };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || gesture.current || !task) return;
    if (drawMode) {
      if (pendingBox || (drawTrack && selected)) return;
      const start = videoPoint(e);
      if (!start || start.x < 0 || start.y < 0 || start.x > videoSize.w || start.y > videoSize.h)
        return;
      v.current?.pause();
      startGesture(e, { kind: 'draw', pointer: e.pointerId, frame, start });
    } else if (zoom > 1) {
      startGesture(e, {
        kind: 'pan',
        pointer: e.pointerId,
        start: { x: e.clientX, y: e.clientY },
        origin: pan,
      });
    }
  };
  const startBoxEdit = (e: React.PointerEvent, box: Box, index: number | null, edge?: Edge) => {
    e.stopPropagation();
    if (e.button !== 0 || gesture.current) return;
    const start = videoPoint(e);
    if (!start) return;
    v.current?.pause();
    if (index !== null) setSelTrack(cur.annotations[index].track_id);
    const active = { pointer: e.pointerId, frame, start, index, box };
    startGesture(e, edge ? { ...active, kind: 'resize', edge } : { ...active, kind: 'move' });
  };
  const gestureBox = (
    e: React.PointerEvent,
    active: Exclude<Gesture, { kind: 'pan' }>
  ): Box | null => {
    const point = videoPoint(e);
    if (!point) return null;
    const { start } = active;
    if (active.kind === 'draw') {
      const x = Math.max(0, Math.min(videoSize.w, point.x));
      const y = Math.max(0, Math.min(videoSize.h, point.y));
      return {
        x: Math.min(start.x, x),
        y: Math.min(start.y, y),
        w: Math.abs(x - start.x),
        h: Math.abs(y - start.y),
      };
    }
    const { box } = active;
    const dx = point.x - start.x;
    const dy = point.y - start.y;
    if (dx === 0 && dy === 0) return null;
    if (active.kind === 'move') {
      return { ...box, x: Math.max(0, box.x + dx), y: Math.max(0, box.y + dy) };
    }
    const { edge } = active;
    const right = box.x + box.w;
    const bottom = box.y + box.h;
    const x = edge === 'left' ? Math.min(right - 1, Math.max(0, box.x + dx)) : box.x;
    const y = edge === 'top' ? Math.min(bottom - 1, Math.max(0, box.y + dy)) : box.y;
    const x2 = edge === 'right' ? Math.max(x + 1, Math.min(videoSize.w, right + dx)) : right;
    const y2 = edge === 'bottom' ? Math.max(y + 1, Math.min(videoSize.h, bottom + dy)) : bottom;
    return { x, y, w: x2 - x, h: y2 - y };
  };
  const move = (e: React.PointerEvent) => {
    const active = gesture.current;
    if (!active || active.pointer !== e.pointerId) return;
    if (active.kind === 'pan') {
      setPan({
        x: active.origin.x + e.clientX - active.start.x,
        y: active.origin.y + e.clientY - active.start.y,
      });
      return;
    }
    const box = gestureBox(e, active);
    setPreview(box ? { box, index: active.kind === 'draw' ? null : active.index } : null);
  };
  const up = (e: React.PointerEvent) => {
    const active = gesture.current;
    if (!active || active.pointer !== e.pointerId) return;
    cancelGesture();
    if (!task || active.kind === 'pan' || active.frame !== frame) return;
    const box = gestureBox(e, active);
    if (!box) return;
    if (active.kind !== 'draw') {
      if (active.index !== null) edit(active.index, box);
      else if (visibleDraft) setPendingBox({ ...visibleDraft, box });
      return;
    }
    if (box.w < 1 || box.h < 1) return;
    setPendingBox({ frame, box, track: drawTrack, category: drawCategory });
  };
  const confirmBox = () => {
    if (!task || !visibleDraft) return;
    cancelGesture();
    const { box, track, category } = visibleDraft;
    if (track && !trackCategories.has(track.track_id)) {
      showNotice('目标轨迹已变更，请取消此框后重新选择轨迹');
      return;
    }
    if (track && cur.annotations.some((a) => a.track_id === track.track_id)) {
      showNotice('该轨迹在当前帧已有框');
      return;
    }
    let id = track?.track_id;
    if (id === undefined) {
      const labels = new Set<string>();
      task.frames.forEach((item) => item.annotations.forEach((a) => labels.add(a.label_id)));
      let n = 1;
      while (trackCategories.has(String(n)) || labels.has(String(n))) n++;
      id = String(n);
    }
    const annotation: Annotation = track
      ? { ...track, ...box, confidence: 1, fill_method: 'manual' }
      : { ...box, track_id: id, label_id: id, category, confidence: 1 };
    applyEdit(addTrackBoxes(task.frames, new Map([[frame, annotation]])));
    if (!tracks.includes(id)) setTracks([...tracks, id]);
    setSelTrack(id);
    setPendingBox(null);
    log(`第 ${frame} 帧绘制轨迹 ${id} 的框`);
  };
  const resizeHandles = (box: Box, index: number | null) =>
    (Object.keys(edges) as Edge[]).map((edge) => (
      <span
        key={edge}
        className="box-handle"
        data-edge={edge}
        title={edges[edge]}
        onPointerDown={(e) => startBoxEdit(e, box, index, edge)}
      />
    ));
  useEffect(() => {
    if (task?.id && v.current) {
      v.current.src = task.video_url;
      v.current.load();
    }
  }, [task?.id]);
  useEffect(() => {
    if (!task || ops === 0 || ops % 20 !== 0 || ops === lastAutoSave.current) return;
    lastAutoSave.current = ops;
    void persistTask(task).catch(() => {});
  }, [ops, task]);
  useEffect(() => {
    let raf = 0;
    const sync = () => {
      if (v.current && task && !v.current.paused) {
        const n = Math.max(
          1,
          Math.min(task.frame_count, Math.floor(v.current.currentTime * task.fps) + 1)
        );
        setFrame((f) => (f === n ? f : n));
        raf = requestAnimationFrame(sync);
      }
    };
    if (playing) raf = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(raf);
  }, [playing, task]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
        if (task) {
          navigator.sendBeacon(
            `/api/tasks/${task.id}/draft`,
            new Blob([JSON.stringify(task)], { type: 'application/json' })
          );
        }
      }
    };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [dirty, task]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (drawMode || gesture.current) && !confirm && !dialog) {
        if (gesture.current) cancelGesture();
        else if (pendingBox) setPendingBox(null);
        else setDrawMode(false);
        return;
      }
      if (
        e.defaultPrevented ||
        open ||
        exportOpen ||
        dialog ||
        confirm ||
        rangeOpen ||
        gapOpen ||
        picker ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input, select, textarea, button, a, [contenteditable]'))
      )
        return;
      if (e.key === 'ArrowLeft') seek(frame - 1);
      if (e.key === 'ArrowRight') seek(frame + 1);
      if (e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  });
  const renameTrack = async () => {
    if (!task || !selected) return;
    const next = (await requestInput('请输入新的轨迹 ID', selected.track_id))?.trim();
    if (!next || next === selected.track_id) return;
    if (all.includes(next)) {
      showNotice('重命名失败：轨迹 ID ' + next + ' 已存在');
      return;
    }
    const old = selected.track_id;
    applyEdit(
      task.frames.map((f) => ({
        ...f,
        annotations: f.annotations.map((a) =>
          a.track_id === old ? { ...a, track_id: next, label_id: next } : a
        ),
      }))
    );
    setSelTrack(next);
    log('轨迹 ' + old + ' 重命名为 ' + next);
  };
  const deleteTrack = async () => {
    if (!task || !selected) return;
    if (
      !(await requestConfirm(
        '确认删除整条轨迹？\\n轨迹 ID：' + selected.track_id + '\\n该轨迹的全部标注框都会被删除。'
      ))
    )
      return;
    const id = selected.track_id;
    applyEdit(
      task.frames.map((f) => ({
        ...f,
        annotations: f.annotations.filter((a) => a.track_id !== id),
      }))
    );
    setSelTrack(null);
    setTracks((ts) => ts.filter((x) => x !== id));
    log('删除整条轨迹 ' + id);
    showNotice('整条轨迹已删除');
  };
  const rangeSplit = () => {
    if (!task || !selected) return;
    setRangeOpen(true);
  };
  const selectedSegment = useMemo(() => {
    if (!selected) return null;
    const first = trackPoints[0]?.frame;
    const last = trackPoints.at(-1)?.frame;
    let start = first;
    let end = last;
    for (const gap of gaps) {
      if (gap.after.frame <= frame) start = gap.after.frame;
      if (gap.before.frame >= frame) {
        end = gap.before.frame;
        break;
      }
    }
    return start !== undefined && end !== undefined ? { start, end } : null;
  }, [selected, trackPoints, gaps, frame]);
  const currentGap = gaps.find(({ before, after }) => before.frame < frame && frame < after.frame);
  const fillGaps = (items: TrackGap[]) => {
    if (!task || !items.length) return;
    v.current?.pause();
    const boxes = interpolateTrackGaps(items);
    applyEdit(addTrackBoxes(task.frames, boxes));
    log(`轨迹 ${selTrack} 补齐 ${items.length} 段，共 ${boxes.size} 帧`);
  };
  const fillAllGaps = async () => {
    const count = gaps.reduce((sum, { before, after }) => sum + after.frame - before.frame - 1, 0);
    if (
      count &&
      (await requestConfirm(
        `为轨迹 ${selTrack} 插值补齐全部 ${gaps.length} 段断档，共 ${count} 帧？`
      ))
    ) {
      fillGaps(gaps);
    }
  };
  const undo = () => {
    const snapshot = history.at(-1);
    if (!snapshot) return;
    cancelGesture();
    updateTask(snapshot.task);
    setSelTrack(snapshot.selectedTrack);
    setTracks(snapshot.tracks);
    setHistory(history.slice(0, -1));
    setDirty(true);
    setOps((n) => n + 1);
    log('撤回上一步编辑');
  };
  const saveTask = async () => {
    if (!task) return;
    setSaving(true);
    try {
      await persistTask(task);
      if (currentTask.current === task) setDirty(false);
      showNotice('保存成功');
    } catch {
      showNotice('保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };
  const windowSize = 90;
  const localFrames = useMemo(() => {
    const length = Math.max(0, Math.min(windowSize, (task?.frame_count ?? 0) - windowStart + 1));
    return Array.from({ length }, (_, i) => {
      const frame = windowStart + i;
      return frameByNumber.get(frame) ?? { frame, annotations: [] };
    });
  }, [frameByNumber, task?.frame_count, windowStart]);
  useEffect(() => {
    if (frame >= windowStart + windowSize) {
      setWindowStart(Math.floor((frame - 1) / windowSize) * windowSize + 1);
    } else if (frame < windowStart) {
      setWindowStart(Math.max(1, Math.floor((frame - 1) / windowSize) * windowSize + 1));
    }
  }, [frame, windowStart]);
  return (
    <div className="app">
      <header className={head ? 'collapsed' : ''}>
        <div>
          <h1>MOT 标注工作台</h1>
          {!head && <span>{task ? task.name || `任务 ${task.id}` : '尚未加载任务'}</span>}
        </div>
        <button className="collapse-btn" onClick={() => setHead(!head)}>
          {head ? '⌄' : '⌃'}
        </button>
        <div className="top-actions">
          <button disabled={!history.length} onClick={undo}>
            撤回
          </button>
          {task && (
            <>
              <button disabled={saving || !!pendingBox} onClick={saveTask}>
                保存
              </button>
              <a href={`/api/tasks/${task.id}/export?format=mot`}>导出 MOT</a>
              <button onClick={() => setExportOpen(true)}>导出 JSON</button>
            </>
          )}
          <button className="primary" onClick={() => setOpen(true)}>
            导入任务
          </button>
        </div>
      </header>
      <main>
        <section className="stage">
          {task && (
            <div className="annotation-tools">
              <button
                disabled={!videoSize.w || !!pendingBox}
                aria-pressed={drawMode}
                onClick={() => {
                  cancelGesture();
                  v.current?.pause();
                  setDrawTarget(trackPoints.length && !selected ? 'selected' : 'new');
                  setDrawMode(!drawMode);
                }}
              >
                {drawMode ? '退出绘制' : '绘制框'}
              </button>
              {pendingBox ? (
                <>
                  {visibleDraft ? (
                    <button className="primary" onClick={confirmBox}>
                      确认框
                    </button>
                  ) : (
                    <button onClick={() => seek(pendingBox.frame)}>
                      返回第 {pendingBox.frame} 帧
                    </button>
                  )}
                  <button
                    onClick={() => {
                      cancelGesture();
                      setPendingBox(null);
                    }}
                  >
                    取消此框
                  </button>
                  <span role="status">
                    {visibleDraft
                      ? '拖动四个边缘控制点调整范围'
                      : `第 ${pendingBox.frame} 帧有待确认的框`}
                  </span>
                </>
              ) : (
                drawMode && (
                  <>
                    <label>
                      添加到
                      <select
                        value={drawTrack ? 'selected' : 'new'}
                        onChange={(e) =>
                          setDrawTarget(e.target.value === 'new' ? 'new' : 'selected')
                        }
                      >
                        <option value="new">新轨迹</option>
                        {!!trackPoints.length && <option value="selected">轨迹 {selTrack}</option>}
                      </select>
                    </label>
                    {!drawTrack && (
                      <label>
                        类别
                        <select
                          value={drawCategory}
                          onChange={(e) =>
                            setDrawCategory(e.target.value as Annotation['category'])
                          }
                        >
                          <option value="player">球员</option>
                          <option value="ball">足球</option>
                          <option value="referee">裁判</option>
                        </select>
                      </label>
                    )}
                    <span role="status">
                      {drawTrack && selected ? '该轨迹在当前帧已有框' : '在视频画面上拖动绘制'}
                    </span>
                  </>
                )
              )}
            </div>
          )}
          <div
            ref={canvas}
            className={`canvas ${zoom > 1 ? 'zoom-active' : ''} ${drawMode ? 'drawing' : ''}`}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={cancelGesture}
            onLostPointerCapture={(e) => {
              if (gesture.current?.pointer === e.pointerId) cancelGesture();
            }}
          >
            <div
              className="zoomed"
              style={{
                width: `${zoom * 100}%`,
                maxWidth:
                  zoom <= 1 && videoSize.h
                    ? `calc((100cqh - 36px) * ${videoSize.w / videoSize.h})`
                    : undefined,
                transform: `translate(${pan.x}px,${pan.y}px)`,
              }}
            >
              <video
                ref={v}
                draggable={false}
                onLoadedMetadata={(e) =>
                  setVideoSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })
                }
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
              />
              <div className="overlay">
                {videoSize.w > 0 &&
                  cur.annotations.map((a, i) => {
                    if (only && !tracks.includes(a.track_id)) return null;
                    const color = trackColor(a.track_id);
                    const isSelected = selected === a;
                    return (
                      <div
                        key={i}
                        onPointerDown={(e) => startBoxEdit(e, a, i)}
                        className={`box ${a.category} ${isSelected ? 'sel' : ''}`}
                        style={{
                          borderColor: color,
                          color,
                          ...boxStyle(
                            preview?.index === i ? preview.box : a,
                            videoSize.w,
                            videoSize.h
                          ),
                        }}
                      >
                        <b
                          style={{
                            backgroundColor: color,
                            color: '#fff',
                            zIndex: 5,
                          }}
                        >
                          {a.label_id}
                        </b>
                        {isSelected && !visibleDraft && resizeHandles(a, i)}
                      </div>
                    );
                  })}
                {visibleDraft ? (
                  <div
                    className="box pending-box"
                    style={boxStyle(
                      preview?.index === null ? preview.box : visibleDraft.box,
                      videoSize.w,
                      videoSize.h
                    )}
                    onPointerDown={(e) => startBoxEdit(e, visibleDraft.box, null)}
                  >
                    {resizeHandles(visibleDraft.box, null)}
                  </div>
                ) : (
                  preview?.index === null && (
                    <div
                      className="draw-preview"
                      style={boxStyle(preview.box, videoSize.w, videoSize.h)}
                    />
                  )
                )}
              </div>
            </div>
          </div>
          <div className="track-rail">
            <div className="rail-head">
              <span>轨迹轨道</span>
              <div className="rail-controls">
                <button disabled={!!pendingBox} onClick={toggle}>
                  {playing ? '暂停' : '播放'}
                </button>
                <label className="speed-control">
                  倍速
                  <select
                    defaultValue="1"
                    onChange={(e) => {
                      if (v.current) v.current.playbackRate = Number(e.target.value);
                    }}
                  >
                    <option value="0.25">0.25x</option>
                    <option value="0.5">0.5x</option>
                    <option value="1">1x</option>
                    <option value="2">2x</option>
                    <option value="3">3x</option>
                    <option value="4">4x</option>
                  </select>
                </label>
                <button onClick={() => seek(frame - 10)}>-10</button>
                <button onClick={() => seek(frame - 1)}>上一帧</button>
                <button onClick={() => seek(frame + 1)}>下一帧</button>
                <button onClick={() => seek(frame + 10)}>+10</button>
                <button
                  onClick={() => {
                    setZoom((z) => Math.max(0.25, z - 0.25));
                    setPan({ x: 0, y: 0 });
                  }}
                >
                  缩小
                </button>
                <button
                  onClick={() => {
                    setZoom((z) => Math.min(3, z + 0.25));
                    setPan({ x: 0, y: 0 });
                  }}
                >
                  放大
                </button>
                <label className="frame-jump">
                  <input
                    type="number"
                    min="1"
                    max={task?.frame_count || 1}
                    value={frame}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) seek(n);
                    }}
                  />
                  <span>/ {task?.frame_count || '--'}</span>
                </label>
              </div>
              <button onClick={() => setPicker(true)}>选择轨迹</button>
              <button onClick={mergeTracks}>合并轨迹</button>
              <label>
                <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />{' '}
                仅显示已选轨迹
              </label>
            </div>
            <div className="rail-overview">
              <span>全量</span>
              <div
                className="overview-line"
                onPointerDown={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  seek(
                    Math.round(((e.clientX - r.left) / r.width) * (task?.frame_count || 1)) || 1
                  );
                }}
              >
                <b
                  className="window-mark"
                  style={{
                    left: `${((windowStart - 1) / (task?.frame_count || 1)) * 100}%`,
                    width: `${(windowSize / (task?.frame_count || 1)) * 100}%`,
                  }}
                />
                <i style={{ left: `${((frame - 1) / (task?.frame_count || 1)) * 100}%` }} />
              </div>
              {!!tracks.length && (
                <div className="track-legend">
                  <span>原有框</span>
                  <span className="interpolation">{fillLabels.interpolation}</span>
                  <span className="manual">{fillLabels.manual}</span>
                </div>
              )}
            </div>
            {!tracks.length ? (
              <div className="rail-empty">暂无轨迹，请点击“选择轨迹”</div>
            ) : (
              <>
                <div className="rail-body">
                  {tracks.map((id) => (
                    <div className="track-row" key={id}>
                      <button
                        className="track-name"
                        title={`轨迹 ${id}`}
                        aria-pressed={selTrack === id}
                        onClick={() => setSelTrack(id)}
                      >
                        #{id}
                      </button>
                      <div className="track-line">
                        {localFrames.map((f) => {
                          const box = f.annotations.find((a) => a.track_id === id);
                          const method = box?.fill_method;
                          const label = method ? fillLabels[method] : box ? '原有框' : '无框';
                          return (
                            <i
                              key={f.frame}
                              onPointerDown={() => {
                                setSelTrack(id);
                                seek(f.frame);
                              }}
                              title={`第 ${f.frame} 帧 · ${label}`}
                              className={`${box ? 'hit' : ''} ${method ?? ''} ${f.frame === frame ? 'now' : ''}`}
                              style={{ width: `${100 / localFrames.length}%` }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>
        <aside className={panel ? 'collapsed' : ''}>
          <div className="panel-title">
            <h2>当前帧</h2>
            <button className="collapse-btn" onClick={() => setPanel(!panel)}>
              {panel ? '<' : '>'}
            </button>
          </div>
          {!panel && (
            <>
              <div className="selected-panel">
                <h3>选中框信息</h3>
                {!selected ? (
                  <p className="muted">
                    {trackPoints.length
                      ? `轨迹 ${selTrack} 在当前帧没有框`
                      : '请点击画面中的框或轨道中的轨迹'}
                  </p>
                ) : (
                  <>
                    <div className="selected-meta">
                      <span
                        className="id-chip"
                        style={{ backgroundColor: trackColor(selected.track_id) }}
                      >
                        {selected.label_id}
                      </span>
                      <span>
                        {selected.category === 'ball'
                          ? '足球'
                          : selected.category === 'referee'
                            ? '裁判'
                            : '球员'}
                      </span>
                      <span>轨迹 {selected.track_id}</span>
                      <button onClick={renameTrack}>重命名</button>
                    </div>
                    <div className="coord-grid">
                      <label>
                        X
                        <input
                          type="number"
                          value={Math.round(selected.x)}
                          onChange={(e) =>
                            edit(cur.annotations.indexOf(selected!), {
                              x: Number(e.target.value) || 0,
                            })
                          }
                        />
                      </label>
                      <label>
                        Y
                        <input
                          type="number"
                          value={Math.round(selected.y)}
                          onChange={(e) =>
                            edit(cur.annotations.indexOf(selected!), {
                              y: Number(e.target.value) || 0,
                            })
                          }
                        />
                      </label>
                      <label>
                        宽
                        <input
                          type="number"
                          value={Math.round(selected.w)}
                          onChange={(e) =>
                            edit(cur.annotations.indexOf(selected!), {
                              w: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                      </label>
                      <label>
                        高
                        <input
                          type="number"
                          value={Math.round(selected.h)}
                          onChange={(e) =>
                            edit(cur.annotations.indexOf(selected!), {
                              h: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                      </label>
                    </div>
                    <div className="segment-info">
                      <span>连续轨迹段</span>
                      <b>
                        {selectedSegment
                          ? `第 ${selectedSegment.start} 帧 - 第 ${selectedSegment.end} 帧`
                          : '暂无'}
                      </b>
                    </div>
                    <div className="selected-actions">
                      <button onClick={splitTrack}>切割轨迹</button>
                      <button onClick={rangeSplit}>范围切割</button>
                      <span className="action-break" />
                      <button
                        className="danger"
                        onClick={() => {
                          const aa = cur.annotations.filter(
                            (_, j) => j !== cur.annotations.indexOf(selected!)
                          );
                          replaceCurrentFrame(aa);
                          log('删除第 ' + frame + ' 帧轨迹框');
                        }}
                      >
                        删除此框
                      </button>
                      <button onClick={deleteSegment} className="danger segment-danger">
                        删除轨迹段
                      </button>
                      <button onClick={deleteTrack} className="danger">
                        删除轨迹
                      </button>
                    </div>
                  </>
                )}
              </div>
              {!!trackPoints.length && (
                <div className="frame-panel">
                  <h3>轨迹插值</h3>
                  {gaps.length ? (
                    <div className="gap-actions">
                      {currentGap && (
                        <button onClick={() => fillGaps([currentGap])}>补齐当前断档</button>
                      )}
                      <button onClick={() => setGapOpen(true)}>查看断档（{gaps.length} 段）</button>
                    </div>
                  ) : (
                    <p className="muted">轨迹 {selTrack} 没有可插值的断档</p>
                  )}
                </div>
              )}
              <div className="frame-panel">
                <h3>历史操作</h3>
                {!opLog.length ? (
                  <p className="muted">暂无操作记录</p>
                ) : (
                  <div className="operation-log">
                    {[...opLog].reverse().map((x, i) => (
                      <div key={i}>{x}</div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </aside>
      </main>
      {picker && (
        <div className="modal-backdrop">
          <div className="modal track-picker">
            <div className="modal-head">
              <h2>选择轨迹</h2>
              <button onClick={() => setPicker(false)}>关闭</button>
            </div>
            <section>
              {!all.length ? (
                <p>当前任务暂无轨迹</p>
              ) : (
                all.map((id) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={tracks.includes(id)}
                      onChange={(e) =>
                        setTracks(
                          e.target.checked ? [...tracks, id] : tracks.filter((x) => x !== id)
                        )
                      }
                    />
                    <span>轨迹 #{id}</span>
                  </label>
                ))
              )}
            </section>
            <button
              onClick={() => {
                if (tracks.length === 1) setSelTrack(tracks[0]);
                setPicker(false);
              }}
            >
              完成
            </button>
          </div>
        </div>
      )}
      {gapOpen && (
        <div className="modal-backdrop">
          <div
            className="modal gap-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="gap-title"
          >
            <div className="modal-head">
              <h2 id="gap-title">轨迹 {selTrack} 的断档</h2>
              <button onClick={() => setGapOpen(false)}>关闭</button>
            </div>
            <ul className="gap-list">
              {gaps.map((gap) => {
                const first = gap.before.frame + 1;
                const last = gap.after.frame - 1;
                return (
                  <li key={first}>
                    <span>{first === last ? `第 ${first} 帧` : `第 ${first}–${last} 帧`}</span>
                    <button
                      onClick={() => {
                        v.current?.pause();
                        seek(first);
                        setGapOpen(false);
                      }}
                    >
                      跳转
                    </button>
                    <button
                      onClick={() => {
                        v.current?.pause();
                        seek(first);
                        fillGaps([gap]);
                        setGapOpen(false);
                      }}
                    >
                      补齐此段
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="export-actions">
              <button
                className="primary"
                onClick={() => {
                  v.current?.pause();
                  setGapOpen(false);
                  void fillAllGaps();
                }}
              >
                补齐全部断档
              </button>
            </div>
          </div>
        </div>
      )}
      <ConfirmModal
        open={!!confirm}
        message={confirm?.message || ''}
        onClose={(v) => {
          if (confirm) {
            confirm.resolve(v);
            setConfirm(null);
          }
        }}
      />
      <Dialog
        open={!!dialog}
        title="请输入"
        message={dialog?.message || ''}
        value={dialog?.value || ''}
        onClose={(v) => {
          if (dialog) {
            dialog.resolve(v);
            setDialog(null);
          }
        }}
      />
      <RangeSplitModal
        open={rangeOpen}
        from={selectedSegment?.start || frame}
        to={selectedSegment?.end || frame}
        id={selected?.track_id ? selected.track_id + '_2' : 'new'}
        onClose={(v) => {
          setRangeOpen(false);
          if (!v || !task || !selected) return;
          const { from, to, id } = v;
          if (!Number.isFinite(from) || !Number.isFinite(to) || from < 1 || to < from || !id)
            return;
          const old = selected.track_id;
          const conflict = task.frames.some(
            (f) =>
              f.frame >= from &&
              f.frame <= to &&
              f.annotations.some((a) => a.track_id === id && a.track_id !== old)
          );
          if (conflict) {
            showNotice('切割失败：目标范围内存在会覆盖的轨迹框');
            return;
          }
          applyEdit(
            task.frames.map((f) =>
              f.frame >= from && f.frame <= to
                ? {
                    ...f,
                    annotations: f.annotations.map((a) =>
                      a.track_id === old ? { ...a, track_id: id, label_id: id } : a
                    ),
                  }
                : f
            )
          );
          setSelTrack(id);
          log('范围切割 ' + old + ' 为 ' + id);
          showNotice('范围切割完成');
        }}
      />
      <ExportModal
        open={exportOpen}
        ids={all}
        categories={trackCategories}
        onClose={() => setExportOpen(false)}
        onExport={(info) => {
          if (!task) return;
          const included = new Set(Object.keys(info).filter((id) => info[id].include !== false));
          const payload = {
            ...task,
            frames: task.frames.map((f) => ({
              ...f,
              annotations: f.annotations
                .filter((a) => included.has(a.track_id))
                .map((a) => {
                  const meta = info[a.track_id];
                  return meta
                    ? { ...a, category: meta.identity, identity: meta.identity, team: meta.team }
                    : a;
                }),
            })),
            track_metadata: Object.fromEntries(
              Object.entries(info).filter(([id]) => included.has(id))
            ),
          };
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a') as HTMLAnchorElement;
          a.href = url;
          a.download = 'annotations.json';
          a.click();
          URL.revokeObjectURL(url);
          setExportOpen(false);
        }}
      />
      <ImportModal
        open={open}
        onClose={() => setOpen(false)}
        onImported={(x) => {
          cancelGesture();
          const frameCount = x.frames.reduce(
            (max: number, { frame }: Frame) => Math.max(max, frame),
            x.frame_count
          );
          updateTask({ ...x, frame_count: frameCount });
          if (v.current) {
            v.current.pause();
            v.current.currentTime = 0;
          }
          setFrame(1);
          setSelTrack(null);
          setTracks([]);
          setDrawMode(false);
          setPendingBox(null);
          setHistory([]);
          setOpLog([]);
          setZoom(1);
          setPan({ x: 0, y: 0 });
          setDirty(false);
          setOps(0);
          lastAutoSave.current = 0;
        }}
      />
    </div>
  );
}
