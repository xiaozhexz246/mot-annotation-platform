import React, { useEffect, useState } from 'react';

type Props = { open: boolean; title: string; message: string; value?: string; confirmLabel?: string; onClose: (value: string | null) => void };

export default function Dialog({ open, title, message, value = '', confirmLabel = '确定', onClose }: Props) {
  const [inputValue, setInputValue] = useState(value);
  useEffect(() => { if (open) setInputValue(value); }, [open, value]);
  if (!open) return null;
  return <div className="modal-backdrop"><div className="modal app-dialog">
    <div className="modal-head"><h2>{title}</h2></div>
    <div className="dialog-body"><p>{message}</p><input autoFocus value={inputValue} onChange={e => setInputValue(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') onClose(inputValue); if (e.key === 'Escape') onClose(null); }} /></div>
    <div className="export-actions"><button onClick={() => onClose(null)}>取消</button><button className="primary" onClick={() => onClose(inputValue)}>{confirmLabel}</button></div>
  </div></div>;
}
