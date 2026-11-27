import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { AuthenticityVerdict } from '../types/documents';

interface StatusIndicatorProps {
  verdict: AuthenticityVerdict;
  confidence?: number;
  showConfidence?: boolean;
}

export function StatusIndicator({
  verdict,
  confidence,
  showConfidence = false,
}: StatusIndicatorProps) {
  const config =
    verdict === 'autentico'
      ? {
          label: 'Auténtico',
          textClass: 'text-emerald-700',
          Icon: CheckCircle2,
        }
      : verdict === 'revision'
        ? {
            label: 'Revisión',
            textClass: 'text-amber-700',
            Icon: AlertTriangle,
          }
        : {
            label: 'Sospechoso',
            textClass: 'text-red-700',
            Icon: ShieldAlert,
          };

  const { Icon, label, textClass } = config;

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${textClass}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
      {showConfidence && typeof confidence === 'number' && (
        <>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-slate-600">{confidence}%</span>
        </>
      )}
    </span>
  );
}
