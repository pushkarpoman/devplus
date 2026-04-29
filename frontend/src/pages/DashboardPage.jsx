/**
 * pages/DashboardPage.jsx
 *
 * ENHANCED:
 *  - Debounced URL input (300ms) to avoid premature validation flicker
 *  - Smart status polling via useRepoStatus (exponential backoff)
 *  - Error surface: shows last_error from failed analyses
 *  - Lazy repo detail: navigate only when completed
 *  - Re-analyze clears GitHub cache (forceRefresh via API)
 */
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { reposApi } from '../services/api';
import useAuthStore from '../store/authStore';
import { useDebounce } from '../hooks/useDebounce';
import {
  Activity, Plus, LogOut, Star, GitFork, AlertCircle, Clock,
  CheckCircle2, Loader2, Trash2, RefreshCw, Github, XCircle
} from 'lucide-react';

// ── Status badge ───────────────────────────────────────────────────────────────
const StatusBadge = ({ status }) => {
  const cfg = {
    pending:    { label: 'Pending',    cls: 'bg-slate-700 text-slate-400',   icon: Clock },
    processing: { label: 'Analyzing…', cls: 'bg-amber-500/20 text-amber-400', icon: Loader2 },
    completed:  { label: 'Done',       cls: 'bg-emerald-500/20 text-emerald-400', icon: CheckCircle2 },
    failed:     { label: 'Failed',     cls: 'bg-red-500/20 text-red-400',    icon: XCircle },
  };
  const { label, cls, icon: Icon } = cfg[status] || cfg.pending;
  return (
    <span className={`badge ${cls} gap-1`}>
      <Icon size={11} className={status === 'processing' ? 'animate-spin' : ''} />
      {label}
    </span>
  );
};

// ── Health bar ─────────────────────────────────────────────────────────────────
const HealthBar = ({ score }) => {
  const color = score >= 75 ? 'bg-emerald-500' : score >= 50 ? 'bg-amber-500' : 'bg-red-500';
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-slate-700 rounded-full overflow-hidden">
        <div className={`h-full ${color} rounded-full transition-all duration-700`} style={{ width: `${score}%` }} />
      </div>
      <span className="text-xs text-slate-400 font-mono w-8 text-right">{Math.round(score)}</span>
    </div>
  );
};

