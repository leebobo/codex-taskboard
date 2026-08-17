import { Clock3, Copy, Eye, PencilLine } from "lucide-react";
import type { SessionSummary } from "../api/types.js";

const stateLabels: Record<string, string> = { active: "运行中", waiting_input: "等待输入", waiting_permission: "等待权限", failed: "失败", complete: "已完成", unknown: "状态未知" };

export function SessionList({ sessions, onCopySession }: { sessions: SessionSummary[]; onCopySession?(sessionId: string): void }) {
  return <div className="session-list">{sessions.map((session) => <section className="session-row" key={session.id}>
    <div className="session-icon">{session.accessMode === "writable" ? <PencilLine size={16} /> : <Eye size={16} />}</div>
    <div><div className="session-heading"><strong>{session.purpose}</strong><span className={`session-state ${session.state}`}>{stateLabels[session.state] ?? session.state}</span></div><p>{session.summary || "暂无显式进度摘要"}</p><small><Clock3 size={12} />{new Date(session.lastReportedAt).toLocaleString()}<button className="mini-icon" aria-label={`复制会话 ID ${session.sessionId}`} title="复制会话 ID" onClick={() => onCopySession?.(session.sessionId)}><Copy size={12} /></button></small></div>
  </section>)}</div>;
}
