import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dimensions, type Format } from '../src/design/contracts.ts';
import { StudioDatabase } from '../src/main/database.ts';
import { checkMaster } from '../src/main/export/verify.ts';

function master(orientation: Format) {
  return {
    streams: [
      { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p', ...dimensions[orientation],
        avg_frame_rate: '30/1', r_frame_rate: '30/1', nb_read_frames: '1800', duration: '60.000000', start_time: '0.000000' },
      { codec_type: 'audio', codec_name: 'aac', duration: '58.000000', start_time: '0.000000' },
    ],
    format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '60.000000' },
  };
}

test('master verification enforces orientation, exact runtime, decoded frames, H.264 and approved AAC duration', () => {
  for (const orientation of ['landscape', 'portrait'] as const) {
    assert.doesNotThrow(() => checkMaster(master(orientation), orientation, 58));
  }
  const fullRange = master('landscape');
  Object.assign(fullRange.streams[0], { pix_fmt: 'yuvj420p' });
  assert.doesNotThrow(() => checkMaster(fullRange, 'landscape', 58));
  assert.throws(() => checkMaster(master('landscape'), 'portrait', 58), /video size/);
  for (const [key, value] of Object.entries({ r_frame_rate: '60/1', avg_frame_rate: '30000/1001', nb_read_frames: '1799',
    codec_name: 'hevc', pix_fmt: 'yuv422p', duration: '59.999000', start_time: '0.023000' })) {
    const metadata = master('landscape');
    Object.assign(metadata.streams[0], { [key]: value });
    assert.throws(() => checkMaster(metadata, 'landscape', 58), /video size/);
  }
  assert.throws(() => checkMaster(master('portrait'), 'portrait', 57.7), /narration duration/);
  const overlap = master('portrait');
  overlap.streams[1].duration = '58.008000';
  assert.throws(() => checkMaster(overlap, 'portrait', 58), /narration duration/);
  const metadata = master('portrait');
  metadata.streams[1].codec_name = 'mp3';
  assert.throws(() => checkMaster(metadata, 'portrait', 58), /AAC/);
});

test('queue store permits one outstanding export across projects and retains prior jobs', (t) => {
  const studio = new StudioDatabase(':memory:');
  t.after(() => studio.close());
  const brief = { title: 'Production fixture', category: 'AI', notes: '' } as const;
  const first = studio.create(brief).id;
  const second = studio.create(brief).id;
  const insert = studio.db.prepare("INSERT INTO export_jobs VALUES (?, ?, 'approved-inputs', '/tmp', NULL, 'queued', '')");
  insert.run('first', first);
  assert.throws(() => insert.run('second', second), /UNIQUE constraint/);
  studio.db.prepare("UPDATE export_jobs SET status='running' WHERE id='first'").run();
  assert.throws(() => insert.run('second', second), /UNIQUE constraint/);
  studio.db.prepare("UPDATE export_jobs SET status='complete' WHERE id='first'").run();
  insert.run('second', second);
  assert.deepEqual(studio.db.prepare('SELECT status FROM export_jobs ORDER BY rowid').all().map((row) => row.status),
    ['complete', 'queued']);
});
