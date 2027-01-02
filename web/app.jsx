import { useState, useEffect, useCallback, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { filterPlan, openSteps } from '../src/services/fixPlan.js';
import { FixPlanPanel, PlanCard, useSkips } from './FixPlan.jsx';

// ─── Theme ───────────────────────────────────────────────────
function getTheme() { return localStorage.getItem('digest_theme') || 'dark'; }
function applyTheme(t) { document.documentElement.classList.toggle('light', t === 'light'); localStorage.setItem('digest_theme', t); }
applyTheme(getTheme());

// ─── Auth Token ──────────────────────────────────────────────
let authToken = sessionStorage.getItem('digest_auth') || '';
function setAuthToken(t) { authToken = t; sessionStorage.setItem('digest_auth', t); }
function clearAuthToken() { authToken = ''; sessionStorage.removeItem('digest_auth'); }
const apiHeaders = () => authToken ? { 'Authorization': `Bearer ${authToken}` } : {};

// ─── Download Helper ─────────────────────────────────────────
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
}

// ─── API Layer ───────────────────────────────────────────────
const jsonFetch = (url, opts) =>
  fetch(url, opts).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && authToken) window.dispatchEvent(new Event('digest:signed-out'));
    if (!r.ok) return { ...j, status: 'error' };
    return j;
  });

const api = {
  checkAuth: () => fetch('/api/auth').then(r => r.json()),
  login: (body) => fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) return { ...j, status: 'error', _http: r.status }; return j; }),
  status: () => jsonFetch('/api/status', { headers: apiHeaders() }),
  getMe: () => jsonFetch('/api/me', { headers: apiHeaders() }),
  getScan: () => jsonFetch('/api/scan', { headers: apiHeaders() }),
  getPlan: () => jsonFetch('/api/plan', { headers: apiHeaders() }),
  skipStep: (body) => jsonFetch('/api/plan/skip', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  runScan: () => jsonFetch('/api/scan', { method: 'POST', headers: apiHeaders() }),
  getSummary: () => jsonFetch('/api/summary', { headers: apiHeaders() }),
  sendDigest: () => jsonFetch('/api/digest', { method: 'POST', headers: apiHeaders() }),
  deleteBranch: (o, r, b) => jsonFetch(`/api/branches/${o}/${r}/${encodeURIComponent(b)}`, { method: 'DELETE', headers: apiHeaders() }),
  getHistory: () => jsonFetch('/api/history', { headers: apiHeaders() }),
  loadScan: (id) => jsonFetch(`/api/history/${id}`, { headers: apiHeaders() }),
  getConfig: () => jsonFetch('/api/config/scanners', { headers: apiHeaders() }),
  setConfig: (scanners) => jsonFetch('/api/config/scanners', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ scanners }) }),
  getRules: () => jsonFetch('/api/config/rules', { headers: apiHeaders() }),
  setRules: (rules) => jsonFetch('/api/config/rules', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ rules }) }),
  getRateLimit: () => jsonFetch('/api/rate-limit', { headers: apiHeaders() }),
  getNotifications: () => jsonFetch('/api/config/notifications', { headers: apiHeaders() }),
  exportJson: async () => { const res = await fetch('/api/export/json', { headers: apiHeaders() }); const blob = await res.blob(); downloadBlob(blob, `github-digest-${new Date().toISOString().slice(0,10)}.json`); },
  exportCsv: async () => { const res = await fetch('/api/export/csv', { headers: apiHeaders() }); const blob = await res.blob(); downloadBlob(blob, `github-digest-${new Date().toISOString().slice(0,10)}.csv`); },
  getTrends: (days) => jsonFetch(`/api/trends?days=${days || 30}`, { headers: apiHeaders() }),
  getOrgs: () => jsonFetch('/api/orgs', { headers: apiHeaders() }),
  getPlugins: () => jsonFetch('/api/plugins', { headers: apiHeaders() }),
  getUsers: () => jsonFetch('/api/users', { headers: apiHeaders() }),
  createUser: (d) => jsonFetch('/api/users', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(d) }),
  removeUser: (id) => jsonFetch(`/api/users/${id}`, { method: 'DELETE', headers: apiHeaders() }),
  getAiConfig: () => jsonFetch('/api/config/ai', { headers: apiHeaders() }),
  setAiProvider: (p) => jsonFetch('/api/config/ai', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: p }) }),
  suggestFix: (item, category) => jsonFetch('/api/suggest-fix', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ item, category }) }),
  getEngineeringMetrics: () => jsonFetch('/api/metrics/engineering', { headers: apiHeaders() }),
  getAlerts: () => jsonFetch('/api/config/alerts', { headers: apiHeaders() }),
  setAlerts: (body) => jsonFetch('/api/config/alerts', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  getAudit: (limit) => jsonFetch(`/api/audit?limit=${limit || 50}`, { headers: apiHeaders() }),
  createTicket: (body) => jsonFetch('/api/integrations/ticket', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  setSchedule: (body) => jsonFetch('/api/me/schedule', { method: 'PUT', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  createPr: (body) => jsonFetch('/api/create-pr', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  compareRepos: (repos) => jsonFetch('/api/compare-repos', { method: 'POST', headers: { ...apiHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ repos }) }),
  getAnomalies: () => jsonFetch('/api/anomalies', { headers: apiHeaders() }),
};

// ─── Helpers ─────────────────────────────────────────────────
function timeAgo(d) { if (!d) return ''; const hrs = Math.floor((Date.now() - new Date(d).getTime()) / 3600000); if (hrs < 1) return 'just now'; if (hrs < 24) return hrs + 'h ago'; return Math.floor(hrs / 24) + 'd ago'; }
const SEV_MAP = { critical: 'sev-critical', high: 'sev-high', medium: 'sev-medium', low: 'sev-low', warning: 'sev-warning', unknown: 'sev-medium' };
const LABEL_COLORS = { P0: '#ff2d20', security: '#ff2d20', bug: '#ff6b2b', feature: '#58a6ff', enhancement: '#58a6ff', architecture: '#a371f7' };
const STAT_COLORS = { builds: '#ff2d20', prs: '#58a6ff', security: '#f0c020', tokens: '#ff6b2b', issues: '#a371f7', branches: '#30a14e' };
const SCANNER_ICONS = { builds: '🔴', prs: '🔀', security: '🛡️', tokens: '🔑', issues: '🐛', branches: '🌿' };
const TABS = [
  { key: 'overview', label: 'Overview', icon: '◉' },
  { key: 'plan', label: 'Fix plan', icon: '🧭' },
  { key: 'builds', label: 'Builds', icon: '🔴' },
  { key: 'prs', label: 'PRs', icon: '🔀' },
  { key: 'security', label: 'Security', icon: '🛡️' },
  { key: 'tokens', label: 'Tokens', icon: '🔑' },
  { key: 'issues', label: 'Issues', icon: '🐛' },
  { key: 'branches', label: 'Branches', icon: '🌿' },
  { key: 'history', label: 'History', icon: '📜' },
  { key: 'trends', label: 'Trends', icon: '📈' },
  { key: 'metrics', label: 'Metrics', icon: '📐' },
  { key: 'compare', label: 'Compare', icon: '⚖️' },
];

// ─── Outside-click hook ──────────────────────────────────────
function useOutsideClick(ref, onClose) {
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);
}

// ─── Small Components ────────────────────────────────────────
function SevBadge({ severity }) { return <span className={`sev mono ${SEV_MAP[severity] || 'sev-medium'}`}>{(severity || 'unknown').toUpperCase()}</span>; }
function LabelBadge({ label }) { const c = LABEL_COLORS[label] || '#8b949e'; return <span className="label-badge" style={{ color: c, border: `1px solid ${c}50` }}>{label}</span>; }
function Toast({ message, onClose }) { useEffect(() => { const t = setTimeout(onClose, 4000); return () => clearTimeout(t); }, []); return <div className="toast" role="status" aria-live="polite">{message}</div>; }

// ─── Login Screen ────────────────────────────────────────────
function LoginScreen({ onLogin }) {
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [needUser, setNeedUser] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch('/api/auth').then(r => r.json()).then(d => setNeedUser(!!d.hasUsers)).catch(() => {});
  }, []);
  const handleSubmit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const body = needUser && username.trim() ? { username: username.trim(), password } : { password };
      const res = await api.login(body);
      if (res.status === 'ok') {
        const token = res.token || password;
        setAuthToken(token);
        onLogin();
      } else setError(res.message || 'Invalid credentials');
    } catch { setError('Connection failed'); } finally { setBusy(false); }
  };
  return (
    <div className="login-overlay" role="presentation">
      <div className="login-box" role="form" aria-labelledby="login-title">
        <div className="logo" style={{ margin: '0 auto 20px', width: 56, height: 56, fontSize: 28, borderRadius: 14 }} aria-hidden="true">📊</div>
        <h2 id="login-title">GitHub Digest</h2>
        <div className="login-sub">{needUser ? 'Sign in with your username and password.' : 'Enter your dashboard password to continue.'}</div>
        <form onSubmit={handleSubmit}>
          {needUser && (
            <input type="text" className="login-input" placeholder="Username" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} aria-invalid={!!error} />
          )}
          <input type="password" className="login-input" placeholder="Password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} autoFocus={!needUser} aria-invalid={!!error} aria-describedby={error ? 'login-err' : undefined} />
          {error && <div id="login-err" className="login-error" role="alert">{error}</div>}
          <button type="submit" className="btn btn-primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>{busy ? 'Verifying...' : 'Sign In'}</button>
        </form>
      </div>
    </div>
  );
}

