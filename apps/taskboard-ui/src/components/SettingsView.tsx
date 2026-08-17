import { Database, Download, GitBranch, HardDrive, Upload } from "lucide-react";
import type { BoardColumn } from "../api/types.js";
import { ColumnSettings } from "./ColumnSettings.js";

export function SettingsView({ storagePath, columns, projectName, onBackup, onRestore, onCreateColumn, onUpdateColumn, onReorderColumn }: {
  storagePath: string;
  columns: BoardColumn[];
  projectName?: string;
  onBackup(): void;
  onRestore(): void;
  onCreateColumn(name: string): void;
  onUpdateColumn(column: BoardColumn, patch: { name?: string; hidden?: boolean; wipLimit?: number | null }): void;
  onReorderColumn(column: BoardColumn, targetPosition: number): void;
}) {
  return <section className="view-panel settings-view">
    <header><h1>设置与备份</h1><p>所有任务数据均保存在本机，不使用云端同步。</p></header>
    <div className="settings-grid">
      <section><Database size={20} /><div><h2>本地数据库</h2><code>{storagePath}</code></div></section>
      <section><HardDrive size={20} /><div><h2>备份策略</h2><p>版本化 ZIP、SHA-256 校验、增量原子合并</p></div></section>
      <section><GitBranch size={20} /><div><h2>Git 安全策略</h2><p>不自动提交、合并、丢弃修改或删除工作树</p></div></section>
    </div>
    <div className="settings-actions"><button onClick={onBackup}><Download size={17} />导出备份</button><button onClick={onRestore}><Upload size={17} />导入备份</button></div>
    {projectName && <ColumnSettings columns={columns} onCreate={onCreateColumn} onUpdate={onUpdateColumn} onReorder={onReorderColumn} />}
  </section>;
}
