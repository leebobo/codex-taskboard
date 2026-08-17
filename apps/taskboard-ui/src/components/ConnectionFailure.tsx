import { RefreshCcw, ServerOff, SquareTerminal } from "lucide-react";

export function ConnectionFailure({ message, onRetry }: { message: string; onRetry(): void }) {
  return <main className="connection-failure" role="alert">
    <ServerOff className="connection-failure-icon" size={32} aria-hidden="true" />
    <h1>本地任务服务未连接</h1>
    <p>看板数据仍保留在本机。当前页面不会执行任何写操作。</p>
    <div className="connection-diagnostic"><SquareTerminal size={16} aria-hidden="true" /><code>node dist/mcp/diagnose.js</code></div>
    <p className="connection-error">{message}</p>
    <button className="primary-button" onClick={onRetry}><RefreshCcw size={15} aria-hidden="true" />重新连接</button>
  </main>;
}
