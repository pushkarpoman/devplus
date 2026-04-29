import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { reposApi } from '../services/api';
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, CartesianGrid
} from 'recharts';
import {
  Activity, ArrowLeft, Star, GitFork, AlertCircle, Users, GitCommit,
  Shield, Zap, TestTube2, Brain, CheckCircle2, XCircle, Info,
  FileCode2, RefreshCw, Loader2, TrendingUp, Clock
} from 'lucide-react';
import ScoreExplainer from '../components/ScoreExplainer';
import HealthHistoryChart from '../components/HealthHistoryChart';

// ─── Reusable Sub-components ──────────────────────────────────────────────────
const ScoreCircle = ({ score, label, color }) => {
  const r    = 36;
  const circ = 2 * Math.PI * r;
  const dash = ((score || 0) / 100) * circ;
  return (
    <div className="flex flex-col items-center gap-1.5">
      <svg width="90" height="90" viewBox="0 0 90 90">
        <circle cx="45" cy="45" r={r} fill="none" stroke="#1e293b" strokeWidth="8" />
        <circle cx="45" cy="45" r={r} fill="none" stroke={color} strokeWidth="8"
          strokeDasharray={`${dash} ${circ}`} strokeLinecap="round"
          transform="rotate(-90 45 45)" />
        <text x="45" y="45" textAnchor="middle" dy="0.35em" fontSize="16" fontWeight="700" fill="white">
          {Math.round(score || 0)}
        </text>
      </svg>
      <span className="text-xs text-slate-400 text-center">{label}</span>
    </div>
  );
};

const InsightCard = ({ icon, title, message, type }) => {
  const styles = {
    positive: 'border-emerald-500/30 bg-emerald-500/5',
    warning:  'border-amber-500/30 bg-amber-500/5',
    danger:   'border-red-500/30 bg-red-500/5',
    info:     'border-blue-500/30 bg-blue-500/5',
  };
  return (
    <div className={`border rounded-lg p-4 ${styles[type] || styles.info}`}>
      <div className="flex items-start gap-3">
        <span className="text-xl mt-0.5">{icon}</span>
        <div>
          <p className="font-semibold text-sm text-white mb-1">{title}</p>
          <p className="text-xs leading-relaxed text-slate-400">{message}</p>
        </div>
      </div>
    </div>
  );
};

const CHART_COLORS = ['#6366f1','#06b6d4','#8b5cf6','#f59e0b','#10b981','#ef4444'];

// ─── Skeleton loader for tab content ─────────────────────────────────────────
const SkeletonBlock = ({ h = 'h-20' }) => (
  <div className={`${h} bg-slate-800/50 rounded-xl animate-pulse`} />
);

const ErrorBanner = ({ message }) => (
  <div className="flex items-start gap-3 bg-red-500/10 border border-red-500/30 rounded-lg p-4 text-sm text-red-300">
    <AlertCircle size={18} className="flex-shrink-0 mt-0.5" />
    <div>
      <p className="font-semibold">Analysis Error</p>
      <p className="mt-1 text-red-400 opacity-80">{message}</p>
    </div>
  </div>
);

const StaleWarning = () => (
  <div className="flex items-center gap-2 bg-amber-500/10 border border-amber-500/30 rounded-lg px-4 py-2.5 text-xs text-amber-300 mb-4">
    <Clock size={14} />
    Analysis was stale (&gt;24h). A fresh re-analysis has been automatically queued.
  </div>
);

// ─── Main Page ────────────────────────────────────────────────────────────────
const TABS = ['overview','metrics','risk','devops','qa','insights','history'];