// ─── SVG Mini Chart ─────────────────────────────────────────
function MiniChart({ labels, values, color = 'var(--accent)', height = 120, width = '100%' }) {
  if (!values || values.length === 0) return <div style={{ color: 'var(--text-dim)', fontSize: 12, padding: 20, textAlign: 'center' }}>No data</div>;
  const max = Math.max(...values, 1);
  const vW = 600, vH = 150, pad = 20;
  const pts = values.map((v, i) => {
    const x = pad + (i / Math.max(values.length - 1, 1)) * (vW - pad * 2);
    const y = vH - pad - (v / max) * (vH - pad * 2);
    return `${x},${y}`;
  });
  const line = pts.join(' ');
  const area = `${pad},${vH - pad} ${line} ${vW - pad},${vH - pad}`;
  const step = Math.max(1, Math.floor(labels.length / 6));
  return (
    <svg viewBox={`0 0 ${vW} ${vH}`} style={{ width, height, display: 'block' }}>
      {[0, 0.25, 0.5, 0.75, 1].map(f => {
        const y = vH - pad - f * (vH - pad * 2);
        return <line key={f} x1={pad} y1={y} x2={vW - pad} y2={y} stroke="var(--border)" strokeWidth="0.5" />;
      })}
      <polygon points={area} fill={color} opacity="0.08" />
      <polyline points={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {values.map((v, i) => {
        const x = pad + (i / Math.max(values.length - 1, 1)) * (vW - pad * 2);
        const y = vH - pad - (v / max) * (vH - pad * 2);
        return <circle key={i} cx={x} cy={y} r="3" fill={color} opacity={i === values.length - 1 ? 1 : 0.5}><title>{labels[i]}: {v}</title></circle>;
      })}
      {labels.map((l, i) => i % step === 0 ? <text key={i} x={pad + (i / Math.max(labels.length - 1, 1)) * (vW - pad * 2)} y={vH - 2} textAnchor="middle" fill="var(--text-dim)" fontSize="10" fontFamily="JetBrains Mono, monospace">{l.slice(5)}</text> : null)}
    </svg>
  );
}

// ─── Trends Panel ────────────────────────────────────────────
function MetricsPanel() {
  const [m, setM] = useState(null);
  const [anom, setAnom] = useState(null);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    Promise.all([api.getEngineeringMetrics(), api.getAnomalies()]).then(([r1, r2]) => {
      if (r1.status === 'ok') setM(r1.data);
      if (r2.status === 'ok') setAnom(r2.data);
      setBusy(false);
    }).catch(() => setBusy(false));
  }, []);
  if (busy) return <div className="loading-wrap"><div className="spinner" /><div className="mono" style={{ fontSize: 13, color: 'var(--text-dim)' }}>Loading metrics...</div></div>;
  if (!m) return <div className="empty"><div className="empty-icon">📐</div><h3>No metrics yet</h3><p>Run a scan to compute PR age and workload signals (DORA-lite snapshot).</p></div>;
  return (
    <div>
      <p style={{ fontSize: 13, color: 'var(--text-dim)', marginBottom: 20, lineHeight: 1.5 }}>Snapshot from the latest scan — not a full deployment-frequency history. Use trends for change over time.</p>
      {anom && anom.alerts && anom.alerts.length > 0 && (
        <div style={{ marginBottom: 20, padding: 12, borderRadius: 8, border: '1px solid var(--yellow)', background: 'rgba(240,192,32,0.08)' }} role="region" aria-label="Anomaly signals">
          <div className="actions-title mono" style={{ marginBottom: 8 }}>Anomaly signals</div>
          {anom.alerts.map((a, i) => <div key={i} style={{ fontSize: 13, marginBottom: 6 }}><SevBadge severity={a.severity === 'warning' ? 'high' : 'medium'} /> {a.message}</div>)}
        </div>
      )}
      {anom && anom.spikeEvaluation && anom.spikeEvaluation.multiplier != null && (
        <p className="mono" style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 12 }}>Spike rule: {anom.spikeEvaluation.multiplier}× vs last {anom.spikeEvaluation.lookbackScans || '?'} scans · baseline {anom.spikeEvaluation.baseline != null ? anom.spikeEvaluation.baseline.toFixed(1) : '—'} · current {anom.spikeEvaluation.current ?? '—'}</p>
      )}
      <div className="trend-grid">
        <div className="trend-stat"><div className="val mono">{m.openPRCount}</div><div className="lbl">Open PRs</div></div>
        <div className="trend-stat"><div className="val mono">{m.prAgeDaysP50}d</div><div className="lbl">PR age p50</div></div>
        <div className="trend-stat"><div className="val mono">{m.prAgeDaysP90}d</div><div className="lbl">PR age p90</div></div>
        <div className="trend-stat"><div className="val mono">{m.failedBuildCount}</div><div className="lbl">Failed builds</div></div>
        <div className="trend-stat"><div className="val mono">{m.securityAlertCount}</div><div className="lbl">Security alerts</div></div>
        <div className="trend-stat"><div className="val mono">{m.staleBranchCount}</div><div className="lbl">Stale branches</div></div>
      </div>
    </div>
  );
}

