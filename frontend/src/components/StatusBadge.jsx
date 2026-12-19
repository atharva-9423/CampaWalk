import { REPORT_STATUS_META, RISK_LEVEL_META } from '../utils/constants';

export function StatusBadge({ status, className = '' }) {
  const meta = REPORT_STATUS_META[status] || {
    label: status || 'Unknown',
    bg: 'bg-oat',
    text: 'text-bordeaux',
    border: 'border-bordeaux/60',
    dot: 'bg-greige-dark',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold tracking-wide whitespace-nowrap ${meta.bg} ${meta.text} ${meta.border} ${className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function RiskBadge({ level, score }) {
  const meta = RISK_LEVEL_META[level] || RISK_LEVEL_META.INSUFFICIENT_DATA;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold tracking-wide whitespace-nowrap shadow-[1.5px_1.5px_0px_#291218] ${meta.badgeClass}`}
    >
      <span>{meta.label}</span>
      {score != null && <span className="opacity-95">· {Math.round(score)}/100</span>}
    </span>
  );
}
