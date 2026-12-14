import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = mkdtempSync(join(tmpdir(), 'perf-cli-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
const cli = fileURLToPath(new URL('../cli.js', import.meta.url));

function report(plan, enforce) {
  const dir = mkdtempSync(join(root, 'report-'));
  const eventFile = join(dir, 'event.json');
  const planFile = join(dir, 'plan.json');
  const results = join(dir, 'results');
  mkdirSync(results);
  writeFileSync(eventFile, JSON.stringify({
    repository: { full_name: 'example/milo' },
    pull_request: { number: 1, head: { sha: '1234567' } },
  }));
  writeFileSync(planFile, JSON.stringify(plan));
  const child = spawnSync(process.execPath, [cli, 'report'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_TOKEN: '',
      GITHUB_EVENT_PATH: eventFile,
      GITHUB_STEP_SUMMARY: '',
      GITHUB_RUN_ID: '',
      PERF_PLAN: planFile,
      PERF_RESULTS_DIR: results,
      PERF_OUT_DIR: dir,
      PERF_ENFORCE: String(enforce),
    },
  });
  assert.ifError(child.error);
  return { ...child, report: JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) };
}

describe('report CLI enforcement', () => {
  it('blocks incomplete verification only when enforcement is enabled', () => {
    const plan = {
      status: 'measure',
      repository: 'example/milo',
      pullRequest: 1,
      entries: [{ id: 'missing', label: 'Missing', kind: 'compare', url: 'https://www.adobe.com/' }],
      pages: [],
    };
    [true, false].forEach((enforce) => {
      const result = report(plan, enforce);
      assert.equal(result.status, enforce ? 1 : 0, result.stderr);
      assert.equal(result.report.status, 'inconclusive');
      assert.match(result.stdout, /no measurement was uploaded/);
      if (enforce) assert.match(result.stdout, /not a confirmed regression/);
    });
  });

  it('does not block an intentionally skipped non-runtime change', () => {
    const result = report({ status: 'skip', changed: [], entries: [], pages: [] }, true);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.report.status, 'skipped');
  });
});