function ComparePanel({ onToast }) {
  const [input, setInput] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = () => {
    const repos = input.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
    if (!repos.length) { onToast('Enter at least one owner/repo'); return; }
    setBusy(true);
    api.compareRepos(repos).then(r => {
      if (r.status === 'ok') setResult(r.data);
      else onToast('❌ ' + (r.message || 'Compare failed'));
      setBusy(false);
    }).catch(() => { setBusy(false); onToast('❌ Compare failed'); });
  };
  const catKeys = result?.repos?.[0]?.breakdown ? Object.keys(result.repos[0].breakdown) : [];
  return (
    <div>
      <p style={{ fontSize: 13, color: 'var(--text-dim)', marginBottom: 16, lineHeight: 1.5 }}>Side-by-side counts from the latest scan. Enter full repo slugs (<code>acme/webapp</code>), comma or newline separated.</p>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="config-input" style={{ flex: 1, minWidth: 220 }} placeholder="org/frontend, org/api" value={input} onChange={e => setInput(e.target.value)} aria-label="Repositories to compare" />
        <button type="button" className="btn btn-primary" disabled={busy} onClick={run}>{busy ? '…' : 'Compare'}</button>
      </div>
      {result && result.repos && result.repos.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }} className="mono">
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid var(--border)' }}>Repo</th>
                <th style={{ textAlign: 'right', padding: 8, borderBottom: '1px solid var(--border)' }}>Total</th>
                {catKeys.map(k => <th key={k} style={{ textAlign: 'right', padding: 8, borderBottom: '1px solid var(--border)' }}>{k}</th>)}
              </tr>
            </thead>
            <tbody>
              {result.repos.map(row => (
                <tr key={row.repo}>
                  <td style={{ padding: 8, borderBottom: '1px solid var(--border)' }}>{row.repo}</td>
                  <td style={{ textAlign: 'right', padding: 8, borderBottom: '1px solid var(--border)' }}>{row.totalItems}</td>
                  {catKeys.map(k => <td key={k} style={{ textAlign: 'right', padding: 8, borderBottom: '1px solid var(--border)' }}>{row.breakdown[k] ?? 0}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function TrendsPanel() {
  const [trends, setTrends] = useState(null);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    setBusy(true);
    api.getTrends(days).then(r => { if (r.status === 'ok') setTrends(r.data); setBusy(false); }).catch(() => setBusy(false));
  }, [days]);
  if (busy) return <div className="loading-wrap"><div className="spinner" /><div className="mono" style={{ fontSize: 13, color: 'var(--text-dim)' }}>Loading trends...</div></div>;
  if (!trends || !trends.labels.length) return <div className="empty"><div className="empty-icon">📈</div><h3>No trend data</h3><p>Run multiple scans over time to see trends.</p></div>;
  const s = trends.summary;
  const trendColor = s.trend === 'improving' ? 'var(--green)' : s.trend === 'worsening' ? 'var(--red)' : 'var(--text-dim)';
  const trendIcon = s.trend === 'improving' ? '↓' : s.trend === 'worsening' ? '↑' : '→';
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 16 }}>
        {[7, 14, 30, 90].map(d => <button key={d} className={`btn btn-sm ${days === d ? 'btn-primary' : ''}`} onClick={() => setDays(d)}>{d}d</button>)}
      </div>
      <div className="trend-grid">
        <div className="trend-stat"><div className="val mono" style={{ color: trendColor }}>{trendIcon} {s.trend}</div><div className="lbl">Overall Trend</div></div>
        <div className="trend-stat"><div className="val mono">{s.avgTotal.toFixed(1)}</div><div className="lbl">Avg Items/Scan</div></div>
        <div className="trend-stat"><div className="val mono">{s.peakTotal}</div><div className="lbl">Peak ({s.peakDate ? s.peakDate.slice(5) : '-'})</div></div>
        <div className="trend-stat"><div className="val mono">{trends.labels.length}</div><div className="lbl">Data Points</div></div>
      </div>
      <div className="chart-wrap"><h3>📊 Total Items Over Time</h3><MiniChart labels={trends.labels} values={trends.series.total} color="var(--accent)" height={160} /></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
        {Object.entries(STAT_COLORS).map(([key, color]) => (
          <div className="chart-wrap" key={key}><h3>{SCANNER_ICONS[key]} {key}</h3><MiniChart labels={trends.labels} values={trends.series[key]} color={color} height={100} /></div>
        ))}
      </div>
    </div>
  );
}

// ─── Fix Suggestion Modal ────────────────────────────────────
function FixModal({ item, category, isAdmin, onClose, onToast }) {
  const [suggestion, setSuggestion] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [ticketBusy, setTicketBusy] = useState(false);
  const [prBusy, setPrBusy] = useState(false);
  const [ticketSystem, setTicketSystem] = useState('linear');
  useEffect(() => {
    api.suggestFix(item, category).then(r => {
      if (r.status === 'ok') setSuggestion(r.data);
      else setError(r.message || 'Failed to get suggestion');
      setLoading(false);
    }).catch(e => { setError(e.message); setLoading(false); });
  }, [item, category]);
  const ticketTitle = String(item?.title || item?.workflow || item?.branch || `GitHub digest: ${category}`).slice(0, 480);
  const ticketDesc = suggestion
    ? `${suggestion.summary}\n\n${(suggestion.steps || []).join('\n')}`
    : (item ? JSON.stringify({ repo: item.repo, category, ...item }, null, 2) : '');
  const handleTicket = async () => {
    setTicketBusy(true);
    try {
      const res = await api.createTicket({ system: ticketSystem, title: ticketTitle, description: ticketDesc.slice(0, 8000) });
      if (res.status === 'ok') onToast('✅ Ticket created');
      else onToast('❌ ' + (res.message || 'Ticket failed'));
    } catch (e) { onToast('❌ ' + e.message); }
    finally { setTicketBusy(false); }
  };
  const handleCreatePr = async () => {
    const parts = String(item?.repo || '').split('/').filter(Boolean);
    if (parts.length < 2 || !suggestion?.suggestedBranch) return;
    const owner = parts[0];
    const repo = parts.slice(1).join('/');
    let branch = String(suggestion.suggestedBranch).replace(/[^a-zA-Z0-9/_-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 200);
    if (!branch) branch = 'fix/digest';
    setPrBusy(true);
    try {
      const payload = {
        owner,
        repo,
        title: ('Fix: ' + ticketTitle).slice(0, 500),
        body: ticketDesc.slice(0, 48000),
        branch,
      };
      if (Array.isArray(suggestion.fileChanges) && suggestion.fileChanges.length) {
        payload.files = suggestion.fileChanges.map((f) => ({
          path: String(f.path || '').trim(),
          content: typeof f.content === 'string' ? f.content : '',
        })).filter((f) => f.path && f.path.length <= 500);
      }
      const res = await api.createPr(payload);
      if (res.status === 'ok') { onToast('✅ PR #' + res.data.prNumber); if (res.data.prUrl) window.open(res.data.prUrl, '_blank'); }
      else onToast('❌ ' + (res.message || 'PR failed'));
    } catch (e) { onToast('❌ ' + e.message); }
    finally { setPrBusy(false); }
  };
  return (
    <div className="fix-modal" onClick={onClose} role="presentation">
      <div className="fix-modal-body" role="dialog" aria-modal="true" aria-labelledby="fix-modal-title" onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 id="fix-modal-title" style={{ fontSize: 16 }}>🔧 AI Fix Suggestion</h3>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {loading ? <div className="loading-wrap" style={{ minHeight: 100 }}><div className="spinner" /><div className="mono" style={{ fontSize: 12, color: 'var(--text-dim)' }}>Analyzing...</div></div>
        : error ? <div style={{ color: 'var(--red)', fontSize: 13 }}>{error}</div>
        : suggestion && (
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>{suggestion.summary}</div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
              <SevBadge severity={suggestion.confidence === 'high' ? 'low' : suggestion.confidence === 'low' ? 'high' : 'medium'} />
              <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>{suggestion.confidence} confidence</span>
              {suggestion.suggestedBranch && <code>{suggestion.suggestedBranch}</code>}
            </div>
            <div className="actions-title mono">Steps</div>
            {suggestion.steps.map((step, i) => (
              <div className="fix-step" key={i}><span className="action-num mono">{i + 1}</span><span style={{ color: 'var(--text-secondary)' }}>{step}</span></div>
            ))}
            {isAdmin && suggestion.canAutoPR && suggestion.suggestedBranch && item?.repo && item.repo.includes('/') && (
              <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
                <div className="actions-title mono">Auto-fix PR</div>
                <p style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 8 }}>Opens a pull request on branch <code>{suggestion.suggestedBranch}</code> that changes {suggestion.fileChanges.map(f => <code key={f.path}>{f.path}</code>)}. Check the diff before merging; lockfiles are not updated.</p>
                <button type="button" className="btn btn-sm btn-primary" disabled={prBusy} onClick={handleCreatePr}>{prBusy ? '…' : 'Create PR'}</button>
              </div>
            )}
            {isAdmin && (
              <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
                <div className="actions-title mono">Create ticket</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 }}>
                  <select className="config-select" value={ticketSystem} onChange={e => setTicketSystem(e.target.value)} aria-label="Ticketing system">
                    <option value="linear">Linear</option>
                    <option value="jira">Jira</option>
                  </select>
                  <button type="button" className="btn btn-sm btn-primary" disabled={ticketBusy} onClick={handleTicket}>{ticketBusy ? '…' : 'Create ticket'}</button>
                </div>
                <p style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 8 }}>Requires API keys in server env (see .env.example).</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Settings Popover ────────────────────────────────────────
function SettingsPopover({ config, scanRules, notifications, aiConfig, plugins, onToggle, onRuleChange, onAiChange, onClose, onLogout, authEnabled, isAdmin, accountSub, initialSchedule, onToast, onScheduleUpdated }) {
  const ref = useRef();
  useOutsideClick(ref, onClose);
  const all = config?.all || [];
  const enabled = new Set(config?.enabled || []);
  const [localRules, setLocalRules] = useState(scanRules || {});
  const ruleTimer = useRef(null);
  const [alertRules, setAlertRules] = useState(null);
  const [alertSaving, setAlertSaving] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditRows, setAuditRows] = useState([]);
  const [auditBusy, setAuditBusy] = useState(false);
  const canEditSchedule = accountSub && accountSub !== 'env' && accountSub !== 'anon';
  const [digestFrequency, setDigestFrequency] = useState(initialSchedule?.digestFrequency || 'daily');
  const [digestHourUtc, setDigestHourUtc] = useState(initialSchedule?.digestHourUtc ?? 7);
  const [scheduleBusy, setScheduleBusy] = useState(false);

  useEffect(() => {
    if (initialSchedule) {
      setDigestFrequency(initialSchedule.digestFrequency || 'daily');
      setDigestHourUtc(initialSchedule.digestHourUtc ?? 7);
    }
  }, [initialSchedule?.digestFrequency, initialSchedule?.digestHourUtc]);

  useEffect(() => {
    if (!isAdmin) return;
    api.getAlerts().then(r => { if (r.status === 'ok') setAlertRules(r.data); });
  }, [isAdmin]);

  const handleRuleChange = (key, val) => {
    const updated = { ...localRules, [key]: val };
    setLocalRules(updated);
    clearTimeout(ruleTimer.current);
    ruleTimer.current = setTimeout(() => onRuleChange(updated), 500);
  };

  const saveAlertRules = async () => {
    if (!alertRules) return;
    setAlertSaving(true);
    try {
      const parseThreshold = (v) => {
        if (v === '' || v == null) return null;
        const n = parseInt(String(v), 10);
        return Number.isFinite(n) && n >= 0 ? n : null;
      };
      const parseMult = (v) => {
        if (v === '' || v == null) return null;
        const n = parseFloat(String(v));
        return Number.isFinite(n) && n > 1 ? Math.min(50, n) : null;
      };
      const lb = parseInt(String(alertRules.spikeLookback ?? 8), 10);
      const body = {
        securityCountGt: parseThreshold(alertRules.securityCountGt),
        failedBuildsGt: parseThreshold(alertRules.failedBuildsGt),
        pageOnCriticalSecurity: !!alertRules.pageOnCriticalSecurity,
        slackMention: String(alertRules.slackMention || ''),
        totalItemsSpikeMultiplier: parseMult(alertRules.totalItemsSpikeMultiplier),
        spikeLookback: Number.isFinite(lb) && lb >= 2 && lb <= 50 ? lb : 8,
      };
      const res = await api.setAlerts(body);
      if (res.status === 'ok') { setAlertRules(res.data); onToast('✅ Alert rules saved'); }
      else onToast('❌ ' + (res.message || 'Save failed'));
    } catch (e) { onToast('❌ ' + e.message); }
    finally { setAlertSaving(false); }
  };

  const loadAudit = async () => {
    setAuditBusy(true);
    try {
      const res = await api.getAudit(80);
      if (res.status === 'ok') { setAuditRows(res.data || []); setAuditOpen(true); }
      else onToast('❌ ' + (res.message || 'Audit unavailable'));
    } catch (e) { onToast('❌ ' + e.message); }
    finally { setAuditBusy(false); }
  };

  const saveSchedule = async () => {
    setScheduleBusy(true);
    try {
      const res = await api.setSchedule({ digestFrequency, digestHourUtc: parseInt(String(digestHourUtc), 10) || 0 });
      if (res.status === 'ok') { onToast('✅ Schedule saved'); onScheduleUpdated && onScheduleUpdated(); }
      else onToast('❌ ' + (res.message || 'Failed'));
    } catch (e) { onToast('❌ ' + e.message); }
    finally { setScheduleBusy(false); }
  };

  return (
    <div className="popover" ref={ref} style={{ minWidth: 300, maxHeight: '85vh', overflowY: 'auto' }}>
      <div className="popover-title">Scanners</div>
      {all.map(name => (
        <div className="toggle-row" key={name}>
          <label><span>{SCANNER_ICONS[name]}</span><span>{name}</span></label>
          <div className={`toggle-switch ${enabled.has(name) ? 'on' : ''}`} role="switch" aria-checked={enabled.has(name)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(name, !enabled.has(name)); } }} onClick={() => onToggle(name, !enabled.has(name))} />
        </div>
      ))}

      <div className="popover-title" style={{ marginTop: 16 }}>Scan Rules</div>
      <div className="config-field"><label>Stale branch days</label><input type="number" className="config-input" value={localRules.staleBranchDays || 30} onChange={e => handleRuleChange('staleBranchDays', parseInt(e.target.value) || 30)} /></div>
      <div className="config-field"><label>Build window (hours)</label><input type="number" className="config-input" value={localRules.buildWindowHours || 24} onChange={e => handleRuleChange('buildWindowHours', parseInt(e.target.value) || 24)} /></div>
      <div className="config-field"><label>Min severity</label><select className="config-select" value={localRules.severityThreshold || 'low'} onChange={e => handleRuleChange('severityThreshold', e.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></div>
      <div className="config-field"><label>Max items/scanner</label><input type="number" className="config-input" value={localRules.maxItemsPerScanner || 100} onChange={e => handleRuleChange('maxItemsPerScanner', parseInt(e.target.value) || 100)} /></div>

      {canEditSchedule && (
        <div style={{ marginTop: 16 }}>
          <div className="popover-title">Digest schedule</div>
          <div className="config-field"><label>Frequency</label><select className="config-select" value={digestFrequency} onChange={e => setDigestFrequency(e.target.value)}><option value="off">Off</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></div>
          <div className="config-field"><label>Hour (UTC)</label><input type="number" min={0} max={23} className="config-input" value={digestHourUtc} onChange={e => setDigestHourUtc(parseInt(e.target.value, 10) || 0)} /></div>
          <button type="button" className="btn btn-sm btn-primary" style={{ width: '100%', marginTop: 8 }} disabled={scheduleBusy} onClick={saveSchedule}>{scheduleBusy ? 'Saving…' : 'Save schedule'}</button>
        </div>
      )}

      {aiConfig && (
        <div style={{ marginTop: 16 }}>
          <div className="popover-title">AI Provider</div>
          <div className="config-field">
            <label>Provider</label>
            <select className="config-select" value={aiConfig.current || 'claude'} onChange={e => onAiChange(e.target.value)}>
              {(aiConfig.providers || []).map(p => <option key={p.id} value={p.id} disabled={!p.configured}>{p.name}{p.configured ? '' : ' (no key)'}</option>)}
            </select>
          </div>
        </div>
      )}

      {plugins && plugins.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div className="popover-title">Plugins ({plugins.length})</div>
          {plugins.map(p => <div key={p.key} className="toggle-row"><label><span>{p.emoji}</span><span>{p.category}</span></label><span style={{ fontSize: 10, color: 'var(--text-dim)' }}>{p.key}</span></div>)}
        </div>
      )}

      {notifications && (
        <div style={{ marginTop: 16 }}>
          <div className="popover-title">Notifications</div>
          <div className="toggle-row"><label>Slack</label><span style={{ fontSize: 11, color: notifications.slack ? 'var(--green)' : 'var(--text-dim)' }}>{notifications.slack ? '✓ Connected' : 'Not configured'}</span></div>
          <div className="toggle-row"><label>Discord</label><span style={{ fontSize: 11, color: notifications.discord ? 'var(--green)' : 'var(--text-dim)' }}>{notifications.discord ? '✓ Connected' : 'Not configured'}</span></div>
          <p style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 8 }}>PagerDuty pages when alert rules fire and <code>PAGERDUTY_ROUTING_KEY</code> is set.</p>
        </div>
      )}

      {isAdmin && alertRules && (
        <div style={{ marginTop: 16 }}>
          <div className="popover-title">Alert rules</div>
          <div className="config-field"><label>Page if security count &gt;</label><input type="number" className="config-input" placeholder="(disabled)" value={alertRules.securityCountGt ?? ''} onChange={e => setAlertRules(a => ({ ...a, securityCountGt: e.target.value === '' ? null : e.target.value }))} /></div>
          <div className="config-field"><label>Page if failed builds &gt;</label><input type="number" className="config-input" placeholder="(disabled)" value={alertRules.failedBuildsGt ?? ''} onChange={e => setAlertRules(a => ({ ...a, failedBuildsGt: e.target.value === '' ? null : e.target.value }))} /></div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginTop: 8 }}><input type="checkbox" checked={!!alertRules.pageOnCriticalSecurity} onChange={e => setAlertRules(a => ({ ...a, pageOnCriticalSecurity: e.target.checked }))} /> Page on critical security</label>
          <div className="config-field" style={{ marginTop: 8 }}><label>Slack mention (optional)</label><input type="text" className="config-input" placeholder="&lt;@U123&gt;" value={alertRules.slackMention || ''} onChange={e => setAlertRules(a => ({ ...a, slackMention: e.target.value }))} /></div>
          <div className="config-field"><label>Total-items spike × baseline</label><input type="number" step="0.1" className="config-input" placeholder="(off)" value={alertRules.totalItemsSpikeMultiplier ?? ''} onChange={e => setAlertRules(a => ({ ...a, totalItemsSpikeMultiplier: e.target.value === '' ? null : e.target.value }))} /></div>
          <div className="config-field"><label>Spike lookback scans</label><input type="number" className="config-input" min={2} max={50} value={alertRules.spikeLookback ?? 8} onChange={e => setAlertRules(a => ({ ...a, spikeLookback: parseInt(e.target.value, 10) || 8 }))} /></div>
          <button type="button" className="btn btn-sm btn-primary" style={{ width: '100%', marginTop: 8 }} disabled={alertSaving} onClick={saveAlertRules}>{alertSaving ? 'Saving…' : 'Save alert rules'}</button>
        </div>
      )}

      {isAdmin && (
        <div style={{ marginTop: 16 }}>
          <div className="popover-title">Audit log</div>
          <button type="button" className="btn btn-sm" style={{ width: '100%' }} disabled={auditBusy} onClick={loadAudit}>{auditBusy ? 'Loading…' : (auditOpen ? 'Refresh audit log' : 'Load audit log')}</button>
          {auditOpen && auditRows.length === 0 && <p style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 8 }}>No entries yet.</p>}
          {auditOpen && auditRows.length > 0 && (
            <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', maxHeight: 160, overflowY: 'auto', fontSize: 11 }}>{auditRows.slice(0, 40).map((row, i) => (
              <li key={i} style={{ borderBottom: '1px solid var(--border)', padding: '6px 0' }}><span className="mono">{row.ts || row.timestamp || ''}</span> — {row.action}{row.actor ? ` · ${row.actor}` : ''}</li>
            ))}</ul>
          )}
        </div>
      )}

      {authEnabled && (
        <button type="button" className="btn" style={{ width: '100%', marginTop: 16, justifyContent: 'center', color: 'var(--red)' }} onClick={onLogout}>Sign Out</button>
      )}
    </div>
  );
}

