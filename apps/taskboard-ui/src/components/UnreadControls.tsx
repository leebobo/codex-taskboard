import { CheckCheck } from "lucide-react";

export function UnreadControls({ count, onMarkVisibleRead }: { count: number; onMarkVisibleRead(): void }) {
  return <div className="unread-controls"><span>{count} 条未读</span><button disabled={count === 0} onClick={onMarkVisibleRead}><CheckCheck size={16} />全部标为已读</button></div>;
}
