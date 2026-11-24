import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

const output = await mkdtemp(join(tmpdir(), 'y4-tests-'));
try {
  await symlink(new URL('../node_modules', import.meta.url), join(output, 'node_modules'), 'dir');
  const tests = (await readdir('tests')).filter((name) => name.endsWith('.test.ts'));
  await build({
    entryPoints: tests.map((name) => join('tests', name)),
    outdir: output,
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    target: 'node24',
    external: ['playwright-core'],
  });
  const result = spawnSync(process.execPath, [
    '--disable-warning=ExperimentalWarning', '--test', '--test-isolation=none',
    ...tests.map((name) => join(output, name.replace(/\.ts$/, '.cjs'))),
  ], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(output, { recursive: true, force: true });
}