// ─── Rate Limit Bar ──────────────────────────────────────────
function RateLimitBar({ info }) {
  if (!info || !info.limit) return null;
  const pct = Math.round((info.remaining / info.limit) * 100);
  const color = pct > 50 ? 'var(--green)' : pct > 20 ? 'var(--yellow)' : 'var(--red)';
  return (
    <div title={`${info.remaining}/${info.limit} API calls remaining`} style={{ minWidth: 80 }}>
      <div style={{ fontSize: 10, color: 'var(--text-dim)', display: 'flex', justifyContent: 'space-between' }}>
        <span className="mono">{info.remaining}/{info.limit}</span>
      </div>
      <div className="rate-bar"><div className="rate-bar-fill" style={{ width: pct + '%', background: color }} /></div>
    </div>
  );
}

// ─── Panel: Overview ─────────────────────────────────────────
function OverviewPanel({ data, summary, summaryLoading, diff, skips, onOpenPlan }) {
  const topOfMind = summary?.topOfMind || 'Run a scan to generate AI insights.';
  const actions = summary?.actions || [];
  const unseen = Object.values(data).reduce((n, c) => n + (c?.coverage?.gaps?.length || 0), 0);
  const priorityItems = [];
  (data.tokens?.items || []).filter(i => i.severity === 'critical').forEach(i => priorityItems.push({ ...i, _cat: '🔑', _sev: 'critical' }));
  (data.security?.items || []).filter(i => i.severity === 'critical').forEach(i => priorityItems.push({ ...i, _cat: '🛡️', _sev: 'critical' }));
  (data.security?.items || []).filter(i => i.severity === 'high').forEach(i => priorityItems.push({ ...i, _cat: '🛡️', _sev: 'high' }));
  const failing = (data.builds?.items || []).filter(i => i.conclusion !== 'switched off');
  failing.filter(i => i.isDefaultBranch !== false).slice(0, 3).forEach(i => priorityItems.push({ ...i, _cat: '🔴', _sev: 'high' }));
  (data.issues?.items || []).filter(i => i.isBug).slice(0, 3).forEach(i => priorityItems.push({ ...i, _cat: '🐛', _sev: 'high' }));
  failing.filter(i => i.isDefaultBranch === false).slice(0, 2).forEach(i => priorityItems.push({ ...i, _cat: '🔴', _sev: 'medium' }));
  return (
    <div>
      <div className="ai-card" style={{ animation: 'fadeUp 0.4s ease both' }}>
        <h3>⚡ Top of Mind {diff?.summary && <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-dim)' }}>({diff.summary.totalNew} new, {diff.summary.totalResolved} resolved)</span>}</h3>
        <p>{summaryLoading ? <span style={{ color: 'var(--text-dim)' }}>Generating AI summary...</span> : topOfMind}</p>
        {summary?.aiError && <p style={{ fontSize: 12, marginTop: 8 }}>The AI summary failed ({summary.aiError}), so this was written by fixed rules.</p>}
      </div>
      <PlanCard plan={data.plan} skips={skips} onOpen={onOpenPlan} />
      <div className="actions-title mono">Priority Queue</div>
      {priorityItems.length === 0 && <div style={{ padding: '20px 0', fontSize: 13, color: 'var(--text-dim)' }}>{unseen > 0 ? 'Nothing urgent in what could be checked. Some repos could not be read; open a category for details.' : 'No critical items found.'}</div>}
      {priorityItems.map((item, idx) => (
        <div className="row" key={idx} style={{ animationDelay: `${idx * 0.05}s` }}>
          <span style={{ fontSize: 16, width: 28, textAlign: 'center', flexShrink: 0 }}>{item._cat}</span>
          <div style={{ flex: 1, minWidth: 0 }}><ItemLink url={item.url}>{item.title || `${item.workflow} ${item.conclusion === 'switched off' ? 'schedule was switched off' : `failing on ${item.branch}`}`}</ItemLink><div className="row-sub">{item.repo}</div></div>
          <SevBadge severity={item._sev} />
        </div>
      ))}
      {actions.length > 0 && (<div className="actions-section"><div className="actions-title mono">Recommended Actions</div>{actions.map((action, idx) => (<div className="action-item" key={idx} style={{ animationDelay: `${0.2 + idx * 0.08}s` }}><span className="action-num mono">{idx + 1}</span><span className="action-text">{action}</span></div>))}</div>)}
    </div>
  );
}

