/**
 * components/HealthHistoryChart.jsx
 *
 * WOW FEATURE C: Historical health score trend graph.
 * Shows how health, devops, and QA scores evolved across re-analyses.
 * Uses Recharts LineChart with multi-line support and tooltips.
 */
import { useQuery } from '@tanstack/react-query';
import { reposApi } from '../services/api';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  Legend, ResponsiveContainer, ReferenceLine,
} from 'recharts';
import { TrendingUp, TrendingDown, Minus, Loader2, AlertCircle } from 'lucide-react';
import { format, parseISO } from 'date-fns';

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg p-3 shadow-xl text-xs">
      <p className="text-slate-400 mb-2">{label}</p>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center gap-2 mb-1">
          <div className="w-2 h-2 rounded-full" style={{ backgroundColor: entry.color }} />
          <span className="text-slate-300 capitalize">{entry.name}:</span>
          <span className="font-bold" style={{ color: entry.color }}>
            {Math.round(entry.value)}
          </span>
        </div>
      ))}
    </div>
  );
};

const TrendBadge = ({ current, previous }) => {
  if (!previous) return null;
  const diff = current - previous;
  if (Math.abs(diff) < 1) return (
    <span className="flex items-center gap-1 text-xs text-slate-500">
      <Minus size={12} /> Stable
    </span>
  );
  if (diff > 0) return (
    <span className="flex items-center gap-1 text-xs text-emerald-400">
      <TrendingUp size={12} /> +{diff.toFixed(1)} from last
    </span>
  );
  return (
    <span className="flex items-center gap-1 text-xs text-red-400">
      <TrendingDown size={12} /> {diff.toFixed(1)} from last
    </span>
  );
};

