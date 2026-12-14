import { useState } from 'react';
import type { Format } from '../design/contracts.ts';
import {
  parseVideoAdvice, videoAnalysisBrief, type VideoAdvice,
} from '../design/video-analysis.ts';

export function VideoAnalysisPanel({
  project, revision, format, reviewUrl, seek,
}: {
  project: string;
  revision: number;
  format: Format;
  reviewUrl: string;
  seek: (seconds: number) => void;
}) {
  const [confirmed, confirm] = useState(false);
  const [text, setText] = useState('');
  const [findings, setFindings] = useState<VideoAdvice[]>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const brief = videoAnalysisBrief(format);

  async function saveProxy() {
    if (!confirmed || busy) return;
    confirm(false);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await window.studioDesign.saveAnalysisProxy({
        project, revision, format, reviewUrl, confirmed: true,
      });
      if (saved) setNotice('Review proxy saved locally.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save proxy.');
    } finally { setBusy(false); }
  }

  function importAnalysis() {
    setError('');
    setNotice('');
    setFindings(undefined);
    try {
      setFindings(parseVideoAdvice(text));
      setNotice('Advisory findings imported for this displayed review.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Invalid analysis.');
    }
  }

  async function copy(value: string) {
    setError('');
    try {
      await navigator.clipboard.writeText(value);
      setNotice('Copied to clipboard.');
    } catch {
      setError('Could not copy. Select and copy manually.');
    }
  }

  return <section aria-label="Gemini Video Analyzer">
    <h3>Gemini Video Analyzer</h3>
    <p>Optional manual analysis. No automatic upload or API request.</p>
    <p>Only share authorized media. Provider limits and retention rules apply.</p>
    <label>Analysis prompt
      <textarea readOnly rows={5} value={brief} />
    </label>
    <div className="actions">
      <button className="secondary" onClick={() => void copy(brief)}>
        Copy analysis prompt
      </button>
      <button className="secondary"
        onClick={() => void copy('https://gemini.google.com/')}>
        Copy Gemini browser link
      </button>
    </div>
    <label>
      <input type="checkbox" checked={confirmed} disabled={busy}
        onChange={(event) => confirm(event.target.checked)} />
      I confirm saving a local copy of this review proxy.
    </label>
    <button disabled={!confirmed || busy} onClick={() => void saveProxy()}>
      Save analysis proxy
    </button>
    <p>Open Gemini manually, check your free allowance,
      attach the proxy and paste the prompt. Avoid paid requests.</p>
    <label>Timestamped analysis JSON
      <textarea rows={6} maxLength={32000} value={text}
        onChange={(event) => {
          setText(event.target.value);
          setFindings(undefined);
          setNotice('');
          setError('');
        }} />
    </label>
    <button disabled={!text.trim()} onClick={importAnalysis}>
      Import video analysis
    </button>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {findings && <section>
      <h4>Imported AI advice — unverified</h4>
      {findings.length ? <ul>{findings.map((finding, index) =>
        <li key={index}>
          {finding.from.toFixed(2)}–{finding.to.toFixed(2)} s ·
          {' '}{finding.category} · {finding.detail}{' '}
          <button className="secondary" onClick={() => seek(finding.from)}>
            Inspect AI finding
          </button>
        </li>)}</ul> : <p>No findings were supplied.</p>}
      <p>Temporary advisory notes only. They do not verify facts,
        replace local QC or authorize production.</p>
    </section>}
  </section>;
}
