import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { START, END, ORIGINAL_TARGET } from '../shared/year.js';
import { MAX_PROOF_MB, acceptedTypes } from '../shared/proof.js';
import goldChain from './gold-chain.svg';
import './styles.css';

const pages = { home: 'Home', tracker: 'Tracker', prize: 'Prize' };
const currentPage = () => Object.keys(pages).find((page) => `#${page}` === window.location.hash) ?? 'home';
const formatDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

async function request(path, body, file, base = '/api/goals') {
  const response = await fetch(`${base}${path}`, file ? {
    method: 'PUT',
    headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(file.name) },
    body: file,
  } : body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('The goal API is unavailable. Check that the Node server is running.');
  }
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

const MAX_PHOTO_SIDE = 2400;
const RESIZABLE = ['image/jpeg', 'image/png', 'image/webp'];

// Phone photos are often larger than the upload limit, so shrink them in the browser first.
async function fitUpload(file) {
  const limit = MAX_PROOF_MB * 1024 * 1024;
  if (file.size <= limit || !RESIZABLE.includes(file.type)) return file;
  const bitmap = await createImageBitmap(file);
  for (const side of [MAX_PHOTO_SIDE, 1800, 1400]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (blob && blob.size <= limit) {
      bitmap.close();
      return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    }
  }
  bitmap.close();
  return file;
}

function SignIn({ onSignedIn }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <section className="sign-in">
      <span className="brand-mark" aria-hidden="true">◈</span>
      <h1>Targets 2027</h1>
      <p className="muted">Enter your password to open your goals.</p>
      <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError('');
        try {
          await request('', { password }, undefined, '/api/session');
          onSignedIn();
        } catch (failure) {
          setError(failure.message);
          setBusy(false);
        }
      }}>
        <input type="password" aria-label="Password" autoComplete="current-password" required autoFocus
          placeholder="Password" value={password} onChange={(event) => setPassword(event.target.value)} />
        <button disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
      </form>
      {error && <p className="notice error" role="alert">{error}</p>}
    </section>
  );
}

function Counter({ label, count, total, tone }) {
  return (
    <article className={`counter ${tone}`}>
      <div className="ring" style={{ '--fill': `${total ? 100 * count / total : 0}%` }}>
        <span><strong>{count}</strong><small> / {total}</small></span>
      </div>
      <h2>{label}</h2>
    </article>
  );
}

function Progress({ goal }) {
  return (
    <div className="progress">
      <progress aria-label={`${goal.title} progress`} max="100" value={goal.progress} />
      <span>{goal.progress}%</span>
    </div>
  );
}

function GoalStatusEmoji({ status }) {
  const emoji = status === 'achieved' ? '😄' : status === 'missed' ? '😔' : null;
  return emoji && <span className="status-emoji" aria-hidden="true">{emoji}</span>;
}

function goalStats(goal) {
  const done = goal.steps.filter((step) => step.done).length;
  const total = goal.steps.length;
  return { done, total, label: `${done} of ${total} ${total === 1 ? 'step' : 'steps'}` };
}

function StatusChip({ goal }) {
  const { done } = goalStats(goal);
  const label = goal.status === 'achieved' ? 'Achieved' : goal.status === 'missed' ? 'Missed'
    : done || goal.proof?.provided ? 'In progress' : 'Not started';
  return <span className="chip">{label}<GoalStatusEmoji status={goal.status} /></span>;
}

function GoalCard({ goal, number, onOpen }) {
  const { label } = goalStats(goal);
  return (
    <article className={`goal-card ${goal.status}`}>
      <div className="card-top">
        <span className="goal-number">{String(number).padStart(2, '0')}</span>
        <StatusChip goal={goal} />
      </div>
      <h3 className="goal-title">
        <button className="card-link" aria-haspopup="dialog" onClick={onOpen}>{goal.title}</button>
      </h3>
      <p className="card-meta">
        {goal.status === 'achieved' ? `Completed ${formatDate(goal.completedOn)}`
          : goal.status === 'missed' ? goal.missedReason || 'Not completed by 31 Dec 2027'
          : goal.progress === 100 ? 'All steps saved · completion not recorded'
          : `${label}${goal.proof ? ` · ${goal.proof.provided ? 'proof added' : 'proof needed'}` : ''}`}
      </p>
      <Progress goal={goal} />
    </article>
  );
}