// ─── Category Panels ─────────────────────────────────────────
function ItemLink({ url, children }) {
  return /^https:\/\//.test(url || '') ? <a className="item-link" href={url} target="_blank" rel="noopener noreferrer">{children}</a> : <span className="row-title">{children}</span>;
}

function coverageNotes(cat) {
  const gaps = (cat?.coverage?.gaps || []).map(g => ({ text: `${g.check}: ${g.repos.length} ${g.repos.length === 1 ? 'repo' : 'repos'} not checked, ${g.reason}`, repos: g.repos.filter(r => r !== 'ACCOUNT-LEVEL') }));
  const off = (cat?.coverage?.checks || []).filter(c => c.off > 0).map(c => ({ text: `${c.label}: switched off on ${c.off} of ${cat.coverage.reposTotal} repos`, repos: [] }));
  return [...gaps, ...off];
}

/** What a scanner found nothing of, what it could not see, and whether the list is cut short. */
function CategoryStatus({ cat }) {
  const items = cat?.items || [];
  const notes = coverageNotes(cat);
  return (
    <>
      {items.length === 0 && <div className="empty"><h3>{cat?.count === 0 || cat?.summary?.startsWith('Only the counts') ? (cat.summary || 'Nothing found') : 'Nothing to show'}</h3></div>}
      {notes.length > 0 && (
        <details className="coverage" open={items.length === 0}>
          <summary>What this scan could not see ({notes.length})</summary>
          <ul>{notes.map((n, i) => <li key={i}>{n.text}{n.repos.length > 0 && <span className="coverage-repos"> {n.repos.join(', ')}</span>}</li>)}</ul>
        </details>
      )}
      {cat?.count > items.length && items.length > 0 && <p className="cut-note">Showing the {items.length} most important of {cat.count}. Raise "Max items/scanner" in Settings to see more.</p>}
    </>
  );
}