export default function RepoDetailPage() {
  const { id } = useParams();
  const [activeTab, setActiveTab] = useState('overview');
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['repo', id],
    queryFn: () => reposApi.get(id),
    refetchInterval: (d) => {
      const status = d?.repo?.status;
      return (status === 'processing' || status === 'pending') ? 4000 : false;
    },
  });

  const reanalyzeMutation = useMutation({
    mutationFn: () => reposApi.reanalyze(id),
    onSuccess: () => {
      queryClient.invalidateQueries(['repo', id]);
      queryClient.invalidateQueries(['repos']);
    },
  });

  // ── Loading state ──────────────────────────────────────────────────────────
  if (isLoading) return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center">
      <div className="text-slate-500 flex flex-col items-center gap-4">
        <Activity size={32} className="animate-pulse text-indigo-500" />
        <p className="text-sm">Loading analysis…</p>
      </div>
    </div>
  );

  // ── Network/auth error ─────────────────────────────────────────────────────
  if (error) return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center px-4">
      <div className="card max-w-md w-full text-center">
        <AlertCircle size={36} className="mx-auto mb-3 text-red-400" />
        <p className="font-semibold text-white mb-1">Failed to load repository</p>
        <p className="text-slate-400 text-sm mb-4">{error.message}</p>
        <Link to="/dashboard" className="btn-primary text-sm inline-flex items-center gap-2">
          <ArrowLeft size={14} /> Back to Dashboard
        </Link>
      </div>
    </div>
  );

  const { repo, analysis, contributors, file_metrics, stale_requeued } = data;
  const a = analysis || {};
  const isProcessing = repo.status === 'processing' || repo.status === 'pending';

  // Chart data
  const weeklyChartData = Object.entries(a.weekly_commits || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([week, count]) => ({ week: week.slice(5), commits: count }));

  const contributorData = (a.contributor_breakdown || []).map((c) => ({
    name: c.login, commits: c.commits,
  }));

  const riskFlags         = a.risk_flags         || [];
  const aiInsightsList    = a.ai_insights         || [];
  const devopsSuggestions = a.devops_suggestions  || [];

  // Parse explanation JSONB (may come as string from DB)
  const parseJSON = (v) => {
    if (!v) return null;
    if (typeof v === 'object') return v;
    try { return JSON.parse(v); } catch { return null; }
  };
  const riskExplanation   = parseJSON(a.risk_score_explanation);
  const devopsExplanation = parseJSON(a.devops_score_explanation);
  const qaExplanation     = parseJSON(a.qa_score_explanation);

  return (
    <div className="min-h-screen bg-slate-950">
      {/* Sticky Nav */}
      <nav className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/90 backdrop-blur-sm px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link to="/dashboard" className="text-slate-400 hover:text-white flex items-center gap-1.5 text-sm transition-colors">
              <ArrowLeft size={15} /> Dashboard
            </Link>
            <span className="text-slate-700">·</span>
            <span className="font-semibold text-white text-sm truncate max-w-xs">{repo.full_name}</span>
            {isProcessing && (
              <span className="flex items-center gap-1.5 text-xs text-amber-400">
                <Loader2 size={12} className="animate-spin" /> Analyzing…
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-500">
              {a.analyzed_at ? `Last: ${new Date(a.analyzed_at).toLocaleDateString()}` : 'Never analyzed'}
            </span>
            <button
              onClick={() => reanalyzeMutation.mutate()}
              disabled={reanalyzeMutation.isPending || isProcessing}
              className="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
            >
              <RefreshCw size={12} className={reanalyzeMutation.isPending ? 'animate-spin' : ''} />
              Re-analyze
            </button>
          </div>
        </div>
      </nav>

      {/* Repo Header */}
      <div className="border-b border-slate-800 bg-slate-900/30">
        <div className="max-w-7xl mx-auto px-6 py-6">
          {/* Error state */}
          {repo.last_error && !isProcessing && (
            <div className="mb-4">
              <ErrorBanner message={repo.last_error} />
            </div>
          )}
          {stale_requeued && <StaleWarning />}

          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h1 className="text-2xl font-bold text-white">{repo.full_name}</h1>
              {repo.description && <p className="text-slate-400 mt-1 text-sm max-w-xl">{repo.description}</p>}
              <div className="flex items-center flex-wrap gap-3 mt-3 text-sm text-slate-500">
                {repo.language && <span className="badge bg-slate-800 text-slate-300">{repo.language}</span>}
                <span className="flex items-center gap-1"><Star size={13} /> {repo.stars?.toLocaleString()}</span>
                <span className="flex items-center gap-1"><GitFork size={13} /> {repo.forks}</span>
                <span className="flex items-center gap-1"><Users size={13} /> {a.total_contributors} contributors</span>
                <span className="flex items-center gap-1"><GitCommit size={13} /> {a.total_commits} commits</span>
              </div>
            </div>

            {a.health_score != null && (
              <div className="flex gap-3 flex-wrap">
                <ScoreCircle score={a.health_score}    label="Health"   color="#6366f1" />
                <ScoreCircle score={a.devops_score}    label="DevOps"   color="#06b6d4" />
                <ScoreCircle score={a.qa_score}        label="QA"       color="#8b5cf6" />
                <ScoreCircle score={a.activity_score}  label="Activity" color="#f59e0b" />
              </div>
            )}
          </div>

          {/* AI Summary */}
          {a.summary && (
            <div className="mt-4 bg-slate-800/40 border border-slate-700/40 rounded-lg p-4 text-sm text-slate-300 leading-relaxed flex gap-3">
              <Brain size={15} className="text-indigo-400 flex-shrink-0 mt-0.5" />
              {a.summary}
            </div>
          )}

          {/* Processing skeleton */}
          {isProcessing && !a.health_score && (
            <div className="mt-4 space-y-3">
              <SkeletonBlock h="h-16" />
              <div className="grid grid-cols-4 gap-3">
                <SkeletonBlock /><SkeletonBlock /><SkeletonBlock /><SkeletonBlock />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-slate-800 sticky top-[57px] z-10 bg-slate-950">
        <div className="max-w-7xl mx-auto px-6">
          <div className="flex gap-0 overflow-x-auto">
            {TABS.map((t) => (
              <button
                key={t}
                onClick={() => setActiveTab(t)}
                className={`px-4 py-3 text-sm font-medium capitalize whitespace-nowrap transition-colors border-b-2 -mb-px ${
                  activeTab === t
                    ? 'border-indigo-500 text-indigo-400'
                    : 'border-transparent text-slate-500 hover:text-slate-300'
                }`}
              >
                {t === 'history' ? '📈 History' : t}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Tab Content */}
      <main className="max-w-7xl mx-auto px-6 py-8">

        {/* ── OVERVIEW ─────────────────────────────────────────────────────── */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {[
                { label: 'Total Commits',    value: a.total_commits?.toLocaleString(), icon: GitCommit, color: 'text-indigo-400' },
                { label: 'Contributors',     value: a.total_contributors,              icon: Users,     color: 'text-cyan-400'   },
                { label: 'Active (30d)',      value: a.active_contributors,            icon: Activity,  color: 'text-emerald-400'},
                { label: 'Commits/Week Avg', value: a.avg_commits_per_week?.toFixed(1),icon: GitCommit, color: 'text-amber-400'  },
              ].map(({ label, value, icon: Icon, color }) => (
                <div key={label} className="stat-card">
                  <div className={`${color}`}><Icon size={18} /></div>
                  <div className="text-2xl font-bold text-white">{value ?? '—'}</div>
                  <div className="text-xs text-slate-500">{label}</div>
                </div>
              ))}
            </div>

            {weeklyChartData.length > 0 && (
              <div className="card">
                <h3 className="section-title mb-4"><GitCommit size={16} /> Weekly Commit Activity</h3>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={weeklyChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="week" tick={{ fill: '#64748b', fontSize: 11 }} />
                    <YAxis tick={{ fill: '#64748b', fontSize: 11 }} />
                    <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8, color: '#fff' }} />
                    <Bar dataKey="commits" fill="#6366f1" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            {contributorData.length > 0 && (
              <div className="card">
                <h3 className="section-title mb-4"><Users size={16} /> Contributor Breakdown</h3>
                <div className="grid md:grid-cols-2 gap-6">
                  <ResponsiveContainer width="100%" height={200}>
                    <PieChart>
                      <Pie data={contributorData} dataKey="commits" nameKey="name" cx="50%" cy="50%" outerRadius={80}>
                        {contributorData.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                      </Pie>
                      <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8 }} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="space-y-2">
                    {(contributors || []).slice(0, 8).map((c, i) => (
                      <div key={c.login} className="flex items-center gap-3">
                        <img src={c.avatar_url} alt={c.login} className="w-6 h-6 rounded-full" onError={(e) => { e.target.style.display='none'; }} />
                        <span className="text-sm text-slate-300 flex-1 truncate">{c.login}</span>
                        <span className="text-xs text-slate-500">{c.commit_count} commits</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── METRICS ──────────────────────────────────────────────────────── */}
        {activeTab === 'metrics' && (
          <div className="space-y-6">
            <div className="grid grid-cols-3 gap-4">
              {[
                { label: 'Total Files',    value: a.total_files },
                { label: 'Test Files',     value: a.test_files_count },
                { label: 'Est. Coverage',  value: `~${a.test_coverage_estimate || 0}%` },
              ].map(({ label, value }) => (
                <div key={label} className="stat-card text-center">
                  <div className="text-3xl font-bold text-white">{value ?? '—'}</div>
                  <div className="text-xs text-slate-500">{label}</div>
                </div>
              ))}
            </div>

            {(file_metrics || []).length > 0 && (
              <div className="card">
                <h3 className="section-title mb-1"><FileCode2 size={16} /> File Change Frequency</h3>
                <p className="text-sm text-slate-500 mb-4">Files with the most changes — potential hotspots</p>
                <div className="space-y-2.5">
                  {(file_metrics || []).slice(0, 15).map((f) => {
                    const max = file_metrics[0]?.change_count || 1;
                    const pct = Math.round((f.change_count / max) * 100);
                    const barColor = f.risk_level === 'high' ? 'bg-red-500' : f.risk_level === 'medium' ? 'bg-amber-500' : 'bg-indigo-500';
                    return (
                      <div key={f.file_path}>
                        <div className="flex justify-between text-xs text-slate-400 mb-1">
                          <span className="font-mono truncate max-w-[60%]">{f.file_path}</span>
                          <div className="flex items-center gap-1.5">
                            {f.is_test_file && <span className="tag-low">test</span>}
                            <span className={`tag-${f.risk_level}`}>{f.risk_level}</span>
                            <span className="text-slate-500">{f.change_count} changes</span>
                          </div>
                        </div>
                        <div className="h-1 bg-slate-800 rounded-full">
                          <div className={`h-full ${barColor} rounded-full transition-all`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── RISK ─────────────────────────────────────────────────────────── */}
        {activeTab === 'risk' && (
          <div className="space-y-6">
            <div className="grid grid-cols-3 gap-4">
              {[
                { label: 'Health Score',     value: `${Math.round(a.health_score || 0)}/100` },
                { label: 'Risk Level',       value: (a.risk_level || '—').toUpperCase() },
                { label: 'High Risk Files',  value: a.high_risk_files ?? '—' },
              ].map(({ label, value }) => (
                <div key={label} className="stat-card text-center">
                  <div className="text-3xl font-bold text-white">{value}</div>
                  <div className="text-xs text-slate-500">{label}</div>
                </div>
              ))}
            </div>

            {/* Explainability */}
            {riskExplanation && (
              <ScoreExplainer explanation={riskExplanation} title="Why this health score?" />
            )}

            {riskFlags.length === 0 ? (
              <div className="card text-center py-10 text-emerald-400">
                <CheckCircle2 size={36} className="mx-auto mb-3" />
                <p className="font-semibold">No major risk flags</p>
                <p className="text-sm text-slate-500 mt-1">This project looks healthy!</p>
              </div>
            ) : (
              <div className="space-y-3">
                <h2 className="section-title text-red-400"><Shield size={18} /> Risk Flags</h2>
                {riskFlags.map((flag, i) => (
                  <div key={i} className={`border rounded-lg p-4 ${
                    flag.severity === 'critical' ? 'border-red-500/40 bg-red-500/5'
                    : flag.severity === 'high'   ? 'border-red-400/30 bg-red-400/5'
                                                 : 'border-amber-400/30 bg-amber-400/5'
                  }`}>
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className={`tag-${flag.severity === 'critical' || flag.severity === 'high' ? 'high' : 'medium'}`}>
                        {flag.severity}
                      </span>
                      <span className="text-xs font-mono text-slate-500">{flag.type}</span>
                    </div>
                    <p className="text-sm text-slate-200">{flag.message}</p>
                    {flag.detail && (
                      <p className="text-xs text-slate-500 mt-1 italic">{flag.detail}</p>
                    )}
                    {flag.files?.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {flag.files.map((f) => (
                          <span key={f} className="text-xs font-mono badge bg-slate-800 text-slate-400">{f}</span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── DEVOPS ───────────────────────────────────────────────────────── */}
        {activeTab === 'devops' && (
          <div className="space-y-6">
            <div className="card">
              <div className="flex items-center justify-between mb-6">
                <h2 className="section-title text-cyan-400"><Zap size={18} /> DevOps Readiness</h2>
                <div className="text-3xl font-bold text-white">
                  {a.devops_score}<span className="text-slate-500 text-lg">/100</span>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {[
                  { key: 'has_dockerfile',   label: 'Dockerfile'     },
                  { key: 'has_cicd',         label: 'CI/CD Pipeline' },
                  { key: 'has_readme',       label: 'README'         },
                  { key: 'has_gitignore',    label: '.gitignore'     },
                  { key: 'has_env_config',   label: '.env.example'   },
                  { key: 'has_license',      label: 'License'        },
                ].map(({ key, label }) => {
                  const present = !!a[key];
                  return (
                    <div key={key} className={`flex items-center gap-3 p-3 rounded-lg border ${
                      present ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-slate-700 bg-slate-800/20'
                    }`}>
                      {present
                        ? <CheckCircle2 size={16} className="text-emerald-400 flex-shrink-0" />
                        : <XCircle size={16} className="text-slate-600 flex-shrink-0" />}
                      <span className={`text-sm ${present ? 'text-slate-200' : 'text-slate-500'}`}>{label}</span>
                    </div>
                  );
                })}
              </div>

              {/* Explainability */}
              {devopsExplanation && (
                <ScoreExplainer explanation={devopsExplanation} title="Why this DevOps score?" />
              )}
            </div>

            {devopsSuggestions.length > 0 && (
              <div className="card">
                <h3 className="section-title mb-4"><Info size={16} /> Improvement Suggestions</h3>
                <div className="space-y-2">
                  {devopsSuggestions.map((s, i) => (
                    <div key={i} className={`flex items-start gap-3 p-3 rounded-lg border ${
                      s.priority === 'high'   ? 'border-red-500/20 bg-red-500/5'
                      : s.priority === 'medium' ? 'border-amber-500/20 bg-amber-500/5'
                      : 'border-slate-700 bg-slate-800/20'
                    }`}>
                      <span className={`badge mt-0.5 tag-${s.priority === 'high' ? 'high' : s.priority === 'medium' ? 'medium' : 'low'}`}>
                        {s.priority}
                      </span>
                      <div className="flex-1">
                        <p className="text-sm text-slate-300">{s.text}</p>
                        {s.impact && (
                          <span className="text-xs text-indigo-400 mt-0.5 block font-mono">{s.impact}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── QA ───────────────────────────────────────────────────────────── */}
        {activeTab === 'qa' && (
          <div className="space-y-6">
            <div className="grid grid-cols-3 gap-4">
              {[
                { label: 'QA Score',        value: `${a.qa_score || 0}/100` },
                { label: 'Test Files',      value: a.test_files_count ?? '—' },
                { label: 'Est. Coverage',   value: `~${a.test_coverage_estimate || 0}%` },
              ].map(({ label, value }) => (
                <div key={label} className="stat-card text-center">
                  <div className="text-3xl font-bold text-white">{value}</div>
                  <div className="text-xs text-slate-500">{label}</div>
                </div>
              ))}
            </div>

            <div className="card">
              <h3 className="section-title mb-4 text-purple-400"><TestTube2 size={16} /> Coverage Estimate</h3>
              <div className="h-3 bg-slate-800 rounded-full mb-2 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    (a.test_coverage_estimate || 0) >= 70 ? 'bg-emerald-500'
                    : (a.test_coverage_estimate || 0) >= 40 ? 'bg-amber-500' : 'bg-red-500'
                  }`}
                  style={{ width: `${a.test_coverage_estimate || 0}%` }}
                />
              </div>
              <p className="text-xs text-slate-500">Estimated test coverage: {a.test_coverage_estimate || 0}%</p>

              {a.test_files_count === 0 && (
                <div className="mt-4 border border-red-500/30 bg-red-500/5 rounded-lg p-4 text-red-400 text-sm">
                  <AlertCircle size={16} className="inline mr-2" />
                  No test files detected. Add unit tests to start improving your QA score.
                </div>
              )}

              {/* Explainability */}
              {qaExplanation && (
                <ScoreExplainer explanation={qaExplanation} title="Why this QA score?" />
              )}
            </div>
          </div>
        )}

        {/* ── INSIGHTS ─────────────────────────────────────────────────────── */}
        {activeTab === 'insights' && (
          <div className="space-y-4">
            <h2 className="section-title text-violet-400"><Brain size={18} /> AI Insights</h2>
            {aiInsightsList.length === 0 ? (
              <div className="card text-center py-10 text-slate-500">
                <Brain size={36} className="mx-auto mb-3 opacity-20" />
                <p>{isProcessing ? 'Generating insights…' : 'No insights available yet'}</p>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                {aiInsightsList.map((insight, i) => <InsightCard key={i} {...insight} />)}
              </div>
            )}
          </div>
        )}

        {/* ── HISTORY (WOW FEATURE C) ───────────────────────────────────────── */}
        {activeTab === 'history' && (
          <div className="space-y-6">
            <div>
              <h2 className="section-title text-indigo-400 mb-1"><TrendingUp size={18} /> Health Score History</h2>
              <p className="text-sm text-slate-500">
                Track how your repository's health evolves across re-analyses.
                Run "Re-analyze" to add a new data point.
              </p>
            </div>
            <HealthHistoryChart repoId={id} currentHealth={a.health_score} />
          </div>
        )}
      </main>
    </div>
  );
}
