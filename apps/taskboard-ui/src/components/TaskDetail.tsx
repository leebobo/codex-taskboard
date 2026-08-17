import { Bell, Check, CheckCheck, CircleX, Copy, File, GitBranch, Link2, ListTree, Paperclip, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { BoardTask, TaskDetailSnapshot } from "../api/types.js";
import { ReviewEvidence } from "./ReviewEvidence.js";
import { SessionList } from "./SessionList.js";

export interface TaskDetailProps {
  task: BoardTask;
  detail: TaskDetailSnapshot;
  onClose(): void;
  onEdit?(): void;
  onAccept(note: string, confirmationToken: string): void;
  onReject(reason: string): void;
  onCopy?(): void;
  onSubtask?(): void;
  onDelete?(): void;
  onAddAttachment?(): void;
  onCopyText?(value: string): void;
  onMarkRead?(): void;
}

export function TaskDetail({ task, detail, onClose, onEdit, onAccept, onReject, onCopy, onSubtask, onDelete, onAddAttachment, onCopyText, onMarkRead }: TaskDetailProps) {
  const [mode, setMode] = useState<"none" | "accept" | "reject">("none");
  const [note, setNote] = useState("");
  useEffect(() => setMode("none"), [task.id, task.lifecycleState, task.version]);
  return <section className="task-detail" aria-label="Task detail">
    <header><div><span className="task-key">{task.key}</span><h2>{task.title}</h2>{task.unreadKinds.length > 0 && <span className="detail-unread"><Bell size={12} />{task.unreadKinds.length} 条未读</span>}</div><div className="detail-header-actions">{task.unreadKinds.length > 0 && <button className="icon-button" aria-label="标记当前任务为已读" title="标记为已读" onClick={onMarkRead}><CheckCheck size={17} /></button>}<button className="icon-button" aria-label="关闭详情" title="关闭" onClick={onClose}><X size={18} /></button></div></header>
    <div className="detail-scroll">
      <section><h3>任务说明</h3><p>{task.description || "暂无说明"}</p></section>
      <section><h3>验收标准</h3>{task.acceptanceCriteria.length ? <ul>{task.acceptanceCriteria.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="muted">未设置</p>}</section>
      <div className="detail-facts"><span><GitBranch size={15} />{task.branch ?? "非 Git 目录"}</span><span><ListTree size={15} />{detail.subtasks.length} 个子任务</span></div>
      {(detail.parent || detail.subtasks.length > 0 || (detail.relatedTasks?.length ?? 0) > 0) && <section><h3><Link2 size={15} />任务关系</h3>{detail.parent && <p>父任务：{detail.parent.key} · {detail.parent.title}</p>}{detail.subtasks.map((item) => <p key={item.id}>子任务：{item.key} · {item.title}</p>)}{detail.relatedTasks?.map((item) => <p key={item.id}>依赖/阻塞：{item.key} · {item.title}</p>)}</section>}
      <section><h3>Codex 会话 <b>{detail.sessions.length}</b></h3><SessionList sessions={detail.sessions} onCopySession={onCopyText} /></section>
      <section><h3><Paperclip size={15} />附件 <b>{detail.attachments?.length ?? 0}</b></h3>{detail.attachments?.length ? detail.attachments.map((item) => <p key={item.id}><File size={13} /> {item.name} · {formatBytes(item.size)}</p>) : <p className="muted">暂无附件</p>}<button className="secondary-button" onClick={onAddAttachment}><Paperclip size={14} />添加附件</button></section>
      {detail.git && <section><h3><GitBranch size={15} />Git 变更</h3><p>{detail.git.diff.stat || "暂无已提交差异"}</p>{detail.git.diff.nameStatus.map((line) => <code className="diff-line" key={line}>{line}</code>)}<button className="secondary-button" onClick={() => onCopyText?.(detail.git!.mergeCommand)}><Copy size={14} />复制合并命令</button></section>}
      <section><h3>执行与验收证据</h3>{detail.executionResults.length ? detail.executionResults.map((item) => <ReviewEvidence key={item.id} evidence={item} />) : <p className="muted">尚未提交验收证据</p>}</section>
      <section><h3>评论</h3>{detail.comments.length ? detail.comments.map((item) => <p key={item.id}><strong>{item.author}</strong> {item.body}</p>) : <p className="muted">暂无评论</p>}</section>
      <section><h3>审计记录</h3>{detail.auditEvents.length ? <div className="audit-list">{detail.auditEvents.map((item) => <details key={item.id}><summary><strong>{item.operation}</strong><span>{item.actor} · {item.source} · {new Date(item.timestamp).toLocaleString()}</span></summary><code>{JSON.stringify({ previous: item.previous, next: item.next, correlationId: item.correlationId }, null, 2)}</code></details>)}</div> : <p className="muted">暂无记录</p>}</section>
    </div>
    <footer>
      {onEdit && <button className="secondary-button" aria-label="Edit task" title="Edit task" onClick={onEdit}><Pencil size={16} /></button>}
      <button className="secondary-button" title="创建子任务" onClick={onSubtask}><ListTree size={16} />子任务</button>
      <button className="secondary-button" title="复制任务" onClick={onCopy}><Copy size={16} />复制</button>
      <button className="secondary-button" title="移至回收站" aria-label="移至回收站" onClick={onDelete}><Trash2 size={16} /></button>
      {task.lifecycleState === "in_review" && <><button className="danger-button" onClick={() => setMode("reject")}><CircleX size={16} />驳回</button><button className="primary-button" onClick={() => setMode("accept")}><Check size={16} />验收</button></>}
    </footer>
    {mode !== "none" && <DecisionPanel mode={mode} note={note} task={task} onNote={setNote} onCancel={() => setMode("none")} onAccept={onAccept} onReject={onReject} />}
  </section>;
}

function DecisionPanel({ mode, note, task, onNote, onCancel, onAccept, onReject }: { mode: "accept" | "reject"; note: string; task: BoardTask; onNote(value: string): void; onCancel(): void; onAccept(note: string, token: string): void; onReject(reason: string): void }) {
  const [token, setToken] = useState("");
  const expected = `ACCEPT ${task.key}`;
  return <div className="decision-panel">
    {mode === "accept" && <div className="decision-impact"><strong>完成 1 个任务</strong><span>任务：{task.key}</span>{task.branch && <span>分支保留：{task.branch}</span>}{task.worktreePath && <span>工作树保留：{task.worktreePath}</span>}</div>}
    <label>{mode === "accept" ? "验收备注" : "驳回原因"}<textarea value={note} onChange={(event) => onNote(event.target.value)} /></label>
    {mode === "accept" && <label>输入 {expected} 确认<input aria-label="验收确认文本" value={token} onChange={(event) => setToken(event.target.value)} /></label>}
    <div><button onClick={onCancel}>取消</button><button disabled={!note.trim() || (mode === "accept" && token !== expected)} onClick={() => mode === "accept" ? onAccept(note, token) : onReject(note)}>{mode === "accept" ? "确认验收" : "确认驳回"}</button></div>
  </div>;
}

function formatBytes(value: number): string { return value < 1024 ? `${value} B` : value < 1024 * 1024 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1024 / 1024).toFixed(1)} MB`; }
