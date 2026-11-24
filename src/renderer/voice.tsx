import { useEffect, useState } from 'react';
import type { Project } from '../contracts.ts';
import { maximumRate, minimumRate, muuse, narrationLimit } from '../voice-contracts.ts';
import type { AudioFormat, Pronunciation, VoiceApi, VoiceCheck, VoiceState } from '../voice-contracts.ts';

declare global { interface Window { studioVoice: VoiceApi } }
const api = window.studioVoice;
const blank: Pronunciation = { term: '', spoken: '' };
const errorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  : 'Voice Studio could not complete the operation.';
const percent = (rate: number) => `${rate > 0 ? '+' : ''}${rate}%`;

export function VoicePage({ projects, initialProject, openScript }: {
  projects: Project[]; initialProject: string; openScript: (id: string) => void;
}) {
  const [project, setProject] = useState(initialProject || projects[0]?.id || '');
  const [state, setState] = useState<VoiceState | null>(null);
  const [selected, setSelected] = useState('');
  const [audio, setAudio] = useState('');
  const [playbackError, setPlaybackError] = useState('');
  const [rate, setRate] = useState(0);
  const [dictionary, setDictionary] = useState<Pronunciation[] | null>(null);
  const [entry, setEntry] = useState(blank);
  const [check, setCheck] = useState<VoiceCheck | null>(null);
  const [running, setRunning] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    void api.dictionary().then(setDictionary).catch((failure: unknown) => setError(errorText(failure)));
  }, []);
  useEffect(() => {
    if (!project) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const next = await api.state(project);
        if (!alive) return;
        setState(next);
        setRate(next.rate);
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
    setWorking(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setWorking(false); }
  }

  function choose(id: string) {
    if (id === selected) return;
    setAudio('');
    setPlaybackError('');
    setSelected(id);
  }
  const take = state?.versions.find(({ id }) => id === selected);
  const busy = working || running || !!state?.busy;
  function generate(forceReview: boolean) {
    const revision = state?.approved?.revision;
    if (!revision) return;
    void run(async () => {
      setRunning(true);
      try {
        const generated = await api.generate({ project, scriptRevision: revision, forceReview });
        setState(await api.state(project));
        choose(generated.id);
        setNotice(generated.status === 'approved' ? 'The matching approved take is ready.' : 'Voiceover ready for review.');
      } finally { setRunning(false); }
    });
  }

  function review(decision: 'approved' | 'rejected') {
    if (!take) return;
    void run(async () => {
      await api.review({ project, id: take.id, decision });
      setState(await api.state(project));
      setNotice(decision === 'approved' ? 'Voiceover approved.' : 'Voiceover rejected.');
    });
  }

  function exportVoice(format: AudioFormat) {
    if (!take) return;
    void run(async () => {
      if (await api.saveAudio({ project, id: take.id, format })) setNotice(`Saved ${format.toUpperCase()} audio.`);
    });
  }

  return <div className="ai-stack">
    <section className="card panel form">
      <div className="panel-heading"><h2>Somali narration</h2>
        <button className="secondary" disabled={busy} onClick={() => void run(async () => setCheck(await api.check()))}>Check voice and tools</button>
      </div>
      <p className="muted">Generating sends the approved narration to Microsoft Edge Read Aloud. Public distribution and monetization rights are unconfirmed.</p>
      {check && <p className={check.available && check.ffmpeg && check.ffprobe ? 'success' : 'error'} role="status">
        {check.message} FFmpeg {check.ffmpeg ? 'available' : 'missing'}. FFprobe {check.ffprobe ? 'available' : 'missing'}.</p>}
      <fieldset disabled={busy}>
        <label>Project<select value={project} onChange={(event) => {
          setProject(event.target.value); setState(null); choose(''); setError(''); setNotice('');
        }}>
          <option value="">Select a project</option>{projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></label>
        <label>Voice<select defaultValue={muuse}><option value={muuse}>Muuse Neural · Somali (Somalia)</option></select></label>
        {state && <label>Speaking rate ({percent(rate)})
          <input className="voice-rate" type="range" min={minimumRate} max={maximumRate} step={1} value={rate}
            onChange={(event) => setRate(Number(event.target.value))} /></label>}
        {state && rate !== state.rate && <button className="secondary" onClick={() => void run(async () => {
          setState(await api.rate({ project, rate })); setNotice('Speaking rate saved.');
        })}>Save speaking rate</button>}
      </fieldset>
      {!project && <p className="muted">Select a saved project.</p>}
      {project && !state && !error && <p className="muted">Loading project voiceovers…</p>}
      {state && !state.approved && <div className="voice-actions"><p>Approve the latest script in Script Editor to generate its narration.</p>
        <button className="secondary" disabled={busy} onClick={() => openScript(project)}>Open Script Editor</button></div>}
      {state?.approved && <div className="voice-actions">
        <details open><summary>Approved narration · script version {state.approved.revision}</summary>
          <p className="user-text">{state.approved.narration}</p></details>
        <div className="actions">
          <button className="primary" disabled={busy || rate !== state.rate} onClick={() => generate(false)}>Generate Voiceover</button>
          {!!state.versions.length && <button className="secondary" disabled={busy || rate !== state.rate}
            onClick={() => generate(true)}>Regenerate Voiceover</button>}
          {(running || state.busy) && <button className="secondary" onClick={() => {
            void api.cancel(project).catch((failure: unknown) => setError(errorText(failure)));
          }}>Cancel synthesis</button>}
        </div>
        <p className="muted">Unchanged narration and settings reuse saved audio. Regenerate starts a new review.</p>
      </div>}
      {(running || state?.busy) && <p className="muted" role="status">Generating and measuring narration…</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="success">{notice}</p>}
    </section>
    {state && <section className="card panel">
      <h2>Voiceover history</h2>
      {!state.versions.length && <p className="muted">No takes saved for this project.</p>}
      {state.versions.length > 0 && <label>Take<select value={selected} onChange={(event) => choose(event.target.value)}>
        {state.versions.map((version) => <option key={version.id} value={version.id}>{new Date(version.created).toLocaleString()}
          {' · script ' + version.scriptRevision + ' · ' + version.duration.toFixed(1) + ' s · ' + (version.outdated ? 'outdated' : version.status)}</option>)}</select></label>}
      {take && <div className="voice-actions">
        <p>{take.duration.toFixed(2)} seconds · {percent(take.rate)} rate · {take.outdated ? 'Outdated script' : take.status}</p>
        <p className={take.duration > narrationLimit ? 'error' : 'muted'}>{take.duration > narrationLimit
          ? `Narration exceeds the ${narrationLimit}-second budget by ${(take.duration - narrationLimit).toFixed(2)} seconds. Shorten and reapprove the script.`
          : `Fits the ${narrationLimit}-second narration budget. The final four seconds are reserved for the Y4 outro.`}</p>
        {audio && <audio className="voice-player" key={audio} controls preload="metadata" src={audio}
          onError={() => setPlaybackError('This audio file could not be played.')} />}
        {playbackError && <p className="error" role="alert">{playbackError}</p>}
        <div className="actions">
          <button className="primary" disabled={busy || take.outdated || take.status === 'approved'}
            onClick={() => review('approved')}>Approve Voiceover</button>
          <button className="secondary" disabled={busy || take.outdated || take.status === 'rejected'}
            onClick={() => review('rejected')}>Reject Voiceover</button>
          {(['wav', 'mp3'] as const).map((format) => <button className="secondary" disabled={busy} key={format}
            onClick={() => exportVoice(format)}>Export {format.toUpperCase()}</button>)}
        </div>
      </div>}
    </section>}
    <section className="card panel form">
      <h2>Pronunciation dictionary</h2>
      <p className="muted">Spoken substitutions apply to synthesis only. Preview and listen to verify pronunciation.</p>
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
