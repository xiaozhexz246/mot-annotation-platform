import type { Annotation, Frame } from '../types';

const palette = [
  '#2563eb',
  '#dc2626',
  '#16a34a',
  '#9333ea',
  '#ea580c',
  '#0891b2',
  '#db2777',
  '#65a30d',
  '#7c3aed',
  '#0f766e',
];

export function trackColor(id: string): string {
  const hash = [...id].reduce((total, character) => total + character.charCodeAt(0), 0);
  return palette[Math.abs(hash) % palette.length];
}

export type TrackPoint = { frame: number; box: Annotation };
export type TrackGap = { before: TrackPoint; after: TrackPoint };

export function getTrackPoints(frames: Frame[], id: string): TrackPoint[] {
  return frames
    .flatMap(({ frame, annotations }) => {
      const box = annotations.find((annotation) => annotation.track_id === id);
      return box ? [{ frame, box }] : [];
    })
    .sort((a, b) => a.frame - b.frame);
}

export function getTrackGaps(points: TrackPoint[]): TrackGap[] {
  const gaps: TrackGap[] = [];
  for (let i = 1; i < points.length; i++) {
    const before = points[i - 1];
    const after = points[i];
    if (after.frame - before.frame > 1) gaps.push({ before, after });
  }
  return gaps;
}

export function interpolateTrackGaps(gaps: TrackGap[]): Map<number, Annotation> {
  const boxes = new Map<number, Annotation>();
  for (const { before, after } of gaps) {
    for (let frame = before.frame + 1; frame < after.frame; frame++) {
      const fraction = (frame - before.frame) / (after.frame - before.frame);
      const lerp = (key: 'x' | 'y' | 'w' | 'h') =>
        before.box[key] + (after.box[key] - before.box[key]) * fraction;
      boxes.set(frame, {
        ...before.box,
        fill_method: 'interpolation',
        x: lerp('x'),
        y: lerp('y'),
        w: lerp('w'),
        h: lerp('h'),
      });
    }
  }
  return boxes;
}

export function addTrackBoxes(frames: Frame[], boxes: ReadonlyMap<number, Annotation>): Frame[] {
  const remaining = new Map(boxes);
  const updated = frames.map((frame) => {
    const box = remaining.get(frame.frame);
    if (!box) return frame;
    remaining.delete(frame.frame);
    if (frame.annotations.some((annotation) => annotation.track_id === box.track_id)) return frame;
    return { ...frame, annotations: [...frame.annotations, box] };
  });
  if (!remaining.size) return updated;
  for (const [frame, box] of remaining) updated.push({ frame, annotations: [box] });
  return updated.sort((a, b) => a.frame - b.frame);
}
