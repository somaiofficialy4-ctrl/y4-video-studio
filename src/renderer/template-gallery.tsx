import { useState, type ReactNode } from 'react';
import { catalog, categories, filterCatalog, type DesignCategory, type Engine, type TemplateId } from '../design/catalog.ts';

const engines = ['All Templates', 'Remotion', 'HyperFrames'] as const;
const lists = ['Browse', 'Favorites', 'Recently used', 'Recommended'] as const;
const pageSize = 12;

export function TemplateGallery({ selected, favorite, recent, recommended, disabled, choose, toggleFavorite, thumbnail }: {
  selected: TemplateId;
  favorite: TemplateId[];
  recent: TemplateId[];
  recommended: { id: TemplateId; reason: string }[];
  disabled: boolean;
  choose: (id: TemplateId) => void;
  toggleFavorite: (id: TemplateId, favorite: boolean) => void;
  thumbnail: (id: TemplateId) => ReactNode;
}) {
  const [engine, setEngine] = useState<Engine>();
  const [list, setList] = useState<typeof lists[number]>('Browse');
  const [category, setCategory] = useState<DesignCategory>();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const options = filterCatalog({ engine, category, search });
  const results = list === 'Browse' ? options : (list === 'Favorites' ? favorite : list === 'Recently used' ? recent : recommended.map(({ id }) => id))
    .flatMap((id) => options.filter((entry) => entry.id === id));
  const pageCount = Math.max(1, Math.ceil(results.length / pageSize));
  const index = Math.min(page, pageCount - 1);
  const alternatives = results.filter(({ id }) => id !== selected);

  return <>
    <div className="actions" role="group" aria-label="Template engine">
      {engines.map((option) => <button type="button" key={option} className="secondary"
        aria-pressed={option === (engine ?? 'All Templates')} onClick={() => {
          setEngine(option === 'All Templates' ? undefined : option); setPage(0);
        }}>{option} <span aria-hidden="true">({option === 'All Templates' ? catalog.length : catalog.filter(({ engine }) => engine === option).length})</span></button>)}
    </div>
    <div className="actions" role="group" aria-label="Template collection">
      {lists.map((option) => <button type="button" key={option} className="secondary"
        aria-pressed={option === list} onClick={() => { setList(option); setPage(0); }}>{option}</button>)}
    </div>
    <div className="actions">
      <label>Template search <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} /></label>
      <label>Category <select value={category ?? ''} onChange={(event) => {
        setCategory(categories.find((option) => option === event.target.value)); setPage(0);
      }}><option value="">All categories</option>{categories.map((option) => <option key={option}>{option}</option>)}</select></label>
      <button type="button" className="secondary" disabled={disabled || !alternatives.length}
        onClick={() => choose(alternatives[Math.floor(Math.random() * alternatives.length)].id)}>Choose random template</button>
    </div>
    {results.length ? <div className="design-gallery" aria-label="Template gallery">
      {results.slice(index * pageSize, (index + 1) * pageSize).map(({ id, name, engine, description, category }) => {
        const saved = favorite.includes(id);
        return <div key={id} className="design-gallery-item">
          <button type="button" disabled={disabled} className="design-choice" aria-pressed={id === selected} onClick={() => choose(id)}>
            {thumbnail(id)}
            <strong>{name}</strong>
            <small>{engine} · {category}</small>
            <small>{list === 'Recommended' ? recommended.find((item) => item.id === id)?.reason : description}</small>
          </button>
          <button type="button" className="secondary design-favorite" disabled={disabled} aria-pressed={saved}
            aria-label={`${saved ? 'Remove' : 'Add'} ${name} ${saved ? 'from' : 'to'} favorites`}
            onClick={() => toggleFavorite(id, !saved)}>{saved ? '★' : '☆'}</button>
        </div>;
      })}
    </div> : <p role="status">No templates match the selected collection and filters.</p>}
    {pageCount > 1 && <div className="actions">
      <button type="button" className="secondary" disabled={index === 0} onClick={() => setPage(index - 1)}>Previous templates</button>
      <span>Page {index + 1} of {pageCount}</span>
      <button type="button" className="secondary" disabled={index + 1 === pageCount} onClick={() => setPage(index + 1)}>Next templates</button>
    </div>}
  </>;
}
