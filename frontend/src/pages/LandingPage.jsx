import { Link } from 'react-router-dom';
import { Activity, Shield, Zap, GitBranch, ChevronRight, BarChart2 } from 'lucide-react';

const features = [
  { icon: BarChart2, title: 'Code Metrics',       desc: 'Commit frequency, contributor activity, and LOC trends at a glance.' },
  { icon: Shield,    title: 'Risk Analysis',       desc: 'Rule-based engine flags high-churn files and bus factor risks.' },
  { icon: Zap,       title: 'DevOps Readiness',   desc: 'Detect Docker, CI/CD, and environment configuration automatically.' },
  { icon: Activity,  title: 'QA Insights',         desc: 'Discover test files, estimate coverage, and find untested modules.' },
  { icon: GitBranch, title: 'GitHub Integration', desc: 'Connect any public repo. Full commit and contributor history.' },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-slate-950 flex flex-col">
      {/* Nav */}
      <nav className="border-b border-slate-800/50 px-6 py-4 flex items-center justify-between max-w-7xl mx-auto w-full">
        <div className="flex items-center gap-2 text-xl font-bold">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center">
            <Activity size={18} className="text-white" />
          </div>
          <span className="gradient-text">DevPulse</span>
        </div>
        <div className="flex items-center gap-3">
          <Link to="/login"  className="text-slate-400 hover:text-white transition-colors text-sm font-medium">Sign in</Link>
          <Link to="/signup" className="btn-primary text-sm">Get Started</Link>
        </div>
      </nav>

      {/* Hero */}
      <main className="flex-1 flex flex-col items-center justify-center text-center px-6 py-24 max-w-4xl mx-auto w-full">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 text-indigo-400 text-xs font-medium mb-8">
          <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
          AI-Powered Codebase Intelligence
        </div>

        <h1 className="text-5xl md:text-6xl font-bold leading-tight mb-6">
          Understand your codebase
          <br />
          <span className="gradient-text">like never before</span>
        </h1>

        <p className="text-slate-400 text-lg md:text-xl max-w-2xl mb-10 leading-relaxed">
          DevPulse analyzes any GitHub repository and gives you instant insights on code quality,
          risk areas, DevOps readiness, and test coverage.
        </p>

        <div className="flex items-center gap-4">
          <Link to="/signup" className="btn-primary px-6 py-3 text-base flex items-center gap-2">
            Analyze a repo <ChevronRight size={16} />
          </Link>
          <Link to="/login" className="btn-secondary px-6 py-3 text-base">
            Sign in
          </Link>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-3 gap-8 mt-20 text-center">
          {[['500+', 'Repos Analyzed'], ['9 Engines', 'Analysis Modules'], ['Real-time', 'Insights']].map(([val, label]) => (
            <div key={label}>
              <div className="text-3xl font-bold text-white">{val}</div>
              <div className="text-slate-500 text-sm mt-1">{label}</div>
            </div>
          ))}
        </div>
      </main>

      {/* Features */}
      <section className="border-t border-slate-800/50 py-20 px-6">
        <div className="max-w-5xl mx-auto">
          <h2 className="text-3xl font-bold text-center mb-12">Everything you need to ship with confidence</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {features.map(({ icon: Icon, title, desc }) => (
              <div key={title} className="card hover:border-indigo-500/50 transition-colors">
                <div className="w-10 h-10 rounded-lg bg-indigo-600/20 flex items-center justify-center mb-4">
                  <Icon size={20} className="text-indigo-400" />
                </div>
                <h3 className="font-semibold text-white mb-2">{title}</h3>
                <p className="text-slate-400 text-sm leading-relaxed">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-800/50 py-8 text-center text-slate-600 text-sm">
        DevPulse © 2024 · Built with Node.js, React, PostgreSQL, Redis
      </footer>
    </div>
  );
}