function BuildsPanel({ data, insight, onFixClick }) { const items = data.builds?.items || []; return (<div>{insight && <div className="insight">{insight}</div>}<CategoryStatus cat={data.builds} />{items.map((item, idx) => (<div className="row" key={idx} style={{ animationDelay: `${Math.min(idx, 10) * 0.03}s` }}><div className="dot" style={{ background: 'var(--red)', boxShadow: '0 0 8px rgba(255,45,32,0.4)' }} /><div style={{ flex: 1, minWidth: 0 }}><div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><ItemLink url={item.url}>{item.workflow}</ItemLink><code style={{ color: 'var(--accent)' }}>{item.branch}</code></div><div className="row-sub"><span>{item.repo}</span><span className="sep">·</span><span>{item.message}</span></div></div><button className="fix-btn" onClick={e => { e.stopPropagation(); onFixClick(item, 'builds'); }}>🔧 Fix</button><span className="row-right" style={{ fontSize: 11, color: 'var(--text-dim)' }}>{timeAgo(item.created)}</span></div>))}</div>); }
function PRsPanel({ data, insight }) { const items = data.prs?.items || []; return (<div>{insight && <div className="insight">{insight}</div>}<CategoryStatus cat={data.prs} />{items.map((item, idx) => (<div className="row" key={idx} style={{ animationDelay: `${Math.min(idx, 10) * 0.03}s` }}><div className="num-badge mono" style={{ background: item.draft ? 'var(--border)' : 'var(--green-bg)', color: item.draft ? 'var(--text-dim)' : 'var(--green)' }}>#{item.number}</div><div style={{ flex: 1, minWidth: 0 }}><div className="row-title"><ItemLink url={item.url}>{item.title}</ItemLink>{item.draft && <span style={{ marginLeft: 8, fontSize: 10, color: 'var(--text-dim)', fontStyle: 'italic' }}>draft</span>}</div><div className="row-sub"><span>{item.repo}</span><span className="sep">·</span><span>{item.ageDays}d old</span>{(item.labels || []).map(l => <LabelBadge key={l} label={l} />)}</div></div><div className="row-right" style={{ fontSize: 11, color: item.reviewCount > 0 ? 'var(--green)' : 'var(--text-dim)' }}>{item.reviewCount == null ? '' : item.reviewCount > 0 ? `${item.reviewCount} review${item.reviewCount > 1 ? 's' : ''}` : 'No reviews'}</div></div>))}</div>); }
function SecurityPanel({ data, insight, onFixClick }) { const items = data.security?.items || []; return (<div>{insight && <div className="insight">{insight}</div>}<CategoryStatus cat={data.security} />{items.map((item, idx) => (<div className="row" key={idx} style={{ animationDelay: `${Math.min(idx, 10) * 0.03}s` }}><SevBadge severity={item.severity} /><div style={{ flex: 1, minWidth: 0 }}><div className="row-title"><ItemLink url={item.url}>{item.title}</ItemLink></div><div className="row-sub"><span>{item.repo}</span><span className="sep">·</span><code>{item.package}</code><span className="sep">·</span><span>{item.type}</span></div></div><button className="fix-btn" onClick={e => { e.stopPropagation(); onFixClick(item, 'security'); }}>🔧 Fix</button><span className="row-right" style={{ fontSize: 11, color: 'var(--text-dim)' }}>{timeAgo(item.created)}</span></div>))}</div>); }
function TokensPanel({ data, insight }) { const items = data.tokens?.items || []; return (<div>{insight && <div className="insight">{insight}</div>}<CategoryStatus cat={data.tokens} />{items.map((item, idx) => (<div className="row" key={idx} style={{ animationDelay: `${Math.min(idx, 10) * 0.03}s` }}><SevBadge severity={item.severity} /><div style={{ flex: 1, minWidth: 0 }}><div className="row-title"><ItemLink url={item.url}>{item.title}</ItemLink></div><div className="row-sub"><span>{item.repo}</span><span className="sep">·</span><span>{item.type}</span></div></div></div>))}</div>); }
function IssuesPanel({ data, insight, onFixClick }) { const items = data.issues?.items || []; return (<div>{insight && <div className="insight">{insight}</div>}<CategoryStatus cat={data.issues} />{items.map((item, idx) => (<div className="row" key={idx} style={{ animationDelay: `${Math.min(idx, 10) * 0.03}s` }}><div className="num-badge mono" style={{ background: item.isBug ? 'var(--orange-bg)' : 'var(--accent-bg)', color: item.isBug ? 'var(--orange)' : 'var(--accent)' }}>#{item.number}</div><div style={{ flex: 1, minWidth: 0 }}><div className="row-title"><ItemLink url={item.url}>{item.title}</ItemLink></div><div className="row-sub"><span>{item.repo}</span><span className="sep">·</span><span>{item.ageDays}d old</span><span className="sep">·</span><span>{item.commentCount} 💬</span>{(item.labels || []).map(l => <LabelBadge key={l} label={l} />)}</div></div><button className="fix-btn" onClick={e => { e.stopPropagation(); onFixClick(item, 'issues'); }}>🔧 Fix</button></div>))}</div>); }
function BranchesPanel({ data, insight, onDeleteBranch }) { const items = data.branches?.items || []; return (<div>{insight && <div className="insight">{insight}</div>}<CategoryStatus cat={data.branches} />{items.map((item, idx) => (<div className="row" key={idx} style={{ animationDelay: `${Math.min(idx, 10) * 0.03}s` }}><span style={{ fontSize: 16, flexShrink: 0 }}>🌿</span><div style={{ flex: 1, minWidth: 0 }}><div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}><ItemLink url={item.url}>{item.branch}</ItemLink>{item.protected && <span style={{ fontSize: 10, color: 'var(--yellow)', fontWeight: 600 }}>⚠️ PROTECTED</span>}</div><div className="row-sub"><span>{item.repo}</span><span className="sep">·</span><span>{item.ageDays}d stale</span><span className="sep">·</span><span>by {item.author}</span></div></div><button className="btn-delete mono" disabled={item.protected} onClick={(e) => { e.stopPropagation(); if (confirm(`Delete branch "${item.branch}" from ${item.repo}?`)) onDeleteBranch(item); }}>{item.protected ? '🔒' : 'Delete'}</button></div>))}</div>); }

// ─── Panel: History ──────────────────────────────────────────
function HistoryPanel({ onLoadScan }) {
  const [history, setHistory] = useState([]); const [busy, setBusy] = useState(true);
  useEffect(() => { api.getHistory().then(r => { if (r.status === 'ok') setHistory(r.data); setBusy(false); }).catch(() => setBusy(false)); }, []);
  if (busy) return <div className="loading-wrap"><div className="spinner" /><div className="mono" style={{ fontSize: 13, color: 'var(--text-dim)' }}>Loading history...</div></div>;
  if (history.length === 0) return <div className="empty"><div className="empty-icon">📜</div><h3>No scan history</h3><p>Run your first scan to start building history.</p></div>;
  return (<div>{history.map((entry, idx) => (<div className="row" key={entry.id} style={{ animationDelay: `${idx * 0.03}s` }}><div className="num-badge mono" style={{ background: 'var(--accent-bg)', color: 'var(--accent)', fontSize: 10, width: 32, height: 32 }}>#{history.length - idx}</div><div style={{ flex: 1, minWidth: 0 }}><div className="row-title">{new Date(entry.timestamp).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div><div className="row-sub"><span>{entry.reposScanned} repos</span><span className="sep">·</span><span>{entry.totalItems} items</span><span className="sep">·</span><span>{entry.elapsed}</span></div></div><button type="button" className="btn btn-sm" onClick={() => onLoadScan(entry.id)}>Load</button></div>))}</div>);
}

const PANELS = { overview: OverviewPanel, builds: BuildsPanel, prs: PRsPanel, security: SecurityPanel, tokens: TokensPanel, issues: IssuesPanel, branches: BranchesPanel, history: HistoryPanel, trends: TrendsPanel, metrics: MetricsPanel };

// ─── Main App ────────────────────────────────────────────────
function App() {
  const [authRequired, setAuthRequired] = useState(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [lockedMessage, setLockedMessage] = useState(null);
  const [data, setData] = useState(null);
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [diff, setDiff] = useState(null);
  const [viewingHistorical, setViewingHistorical] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [scannerConfig, setScannerConfig] = useState(null);
  const [scanRules, setScanRules] = useState(null);
  const [rateLimit, setRateLimit] = useState(null);
  const [notifications, setNotifications] = useState(null);
  const [aiConfig, setAiConfig] = useState(null);
  const [plugins, setPlugins] = useState([]);
  const [orgs, setOrgs] = useState([]);
  const [orgFilter, setOrgFilter] = useState(null);
  const [fixTarget, setFixTarget] = useState(null);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [theme, setTheme] = useState(getTheme());
  const [userProfile, setUserProfile] = useState(null);
  const [scanLiveLine, setScanLiveLine] = useState('');
  const exportRef = useRef();
  const { skips, storageProblem, skip } = useSkips(api, data, setToast);

  useOutsideClick(exportRef, () => setExportOpen(false));

  const toggleTheme = () => { const t = theme === 'dark' ? 'light' : 'dark'; setTheme(t); applyTheme(t); };

  useEffect(() => {
    api.checkAuth().then(res => {
      if (res.locked) { setLockedMessage(res.message); setAuthRequired(false); return; }
      if (res.enabled) { setAuthRequired(true); if (authToken) { api.getMe().then(s => { if (s.status === 'ok') setAuthenticated(true); else clearAuthToken(); }).catch(() => clearAuthToken()); } }
      else { setAuthRequired(false); setAuthenticated(true); }
    }).catch(() => { setLockedMessage('The dashboard server is not answering. Check that it is running, then reload this page.'); setAuthRequired(false); });
    const signedOut = () => { clearAuthToken(); setAuthenticated(false); setAuthRequired(true); };
    window.addEventListener('digest:signed-out', signedOut);
    return () => window.removeEventListener('digest:signed-out', signedOut);
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    api.getScan().then(res => {
      if (res.status === 'ok') { setData(res.data); setDiff(res.diff || null); setSummaryLoading(true); api.getSummary().then(s => { if (s.status === 'ok') setSummary(s.data); }).finally(() => setSummaryLoading(false)); }
      setLoading(false);
    }).catch(() => setLoading(false));
    api.getConfig().then(r => { if (r.status === 'ok') setScannerConfig(r.data); });
    api.getRules().then(r => { if (r.status === 'ok') setScanRules(r.data); });
    api.getRateLimit().then(r => { if (r.status === 'ok') setRateLimit(r.data); });
    api.getNotifications().then(r => { if (r.status === 'ok') setNotifications(r.data); });
    api.getAiConfig().then(r => { if (r.status === 'ok') setAiConfig(r.data); });
    api.getPlugins().then(r => { if (r.status === 'ok') setPlugins(r.data.plugins || []); });
    api.getOrgs().then(r => { if (r.status === 'ok') setOrgs(r.data.orgs || []); });
    api.getMe().then(r => { if (r.status === 'ok') setUserProfile(r.data); });
  }, [authenticated]);

  useEffect(() => {
    const handler = (e) => { e.preventDefault(); setInstallPrompt(e); };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleScan = useCallback(async () => {
    setScanning(true); setViewingHistorical(false); setScanLiveLine('Starting…');
    let ws = null;
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wurl = `${proto}//${window.location.host}/ws/scan`;
      ws = new WebSocket(wurl);
      ws.onopen = () => {
        try {
          if (typeof authToken === 'string' && authToken) {
            ws.send(JSON.stringify({ type: 'auth', token: authToken }));
          }
        } catch { /* ignore */ }
      };
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.phase === 'connected') setScanLiveLine('Live updates on');
          else if (m.phase === 'fetch_repos_start') setScanLiveLine('Fetching repos…');
          else if (m.phase === 'fetch_repos_done') setScanLiveLine(`Repos: ${m.repoCount ?? '?'}`);
          else if (m.phase === 'scanner_start') setScanLiveLine(`Scanner: ${m.key}…`);
          else if (m.phase === 'scanner_done') setScanLiveLine(m.skipped ? `${m.key} (off)` : `${m.key}: ${m.count}`);
          else if (m.phase === 'plugin_scanner_start') setScanLiveLine(`Plugin: ${m.key}…`);
          else if (m.phase === 'plugin_scanner_done') setScanLiveLine(`Plugin ${m.key}: ${m.count}${m.error ? ' err' : ''}`);
          else if (m.phase === 'scan_complete') setScanLiveLine(`Done · ${m.totalItems} items · ${m.elapsed || ''}`);
          else if (m.phase === 'scan_error') setScanLiveLine('Error: ' + (m.message || ''));
        } catch { /* ignore */ }
      };
      ws.onerror = () => { /* ignore */ };
      ws.onclose = (ev) => {
        if (ev.code === 4401) setScanLiveLine('WebSocket auth failed — sign in again');
      };
    } catch { setScanLiveLine(''); }

    try {
      const res = await api.runScan();
      if (res.status === 'ok') { setData(res.data); setDiff(res.diff || null); setToast('✅ Scan complete!'); setSummaryLoading(true); setSummary(null); api.getSummary().then(s => { if (s.status === 'ok') setSummary(s.data); }).finally(() => setSummaryLoading(false)); api.getRateLimit().then(r => { if (r.status === 'ok') setRateLimit(r.data); }); api.getOrgs().then(r => { if (r.status === 'ok') setOrgs(r.data.orgs || []); }); }
      else setToast('❌ ' + (res.message || 'Scan failed'));
    } catch (err) { setToast('❌ ' + err.message); } finally {
      try { ws && ws.close(); } catch { /* ignore */ }
      setScanning(false);
      setTimeout(() => setScanLiveLine(''), 2500);
    }
  }, [authToken]);

  const handleDigest = useCallback(async () => {
    setScanning(true); setViewingHistorical(false);
    try {
      const res = await api.sendDigest();
      if (res.status === 'ok') { setData(res.data); setDiff(res.diff || null); setToast('📧 Digest emailed!'); api.getRateLimit().then(r => { if (r.status === 'ok') setRateLimit(r.data); }); }
      else setToast('❌ ' + (res.message || 'Failed'));
    } catch (err) { setToast('❌ ' + err.message); } finally { setScanning(false); }
  }, []);

  const handleDeleteBranch = useCallback(async (item) => {
    const [owner, repo] = item.repo.split('/');
    try {
      const res = await api.deleteBranch(owner, repo, item.branch);
      if (res.status === 'ok') { setData(prev => ({ ...prev, branches: { ...prev.branches, items: prev.branches.items.filter(b => !(b.repo === item.repo && b.branch === item.branch)), count: Math.max(0, prev.branches.count - 1) }, meta: { ...prev.meta, totalItems: prev.meta.totalItems - 1 } })); setToast('🗑️ Deleted "' + item.branch + '"'); }
      else setToast('❌ ' + (res.message || 'Delete failed'));
    } catch (err) { setToast('❌ ' + err.message); }
  }, []);

  const handleToggleScanner = useCallback(async (name, enabled) => {
    const current = scannerConfig?.enabled || []; const updated = enabled ? [...current, name] : current.filter(s => s !== name);
    try { const res = await api.setConfig(updated); if (res.status === 'ok') setScannerConfig(prev => ({ ...prev, enabled: res.data.enabled })); } catch (err) { setToast('❌ ' + err.message); }
  }, [scannerConfig]);

  const handleRuleChange = useCallback(async (rules) => {
    try { const res = await api.setRules(rules); if (res.status === 'ok') setScanRules(res.data); } catch (err) { setToast('❌ ' + err.message); }
  }, []);

  const handleLoadHistorical = useCallback(async (id) => {
    try { const res = await api.loadScan(id); if (res.status === 'ok') { setData(res.data); setDiff(null); setSummary(null); setViewingHistorical(true); setActiveTab('overview'); setToast('📜 Loaded historical scan'); } else setToast('❌ ' + (res.message || 'Failed')); }
    catch (err) { setToast('❌ ' + err.message); }
  }, []);

  const handleBackToLatest = useCallback(() => {
    setViewingHistorical(false); setLoading(true);
    api.getScan().then(res => { if (res.status === 'ok') { setData(res.data); setDiff(res.diff || null); } setLoading(false); }).catch(() => setLoading(false));
  }, []);

  const handleLogout = useCallback(() => { clearAuthToken(); setAuthenticated(false); setAuthRequired(true); setSettingsOpen(false); }, []);

  const handleAiChange = useCallback(async (provider) => {
    try { const res = await api.setAiProvider(provider); if (res.status === 'ok') setAiConfig(res.data); } catch (err) { setToast('❌ ' + err.message); }
  }, []);

  const handleFixClick = useCallback((item, category) => { setFixTarget({ item, category }); }, []);

  const handleInstall = useCallback(async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  }, [installPrompt]);

  if (authRequired === null) return <div className="shell"><div className="loading-wrap"><div className="spinner" /><div className="mono" style={{ fontSize: 13, color: 'var(--text-dim)' }}>Connecting...</div></div></div>;
  if (lockedMessage) return <div className="shell"><div className="empty" role="alert"><h3>Dashboard unavailable</h3><p>{lockedMessage}</p></div></div>;
  if (authRequired && !authenticated) return <LoginScreen onLogin={() => setAuthenticated(true)} />;
  if (loading) return <div className="shell"><div className="loading-wrap"><div className="spinner" /><div className="mono" style={{ fontSize: 13, color: 'var(--text-dim)' }}>Loading dashboard...</div></div></div>;

  if (!data) return (
    <div className="shell">
      <div className="header"><div className="header-left"><div className="logo">📊</div><div><h1>GitHub Digest</h1><div className="sub mono">Dashboard</div></div></div><div className="header-actions"><button className="btn btn-icon" onClick={toggleTheme} title="Toggle theme" aria-label="Toggle theme">{theme === 'dark' ? '☀️' : '🌙'}</button></div></div>
      <div className="empty"><div className="empty-icon">🔍</div><h3>No scan data yet</h3><p>Run your first scan to see a full dashboard of your GitHub repos — builds, PRs, security alerts, and more.</p><button className="btn btn-primary" onClick={handleScan} disabled={scanning}>{scanning ? 'Scanning...' : 'Run first scan'}</button>{scanLiveLine && <p className="mono" role="status" style={{ marginTop: 16 }}>{scanLiveLine}</p>}</div>
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </div>
  );

  const Panel = PANELS[activeTab];
  const categoryInsights = summary?.categoryInsights || {};
  const filteredData = orgFilter ? (() => {
    const out = { ...data };
    let total = 0;
    ['builds','prs','security','tokens','issues','branches'].forEach(k => {
      const items = (data[k]?.items || []).filter(i => i.repo && i.repo.startsWith(orgFilter + '/'));
      out[k] = { ...data[k], items, count: items.length };
      total += items.length;
    });
    out.meta = { ...data.meta, totalItems: total };
    if (data.plan) out.plan = filterPlan(data.plan, r => r.startsWith(orgFilter + '/'));
    return out;
  })() : data;

  return (
    <div className="shell">
      <div className="header">
        <div className="header-left">
          <div className="logo">📊</div>
          <div><h1>GitHub Digest</h1><div className="sub mono">{data.meta.reposScanned} repos · {data.meta.totalItems} items · {data.meta.elapsed}</div></div>
        </div>
        <div className="header-actions">
          {orgs.length > 1 && (
            <select className="org-select" value={orgFilter || ''} onChange={e => setOrgFilter(e.target.value || null)}>
              <option value="">All orgs</option>
              {orgs.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          )}
          <RateLimitBar info={rateLimit} />
          {scanLiveLine ? <div className="mono" role="status" aria-live="polite" style={{ fontSize: 11, color: 'var(--accent)', maxWidth: 260, textAlign: 'right', lineHeight: 1.3 }}>{scanLiveLine}</div> : null}
          <div className="status-row">
            <div className="status-dot" style={{ background: viewingHistorical ? 'var(--yellow)' : 'var(--green)', boxShadow: viewingHistorical ? '0 0 8px rgba(240,192,32,0.4)' : '0 0 8px rgba(48,161,78,0.4)' }} />
            <span className="mono">{viewingHistorical ? 'Historical' : 'Last: ' + new Date(data.meta.lastRun).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <button className="btn btn-icon" onClick={toggleTheme} title="Toggle theme" aria-label="Toggle theme">{theme === 'dark' ? '☀️' : '🌙'}</button>
          <div style={{ position: 'relative' }}>
            <button className="btn btn-icon" onClick={() => { setSettingsOpen(!settingsOpen); setExportOpen(false); }} title="Settings" aria-label="Settings">⚙️</button>
            {settingsOpen && <SettingsPopover config={scannerConfig} scanRules={scanRules} notifications={notifications} aiConfig={aiConfig} plugins={plugins} onToggle={handleToggleScanner} onRuleChange={handleRuleChange} onAiChange={handleAiChange} onClose={() => setSettingsOpen(false)} onLogout={handleLogout} authEnabled={authRequired} isAdmin={userProfile?.role === 'admin'} accountSub={userProfile?.sub} initialSchedule={userProfile?.schedule} onToast={setToast} onScheduleUpdated={() => api.getMe().then(r => { if (r.status === 'ok') setUserProfile(r.data); })} />}
          </div>
          <div style={{ position: 'relative' }} ref={exportRef}>
            <button className="btn" onClick={() => { setExportOpen(!exportOpen); setSettingsOpen(false); }}>📥 Export</button>
            {exportOpen && (<div className="dropdown"><button className="dropdown-item" onClick={() => { api.exportJson(); setExportOpen(false); }}>📄 Download JSON</button><button className="dropdown-item" onClick={() => { api.exportCsv(); setExportOpen(false); }}>📊 Download CSV</button></div>)}
          </div>
          <button className="btn" onClick={handleScan} disabled={scanning || viewingHistorical}>{scanning ? '⏳' : '🔄'} {scanning ? 'Scanning...' : 'Rescan'}</button>
          <button className="btn btn-primary" onClick={handleDigest} disabled={scanning || viewingHistorical}>📧 Email Digest</button>
        </div>
      </div>

      {installPrompt && (<div className="install-banner"><span>📱 Install GitHub Digest as an app</span><button className="btn btn-sm btn-primary" onClick={handleInstall}>Install</button></div>)}
      {userProfile?.teamView && (userProfile?.visibleOrgs || []).length > 0 && (
        <div className="history-banner" style={{ background: 'rgba(88,166,255,0.1)', borderColor: 'var(--accent)' }} role="note">
          <span>👥 Team view — orgs: <strong className="mono">{(userProfile.visibleOrgs || []).join(', ')}</strong>. Admins set <code className="mono">preferences.visibleOrgs</code> per user.</span>
        </div>
      )}
      {viewingHistorical && (<div className="history-banner"><span>📜 Viewing historical scan from {new Date(data.meta.lastRun).toLocaleString()}</span><button className="btn btn-sm" onClick={handleBackToLatest}>Back to Latest</button></div>)}

      <div className="stat-grid">
        {['builds', 'prs', 'security', 'tokens', 'issues', 'branches'].map((key, idx) => {
          const cat = filteredData[key]; const color = STAT_COLORS[key]; const d = diff && diff[key];
          return (
            <button type="button" key={key} className={`stat-card${activeTab === key ? ' active' : ''}`} style={{ '--active-color': color, animationDelay: `${idx * 0.05}s`, animation: 'fadeUp 0.4s ease both' }} onClick={() => setActiveTab(key)}>
              <div className="stat-emoji">{cat.emoji}</div>
              <div className="stat-count mono" style={{ color: cat.count > 0 ? color : 'var(--text-dim)' }}>{cat.count}</div>
              {d && (d.new > 0 || d.resolved > 0) && (<div style={{ fontSize: 10, marginTop: 2, display: 'flex', gap: 6 }}>{d.new > 0 && <span style={{ color: 'var(--red)' }}>+{d.new} new</span>}{d.resolved > 0 && <span style={{ color: 'var(--green)' }}>-{d.resolved} fixed</span>}</div>)}
              <div className="stat-label">{cat.category}</div>
              {cat.coverage?.gaps?.length > 0 && <div className="stat-gap">{cat.coverage.reposTotal - cat.coverage.reposChecked} of {cat.coverage.reposTotal} not fully checked</div>}
            </button>
          );
        })}
      </div>

      <div className="tabs" role="tablist" aria-label="Dashboard views">
        {TABS.map(tab => {
          const count = tab.key === 'plan' ? (filteredData.plan ? openSteps(filteredData.plan, skips).length : undefined) : tab.key !== 'overview' && tab.key !== 'history' && tab.key !== 'trends' && tab.key !== 'metrics' && tab.key !== 'compare' ? filteredData[tab.key]?.count : undefined;
          const d = diff && diff[tab.key];
          return (<button key={tab.key} type="button" id={`tab-${tab.key}`} role="tab" aria-selected={activeTab === tab.key} aria-controls="dashboard-tabpanel" className={`tab${activeTab === tab.key ? ' active' : ''}`} onClick={() => setActiveTab(tab.key)}><span aria-hidden="true">{tab.icon}</span>{tab.label}{count !== undefined && <span className="badge mono">{count}</span>}{d && d.new > 0 && <span className="diff-badge diff-new">+{d.new}</span>}</button>);
        })}
      </div>

      <div className="panel" key={activeTab} id="dashboard-tabpanel" role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
        {activeTab === 'overview' ? <Panel data={filteredData} summary={summary} summaryLoading={summaryLoading} diff={diff} skips={skips} onOpenPlan={() => setActiveTab('plan')} />
         : activeTab === 'plan' ? <FixPlanPanel plan={filteredData.plan} skips={skips} storageProblem={storageProblem} skip={skip} canSkip={userProfile?.role === 'admin' && !viewingHistorical} onToast={setToast} SevBadge={SevBadge} />
         : activeTab === 'history' ? <Panel onLoadScan={handleLoadHistorical} />
         : activeTab === 'trends' || activeTab === 'metrics' ? <Panel />
         : activeTab === 'compare' ? <ComparePanel onToast={setToast} />
         : <Panel data={filteredData} insight={categoryInsights[activeTab]} onDeleteBranch={handleDeleteBranch} onFixClick={handleFixClick} />}
      </div>

      {fixTarget && <FixModal item={fixTarget.item} category={fixTarget.category} isAdmin={userProfile?.role === 'admin'} onClose={() => setFixTarget(null)} onToast={setToast} />}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </div>
  );
}

createRoot(document.getElementById('app')).render(<App />);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
