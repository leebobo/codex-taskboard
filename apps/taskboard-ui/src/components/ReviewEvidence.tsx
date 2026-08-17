import { CheckCircle2, FileCode2, ShieldAlert, TerminalSquare } from "lucide-react";
import type { ReviewResult } from "../api/types.js";

export function ReviewEvidence({ evidence }: { evidence: ReviewResult }) {
  return <div className="evidence">
    <p>{evidence.completed}</p>
    <dl><dt><FileCode2 size={15} />变更文件</dt><dd>{evidence.filesChanged.join("、")}</dd><dt><TerminalSquare size={15} />验证结果</dt><dd>{evidence.verification.map((item) => <code key={item.command}>{item.command}: {item.result}</code>)}</dd><dt><ShieldAlert size={15} />风险</dt><dd>{evidence.risks.join("；")}</dd><dt><CheckCircle2 size={15} />验收步骤</dt><dd>{evidence.acceptanceSteps.join("；")}</dd></dl>
  </div>;
}
