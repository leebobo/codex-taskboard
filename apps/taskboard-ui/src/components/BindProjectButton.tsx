import { FolderPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TaskboardApi, TaskboardSnapshot } from "../api/types.js";

export function BindProjectButton({ api, onBound, onError }: {
  api?: TaskboardApi;
  onBound(snapshot: TaskboardSnapshot): void;
  onError(error: unknown): void;
}) {
  const [pendingRequest, setPendingRequest] = useState<{ api: TaskboardApi; id: symbol } | null>(null);
  const requestOwner = useRef<symbol | null>(null);
  const currentApi = useRef(api);
  const currentOnBound = useRef(onBound);
  const currentOnError = useRef(onError);
  currentApi.current = api;
  currentOnBound.current = onBound;
  currentOnError.current = onError;
  const pending = pendingRequest?.api === api;

  useEffect(() => () => {
    requestOwner.current = null;
  }, []);

  async function bind() {
    if (!api || pending) return;
    const requestApi = api;
    const requestId = Symbol("bind-project");
    requestOwner.current = requestId;
    setPendingRequest({ api: requestApi, id: requestId });
    try {
      const result = await requestApi.bindProject({ idempotencyKey: crypto.randomUUID() });
      if (requestOwner.current !== requestId || currentApi.current !== requestApi) return;
      if (!("cancelled" in result)) currentOnBound.current(result);
    } catch (error) {
      if (requestOwner.current === requestId && currentApi.current === requestApi) currentOnError.current(error);
    } finally {
      if (requestOwner.current === requestId) {
        requestOwner.current = null;
        setPendingRequest((current) => current?.id === requestId ? null : current);
      }
    }
  }

  return <button className="bind-project" aria-label="Bind project" title="Bind project" disabled={!api || pending} onClick={() => void bind()}><FolderPlus size={16} aria-hidden="true" /><span>Bind project</span></button>;
}
