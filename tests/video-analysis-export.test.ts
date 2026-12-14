import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DesignService } from '../src/main/design/service.ts';

test('Analysis proxy export protects current review and existing files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'y4-analysis-'));

  try {
    const source = join(dir, 'review.mp4');
    const destination = join(dir, 'export.mp4');
    const id = '12345678-1234-1234-1234-123456789abc';
    const url = `y4-media://design/proof/${id}`;

    await writeFile(source, 'local-review-fixture');

    let current = true;

    const service = {
      productionReviewInputs: () => ({
        fingerprint: 'current-review',
        revalidate: () => {
          if (!current) throw new Error('Review changed.');
        },
      }),
      reviewedMaster: () => source,
      hasReviewRender: () => current,
      engine: {
        file: (requested: string) => ({
          path: requested === id ? source : 'unrelated-file',
        }),
      },
    } as unknown as DesignService;

    const save = (reviewUrl: string, target: string) =>
      DesignService.prototype.saveAnalysisProxy.call(
        service, 'project', 1, 'landscape', reviewUrl, target,
      );

    await assert.rejects(
      save('https://example.com/video.mp4', destination),
    );

    await assert.rejects(
      save('y4-media://design/proof/aaaaaaaa', destination),
    );

    await assert.rejects(
      save(url, join(dir, 'invalid.txt')),
    );

    assert.equal(await save(url, destination), true);

    assert.equal(
      await readFile(destination, 'utf8'),
      'local-review-fixture',
    );

    await writeFile(destination, 'existing-user-file');

    await assert.rejects(save(url, destination));

    assert.equal(
      await readFile(destination, 'utf8'),
      'existing-user-file',
    );

    current = false;

    await assert.rejects(
      save(url, join(dir, 'stale.mp4')),
    );

  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
