/**
 * components/ScoreExplainer.jsx
 *
 * "Why this score?" expandable panel.
 * Shows per-factor breakdown with earned/max points, impact %, and explanation.
 * Used on the Risk, DevOps, and QA tabs of RepoDetailPage.
 */
import { useState } from 'react';
import { ChevronDown, ChevronUp, HelpCircle, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';

const ImpactBar = ({ earned, max }) => {
  const pct    = max > 0 ? Math.round((earned / max) * 100) : 0;
  const color  = pct === 100 ? 'bg-emerald-500'
    : pct >= 50 ? 'bg-amber-500'
    : 'bg-red-500';
  return (
    <div className="flex items-center gap-2 mt-1">
      <div className="flex-1 h-1.5 bg-slate-700 rounded-full overflow-hidden">
        <div className={`h-full ${color} rounded-full transition-all duration-500`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-slate-400 font-mono w-16 text-right">
        {earned}/{max} pts
      </span>
    </div>
  );
};

const FactorIcon = ({ earned, max }) => {
  const pct = max > 0 ? (earned / max) : 0;
  if (pct === 1) return <CheckCircle2 size={14} className="text-emerald-400 flex-shrink-0" />;
  if (pct >= 0.5) return <AlertTriangle size={14} className="text-amber-400 flex-shrink-0" />;
  return <XCircle size={14} className="text-red-400 flex-shrink-0" />;
};

export default function ScoreExplainer({ explanation, title = 'Why this score?' }) {
  const [open, setOpen] = useState(false);

  if (!explanation?.breakdown?.length) return null;

  const { breakdown, narrative, totalEarned, maxPossible = 100 } = explanation;

  return (
    <div className="mt-4 border border-slate-700/60 rounded-lg overflow-hidden">
      {/* Toggle header */}
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-4 py-3 bg-slate-800/60 hover:bg-slate-800 transition-colors text-left"
      >
        <span className="flex items-center gap-2 text-sm font-medium text-slate-300">
          <HelpCircle size={15} className="text-indigo-400" />
          {title}
        </span>
        <span className="flex items-center gap-2 text-xs text-slate-500">
          <span className="font-mono text-slate-300">{Math.round(totalEarned)}/{maxPossible}</span>
          {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </span>
      </button>

      {open && (
        <div className="bg-slate-900/60 px-4 pb-4 pt-3 space-y-3">
          {/* Narrative summary */}
          {narrative && (
            <p className="text-xs text-slate-400 leading-relaxed border-b border-slate-800 pb-3">
              {narrative}
            </p>
          )}

          {/* Per-factor breakdown */}
          <div className="space-y-3">
            {breakdown.map((factor, i) => (
              <div key={i} className="group">
                <div className="flex items-start gap-2">
                  <FactorIcon earned={factor.earned} max={factor.max} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-200">{factor.factor}</span>
                      <span className="text-xs text-slate-500 font-mono">{factor.impact}</span>
                    </div>
                    <ImpactBar earned={factor.earned} max={factor.max} />
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      {factor.explanation}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
