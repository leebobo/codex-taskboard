import { Archive, ArchiveRestore, CheckCheck, Move } from "lucide-react";
import type { BoardColumn } from "../api/types.js";

export function BatchToolbar({ count, columns, target, archivedView = false, onTarget, onMove, onRead, onArchive, onClear }: { count: number; columns: BoardColumn[]; target: string; archivedView?: boolean; onTarget(id: string): void; onMove(): void; onRead(): void; onArchive(): void; onClear(): void }) {
  if (!count) return null;
  return <div className="batch-toolbar" role="toolbar" aria-label="批量操作"><strong>已选 {count}</strong><select aria-label="批量移动目标列" value={target} onChange={(event) => onTarget(event.target.value)}><option value="">选择目标列</option>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select><button disabled={!target} onClick={onMove}><Move size={14} />移动</button><button onClick={onRead}><CheckCheck size={14} />标为已读</button><button onClick={onArchive}>{archivedView ? <ArchiveRestore size={14} /> : <Archive size={14} />}{archivedView ? "取消归档" : "归档"}</button><button onClick={onClear}>取消选择</button></div>;
}