export default function HealthHistoryChart({ repoId, currentHealth }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['repo-history', repoId],
    queryFn: () => reposApi.history(repoId).then((d) => d.history),
    staleTime: 1000 * 60 * 5,
  });

  if (isLoading) return (
    <div className="card flex items-center justify-center py-10 text-slate-500 gap-2">
      <Loader2 size={18} className="animate-spin" />
      <span className="text-sm">Loading history…</span>
    </div>
  );

  if (error) return (
    <div className="card flex items-center gap-2 text-red-400 text-sm py-6">
      <AlertCircle size={16} /> Could not load history: {error.message}
    </div>
  );

  if (!data?.length) return (
    <div className="card text-center py-10 text-slate-500 text-sm">
      <TrendingUp size={32} className="mx-auto mb-3 opacity-20" />
      <p>No history yet. Run more analyses to see trends.</p>
    </div>
  );

  // Format chart data
  const chartData = data.map((row, i) => ({
    label: format(parseISO(row.recorded_at), 'MMM d, HH:mm'),
    health:   Math.round(parseFloat(row.health_score)),
    devops:   Math.round(parseFloat(row.devops_score)),
    qa:       Math.round(parseFloat(row.qa_score)),
    activity: Math.round(parseFloat(row.activity_score)),
    commits:  row.total_commits,
    run:      i + 1,
  }));

  const latest   = chartData[chartData.length - 1];
  const previous = chartData[chartData.length - 2];

  // Score delta summary cards
  const deltas = [
    { key: 'health',   label: 'Health',   color: '#6366f1' },
    { key: 'devops',   label: 'DevOps',   color: '#06b6d4' },
    { key: 'qa',       label: 'QA',       color: '#8b5cf6' },
    { key: 'activity', label: 'Activity', color: '#f59e0b' },
  ];

  return (
    <div className="space-y-4">
      {/* Delta summary */}
      {previous && (
        <div className="grid grid-cols-4 gap-3">
          {deltas.map(({ key, label, color }) => {
            const diff = latest[key] - previous[key];
            const sign = diff > 0 ? '+' : '';
            const cls  = diff > 0 ? 'text-emerald-400' : diff < 0 ? 'text-red-400' : 'text-slate-500';
            return (
              <div key={key} className="card py-3 text-center">
                <div className="text-xl font-bold text-white">{latest[key]}</div>
                <div className="text-xs text-slate-500 mt-0.5">{label}</div>
                {Math.abs(diff) >= 1 && (
                  <div className={`text-xs font-mono mt-1 ${cls}`}>{sign}{diff.toFixed(0)}</div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Main trend chart */}
      <div className="card">
        <div className="flex items-center justify-between mb-4">
          <h3 className="section-title">
            <TrendingUp size={16} className="text-indigo-400" />
            Score Trends Over Time
          </h3>
          <div className="flex items-center gap-2">
            <TrendBadge current={latest?.health} previous={previous?.health} />
            <span className="text-xs text-slate-600">·</span>
            <span className="text-xs text-slate-500">{chartData.length} run{chartData.length !== 1 ? 's' : ''}</span>
          </div>
        </div>

        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={chartData} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
            <XAxis
              dataKey="label"
              tick={{ fill: '#64748b', fontSize: 10 }}
              tickLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              domain={[0, 100]}
              tick={{ fill: '#64748b', fontSize: 10 }}
              tickLine={false}
              tickFormatter={(v) => `${v}`}
            />
            <Tooltip content={<CustomTooltip />} />
            <Legend
              formatter={(val) => <span className="text-xs capitalize text-slate-400">{val}</span>}
            />
            {/* 75 = healthy threshold line */}
            <ReferenceLine
              y={75} stroke="#22c55e" strokeDasharray="4 4" strokeOpacity={0.4}
              label={{ value: 'Healthy', position: 'insideTopRight', fill: '#22c55e', fontSize: 10 }}
            />
            <Line type="monotone" dataKey="health"   stroke="#6366f1" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
            <Line type="monotone" dataKey="devops"   stroke="#06b6d4" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} strokeDasharray="5 2" />
            <Line type="monotone" dataKey="qa"       stroke="#8b5cf6" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} strokeDasharray="3 3" />
            <Line type="monotone" dataKey="activity" stroke="#f59e0b" strokeWidth={1.5} dot={false} strokeOpacity={0.7} />
          </LineChart>
        </ResponsiveContainer>

        {/* Commit count sparkline context */}
        <p className="text-xs text-slate-600 mt-2 text-center">
          Latest run: {latest?.commits?.toLocaleString()} total commits · Analysis #{chartData.length}
        </p>
      </div>

      {/* History table */}
      {chartData.length > 1 && (
        <div className="card overflow-hidden">
          <h3 className="section-title mb-3 text-sm">Analysis Run History</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-500 border-b border-slate-800">
                  {['Run', 'Date', 'Health', 'DevOps', 'QA', 'Activity', 'Commits'].map((h) => (
                    <th key={h} className="text-left py-2 pr-4 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...chartData].reverse().map((row, i) => {
                  const prev = [...chartData].reverse()[i + 1];
                  const diff = prev ? row.health - prev.health : null;
                  return (
                    <tr key={i} className="border-b border-slate-800/50 hover:bg-slate-800/30 transition-colors">
                      <td className="py-2 pr-4 text-slate-500">#{row.run}</td>
                      <td className="py-2 pr-4 text-slate-400 font-mono whitespace-nowrap">{row.label}</td>
                      <td className="py-2 pr-4">
                        <span className={`font-bold ${row.health >= 75 ? 'text-emerald-400' : row.health >= 50 ? 'text-amber-400' : 'text-red-400'}`}>
                          {row.health}
                        </span>
                        {diff !== null && Math.abs(diff) >= 1 && (
                          <span className={`ml-1 ${diff > 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                            {diff > 0 ? '↑' : '↓'}{Math.abs(diff).toFixed(0)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-4 text-cyan-400">{row.devops}</td>
                      <td className="py-2 pr-4 text-purple-400">{row.qa}</td>
                      <td className="py-2 pr-4 text-amber-400">{row.activity}</td>
                      <td className="py-2 pr-4 text-slate-400">{row.commits?.toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
