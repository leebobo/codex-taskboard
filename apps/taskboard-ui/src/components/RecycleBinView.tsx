import { RotateCcw, Trash2 } from "lucide-react";
import type { BoardTask } from "../api/types.js";

export function RecycleBinView({ tasks, onRestore, onPurge, onEmpty }: { tasks: BoardTask[]; onRestore(task: BoardTask): void; onPurge(task: BoardTask): void; onEmpty(): void }) {
  const deleted = tasks.filter((task) => task.deletedAt);
  return <section className="view-panel recycle-view"><header><div><h1>回收站</h1><p>普通删除可以恢复；永久清除需要再次确认影响。</p></div>{deleted.length > 0 && <button className="danger-button" onClick={onEmpty}><Trash2 size={16} />清空回收站</button>}</header>{deleted.length === 0 ? <div className="empty-view"><Trash2 size={24} /><span>回收站为空</span></div> : deleted.map((task) => <div className="recycle-row" key={task.id}><div><strong>{task.key} · {task.title}</strong><span>{task.deletedAt}</span></div><button onClick={() => onRestore(task)}><RotateCcw size={16} />恢复</button><button className="danger-button" onClick={() => onPurge(task)}><Trash2 size={16} />永久删除</button></div>)}</section>;
}
