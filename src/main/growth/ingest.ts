import { growthMetrics, type GrowthFact } from '../../growth-contracts.ts';
import { record } from '../validation.ts';

export const columns = ['day', 'post', 'metric', 'value', 'unit', 'status', 'basis'] as const;
export const text = (input: unknown, max: number, optional = false) => {
  if (typeof input !== 'string' || input.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(input) || (!optional && !input.trim())) {
    throw new Error('A required field is missing or exceeds its allowed length.');
  }
  return input.trim();
};

export function day(input: unknown) {
  const raw = text(input, 10);
  const date = new Date(raw + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== raw) throw new Error('Use a valid YYYY-MM-DD date.');
  return raw;
}

export function fact(raw: unknown): Omit<GrowthFact, 'source' | 'recorded'> {
  const input = record(raw);
  const metric = growthMetrics.find((candidate) => candidate === input.metric);
  if (!metric) throw new Error('Choose a supported metric.');
  const status = (['observed', 'unavailable', 'withheld', 'delayed'] as const).find((candidate) => candidate === input.status);
  if (!status) throw new Error('Choose an observation status.');
  const number = typeof input.value === 'number' ? input.value : typeof input.value === 'string' && /^\d+(?:\.\d+)?$/.test(input.value) ? Number(input.value) : NaN;
  const basis = input.basis;
  if (basis !== 'daily' && basis !== 'snapshot') throw new Error('Choose daily events or cumulative snapshots.');
  if (['followers', 'audience_country', 'audience_demographic'].includes(metric) && basis !== 'snapshot') throw new Error('Follower totals and audience breakdowns are snapshots.');
  if (status === 'observed' && (!Number.isFinite(number) || number < 0 || number > Number.MAX_SAFE_INTEGER ||
      (metric === 'retention_percent' && number > 100))) throw new Error('Enter a valid nonnegative metric value.');
  if (status !== 'observed' && input.value !== '' && input.value !== null) throw new Error('Leave the value blank for unavailable data.');
  const segmented = metric === 'audience_country' || metric === 'audience_demographic';
  const unit = segmented ? text(input.unit, 40) : metric === 'estimated_revenue' ? text(input.unit, 3) : metric === 'retention_percent' ? 'percent' : metric === 'watch_minutes' ? 'minutes' : 'count';
  if (metric === 'audience_country' && !/^[A-Z]{2}$/.test(unit)) throw new Error('Use a two-letter country code.');
  if (metric === 'estimated_revenue' && !/^[A-Z]{3}$/.test(unit)) throw new Error('Enter a three-letter currency code.');
  return { day: day(input.day), post: text(input.post ?? '', 160, true), metric, value: status === 'observed' ? number : null, unit, status, basis };
}

export function parseGrowthCsv(input: unknown) {
  const data = text(input, 512 * 1024).replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= data.length; i++) {
    const char = i === data.length ? '\n' : data[i];
    if (quoted) {
      if (char === '"' && data[i + 1] === '"') { value += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else value += char;
    } else if (char === ',' || char === '\n' || char === '\r') {
      row.push(value);
      value = '';
      closed = false;
      if (char !== ',') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (char === '\r' && data[i + 1] === '\n') i++;
        if (rows.length > 2001) throw new Error('Import up to 2,000 observations at a time.');
      }
    } else if (char === '"' && !value && !closed) quoted = true;
    else if (closed || char === '"') throw new Error('Invalid CSV quoting.');
    else value += char;
  }
  if (quoted || rows.length < 2 || rows[0].join(',') !== columns.join(',')) throw new Error('Use the displayed CSV header and include at least one observation.');
  const keys = new Set<string>();
  return rows.slice(1).map((cells, index) => {
    try {
      if (cells.length !== columns.length) throw new Error('Incorrect column count.');
      const entry = fact(Object.fromEntries(columns.map((key, i) => [key, cells[i]])));
      const key = JSON.stringify([entry.day, entry.post, entry.metric, entry.unit, entry.basis]);
      if (keys.has(key)) throw new Error('Duplicate observation in this file.');
      keys.add(key);
      return entry;
    } catch (error) {
      throw new Error(`CSV row ${index + 2}. ${error instanceof Error ? error.message : 'Invalid observation.'}`);
    }
  });
}

export function csvCell(value: unknown) {
  const raw = String(value ?? '');
  return '"' + (/^\s*[=+@-]/.test(raw) ? "'" + raw : raw).replaceAll('"', '""') + '"';
}
