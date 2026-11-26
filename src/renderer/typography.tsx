import { useEffect, useState, type CSSProperties } from 'react';
import { dimensions, type Format } from '../design/contracts.ts';
import { fonts, textAnimations, textDesigns, textEffects, type ImportedFont } from '../typography/catalog.ts';
import { suggestTypography, titleLayout } from '../typography/layout.ts';
import { defaultTypography, numericRules, type TypographySettings } from '../typography/settings.ts';
import { StyledTitle } from '../typography/title.tsx';

const libraries = { Designs: textDesigns, Fonts: fonts, Animations: textAnimations, Effects: textEffects };
type Library = keyof typeof libraries;
const choiceKeys = { Designs: 'design', Fonts: 'font', Animations: 'animation', Effects: 'effect' } as const;
const fields: Record<keyof typeof numericRules, [string, number]> = {
  weight: ['Weight', 700], size: ['Size (%)', 100], tracking: ['Letter spacing (%)', -3],
  leading: ['Line spacing (%)', 112], speed: ['Animation speed (%)', 100], intensity: ['Animation intensity (%)', 82],
};
const pageSize = 8;
const preferenceKey = 'y4.typography-gallery';
type Preferences = { favorites: string[]; recent: string[] };

function readPreferences(): Preferences {
  try {
    const stored = JSON.parse(localStorage.getItem(preferenceKey) ?? '{}') as Partial<Preferences>;
    return {
      favorites: Array.isArray(stored.favorites) ? stored.favorites.filter((id) => typeof id === 'string').slice(0, 500) : [],
      recent: Array.isArray(stored.recent) ? stored.recent.filter((id) => typeof id === 'string').slice(0, 20) : [],
    };
  } catch { return { favorites: [], recent: [] }; }
}

