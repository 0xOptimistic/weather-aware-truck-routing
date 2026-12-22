import { riskClassName } from "./riskColors";

export default function RiskBadge({ level }) {
  return <span className={`risk-badge ${riskClassName(level)}`}>{level}</span>;
}
