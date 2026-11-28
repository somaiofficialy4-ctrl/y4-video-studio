import { DraftWarning } from './draft-preview.tsx';
import { useEffect, useRef, useState } from 'react';
import type { Project } from '../contracts.ts';
import { defaultGeminiVoice, geminiTtsModel, geminiVoices, matchingGeminiSettings, maximumRate, minimumRate, maximumTempo, minimumTempo, narrationLimit, narrationMinimum, narrationTarget, voiceTestText } from '../voice-contracts.ts';
import type { AudioFormat, GeminiVoiceSettings, Pronunciation, VoiceApi, VoiceCheck, VoiceProvider, VoiceState, VoiceVersion } from '../voice-contracts.ts';

declare global { interface Window { studioVoice: VoiceApi } }
const api = window.studioVoice;
const blank: Pronunciation = { term: '', spoken: '' };
const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  : 'Voice Studio could not complete the operation.';
function soloPlayback(current: HTMLAudioElement) {
  for (const player of Array.from(document.querySelectorAll<HTMLAudioElement>('.voice-player'))) {
    if (player !== current) player.pause();
  }
}
const percent = (rate: number) => `${rate > 0 ? '+' : ''}${rate}%`;

function Listen({ project, id, label, sample = false }: { project: string; id: string; label: string; sample?: boolean }) {
  const [audio, setAudio] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    const request = sample ? api.sampleAudio : api.audio;
    void request({ project, id }).then((bytes) => {
      if (!active) return;
      url = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type: 'audio/mpeg' }));
      setAudio(url);
    }).catch((failure: unknown) => { if (active) setError(errorText(failure)); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [project, id, sample]);
  return <div>
    {audio && <audio className="voice-player" aria-label={label} controls preload="metadata" src={audio}
      onPlay={(event) => soloPlayback(event.currentTarget)}
      onError={() => setError('This audio file could not be played.')} />}
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}