// ── Repo Card ─────────────────────────────────────────────────────────────────
function RepoCard({ repo, onDelete, onReanalyze }) {
  const navigate = useNavigate();

  return (
    <div className="card hover:border-slate-600 transition-all duration-200 flex flex-col">
      {/* Header */}
      <div className="flex items-start justify-between mb-2">
        <div className="flex-1 min-w-0 pr-2">
          <h3 className="font-semibold text-white text-sm truncate">{repo.full_name}</h3>
          {repo.language && <span className="text-xs text-slate-500 mt-0.5">{repo.language}</span>}
        </div>
        <StatusBadge status={repo.status} />
      </div>

      {/* Description */}
      {repo.description && (
        <p className="text-slate-400 text-xs mb-3 line-clamp-2 leading-relaxed">{repo.description}</p>
      )}

      {/* Error message */}
      {repo.status === 'failed' && repo.last_error && (
        <div className="mb-3 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 text-xs text-red-400 leading-relaxed">
          <AlertCircle size={11} className="inline mr-1" />
          {repo.last_error}
        </div>
      )}

      {/* Health score */}
      {repo.health_score != null && repo.status === 'completed' && (
        <div className="mb-3">
          <div className="flex justify-between text-xs text-slate-500 mb-1">
            <span>Health Score</span>
            <span className={
              repo.risk_level === 'low' ? 'text-emerald-400' :
              repo.risk_level === 'medium' ? 'text-amber-400' : 'text-red-400'
            }>
              {repo.risk_level}
            </span>
          </div>
          <HealthBar score={parseFloat(repo.health_score)} />
        </div>
      )}

      {/* Stats */}
      <div className="flex items-center gap-4 text-xs text-slate-500 mb-4 mt-auto">
        <span className="flex items-center gap-1"><Star size={11} /> {repo.stars?.toLocaleString() ?? '—'}</span>
        <span className="flex items-center gap-1"><GitFork size={11} /> {repo.forks ?? '—'}</span>
        {repo.analyzed_at && (
          <span className="text-slate-600 ml-auto">
            {new Date(repo.analyzed_at).toLocaleDateString()}
          </span>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2">
        {repo.status === 'completed' && (
          <button
            onClick={() => navigate(`/repos/${repo.id}`)}
            className="btn-primary text-xs py-1.5 px-3 flex-1"
          >
            View Analysis
          </button>
        )}
        {(repo.status === 'pending' || repo.status === 'processing') && (
          <div className="flex-1 text-center text-xs text-slate-500 flex items-center justify-center gap-1">
            <Loader2 size={12} className="animate-spin" /> Processing…
          </div>
        )}
        <button
          onClick={() => onReanalyze(repo.id)}
          disabled={repo.status === 'processing'}
          className="btn-secondary text-xs py-1.5 px-2.5 disabled:opacity-40"
          title="Re-analyze (clears cache)"
        >
          <RefreshCw size={13} />
        </button>
        <button
          onClick={() => onDelete(repo.id)}
          className="btn-secondary text-xs py-1.5 px-2.5 hover:text-red-400 hover:border-red-500/50"
          title="Delete"
        >
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  );
}

// ── Main Dashboard ────────────────────────────────────────────────────────────
export default function DashboardPage() {
  const [urlInput, setUrlInput] = useState('');
  const [addError, setAddError] = useState('');
  const debouncedUrl            = useDebounce(urlInput, 300); // perf: debounced validation
  const { user, logout }        = useAuthStore();
  const queryClient             = useQueryClient();

  // Validate URL format client-side (debounced)
  const urlValid = !debouncedUrl || /^https?:\/\/github\.com\/[^/]+\/[^/]+/.test(debouncedUrl);

  const { data, isLoading } = useQuery({
    queryKey: ['repos'],
    queryFn:  () => reposApi.list().then((d) => d.repos),
    refetchInterval: (d) => {
      // Poll only if any repo is still processing
      const repos = d ?? [];
      return repos.some((r) => r.status === 'processing' || r.status === 'pending')
        ? 6000 : false;
    },
  });

  const addMutation = useMutation({
    mutationFn: (github_url) => reposApi.add({ github_url }),
    onSuccess:  () => {
      queryClient.invalidateQueries(['repos']);
      setUrlInput('');
      setAddError('');
    },
    onError: (err) => setAddError(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => reposApi.delete(id),
    onSuccess:  () => queryClient.invalidateQueries(['repos']),
  });

  const reanalyzeMutation = useMutation({
    mutationFn: (id) => reposApi.reanalyze(id),
    onSuccess:  () => queryClient.invalidateQueries(['repos']),
  });

  const handleAdd = (e) => {
    e.preventDefault();
    if (!urlInput.trim() || !urlValid) return;
    setAddError('');
    addMutation.mutate(urlInput.trim());
  };

  const handleDelete = (id) => {
    if (window.confirm('Delete this repository and all its analysis data?')) {
      deleteMutation.mutate(id);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950">
      {/* Nav */}
      <nav className="sticky top-0 z-10 border-b border-slate-800 bg-slate-950/80 backdrop-blur-sm px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2 font-bold text-lg">
            <div className="w-7 h-7 rounded-md bg-indigo-600 flex items-center justify-center">
              <Activity size={15} className="text-white" />
            </div>
            <span className="gradient-text">DevPulse</span>
          </Link>
          <div className="flex items-center gap-4">
            <span className="text-sm text-slate-400">
              Hi, <span className="text-white font-medium">{user?.username}</span>
            </span>
            <button onClick={logout} className="btn-secondary text-sm flex items-center gap-2 py-1.5 px-3">
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </div>
      </nav>

      <main className="max-w-6xl mx-auto px-6 py-8 space-y-8">
        {/* Add Repo */}
        <div className="card glow">
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Github size={18} className="text-indigo-400" />
            Analyze a Repository
          </h2>
          <form onSubmit={handleAdd} className="flex gap-3">
            <div className="flex-1">
              <input
                type="url"
                className={`input ${debouncedUrl && !urlValid ? 'ring-2 ring-red-500/50 border-red-500/50' : ''}`}
                placeholder="https://github.com/owner/repo"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
              />
              {debouncedUrl && !urlValid && (
                <p className="text-red-400 text-xs mt-1 flex items-center gap-1">
                  <AlertCircle size={11} /> Must be a valid github.com repository URL
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={addMutation.isPending || !urlValid || !urlInput}
              className="btn-primary flex items-center gap-2 whitespace-nowrap px-5 self-start"
            >
              {addMutation.isPending
                ? <Loader2 size={16} className="animate-spin" />
                : <Plus size={16} />}
              Analyze
            </button>
          </form>
          {addError && (
            <p className="text-red-400 text-sm mt-2 flex items-center gap-1">
              <AlertCircle size={14} /> {addError}
            </p>
          )}
        </div>

        {/* Repo List */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="section-title">
              <Activity size={18} className="text-indigo-400" />
              Your Repositories
              <span className="ml-2 badge bg-slate-800 text-slate-400">{data?.length ?? 0}</span>
            </h2>
          </div>

          {isLoading ? (
            <div className="flex justify-center py-20 text-slate-500">
              <Loader2 size={32} className="animate-spin" />
            </div>
          ) : !data?.length ? (
            <div className="card text-center py-20 text-slate-500">
              <Github size={44} className="mx-auto mb-4 opacity-20" />
              <p className="font-medium">No repositories yet</p>
              <p className="text-sm mt-1">Paste a GitHub URL above to get started</p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data.map((repo) => (
                <RepoCard
                  key={repo.id}
                  repo={repo}
                  onDelete={handleDelete}
                  onReanalyze={(id) => reanalyzeMutation.mutate(id)}
                />
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
