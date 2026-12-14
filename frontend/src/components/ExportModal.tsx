import React, { useEffect, useMemo, useState } from 'react';
import type { Annotation } from '../types';

type Identity = Annotation['category'];
type TrackInfo = { identity: Identity; team: 'A' | 'B'; include: boolean };

type Props = {
  open: boolean;
  ids: string[];
  categories?: ReadonlyMap<string, Identity>;
  initial?: Record<string, TrackInfo>;
  onClose: () => void;
  onExport: (info: Record<string, TrackInfo>) => void;
};

export default function ExportModal({ open, ids, categories, initial, onClose, onExport }: Props) {
  const defaults = useMemo(() => Object.fromEntries(ids.map(id => [id, initial?.[id] || { identity: categories?.get(id) || 'player', team: 'A', include: true }])), [ids, categories, initial]) as Record<string, TrackInfo>;
  const [info, setInfo] = useState<Record<string, TrackInfo>>(defaults);
  useEffect(() => { if (open) setInfo(defaults); }, [open, defaults]);
  if (!open) return null;
  const update = (id: string, patch: Partial<TrackInfo>) => setInfo(current => ({ ...current, [id]: { ...current[id], ...patch } }));
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="modal export-modal">
      <div className="modal-head"><div><h2>导出 JSON</h2><p>请为每个轨迹 ID 设置身份和所属球队</p></div><button onClick={onClose}>关闭</button></div>
      <section className="export-list">
        {!ids.length ? <p>当前任务暂无轨迹 ID</p> : ids.map(id => <div className="export-row" key={id}>
          <label className="export-check"><input type="checkbox" checked={info[id]?.include !== false} onChange={e => update(id, { include: e.target.checked })}/><span className="export-id">轨迹 #{id}</span></label>
          <label>身份<select value={info[id]?.identity || 'player'} onChange={e => update(id, { identity: e.target.value as Identity })}><option value="player">球员</option><option value="ball">球</option><option value="referee">裁判</option></select></label>
          <label>球队<select value={info[id]?.team || 'A'} onChange={e => update(id, { team: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></label>
        </div>)}
      </section>
      <div className="export-actions"><button onClick={onClose}>取消</button><button className="primary" onClick={() => onExport(info)}>确认导出</button></div>
    </div>
  </div>;
}
