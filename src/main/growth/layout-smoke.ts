import type { BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { millisecondsPerDay, type LivePlatform, type UnifiedView } from '../../unified-analytics.ts';

export function analyticsLayoutFixture(): UnifiedView {
  const now = Date.now();
  const day = (value: number) => new Date(value).toISOString().slice(0, 10);
  const platforms: LivePlatform[] = ['YouTube', 'Facebook', 'Instagram'];
  return { enabled: true, automatic: true, minutes: 30, locked: [], busy: false, accounts: platforms.map((platform, index) => {
    const values = [2680, 1710, 915];
    const trends = [18, 24, -6];
    const baseline = values[index];
    const increments = trends[index];
    const audience = Array.from({ length: 12 }, (_, step) => ({ observed: now - (11 - step) * millisecondsPerDay,
      value: baseline + step * increments + (step % 3 - 1) * 11 }));
    return {
      id: 'layout-' + index, platform, label: ['Layout fixture channel', 'Layout fixture Page', 'Layout fixture profile'][index],
      expires: index === 0 ? now + 4 * millisecondsPerDay : undefined, status: index === 2 ? 'throttled' : 'connected', audience,
      deferred: index === 0 ? undefined : { reason: index === 1 ? 'cache' : 'cooldown', until: now + 180_000 },
      snapshot: {
        observed: now, audience: audience.at(-1)!.value, from: day(now - 11 * millisecondsPerDay), to: day(now),
        postBasis: index === 0 ? 'period views' : 'recent post totals',
        rows: [{ metric: index === 0 ? 'views' : 'reach', basis: 'day', day: day(now), value: index === 0 ? 2410 : 702 }],
        posts: [{ id: 'layout-video-' + index, label: ['Studio workflow walkthrough', 'Desktop editing tutorial', 'Before and after editing'][index],
          day: day(now), views: index === 0 ? 2410 : null, reactions: index === 1 ? 123 : undefined,
          likes: index === 2 ? 81 : null, comments: index === 0 ? null : 7, shares: index === 1 ? 4 : null }],
      },
    };
  }) };
}

export async function verifyAnalyticsLayout(window: BrowserWindow, directory: string) {
  mkdirSync(directory, { recursive: true });
  await window.webContents.executeJavaScript(`
    (async () => {
      [...document.querySelectorAll('.sidebar button')].find((button) => button.textContent.trim() === 'Growth & Analytics').click();
      const wait = (condition) => new Promise((resolve, reject) => {
        const deadline = Date.now() + 6000;
        const check = () => condition() ? resolve() : Date.now() > deadline ? reject(new Error('Layout fixture did not render')) : setTimeout(check, 40);
        check();
      });
      await wait(() => document.querySelectorAll('.ga-chart circle').length >= 3 ||
        document.querySelector('.ga-header')?.textContent.includes('3 connected'));
      [...document.querySelectorAll('.ga-range button')].find((button) => button.textContent.trim() === '90 days').click();
      await wait(() => document.querySelectorAll('.ga-chart circle').length >= 36);
      if (!document.body.textContent.includes('Refresh deferred · cached data') ||
          !document.body.textContent.includes('Refresh deferred · provider cooldown')) throw new Error('Refresh decisions are missing from the dashboard.');
      const badge = document.createElement('small');
      badge.textContent = 'Layout test fixture · simulated observations';
      document.querySelector('.ga-header > div').appendChild(badge);
      const legend = document.querySelector('.ga-legend button');
      legend.click();
      await wait(() => legend.getAttribute('aria-pressed') === 'false');
      legend.click();
      await wait(() => legend.getAttribute('aria-pressed') === 'true');
      const point = document.querySelector('.ga-chart circle');
      point.focus();
      await wait(() => document.querySelector('.ga-chart-caption').textContent.includes('YouTube'));
      point.blur();
      window.scrollTo(0, 0);
    })()
  `);
  for (const [width, height, columns] of [[1366, 768, 4], [1600, 900, 4], [1920, 1080, 4], [900, 768, 2], [600, 768, 1]]) {
    window.setContentSize(width, height);
    const layout = await window.webContents.executeJavaScript(`
      new Promise((resolve) => setTimeout(() => {
        const kpis = document.querySelector('.ga-kpis');
        const cards = [...kpis.children].map((card) => {
          const box = card.getBoundingClientRect();
          return { left: box.left, top: box.top, right: box.right, height: box.height };
        });
        const firstRow = cards.filter((card) => card.top === cards[0].top);
        resolve({ width: innerWidth, height: innerHeight, scroll: document.documentElement.scrollWidth,
          columns: firstRow.length, equal: firstRow.every((card) => Math.abs(card.height - firstRow[0].height) < 1),
          right: Math.max(...cards.map((card) => card.right)) });
      }, 100))
    `);
    if (layout.width !== width || layout.height !== height || layout.scroll > width || layout.right > width ||
        layout.columns !== columns || !layout.equal) throw new Error('Analytics layout failed: ' + JSON.stringify(layout));
    if (columns === 4) {
      const screenshot = await window.webContents.capturePage();
      writeFileSync(join(directory, `analytics-${width}x${height}.png`), screenshot.toPNG());
    }
    console.log(`Analytics layout verified ${width} × ${height}, ${columns} KPI columns and no horizontal document overflow.`);
  }
}