function GoalGrid({ goals, numbers, onOpen }) {
  return (
    <div className="goal-grid">
      {goals.map((goal) => (
        <GoalCard key={goal.id} goal={goal} number={numbers.get(goal.id)} onOpen={() => onOpen(goal.id)} />
      ))}
    </div>
  );
}

const numberGoals = (goals) => new Map(goals.map((goal, index) => [goal.id, index + 1]));

function Home({ goals, today, openTracker }) {
  const achieved = goals.filter((goal) => goal.status === 'achieved');
  const missed = goals.filter((goal) => goal.status === 'missed');
  const active = goals.filter((goal) => goal.status === 'active');
  const numbers = numberGoals(goals);
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">THE 24 PROJECT · 2027</p>
          <h1><span className="hero-title">24 goals.</span><br /><em>One year.</em></h1>
          <p>One step at a time, all the way to December 31.</p>
          <button onClick={() => openTracker()}>Open tracker <span aria-hidden="true">→</span></button>
        </div>
        <div className="counters">
          <Counter label="Achieved" count={achieved.length} total={goals.length} tone="green" />
          <Counter label="Missed" count={missed.length} total={goals.length} tone="red" />
        </div>
      </section>
      <section className="section">
        <p className="eyebrow">THE WINS</p>
        <h2>Achieved goals <small>{achieved.length}</small></h2>
        {achieved.length ? <GoalGrid goals={achieved} numbers={numbers} onOpen={openTracker} />
          : <p className="empty">Your first win will show up here.</p>}
      </section>
      <section className="section">
        <p className="eyebrow">{today < START ? 'PLAN AHEAD' : 'KEEP GOING'}</p>
        <h2>Goals to achieve <small>{active.length}</small></h2>
        {active.length ? <GoalGrid goals={active} numbers={numbers} onOpen={openTracker} />
          : <p className="empty">No open goals remaining.</p>}
      </section>
      <section className="section">
        <p className="eyebrow">THE LESSONS</p>
        <h2>Missed goals <small>{missed.length}</small></h2>
        {missed.length ? <GoalGrid goals={missed} numbers={numbers} onOpen={openTracker} />
          : <p className="empty">No missed goals.</p>}
      </section>
    </>
  );
}

function ProofSection({ goal, path, canEdit, busy, mutate, upload }) {
  const { proof } = goal;
  const [text, setText] = useState(proof.text ?? '');
  const src = `/api/goals/${goal.id}/proof?v=${proof.version}`;
  return (
    <section className={`proof ${proof.provided ? 'ready' : ''}`}>
      <h3>{proof.provided ? '✅' : '📎'} {proof.label}</h3>
      {!proof.provided && <p className="muted">Required to complete this goal.</p>}
      {proof.provided && proof.kind === 'text' && <p className="proof-text">{proof.text}</p>}
      {proof.provided && proof.kind === 'file' && (
        proof.type.startsWith('image/') ? <a href={src} target="_blank" rel="noreferrer"><img className="proof-media" src={src} alt={proof.label} /></a>
          : proof.type.startsWith('video/') ? <video className="proof-media" src={src} controls />
          : <a href={src} target="_blank" rel="noreferrer">Open {proof.fileName}</a>
      )}
      {canEdit && proof.kind === 'file' && (
        <label className="upload">
          <input type="file" disabled={busy} accept={acceptedTypes(proof.accept).join(',')} onChange={(event) => {
            const [file] = event.target.files;
            event.target.value = '';
            if (file) upload(`${path}/proof`, file);
          }} />
          <span>{proof.provided ? 'Replace file' : 'Upload file'}</span>
          <small>{proof.accept.map((type) => ({ image: 'Photo', video: 'Video', pdf: 'PDF' })[type]).join(' or ')} · up to {MAX_PROOF_MB} MB</small>
        </label>
      )}
      {canEdit && proof.kind === 'text' && (
        <form className="inline-form" onSubmit={(event) => {
          event.preventDefault();
          mutate(`${path}/proof`, { text }, `${proof.label} saved.`);
        }}>
          <input aria-label={proof.label} required maxLength={200} placeholder={proof.label} value={text}
            onChange={(event) => setText(event.target.value)} />
          <button className="secondary" disabled={busy}>Save</button>
        </form>
      )}
    </section>
  );
}

