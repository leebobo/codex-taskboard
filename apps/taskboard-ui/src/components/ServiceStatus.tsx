import { CircleCheck, CircleOff, TriangleAlert } from "lucide-react";

export function ServiceStatus({ status }: { status: "online" | "degraded" | "offline" }) {
  const Icon = status === "online" ? CircleCheck : status === "degraded" ? TriangleAlert : CircleOff;
  const label = status === "online" ? "本地服务正常" : status === "degraded" ? "本地服务受限" : "本地服务离线";
  return <div className={`service-status ${status}`} role="status"><Icon size={15} aria-hidden="true" /><span>{label}</span></div>;
}
