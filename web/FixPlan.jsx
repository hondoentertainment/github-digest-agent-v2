import { useEffect, useState } from 'react';
import { isSkipped, openSteps, planHeadline, stepTask } from '../src/services/fixPlan.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const REPOS_SHOWN = 6;

function RepoLink({ url, children }) {
  return /^https:\/\//.test(url || '') ? <a className="item-link" href={url} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
}

function Step({ step, number, SevBadge, skipped, canSkip, onSkip, onCopy }) {
  const [all, setAll] = useState(false);
  const shown = all ? step.repos : step.repos.slice(0, REPOS_SHOWN);
  return (
    <li className="step">
      <div className="step-head">
        {number && <span className="action-num mono">{number}</span>}
        <h3>{step.title}</h3>
        <SevBadge severity={step.severity} />
      </div>
      <p className="step-advice">Clears {plural(step.clears, 'finding')}. {step.advice}</p>
      <ul className="step-repos">
        {shown.map(r => (
          <li key={r.repo}>
            <RepoLink url={r.url}>{r.repo === 'ACCOUNT-LEVEL' ? 'Your account' : r.repo}</RepoLink>
            <span className="step-note">
              {[r.to && `to ${r.to}`, r.count > 1 && `${r.count} findings`].filter(Boolean).join(' · ')}
              {r.pr && <> <RepoLink url={r.pr.url}>Pull request #{r.pr.number} is open</RepoLink></>}
            </span>
          </li>
        ))}
      </ul>
      <div className="step-actions">
        {step.repos.length > REPOS_SHOWN && <button type="button" className="btn btn-sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer repos' : `Show all ${step.repos.length} repos`}</button>}
        <button type="button" className="btn btn-sm" onClick={() => onCopy(step)}>Copy as task</button>
        {canSkip && <button type="button" className="btn btn-sm" onClick={() => onSkip(step, !skipped)}>{skipped ? 'Put back' : 'Skip'}</button>}
      </div>
    </li>
  );
}

/** Loads and changes which steps are skipped. Shared by the overview and the plan tab. */
export function useSkips(api, scan, onToast) {
  const [state, setState] = useState({ skips: {}, storageProblem: null });
  useEffect(() => {
    if (!scan?.plan) return;
    api.getPlan().then(r => { if (r.status === 'ok') setState(r.data); }).catch(() => {});
  }, [scan?.meta?.lastRun]);
  const skip = async (entry, skipped) => {
    const res = await api.skipStep({ id: entry.id, skipped }).catch(err => ({ status: 'error', message: err.message }));
    if (res.status === 'ok') setState(s => ({ ...s, skips: res.data.skips }));
    else onToast('❌ ' + (res.message || 'Not saved'));
  };
  return { skips: state.skips || {}, storageProblem: state.storageProblem, skip };
}

export function PlanCard({ plan, skips, onOpen }) {
  const steps = openSteps(plan, skips);
  if (!steps.length) return null;
  return (
    <section className="plan-card" aria-label="Fix plan">
      <p><strong>{planHeadline(steps, plan)}</strong> Start with: {steps[0].title}.</p>
      <button type="button" className="btn btn-sm btn-primary" onClick={onOpen}>Open fix plan</button>
    </section>
  );
}

export function FixPlanPanel({ plan, skips, storageProblem, skip, canSkip, onToast, SevBadge }) {
  if (!plan) return <div className="empty"><h3>No fix plan in this scan</h3><p>Run a new scan to build one.</p></div>;
  const open = openSteps(plan, skips);
  const skippedSteps = plan.steps.filter(s => isSkipped(s, skips));
  const unused = plan.unused.filter(u => !isSkipped(u, skips));
  const kept = plan.unused.length - unused.length;
  const { progress } = plan;

  const copy = async (step) => {
    try {
      await navigator.clipboard.writeText(stepTask(step));
      onToast('Task copied. Paste it into an issue or a coding assistant.');
    } catch {
      onToast('❌ The browser did not allow copying.');
    }
  };
  const stepProps = { SevBadge, canSkip, onSkip: skip, onCopy: copy };

  return (
    <div>
      {storageProblem && <p className="plan-warning" role="alert">History is not being saved: {storageProblem}.</p>}
      <p className="plan-lead">{open.length ? `${planHeadline(open, plan)} Most urgent first.` : 'No steps left. Nothing here can be fixed in groups.'}</p>
      {plan.other > 0 && <p className="cut-note">{plural(plan.other, 'other finding')}, such as issues and your own pull requests, {plan.other === 1 ? 'needs its' : 'need their'} own decision, so {plan.other === 1 ? 'it is' : 'they are'} not in the plan.</p>}
      {progress?.cleared > 0 && <p className="plan-progress">{plural(progress.cleared, 'finding')} cleared since {new Date(progress.since).toLocaleDateString([], { month: 'long', day: 'numeric' })}.{progress.finished.length > 0 && ` Finished: ${progress.finished.slice(0, 3).join('; ')}.`}</p>}

      <ol className="steps">{open.map((s, i) => <Step key={s.id} step={s} number={i + 1} {...stepProps} />)}</ol>

      {plan.unused.length > 0 && (
        <section>
          <h2 className="plan-heading">No push in over a year</h2>
          <p className="cut-note">Archive the ones you are done with. An archived repo leaves the scan, and you can unarchive it later.{kept > 0 && ` You kept ${kept}.`}</p>
          <ul className="step-repos unused">
            {unused.map(u => (
              <li key={u.id}>
                <RepoLink url={u.url}>{u.repo}</RepoLink>
                <span className="step-note">last push {new Date(u.lastPush).toLocaleDateString([], { month: 'short', year: 'numeric' })} · {plural(u.count, 'finding')}</span>
                {canSkip && <button type="button" className="btn btn-sm" aria-label={`Keep ${u.repo}`} onClick={() => skip(u, true)}>Keep</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {skippedSteps.length > 0 && (
        <details className="coverage">
          <summary>Skipped steps ({skippedSteps.length})</summary>
          <p>A skipped step comes back if it becomes more severe.</p>
          <ol className="steps">{skippedSteps.map(s => <Step key={s.id} step={s} skipped {...stepProps} />)}</ol>
        </details>
      )}
    </div>
  );
}