function GoalDialog({ goal, number, today, onClose, mutate, upload, busy, message }) {
  const dialog = useRef(null);
  const savedIds = goal.steps.filter(({ done }) => done).map(({ id }) => id);
  const [draft, setDraft] = useState(null);
  const checked = draft ?? savedIds;
  const [step, setStep] = useState('');
  const [reason, setReason] = useState('');
  const [completedOn, setCompletedOn] = useState('');
  const [showReason, setShowReason] = useState(false);
  const closed = Boolean(goal.completedOn || goal.missedReason);
  const yearClosed = today > END;
  const yearStarted = today >= START;
  const canEditProof = yearStarted && !closed;
  const proofReady = !goal.proof || goal.proof.provided;
  const allChecked = goal.steps.length > 0 && checked.length === goal.steps.length;
  const finishing = yearStarted && allChecked && proofReady;
  const changed = savedIds.length !== checked.length || checked.some((id) => !savedIds.includes(id));
  const nextId = goal.status === 'active' ? goal.steps.find(({ id }) => !checked.includes(id))?.id : undefined;
  const { label } = goalStats(goal);
  const path = `/${goal.id}`;

  useEffect(() => {
    dialog.current.showModal();
  }, []);

  return (
    <dialog ref={dialog} className={`goal-dialog ${goal.status}`} aria-labelledby="dialog-title" onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}>
      <div className="dialog-body">
        <header className="dialog-header">
          <div>
            <div className="card-top"><span className="goal-number">{String(number).padStart(2, '0')}</span><StatusChip goal={goal} /></div>
            <h2 id="dialog-title">{goal.title}</h2>
          </div>
          <button className="close" aria-label="Close" onClick={() => dialog.current.close()}>✕</button>
        </header>
        {message && <div className={`notice ${message.error ? 'error' : 'success'}`} role={message.error ? 'alert' : 'status'}>{message.text}</div>}
        <Progress goal={goal} />
        <p className="muted">{label}{goal.proof ? ` · ${goal.proof.provided ? 'proof added' : 'proof needed'}` : ''} · deadline 31 Dec 2027</p>
        {goal.completedOn && <p className="green">Completed {formatDate(goal.completedOn)}</p>}
        {goal.missedReason && <p className="red reason">Reason: {goal.missedReason}</p>}
        {!yearStarted && <p className="notice">{goal.progress === 100
          ? 'All steps are saved. From 1 January 2027, select Record completion to mark this goal achieved. You won’t need to tick the steps again.'
          : 'You can submit step progress now. Adding proof and recording achievements opens on 1 January 2027.'}</p>}

        <form onSubmit={(event) => {
          event.preventDefault();
          mutate(`${path}/progress`, { doneIds: checked, ...(finishing && completedOn ? { completedOn } : {}) },
            finishing ? 'Goal achieved! 🎉' : 'Progress saved.', () => { setDraft(null); setCompletedOn(''); });
        }}>
          {!goal.steps.length && <p className="empty">No steps yet. Break the goal into small actions you can check off.</p>}
          {!closed && goal.steps.length > 0 && (
            <div className="goal-actions progress-actions">
              <button type="submit" disabled={busy || (!changed && !finishing) || (yearClosed && !finishing)}>
                {yearClosed || (finishing && !changed) ? 'Record completion' : 'Submit progress'}
              </button>
              <small className="muted" role="status">{changed ? 'Unsaved changes'
                : allChecked ? 'All steps saved.' : 'Tick one or more steps, then submit them together.'}</small>
              {yearStarted && allChecked && !proofReady && <p className="muted">Add the {goal.proof.label.toLowerCase()} below to complete this goal.</p>}
              {finishing && (
                <label className="field">{yearClosed ? 'Actual completion date' : 'Actual completion date (optional)'}
                  <input type="date" value={completedOn} min={START} max={yearClosed ? END : today}
                    required={yearClosed} onChange={(event) => setCompletedOn(event.target.value)} />
                </label>
              )}
              {yearClosed && <p className="muted">To record a 2027 finish, check every step, add any proof, and enter the actual completion date.</p>}
            </div>
          )}
          <div className="steps">
            {goal.steps.map(({ id, title }) => (
              <label className={`step ${checked.includes(id) ? 'checked' : ''}`} key={id}>
                <input type="checkbox" aria-label={title} checked={checked.includes(id)} disabled={closed || busy}
                  onChange={(event) => setDraft(event.target.checked ? [...checked, id] : checked.filter((item) => item !== id))} />
                <span>{title}</span>
                {id === nextId && <small>Next</small>}
                {!closed && !yearClosed && (
                  <button type="button" className="step-delete" aria-label={`Delete step: ${title}`} title="Delete step"
                    disabled={busy} onClick={() => {
                      if (!window.confirm(`Delete the step "${title}"?`)) return;
                      mutate(`${path}/steps/${id}/delete`, {}, 'Step deleted.',
                        () => setDraft((current) => current?.filter((item) => item !== id) ?? null));
                    }}>✕</button>
                )}
              </label>
            ))}
          </div>
        </form>

        {goal.proof && <ProofSection key={goal.proof.version} goal={goal} path={path} canEdit={canEditProof} {...{ busy, mutate, upload }} />}

        {!closed && !yearClosed && (
          <form className="inline-form add-step" onSubmit={(event) => {
            event.preventDefault();
            mutate(`${path}/steps`, { title: step }, 'Step added.', () => setStep(''));
          }}>
            <input aria-label="New step name" required maxLength={160} placeholder="Add a step" value={step}
              onChange={(event) => setStep(event.target.value)} />
            <button className="secondary" disabled={busy}>Add step</button>
          </form>
        )}
        {closed ? (
          <div className="goal-actions">
            <button className="secondary" disabled={busy} onClick={() => mutate(`${path}/reopen`, {}, 'Goal reopened.')}>Reopen goal</button>
            {goal.completedOn && <small className="muted">Reopening unchecks the last step and clears the completion date.</small>}
          </div>
        ) : today >= START && (
          <div className="goal-actions">
            {!showReason ? (
              <button className="text-button red" onClick={() => setShowReason(true)}>
                {yearClosed ? 'Add a missed reason' : 'Mark missed'}
              </button>
            ) : (
              <form className="reason-form" onSubmit={(event) => {
                event.preventDefault();
                mutate(`${path}/missed`, { reason }, 'Missed reason saved.', () => {
                  setShowReason(false);
                  setReason('');
                  setDraft(null);
                  setCompletedOn('');
                });
              }}>
                <label className="field">Why was this goal missed?
                  <textarea required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
                </label>
                <div className="inline-form">
                  <button className="danger" disabled={busy}>Confirm missed</button>
                  <button type="button" className="secondary" onClick={() => setShowReason(false)}>Cancel</button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}

function Tracker({ goals, today, expanded, setExpanded, mutate, upload, busy, message }) {
  const [title, setTitle] = useState('');
  const numbers = numberGoals(goals);
  const open = goals.find((goal) => goal.id === expanded);
  return (
    <>
      <div className="tracker-head">
        <div>
          <p className="eyebrow">THE ACTION PLAN</p>
          <h1>Goal tracker</h1>
          <p className="muted">Every goal has the same deadline: 31 December 2027. Open a card to tick steps and add proof.</p>
        </div>
        {today <= END && (
          <form className="inline-form new-goal" onSubmit={(event) => {
            event.preventDefault();
            mutate('', { title }, 'Goal added.', (data) => {
              setTitle('');
              const added = data.goals.at(-1);
              if (added) setExpanded(added.id);
            });
          }}>
            <input required aria-label="New goal name" placeholder="Add another goal" maxLength={120} value={title}
              onChange={(event) => setTitle(event.target.value)} />
            <button disabled={busy}>Add goal</button>
          </form>
        )}
      </div>
      <details className="setup">
        <summary>Setup guide</summary>
        <ol>
          <li>Open any goal card to see its steps. Add more steps or goals whenever you need them.</li>
          <li>Tick any steps you have finished and select Submit progress once to save them together.</li>
          <li>Some goals need proof, such as a photo, offer letter, or book name. A goal is achieved once every step is ticked and its proof is added.</li>
          <li>If a goal is no longer achievable, mark it missed and record why.</li>
        </ol>
      </details>
      {today < START && <p className="notice">You can set up goals and submit step progress now. Achievements open on January 1, 2027.</p>}
      <GoalGrid goals={goals} numbers={numbers} onOpen={setExpanded} />
      {open && <GoalDialog key={open.id} goal={open} number={numbers.get(open.id)} today={today}
        onClose={() => setExpanded(null)} {...{ mutate, upload, busy, message }} />}
    </>
  );
}

const earnedLinks = (goals) => goals.filter((goal) => goal.status === 'achieved').length;

function Prize({ goals }) {
  const earned = earnedLinks(goals);
  const unlocked = earned >= ORIGINAL_TARGET;
  return (
    <section className={`prize${unlocked ? ' prize-celebration' : ''}`}>
      {unlocked && (
        <div className="confetti" aria-hidden="true">
          {Array.from({ length: 28 }, (_, index) => <i key={index} style={{
            '--i': index, left: `${(index * 37) % 100}%`,
            animationDelay: `-${((index * 53) % 30) / 10}s`, animationDuration: `${3 + ((index * 7) % 10) / 4}s`,
          }} />)}
        </div>
      )}
      {unlocked && <p className="celebrate-emojis" aria-hidden="true">🎉 🥳 🏆 🥳 🎉</p>}
      <p className="eyebrow">THE REWARD</p>
      <h1>{unlocked ? 'Bracelet unlocked!' : 'The gold chain'}</h1>
      <p className="muted">{unlocked ? `You earned ${ORIGINAL_TARGET} gold links. That's worth celebrating!`
        : `Every achieved goal lights up a link. Earn ${ORIGINAL_TARGET} to unlock the bracelet.`}</p>
      <img className="prize-image" src={goldChain} width="640" height="340" alt="A gold chain resting on a spotlighted display stand" />
      <p className="prize-score"><strong>{earned}</strong> / {goals.length} links earned</p>
      <div className="chain" aria-hidden="true">
        {Array.from({ length: goals.length }, (_, index) => <span className={index < earned ? 'earned' : ''} key={index} />)}
      </div>
    </section>
  );
}

function App() {
  const [page, setPage] = useState(currentPage);
  const [snapshot, setSnapshot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [signedOut, setSignedOut] = useState(false);

  async function load() {
    setMessage(null);
    try {
      setSnapshot(await request(''));
      setSignedOut(false);
    } catch (error) {
      if (error.status === 401) setSignedOut(true);
      else setMessage({ error: true, text: error.message });
    }
  }

  async function signOut() {
    await request('/logout', {}, undefined, '/api/session').catch(() => {});
    setSnapshot(null);
    setExpanded(null);
    setSignedOut(true);
  }

  useEffect(() => {
    load();
    const handleHash = () => setPage(currentPage());
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, []);

  async function mutate(path, body, text, onSuccess, file) {
    setBusy(true);
    setMessage(null);
    try {
      if (file) file = await fitUpload(file);
      if (file && file.size > MAX_PROOF_MB * 1024 * 1024) {
        throw new Error(`Files must be ${MAX_PROOF_MB} MB or smaller. Try a shorter video or a compressed PDF.`);
      }
      const data = await request(path, body, file);
      const unlocked = snapshot && earnedLinks(snapshot.goals) < ORIGINAL_TARGET && earnedLinks(data.goals) >= ORIGINAL_TARGET;
      setSnapshot(data);
      setMessage({ text });
      onSuccess?.(data);
      if (unlocked) {
        setExpanded(null);
        window.location.hash = 'prize';
      }
    } catch (error) {
      if (error.status === 401) {
        setSnapshot(null);
        setExpanded(null);
        setSignedOut(true);
      } else setMessage({ error: true, text: error.message });
    } finally { setBusy(false); }
  }

  const upload = (path, file) => mutate(path, undefined, 'Proof uploaded.', undefined, file);

  function openTracker(id = null) {
    setExpanded(id);
    window.location.hash = 'tracker';
  }

  if (signedOut) return <main className="shell"><SignIn onSignedIn={load} /></main>;

  return (
    <>
      <header className="shell header">
        <a className="brand" href="#home"><span className="brand-mark" aria-hidden="true">◈</span> TARGETS<span>2027</span></a>
        <nav aria-label="Main navigation">
          {Object.entries(pages).map(([id, label]) => (
            <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined}>{label}</a>
          ))}
          {snapshot?.auth && <button className="nav-button" onClick={signOut}>Sign out</button>}
        </nav>
      </header>
      <main className="shell">
        {message && <div className={`notice feedback ${message.error ? 'error' : ''}`} role={message.error ? 'alert' : 'status'}>
          {message.text}
          {message.error && !snapshot && <button className="secondary" onClick={load}>Try again</button>}
        </div>}
        {!snapshot && !message && <p role="status">Loading your goals…</p>}
        {snapshot && page === 'home' && <Home {...snapshot} openTracker={openTracker} />}
        {snapshot && page === 'tracker' && <Tracker {...snapshot} {...{ expanded, setExpanded, mutate, upload, busy, message }} />}
        {snapshot && page === 'prize' && <Prize goals={snapshot.goals} />}
      </main>
      <footer className="shell footer">01 JAN – 31 DEC 2027 <span>·</span> {ORIGINAL_TARGET} ORIGINAL GOALS</footer>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
