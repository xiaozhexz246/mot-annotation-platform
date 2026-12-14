export type Annotation = {
  track_id: string;
  label_id: string;
  category: 'player' | 'ball' | 'referee';
  x: number;
  y: number;
  w: number;
  h: number;
  confidence?: number;
  fill_method?: 'interpolation' | 'manual';
};

export type Frame = { frame: number; annotations: Annotation[] };

export type Task = {
  id: string;
  name?: string;
  frames: Frame[];
  frame_count: number;
  fps: number;
  video_url: string;
};
