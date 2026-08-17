import { Download, Upload, X } from "lucide-react";
import { useState } from "react";
import type { ImportPreview, ImportSummary } from "../api/types.js";

export interface BackupDialogProps {
  open: boolean;
  onClose(): void;
  onExport(): Promise<unknown> | unknown;
  onPrepareImport(): Promise<ImportPreview | { cancelled: true }>;
  onConfirmImport(input: { selectionId: string; confirmationToken: string }): Promise<ImportSummary>;
}

export function BackupDialog({ open, onClose, onExport, onPrepareImport, onConfirmImport }: BackupDialogProps) {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [token, setToken] = useState("");
  const [report, setReport] = useState<ImportSummary | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  async function prepare() {
    setBusy(true);
    try { const value = await onPrepareImport(); if (!("cancelled" in value)) { setPreview(value); setToken(""); setReport(null); } }
    finally { setBusy(false); }
  }
  async function confirm() {
    if (!preview) return;
    setBusy(true);
    try { setReport(await onConfirmImport({ selectionId: preview.selectionId, confirmationToken: token })); setPreview(null); }
    finally { setBusy(false); }
  }
  return <div className="modal-backdrop"><section className="dialog" role="dialog" aria-modal="true" aria-label="备份与恢复">
    <header><h2>备份与恢复</h2><button className="icon-button" aria-label="关闭" onClick={onClose}><X size={18} /></button></header>
    <p>ZIP 备份使用版本化清单和校验和。导入采用增量原子合并，冲突内容作为副本保留。</p>
    <div className="backup-actions"><button disabled={busy} onClick={() => void onExport()}><Download size={17} />导出备份</button><button disabled={busy} onClick={() => void prepare()}><Upload size={17} />导入备份</button></div>
    {preview && <div className="import-preview"><strong>{preview.fileName}</strong><dl>{Object.entries(preview.summary).map(([name, count]) => <div key={name}><dt>{name}</dt><dd>{count}</dd></div>)}</dl><label>输入 {preview.confirmationToken} 确认合并<input aria-label="备份合并确认文本" value={token} onChange={(event) => setToken(event.target.value)} /></label><button className="danger-button" disabled={busy || token !== preview.confirmationToken} onClick={() => void confirm()}>确认增量合并</button></div>}
    {report && <div className="import-report" role="status"><strong>导入完成</strong><span>新增：{report.added}</span><span>跳过：{report.skipped}</span><span>冲突副本：{report.conflictCopies}</span><span>关系重映射：{report.remappedRelationships}</span>{report.attachmentFailures.length > 0 && <span>附件失败：{report.attachmentFailures.length}</span>}</div>}
  </section></div>;
}