export function TypographyStudio({ value, change, title, format, category, disabled }: {
  value?: TypographySettings; change: (value?: TypographySettings) => void; title: string;
  format: Format; category: string; disabled?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  return <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>Typography Studio</summary>
    {expanded && <TypographyWorkbench {...{ value, change, title, format, category, disabled }} />}
  </details>;
}

function TypographyWorkbench({ value, change, title, format, category, disabled }: {
  value?: TypographySettings; change: (value?: TypographySettings) => void; title: string;
  format: Format; category: string; disabled?: boolean;
}) {
  const [library, setLibrary] = useState<Library>('Designs');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [mode, setMode] = useState('all');
  const [page, setPage] = useState(0);
  const [preferences, setPreferences] = useState(readPreferences);
  const [frame, setFrame] = useState(120);
  const [playing, setPlaying] = useState(false);
  const [imported, setImported] = useState<ImportedFont[]>([]);
  const [authorized, setAuthorized] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  useEffect(() => {
    let active = true;
    void window.studioDesign.importedFonts().then((result) => { if (active) setImported(result); })
      .catch(() => { if (active) setImportError('Imported fonts could not be loaded.'); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!playing) return;
    let request = 0;
    const start = performance.now();
    function draw(now: number) {
      const next = Math.floor((now - start) * 30 / 1000);
      setFrame(next);
      if (next < 120) request = requestAnimationFrame(draw);
      else setPlaying(false);
    }
    request = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(request);
  }, [playing]);
  useEffect(() => {
    localStorage.setItem(preferenceKey, JSON.stringify(preferences));
  }, [preferences]);

  const settings = value ?? defaultTypography;
  const key = choiceKeys[library];
  const libraryItems = library === 'Fonts' ? [...fonts, ...imported] : libraries[library];
  const categories = [...new Set(libraryItems.map((item) => item.category))].sort();
  const collection = mode === 'favorites' ? preferences.favorites : preferences.recent;
  const items = libraryItems.filter(({ id, name, category }) => (!filter || category === filter) &&
    (mode === 'all' || collection.includes(`${library}:${id}`)) && name.toLowerCase().includes(query.trim().toLowerCase()));
  if (mode === 'recent') items.sort((a, b) => collection.indexOf(`${library}:${a.id}`) - collection.indexOf(`${library}:${b.id}`));
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const active = Math.min(page, pageCount - 1);
  const { width, height } = dimensions[format];
  const suggestion = suggestTypography(title, category, format === 'portrait');
  const plan = titleLayout({ settings, title, label: 'Y4 Video Studio', category,
    imported, box: { x: 8, y: 17, w: 84, h: 65 }, width, height, scale: 0.28, motion: 100 });
  const previewStyle = { width: width * .28, height: height * .28, maxWidth: '100%', position: 'relative',
    background: '#fff', outline: '1px solid #b6cedb', marginBlock: 12, overflow: 'hidden' } satisfies CSSProperties;
  const apply = (patch: Partial<TypographySettings>) => change({ ...settings, ...patch });

  function select(option: string) {
    const id = `${library}:${option}`;
    apply({ [key]: option });
    setPreferences((p) => ({ ...p, recent: [id, ...p.recent.filter((item) => item !== id)].slice(0, 20) }));
  }

  async function importFont() {
    setImporting(true);
    setImportError('');
    try {
      const result = await window.studioDesign.importFont({ authorized });
      if (!result) return;
      setImported((list) => [...list.filter(({ id }) => id !== result.id), result]);
      select(result.id);
      setAuthorized(false);
    } catch (error) {
      setImportError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Font import failed.');
    } finally { setImporting(false); }
  }

  return <div className="typography-workbench">
    <div className="actions">
      <button type="button" className="secondary" disabled={disabled} onClick={() => apply({ design: 'automatic' })}>Use automatic typography</button>
      <button type="button" className="secondary" disabled={disabled || !value} onClick={() => change(undefined)}>Reset typography</button>
      <button type="button" className="secondary" disabled={disabled || library !== 'Designs' || !items.length}
        onClick={() => select(items[Math.floor(Math.random() * items.length)].id)}>Choose random text design</button>
    </div>
    <p className="muted">Suggested design · {textDesigns.find(({ id }) => id === suggestion)?.name}</p>
    <div style={previewStyle} aria-label={`${format} typography preview`}><StyledTitle plan={plan} frame={frame} encoded={false} /></div>
    <button type="button" className="secondary" disabled={playing} onClick={() => { setFrame(0); setPlaying(true); }}>Play text animation</button>
    <div className="actions">
      <label>Typography library<select value={library} onChange={(event) => {
        setLibrary(event.target.value as Library); setPage(0); setFilter(''); setQuery('');
      }}>{Object.keys(libraries).map((name) => <option key={name}>{name}</option>)}</select></label>
      <label>Search typography<input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
      <label>Typeface category<select value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0); }}>
        <option value="">All categories</option>{categories.map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <label>Collection<select value={mode} onChange={(event) => { setMode(event.target.value); setPage(0); }}>
        <option value="all">Browse</option><option value="favorites">Favorites</option><option value="recent">Recently used</option>
      </select></label>
    </div>
    {library === 'Fonts' && <div className="actions">
      <label><input type="checkbox" checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} />
        I have permission to use this font in my videos</label>
      <button type="button" className="secondary" disabled={disabled || importing || !authorized} onClick={() => void importFont()}>
        Import font</button>
    </div>}
    {importError && <p role="alert">{importError}</p>}
    <div className="typography-gallery design-gallery">
      {items.slice(active * pageSize, (active + 1) * pageSize).map(({ id, name, category }) => {
        const token = `${library}:${id}`;
        const favorite = preferences.favorites.includes(token);
        return <div className="design-gallery-item" key={id}>
          <button type="button" className="design-choice" disabled={disabled} aria-pressed={settings[key] === id} onClick={() => select(id)}>
            <strong>{name}</strong><small>{category}</small>
          </button>
          <button type="button" className="secondary design-favorite" aria-label={`Favorite ${name}`} aria-pressed={favorite}
            onClick={() => setPreferences((p) => ({ ...p, favorites: favorite ? p.favorites.filter((x) => x !== token) : [token, ...p.favorites].slice(0, 500) }))}>
            {favorite ? '★' : '☆'}
          </button>
        </div>;
      })}
    </div>
    {!items.length && <p role="status">No matching typography choices.</p>}
    {pageCount > 1 && <div className="actions">
      <button type="button" className="secondary" disabled={!active} onClick={() => setPage(active - 1)}>Previous typography</button>
      <span>Page {active + 1} of {pageCount}</span>
      <button type="button" className="secondary" disabled={active + 1 === pageCount} onClick={() => setPage(active + 1)}>Next typography</button>
    </div>}
    <details>
      <summary>Text controls</summary>
      <div className="actions">
        {(Object.keys(fields) as (keyof typeof fields)[]).map((field) => <label key={field}>{fields[field][0]}
          <input type="number" disabled={disabled} min={numericRules[field][0]} max={numericRules[field][1]}
            value={settings[field] ?? fields[field][1]} onChange={(event) => {
              const amount = event.target.valueAsNumber;
              if (Number.isInteger(amount) && amount >= numericRules[field][0] && amount <= numericRules[field][1]) apply({ [field]: amount });
            }} />
        </label>)}
        <label>Text alignment<select disabled={disabled} value={settings.align ?? ''} onChange={(e) =>
          apply({ align: (e.target.value || undefined) as TypographySettings['align'] })}>
          <option value="">Preset alignment</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
        </select></label>
        <label>Text position<select disabled={disabled} value={settings.position ?? 'center'} onChange={(e) =>
          apply({ position: e.target.value as TypographySettings['position'] })}>
          <option value="top">Top</option><option value="center">Center</option><option value="bottom">Bottom</option>
        </select></label>
        {(['outline', 'shadow', 'highlight', 'panel'] as const).map((key) => <label key={key}>
          <input type="checkbox" disabled={disabled} checked={settings[key] ?? false} onChange={(event) => apply({ [key]: event.target.checked })} />
          {key === 'panel' ? 'Background panel' : key[0].toUpperCase() + key.slice(1)}
        </label>)}
        <label>Text color<input type="color" disabled={disabled} value={settings.color ?? '#10283e'} onChange={(e) => apply({ color: e.target.value })} /></label>
        <label>Gradient end<input type="color" disabled={disabled} value={settings.gradient ?? '#175c7d'} onChange={(e) => apply({ gradient: e.target.value })} /></label>
        <label>Font pairing<select disabled={disabled} value={settings.pairing ?? ''} onChange={(e) => apply({ pairing: e.target.value || undefined })}>
          <option value="">Preset pairing</option>{[...fonts, ...imported].map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
      </div>
    </details>
  </div>;
}