export function VoicePage({ projects, initialProject, selectProject, openScript }: {
  projects: Project[]; initialProject: string; selectProject: (id: string) => void; openScript: (id: string) => void;
}) {
  const [project, setProject] = useState(initialProject || projects[0]?.id || '');
  const [state, setState] = useState<VoiceState | null>(null);
  const [selected, setSelected] = useState('');
  const [listened, setListened] = useState('');
  const [adjusting, setAdjusting] = useState(false);
  const [comparison, setComparison] = useState('');
  const [provider, setProvider] = useState<VoiceProvider>('edge');
  const [gemini, setGemini] = useState<GeminiVoiceSettings>(defaultGeminiVoice);
  const [confirmed, setConfirmed] = useState(false);
  const [audio, setAudio] = useState('');
  const [playbackError, setPlaybackError] = useState('');
  const [rate, setRate] = useState(0);
  const [dictionary, setDictionary] = useState<Pronunciation[] | null>(null);
  const [entry, setEntry] = useState(blank);
  const [check, setCheck] = useState<VoiceCheck | null>(null);
  const [running, setRunning] = useState(false);
  const [working, setWorking] = useState(false);
  const operation = useRef(false);
  const cancelRequested = useRef(false);
  const [localStarted, setLocalStarted] = useState<number>();
  const [now, setNow] = useState(Date.now);
  const started = localStarted ?? state?.startedAt;
  useEffect(() => {
    if (started === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [started]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    void api.dictionary().then(setDictionary).catch((failure: unknown) => setError(errorText(failure)));
  }, []);
  useEffect(() => {
    if (!project) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let initialized = false;
    async function load() {
      try {
        const next = await api.state(project);
        if (!alive) return;
        setState(next);
        if (!initialized) {
          initialized = true;
          setRate(next.rate);
          setProvider(next.provider);
          setGemini(next.geminiSettings);
        }
        setSelected((current) => current || next.versions[0]?.id || '');
        if (next.busy) timer = setTimeout(() => void load(), 850);
      } catch (failure) {
        if (alive) setError(errorText(failure));
      }
    }
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [project]);

  useEffect(() => {
    if (!project || !selected) return;
    let alive = true;
    let url = '';
    void api.audio({ project, id: selected }).then((bytes) => {
      if (alive) {
        url = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type: 'audio/mpeg' }));
        setAudio(url);
      }
    }).catch((failure: unknown) => { if (alive) setPlaybackError(errorText(failure)); });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [project, selected]);

  async function run(action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setWorking(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch (failure) { setError(errorText(failure)); }
    finally { operation.current = false; setWorking(false); }
  }

  function choose(id: string) {
    if (id === selected) return;
    setAudio('');
    setPlaybackError('');
    setSelected(id);
  }
  const take = state?.versions.find(({ id }) => id === selected);
  const busy = working || running || !!state?.busy;
  const busyReason = busy ? 'Wait for the current Voice Studio operation.' : null;
  const reviewReason = busyReason ?? (take?.outdated ? 'This take belongs to a different script revision. Select a take for the current script.' : null);
  const acceptReason = reviewReason ?? (take?.adjustment && take.status !== 'approved' && listened !== take.id
    ? 'Confirm that you listened to the adjusted narration.' : null) ?? (take?.status === 'approved'
    ? state?.draftPreview ? 'This take is already in use for Draft Preview. You can import its planned scenes in Timeline Editor.'
      : 'This take is already approved for the current script.'
    : null);
  const rejectReason = reviewReason ?? (take?.status === 'rejected' ? 'This take is already rejected.' : null);
  const exportReason = busyReason ?? (state?.draftPreview
    ? 'Audio export requires factual and rights verification and approval of the imported script.' : null);
  const geminiReady = matchingGeminiSettings(state?.preferredGemini, gemini);
  const canGenerate = provider === 'gemini' ? geminiReady && confirmed : rate === state?.rate;
  const settingsChanged = !!state && (provider !== state.provider || !matchingGeminiSettings(state.geminiSettings, gemini));

  async function synthesize(action: () => Promise<void>) {
    cancelRequested.current = false;
    setRunning(true);
    setLocalStarted(Date.now());
    setNow(Date.now());
    try { await action(); }
    finally {
      setRunning(false);
      setLocalStarted(undefined);
      setConfirmed(false);
      setState(await api.state(project).catch(() => null));
    }
  }

  function generate(forceReview: boolean, fresh = false) {
    const revision = state?.approved?.revision;
    if (!revision || !canGenerate) return;
    void run(() => synthesize(async () => {
      if (settingsChanged) await api.preferences({ project, provider, settings: gemini });
      if (cancelRequested.current) throw new Error('Voice generation was cancelled before submission.');
      const generated = await api.generate({ project, scriptRevision: revision, forceReview, provider, confirmed, fresh });
      choose(generated.id);
      setNotice(generated.status === 'approved' ? 'The matching approved take is ready.' : 'Voiceover ready for review.');
    }));
  }

  function generateSample(selectedProvider: VoiceProvider, fresh = false) {
    void run(() => synthesize(async () => {
      if (settingsChanged) await api.preferences({ project, provider, settings: gemini });
      if (cancelRequested.current) throw new Error('Voice generation was cancelled before submission.');
      const sample = await api.sample({ project, provider: selectedProvider, settings: selectedProvider === 'gemini' ? gemini : undefined, fresh, confirmed });
      if (sample.settings) setGemini(sample.settings);
      setNotice(`Test audio ready · ${sample.duration.toFixed(2)} seconds.`);
    }));
  }

  function updateVoice(update: Partial<GeminiVoiceSettings>) {
    setGemini((current) => ({ ...current, ...update }));
    setConfirmed(false);
  }

  function review(decision: 'approved' | 'rejected') {
    if (!take) return;
    void run(async () => {
      await api.review({ project, id: take.id, decision, listened: listened === take.id });
      setState(await api.state(project));
      setNotice(decision === 'approved' ? state?.draftPreview ? 'Voiceover accepted for draft preview.' : 'Voiceover approved.' : 'Voiceover rejected.');
    });
  }

  function applyTempo(mode: 'target' | 'speed', value: number) {
    if (!take) return;
    setAdjusting(true);
    void run(async () => {
      const result = await api.adjust({ project, id: take.id, mode, value });
      setState(await api.state(project));
      choose(result.id);
      setListened('');
      setNotice(result.status === 'approved' ? 'The matching adjusted take is already approved.' : 'Adjusted audio saved. Listen and approve it before use.');
    }).finally(() => setAdjusting(false));
  }

  function restoreOriginal(id: string) {
    void run(async () => {
      await api.review({ project, id, decision: 'approved' });
      setState(await api.state(project));
      choose(id);
      setListened('');
      setNotice('The original take is active again.');
    });
  }

  function exportVoice(format: AudioFormat) {
    if (!take) return;
    void run(async () => {
      if (await api.saveAudio({ project, id: take.id, format })) setNotice(`Saved ${format.toUpperCase()} audio.`);
    });
  }

  return <div className="ai-stack">
    <DraftWarning project={project} />
    <section className="card panel form">
      <div className="panel-heading"><h2>Somali narration</h2>
        <button className="secondary" disabled={busy} onClick={() => void run(async () => setCheck(await api.check()))}>Check Muuse and audio tools</button>
      </div>
      <p className="muted">{provider === 'edge'
        ? 'Edge TTS sends the narration to Microsoft Edge Read Aloud. Public distribution and monetization rights are unconfirmed.'
        : 'Gemini TTS sends the transcript and delivery instructions to Google on your confirmed free-tier project. Project quotas and remaining requests are unknown here.'}</p>
      {check && <p className={check.available && check.ffmpeg && check.ffprobe ? 'success' : 'error'} role="status">
        {check.message} FFmpeg {check.ffmpeg ? 'available' : 'missing'}. FFprobe {check.ffprobe ? 'available' : 'missing'}.</p>}
      <fieldset disabled={busy}>
        <label>Project<select value={project} onChange={(event) => {
          setProject(event.target.value); selectProject(event.target.value); setState(null); choose(''); setComparison(''); setConfirmed(false); setError(''); setNotice('');
        }}>
          <option value="">Select a project</option>{projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></label>
        {state && <label>Voice provider<select value={provider} onChange={(event) => {
          setProvider(event.target.value === 'gemini' ? 'gemini' : 'edge'); setConfirmed(false); setError('');
        }}><option value="gemini">Gemini TTS</option><option value="edge">Edge TTS · Muuse Neural</option></select></label>}
        {provider === 'gemini' && state && <>
          <p className="muted">Model {geminiTtsModel} · Somali · male voices</p>
          <label>Gemini voice<select value={gemini.voice} onChange={(event) => updateVoice({ voice: event.target.value as GeminiVoiceSettings['voice'] })}>
            {Object.entries(geminiVoices).map(([id, label]) => <option key={id} value={id}>{id} · {label}</option>)}
          </select></label>
          <label>Voice style<textarea maxLength={500} value={gemini.style}
            onChange={(event) => updateVoice({ style: event.target.value })} placeholder="Example: measured, warm newsroom delivery" /></label>
          <label>Pronunciation instructions<textarea maxLength={500} value={gemini.pronunciation}
            onChange={(event) => updateVoice({ pronunciation: event.target.value })} placeholder="Example: pronounce GitHub in English; preserve the glottal stop in da’da" /></label>
        </>}
        {settingsChanged && <button className="secondary" onClick={() => void run(async () => {
          const next = await api.preferences({ project, provider, settings: gemini });
          setState(next);
          setGemini(next.geminiSettings);
          setNotice('Voice preferences saved.');
        })}>Save voice preferences</button>}
        {provider === 'edge' && state && <label>Speaking rate ({percent(rate)})
          <input className="voice-rate" type="range" min={minimumRate} max={maximumRate} step={1} value={rate}
            onChange={(event) => setRate(Number(event.target.value))} /></label>}
        {provider === 'edge' && state && rate !== state.rate && <button className="secondary" onClick={() => void run(async () => {
          setState(await api.rate({ project, rate })); setNotice('Speaking rate saved.');
        })}>Save speaking rate</button>}
      </fieldset>
      {state && <section className="voice-actions">
        {provider === 'gemini' && <label><input type="checkbox" checked={confirmed} disabled={busy}
          onChange={(event) => setConfirmed(event.target.checked)} /> I authorize one Gemini speech request.</label>}
        <details open={provider === 'gemini'}>
          <summary>Short voice tests</summary>
          <p>{voiceTestText}</p>
          <div className="actions">
            {provider === 'gemini' && <button className="secondary" disabled={busy || !confirmed}
              onClick={() => generateSample('gemini')}>Generate Gemini test</button>}
            {provider === 'gemini' && state.samples.some((sample) => sample.provider === 'gemini') &&
              <button className="secondary" disabled={busy || !confirmed} onClick={() => generateSample('gemini', true)}>Generate new Gemini test · 1 request</button>}
            <button className="secondary" disabled={busy} onClick={() => generateSample('edge')}>Generate Muuse test</button>
          </div>
          {state.samples.map((sample) => <div className="research-row" key={sample.id}>
            <p>{sample.voice} · {sample.duration.toFixed(2)} s · {sample.status}</p>
            <Listen project={project} id={sample.id} label={sample.voice + ' voice test'} sample />
            {sample.provider === 'gemini' && <div className="actions">
              <button className="primary" disabled={busy || sample.status === 'approved' && matchingGeminiSettings(state.preferredGemini, gemini)}
                onClick={() => void run(async () => {
                  setState(await api.reviewSample({ project, id: sample.id, approve: true }));
                  if (sample.settings) setGemini(sample.settings);
                  setProvider('gemini'); setConfirmed(false); setNotice('Gemini test approved and saved as this project’s preferred voice.');
                })}>Approve Gemini test and prefer voice</button>
              <button className="secondary" disabled={busy || sample.status === 'rejected'}
                onClick={() => void run(async () => {
                  setState(await api.reviewSample({ project, id: sample.id, approve: false })); setConfirmed(false);
                })}>Reject Gemini test</button>
            </div>}
          </div>)}
        </details>
      </section>}
      {!project && <p className="muted">Select a saved project.</p>}
      {project && !state && !error && <p className="muted">Loading project voiceovers…</p>}
      {state && !state.approved && <div className="voice-actions"><p>Approve the latest script in Script Editor to generate its narration.</p>
        <button className="secondary" disabled={busy} onClick={() => openScript(project)}>Open Script Editor</button></div>}
      {state?.approved && <div className="voice-actions">
        <details open><summary>{state.draftPreview ? 'Draft preview narration' : 'Approved narration'} · script version {state.approved.revision}</summary>
          <p className="user-text">{state.approved.narration}</p></details>
        {!canGenerate && <p className="muted">{provider === 'gemini'
          ? 'Approve a matching Gemini voice test and authorize one request to enable generation.'
          : 'Save the speaking rate to enable generation.'}</p>}
        <div className="actions">
          <button className="primary" disabled={busy || !canGenerate} onClick={() => generate(false)}>Generate Voiceover</button>
          {!!state.versions.length && <button className="secondary" disabled={busy || !canGenerate}
            onClick={() => generate(true, provider === 'gemini')}>{provider === 'gemini' ? 'Regenerate Voiceover · 1 request' : 'Regenerate Voiceover'}</button>}
        </div>
        <p className="muted">Target about 58 seconds. Matching narration and settings reuse local audio when you choose Generate.</p>
      </div>}
      {(adjusting || running || state?.busy) && <div className="actions"><p className="muted" role="status">{adjusting ? 'Adjusting and measuring audio locally…' :  'Processing audio…'}{started !== undefined && ` · ${Math.max(0, Math.floor((now - started) / 1000))} s elapsed`}</p>
        <button className="secondary" onClick={() => {
          cancelRequested.current = true;
          void api.cancel(project).catch((failure: unknown) => setError(errorText(failure)));
        }}>{adjusting ? 'Cancel adjustment' : 'Cancel synthesis'}</button></div>}
      {error && <><p role="alert" className="error">{error}</p>{provider === 'gemini' &&
        <button className="secondary" disabled={busy} onClick={() => {
          setProvider('edge'); setConfirmed(false); setNotice('Edge TTS selected. Generate Voiceover when ready.');
        }}>Use Muuse Neural instead</button>}</>}
      {notice && <p role="status" className="success">{notice}</p>}
    </section>
    {state && <section className="card panel">
      <h2>Voiceover history</h2>
      {!state.versions.length && <p className="muted">No takes saved for this project.</p>}
      {state.versions.length > 0 && <label>Take<select value={selected} onChange={(event) => choose(event.target.value)}>
        {state.versions.map((version) => <option key={version.id} value={version.id}>{new Date(version.created).toLocaleString()}
          {' · ' + version.voice + ' · script ' + version.scriptRevision + ' · ' + version.duration.toFixed(1) + ' s · ' + (version.outdated ? 'outdated' : version.status)}</option>)}</select></label>}
      {take && <div className="voice-actions">
        <p>{take.duration.toFixed(2)} seconds · {take.voice} · {take.model ?? `Edge TTS · ${percent(take.rate)} rate`} · {take.outdated ? 'Outdated script' : take.status}</p>
        <p className={take.duration < narrationMinimum || take.duration > narrationLimit ? 'error' : 'muted'}>
          {take.duration < narrationMinimum || take.duration > narrationLimit
            ? 'Final production requires a 57.5–58 second take. Draft editing can use this take.'
            : 'Fits the production window. The branded outro begins at 58 seconds.'}</p>
        {audio && <audio className="voice-player" key={audio} controls preload="metadata" src={audio}
      onPlay={(event) => soloPlayback(event.currentTarget)}
          onError={() => setPlaybackError('This audio file could not be played.')} />}
        {playbackError && <p className="error" role="alert">{playbackError}</p>}
        {take.adjustment && take.status !== 'approved' && !take.outdated && <label>
          <input type="checkbox" checked={listened === take.id} disabled={busy} onChange={(event) => setListened(event.target.checked ? take.id : '')} />
          I listened to the adjusted narration and checked its delivery.
        </label>}
        <div className="actions">
          <button className="primary" disabled={!!acceptReason} aria-describedby={acceptReason ? "voice-accept-reason" : undefined}
            onClick={() => review('approved')}>{state.draftPreview ? 'Use Voiceover in Draft Preview' : 'Approve Voiceover'}</button>
          <button className="secondary" disabled={!!rejectReason} title={rejectReason ?? undefined}
            onClick={() => review('rejected')}>Reject Voiceover</button>
          {(['wav', 'mp3'] as const).map((format) => <button className="secondary" disabled={!!exportReason} title={exportReason ?? undefined} key={format}
            onClick={() => exportVoice(format)}>Export {format.toUpperCase()}</button>)}
        </div>
        {acceptReason && <p id="voice-accept-reason" className="muted">{acceptReason}</p>}
      </div>}
      {state.versions.length > 1 && <label>Compare with<select value={comparison} onChange={(event) => setComparison(event.target.value)}>
        <option value="">Select another take</option>{state.versions.filter(({ id }) => id !== selected).map((version) =>
          <option value={version.id} key={version.id}>{version.voice} · {version.duration.toFixed(2)} s · {version.status}</option>)}
      </select></label>}
      {comparison && comparison !== selected && <Listen key={comparison} id={comparison} project={project} label="Comparison narration" />}
    </section>}
    {take && <DurationControls key={take.id} project={project} take={take}
      disabled={busy || take.outdated || !!state?.draftPreview} apply={applyTempo} restore={restoreOriginal} />}
    <section className="card panel form">
      <h2>Pronunciation dictionary</h2>
      <p className="muted">These substitutions apply to Edge TTS. Set Gemini pronunciation guidance above and listen to verify it.</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        void run(async () => { setDictionary(await api.savePronunciation(entry)); setEntry(blank); setNotice('Pronunciation saved.'); });
      }}>
        <fieldset disabled={busy}>
          <label>Written term<input required maxLength={80} value={entry.term}
            onChange={(event) => setEntry({ ...entry, term: event.target.value })} /></label>
          <label>Spoken spelling<input required maxLength={160} value={entry.spoken}
            onChange={(event) => setEntry({ ...entry, spoken: event.target.value })} /></label>
          <button className="primary">Save pronunciation</button>
        </fieldset>
      </form>
      {dictionary?.map((rule) => <div className="research-row panel-heading" key={rule.term}>
        <p><strong>{rule.term}</strong> · {rule.spoken}</p>
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={() => setEntry(rule)}>Edit</button>
          <button className="secondary" disabled={busy} onClick={() => void run(async () => {
            setDictionary(await api.removePronunciation(rule.term));
            if (entry.term === rule.term) setEntry(blank);
          })}>Remove</button>
        </div>
      </div>)}
    </section>
  </div>;
}

