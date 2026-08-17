import { ArrowDown, ArrowUp, Eye, EyeOff, Plus } from "lucide-react";
import { useState } from "react";
import type { BoardColumn } from "../api/types.js";

function ColumnRow({ column, index, count, onUpdate, onReorder }: {
  column: BoardColumn;
  index: number;
  count: number;
  onUpdate(column: BoardColumn, patch: { name?: string; hidden?: boolean; wipLimit?: number | null }): void;
  onReorder(column: BoardColumn, targetPosition: number): void;
}) {
  const [name, setName] = useState(column.name);
  const [wipLimit, setWipLimit] = useState(column.wipLimit?.toString() ?? "");
  const saveName = () => {
    const value = name.trim();
    if (!value) setName(column.name);
    else if (value !== column.name) onUpdate(column, { name: value });
  };
  const saveWip = () => {
    const value = wipLimit.trim();
    const parsed = value ? Number(value) : null;
    if (parsed !== null && (!Number.isInteger(parsed) || parsed < 1)) {
      setWipLimit(column.wipLimit?.toString() ?? "");
      return;
    }
    if (parsed !== column.wipLimit) onUpdate(column, { wipLimit: parsed });
  };

  return <div className="column-setting-row">
    <span className={`column-mark ${column.semanticType}`} aria-hidden="true" />
    <input aria-label={`列名称 ${column.name}`} value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} />
    <span className="column-type">{column.semanticType === "custom" ? "自定义" : "系统"}</span>
    <label>WIP<input aria-label={`WIP 上限 ${column.name}`} inputMode="numeric" value={wipLimit} onChange={(event) => setWipLimit(event.target.value)} onBlur={saveWip} placeholder="不限" /></label>
    <button className="icon-button" aria-label={`上移列 ${column.name}`} title="上移" disabled={index === 0} onClick={() => onReorder(column, index - 1)}><ArrowUp size={15} /></button>
    <button className="icon-button" aria-label={`下移列 ${column.name}`} title="下移" disabled={index === count - 1} onClick={() => onReorder(column, index + 1)}><ArrowDown size={15} /></button>
    <button className="icon-button" aria-label={`${column.hidden ? "显示" : "隐藏"}列 ${column.name}`} title={column.hidden ? "显示" : "隐藏"} onClick={() => onUpdate(column, { hidden: !column.hidden })}>{column.hidden ? <Eye size={15} /> : <EyeOff size={15} />}</button>
  </div>;
}

export function ColumnSettings({ columns, onCreate, onUpdate, onReorder }: {
  columns: BoardColumn[];
  onCreate(name: string): void;
  onUpdate(column: BoardColumn, patch: { name?: string; hidden?: boolean; wipLimit?: number | null }): void;
  onReorder(column: BoardColumn, targetPosition: number): void;
}) {
  const [newName, setNewName] = useState("");
  const ordered = [...columns].sort((left, right) => left.order - right.order);
  const create = () => {
    const value = newName.trim();
    if (!value) return;
    onCreate(value);
    setNewName("");
  };
  return <section className="column-settings" aria-labelledby="column-settings-title">
    <header><div><h2 id="column-settings-title">看板列</h2><p>系统列保留生命周期语义；可调整名称、顺序、可见性和 WIP 上限。</p></div></header>
    <div className="column-setting-list">{ordered.map((column, index) => <ColumnRow key={column.id} column={column} index={index} count={ordered.length} onUpdate={onUpdate} onReorder={onReorder} />)}</div>
    <div className="column-create"><input aria-label="新列名称" value={newName} onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") create(); }} placeholder="自定义列名称" /><button onClick={create} disabled={!newName.trim()}><Plus size={16} />添加列</button></div>
  </section>;
}
