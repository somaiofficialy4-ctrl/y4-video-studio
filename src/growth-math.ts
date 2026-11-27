import type { GrowthFact } from './growth-contracts.ts';

function bucket(day: string, period: string) {
  if (period === 'year') return day.slice(0, 4);
  if (period === 'month') return day.slice(0, 7);
  if (period === 'week') {
    const monday = new Date(day + 'T00:00:00Z');
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    return monday.toISOString().slice(0, 10);
  }
  return day;
}

export function growthSeries(facts: GrowthFact[], period: string) {
  const groups = new Map<string, { key: string; unit: string; value: number; coverage: number; last: string }>();
  for (const fact of facts) {
    if (fact.value === null) continue;
    const group = bucket(fact.day, period);
    const key = [group, fact.unit, fact.basis].join(' · ');
    const row = groups.get(key) ?? { key, unit: fact.unit, value: 0, coverage: 0, last: '' };
    if (fact.basis === 'snapshot' || fact.metric === 'retention_percent' || fact.metric === 'reach') {
      if (fact.day >= row.last) { row.value = fact.value; row.last = fact.day; }
    } else row.value += fact.value;
    row.coverage++;
    groups.set(key, row);
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export function engagement(facts: GrowthFact[]) {
  const byDay = new Map<string, Map<string, number>>();
  for (const row of facts) {
    if (row.value === null || row.basis !== 'daily') continue;
    const values = byDay.get(row.day) ?? new Map();
    values.set(row.metric, row.value);
    byDay.set(row.day, values);
  }
  let views = 0;
  let interactions = 0;
  let days = 0;
  for (const values of byDay.values()) {
    const [v, l, c, s] = ['views', 'likes', 'comments', 'shares'].map((key) => values.get(key));
    if (v === undefined || l === undefined || c === undefined || s === undefined) continue;
    views += v;
    interactions += l + c + s;
    days++;
  }
  return views > 0 ? { views, interactions, days, percent: 100 * interactions / views } : undefined;
}

export function comparablePosts(facts: GrowthFact[]) {
  const posts = new Map<string, { id: string; total: number; days: string[] }>();
  for (const row of facts) {
    if (!row.post || row.metric !== 'views' || row.basis !== 'daily' || row.value === null) continue;
    const post = posts.get(row.post) ?? { id: row.post, total: 0, days: [] };
    post.total += row.value;
    post.days.push(row.day);
    posts.set(row.post, post);
  }
  const candidates = [...posts.values()];
  const window = candidates[0]?.days.sort().join(',');
  if (candidates.length < 2 || candidates.some((item) => item.days.length !== candidates[0].days.length || item.days.sort().join(',') !== window)) return [];
  return candidates.sort((a, b) => b.total - a.total || a.id.localeCompare(b.id)).slice(0, 5);
}

export function monthlyChange(facts: GrowthFact[]) {
  const daily = facts.filter((row) => row.basis === 'daily' && row.value !== null && row.metric !== 'reach' && row.metric !== 'retention_percent');
  const months = [...new Set(daily.map((row) => row.day.slice(0, 7)))].sort();
  const [previous, current] = months.slice(-2);
  if (!previous || !current || new Set(daily.map((row) => row.unit)).size !== 1) return undefined;
  const next = new Date(previous + '-01T00:00:00Z');
  next.setUTCMonth(next.getUTCMonth() + 1);
  if (next.toISOString().slice(0, 7) !== current) return undefined;
  const sum = (month: string) => {
    const rows = daily.filter((row) => row.day.startsWith(month));
    return { days: rows.map((row) => row.day.slice(8)).sort().join(','), value: rows.reduce((total, row) => total + (row.value ?? 0), 0), count: rows.length };
  };
  const before = sum(previous);
  const after = sum(current);
  if (before.days !== after.days) return undefined;
  return { previous, current, days: before.count, before: before.value, after: after.value,
    percent: before.value > 0 ? 100 * (after.value - before.value) / before.value : null };
}

export function observedKeywords(notes: { title: string; notes: string }[]) {
  const words = new Map<string, number>();
  for (const note of notes) {
    const tags = (note.title + ' ' + note.notes).match(/#[\p{L}\p{N}_]{2,40}/gu) ?? [];
    for (const tag of new Set(tags.map((value) => value.toLocaleLowerCase()))) words.set(tag, (words.get(tag) ?? 0) + 1);
  }
  return [...words].sort(([first, a], [second, b]) => b - a || first.localeCompare(second)).slice(0, 12);
}

export function postingHypotheses(tests: import('./growth-contracts.ts').PostingTest[]) {
  const cohorts = new Map<string, Map<number, number[]>>();
  for (const item of tests) {
    const hour = Number(item.published.slice(11, 13));
    const slot = 4 * Math.floor(hour / 4);
    const times = cohorts.get(item.cohort) ?? new Map<number, number[]>();
    const values = times.get(slot) ?? [];
    values.push(item.views);
    times.set(slot, values);
    cohorts.set(item.cohort, times);
  }
  return [...cohorts].flatMap(([cohort, times]) => {
    const ranked = [...times].filter(([, values]) => values.length >= 3).map(([hour, values]) => {
      values.sort((a, b) => a - b);
      const median = (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
      return { hour, observations: values.length, median };
    }).sort((a, b) => b.median - a.median || a.hour - b.hour);
    if (ranked.length < 2 || ranked[0].median <= ranked[1].median) return [];
    return [{ cohort, leading: ranked[0], next: ranked[1] }];
  });
}
