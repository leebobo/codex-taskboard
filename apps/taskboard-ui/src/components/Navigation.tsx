import { Archive, Columns3, FolderGit2, FolderOpen, Search, Settings, X } from "lucide-react";
import type { ProjectSummary, TaskboardApi, TaskboardSnapshot } from "../api/types.js";
import { BindProjectButton } from "./BindProjectButton.js";
import { ServiceStatus } from "./ServiceStatus.js";

export type ViewName = "board" | "search" | "settings" | "recycle";

export function Navigation({ projects, selectedProjectId, serviceStatus, api, view, open, narrow, onClose, onProject, onView, onBound, onError }: {
  projects: ProjectSummary[];
  selectedProjectId: string | null;
  serviceStatus: "online" | "degraded" | "offline";
  api?: TaskboardApi;
  view: ViewName;
  open: boolean;
  narrow: boolean;
  onClose(): void;
  onProject(id: string): void;
  onView(view: ViewName): void;
  onBound(snapshot: TaskboardSnapshot): void;
  onError(error: unknown): void;
}) {
  const views: Array<[ViewName, string, typeof Columns3]> = [
    ["board", "任务看板", Columns3], ["search", "全局搜索", Search], ["settings", "设置与备份", Settings], ["recycle", "回收站", Archive],
  ];
  const collapsed = narrow && !open;
  return <nav id="project-navigation" className={`navigation ${open ? "open" : ""}`} aria-label="Project navigation" aria-hidden={collapsed ? true : undefined} inert={collapsed}>
    <div className="brand-mark"><span className="brand-glyph">C</span><strong>Codex Taskboard</strong>{narrow && <button className="icon-button navigation-close" aria-label="Close project navigation" title="Close project navigation" onClick={onClose}><X size={18} aria-hidden="true" /></button>}</div>
    <div className="nav-views">{views.map(([id, label, Icon]) => <button key={id} className={view === id ? "nav-item active" : "nav-item"} aria-label={label} title={label} onClick={() => onView(id)}><Icon size={17} aria-hidden="true" /><span>{label}</span></button>)}</div>
    <div className="nav-section-label">项目</div>
    <div className="project-list">{projects.map((project) => {
      const Icon = project.type === "git" ? FolderGit2 : FolderOpen;
      return <button key={project.id} className={selectedProjectId === project.id && view === "board" ? "project-item active" : "project-item"} onClick={() => onProject(project.id)} title={project.path}><Icon size={16} aria-hidden="true" /><span>{project.name}</span>{project.unreadCount > 0 && <b aria-label={`${project.unreadCount} 条未读`}>{project.unreadCount}</b>}</button>;
    })}</div>
    <div className="navigation-footer"><BindProjectButton api={api} onBound={onBound} onError={onError} /><ServiceStatus status={serviceStatus} /></div>
  </nav>;
}