function DurationControls({ project, take, disabled, apply, restore }: {
  project: string; take: VoiceVersion; disabled: boolean;
  apply: (mode: 'target' | 'speed', value: number) => void; restore: (id: string) => void;
}) {
  const adjustment = take.adjustment;
  const original = adjustment?.originalDuration ?? take.duration;
  const [target, setTarget] = useState(String(narrationTarget));
  const [speed, setSpeed] = useState(String(adjustment?.speed.toFixed(3) ?? '1'));
  const [compare, setCompare] = useState(false);
  const allowed = (value: number) => Number.isFinite(value) && value >= minimumTempo && value <= maximumTempo;
  const targetRatio = original / Number(target);
  const fitRatio = original / narrationTarget;
  const eligible = !take.outdated && take.duration >= narrationMinimum && take.duration <= narrationLimit;
  return <section className="card panel">
    <h2>Audio Duration &amp; Speed Control</h2>
    <p>Original {original.toFixed(2)} s · Adjusted {adjustment ? `${take.duration.toFixed(2)} s` : '—'} · Speed {adjustment ? adjustment.speed.toFixed(3) : '1.000'}×</p>
    <p>{eligible ? take.status === 'approved' ? 'Approved and within the 57.5–58 second production window.'
      : 'Within the 57.5–58 second window. Listening review and approval are required.' : 'This take is outside the production window or belongs to an outdated script.'}</p>
    <p className="muted">Local FFmpeg processing uses the original recording. Changes above 10% can sound less natural.</p>
    {adjustment && Math.abs(adjustment.speed - 1) > .1 && <p role="status">Listen for unnatural pacing before approving this adjustment.</p>}
    <div className="actions">
      <button disabled={disabled || !allowed(fitRatio)} onClick={() => apply('target', narrationTarget)}>Fit to 58 seconds</button>
      <label>Target duration (seconds)<input type="number" min="1" max="240" step="0.01" value={target}
        disabled={disabled} onChange={(event) => setTarget(event.target.value)} /></label>
      <button className="secondary" disabled={disabled || !allowed(targetRatio) || Number(target) < 1 || Number(target) > 240}
        onClick={() => apply('target', Number(target))}>Apply target</button>
      <label>Speed multiplier<input type="number" min={minimumTempo} max={maximumTempo} step="0.001" value={speed}
        disabled={disabled} onChange={(event) => setSpeed(event.target.value)} /></label>
      <button className="secondary" disabled={disabled || !allowed(Number(speed))}
        onClick={() => apply('speed', Number(speed))}>Apply speed</button>
    </div>
    {adjustment && <div className="voice-actions">
      <div className="actions">
        <button className="secondary" aria-expanded={compare} onClick={() => setCompare((shown) => !shown)}>Compare Original &amp; Adjusted</button>
        <button className="secondary" disabled={disabled} onClick={() => restore(adjustment.original)}>Restore Original</button>
      </div>
      {compare && <>
        <Listen project={project} id={adjustment.original} label="Original narration" />
        <Listen project={project} id={take.id} label="Adjusted narration" />
      </>}
    </div>}
  </section>;
}
