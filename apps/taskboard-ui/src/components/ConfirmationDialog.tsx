import { AlertTriangle, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ImpactSummary } from "../api/types.js";

export function ConfirmationDialog({ open, title, impact, confirmationToken, confirmLabel = "确认永久删除", onCancel, onConfirm }: { open: boolean; title: string; impact: ImpactSummary; confirmationToken: string; confirmLabel?: string; onCancel(): void; onConfirm(): void }) {
  const [value, setValue] = useState("");
  useEffect(() => { if (!open) setValue(""); }, [open]);
  if (!open) return null;
  return <div className="modal-backdrop" role="presentation"><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
    <header><AlertTriangle size={21} /><h2 id="confirm-title">{title}</h2><button className="icon-button" aria-label="关闭" onClick={onCancel}><X size={18} /></button></header>
    <p>{impact.summary}</p><dl><dt>任务</dt><dd>{impact.taskCount}</dd>{impact.paths.length > 0 && <><dt>路径</dt><dd>{impact.paths.join("、")}</dd></>}{impact.branches.length > 0 && <><dt>分支</dt><dd>{impact.branches.join("、")}</dd></>}{impact.worktrees.length > 0 && <><dt>工作树</dt><dd>{impact.worktrees.join("、")}</dd></>}</dl>
    <label>确认文本<input aria-label="确认文本" value={value} onChange={(event) => setValue(event.target.value)} placeholder={confirmationToken} /></label>
    <footer><button onClick={onCancel}>取消</button><button className={impact.irreversible ? "danger-button" : "primary-button"} disabled={value !== confirmationToken} onClick={onConfirm}>{confirmLabel}</button></footer>
  </section></div>;
}
