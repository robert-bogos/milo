import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  REPORT_MARKER, classifyChanges, classifyPage, confirmVerdict, evaluateResult, libsPaths,
  loadConfig, measurementEntries, parseDemoUrls, parseNameStatus, renderReport, validateDemoUrl,
} from '../core.js';

const config = loadConfig();
const WWW = 'https://www.adobe.com';
const MILO = 'https://main--milo--adobecom.aem.live';

function run(variant, pair, metrics = {}, benchmarkIndex = 1000) {
  return {
    variant,
    pair,
    ok: true,
    benchmarkIndex,
    metrics: { lcp: 3000, cls: 0.01, tbt: 300, fcp: 1500, ...metrics },
  };
}

function compareResult(before, after, extra = {}) {
  return {
    id: 'page',
    kind: 'compare',
    gate: true,
    runs: before.flatMap((metrics, i) => [run('a', i, metrics), run('b', i, after[i])]),
    ...extra,
  };
}

const lcps = [3000, 3100, 2950, 3050, 3020, 2980, 3010];

describe('demo pages', () => {
  it('reads labelled demo URLs from the PR description', () => {
    const body = [
      '- Before: https://main--milo--adobecom.aem.page/?martech=off',
      '- Demo: https://www.adobe.com/products/photoshop.html.',
      '* **Demo URL:** [page](https://main--milo--adobecom.aem.live/drafts/perf/demo)',
      'Performance demo: https://www.adobe.com/products/photoshop.html',
      'Demo page: https://business.adobe.com/',
      'The demo is great: no URL here',
      '- Demo: https://www.adobe.com/<page>.html',
    ].join('\r\n');
    assert.deepEqual(parseDemoUrls(body), [
      'https://www.adobe.com/products/photoshop.html',
      'https://main--milo--adobecom.aem.live/drafts/perf/demo',
      'https://business.adobe.com/',
    ]);
    assert.deepEqual(parseDemoUrls(null), []);
  });

  it('accepts production pages and published Milo pages, whose /libs/ can be swapped', () => {
    assert.deepEqual(
      validateDemoUrl(`${WWW}/products/photoshop.html?milolibs=foo&martech=off#top`),
      { url: `${WWW}/products/photoshop.html` },
    );
    assert.deepEqual(validateDemoUrl(`${MILO}/drafts/perf/demo`), { url: `${MILO}/drafts/perf/demo` });
    assert.match(validateDemoUrl('https://main--milo--adobecom.aem.page/drafts/x').error, /publish the page/);
    assert.match(validateDemoUrl('https://main--da-cc--adobecom.aem.live/x').error, /another host/);
    assert.match(validateDemoUrl('https://www.stage.adobe.com/x').error, /another host/);
    assert.match(validateDemoUrl('http://www.adobe.com/x').error, /https/);
    assert.match(validateDemoUrl('https://www.adobe.com:8443/x').error, /port/);
    assert.match(validateDemoUrl('https://www.adobe.com.example.com/x').error, /production \*\.adobe\.com/);
    assert.match(validateDemoUrl('https://adobe.com/x').error, /production \*\.adobe\.com/);
    assert.match(validateDemoUrl('www.adobe.com').error, /not a valid URL/);
  });
});

describe('changed files', () => {
  it('parses name-status output, including renames', () => {
    assert.deepEqual(parseNameStatus('M\tlibs/a.js\nR100\tlibs/old.js\tlibs/new.js\n'), [
      { status: 'M', path: 'libs/a.js' },
      { status: 'R', path: 'libs/new.js', previousPath: 'libs/old.js' },
    ]);
  });

  it('keeps runtime libs files and detects blocks that did not exist at the merge base', () => {
    const changes = classifyChanges([
      { status: 'M', path: 'libs/utils/utils.js' },
      { status: 'A', path: 'libs/blocks/New-Block/New-Block.js' },
      { status: 'A', path: 'libs/c2/blocks/fresh/fresh.js' },
      { status: 'A', path: 'libs/blocks/marquee/marquee.js' },
      { status: 'R', path: 'libs/features/b.js', previousPath: 'libs/features/a.js' },
      { status: 'M', path: 'libs/blocks/marquee/README.md' },
      { status: 'M', path: 'libs/.eslintrc.js' },
      { status: 'M', path: 'libs/blocks/marquee/test/marquee.test.js' },
      { status: 'M', path: 'test/blocks/marquee/marquee.test.js' },
      { status: 'M', path: 'nala/blocks/marquee.test.js' },
    ], { blockExistedAtBase: (dir) => dir === 'libs/blocks/marquee' });
    // Repository paths keep their case (to read the files); URL paths are lowercase.
    assert.deepEqual(changes.files, [
      'libs/utils/utils.js',
      'libs/blocks/New-Block/New-Block.js',
      'libs/c2/blocks/fresh/fresh.js',
      'libs/blocks/marquee/marquee.js',
      'libs/features/b.js',
      'libs/features/a.js',
    ]);
    assert.deepEqual(changes.paths, [
      '/libs/utils/utils.js',
      '/libs/blocks/new-block/new-block.js',
      '/libs/c2/blocks/fresh/fresh.js',
      '/libs/blocks/marquee/marquee.js',
      '/libs/features/b.js',
      '/libs/features/a.js',
    ]);
    assert.deepEqual(changes.newBlocks, ['New-Block', 'fresh']);
  });
});

describe('page discovery', () => {
  const libs = (origin, ...paths) => paths.map((path) => `${origin}${path}`);
  const page = (discovery, changedPaths, extra = {}) => classifyPage({
    discovery,
    origin: WWW,
    changedPaths,
    ...extra,
  });
  const marquee = '/libs/blocks/marquee/marquee.js';

  it('measures pages that load a changed file from their own host', () => {
    const discovery = { ok: true, libs: libs(WWW, '/libs/utils/utils.js', marquee) };
    assert.deepEqual(page(discovery, [marquee, '/libs/blocks/tabs/tabs.js']), { status: 'measure', hits: [marquee] });
    assert.deepEqual(page(discovery, ['/libs/blocks/tabs/tabs.js']), { status: 'unaffected', hits: [] });
  });

  it('reports pages whose changed files cannot be swapped in', () => {
    assert.deepEqual(page({ ok: false, error: 'boom' }, []), { status: 'error', reason: 'boom', hits: [] });
    assert.equal(page({ ok: true, libs: [] }, []).reason, 'did not load Milo');
    const otherHost = { ok: true, libs: libs(MILO, '/libs/utils/utils.js') };
    assert.equal(page(otherHost, ['/libs/utils/utils.js']).reason, `loads Milo from ${MILO}, not from ${WWW}`);
    const mixed = {
      ok: true,
      libs: [...libs(WWW, '/libs/utils/utils.js'), ...libs('https://milo.adobe.com', marquee)],
    };
    assert.equal(page(mixed, [marquee]).reason, `loads ${marquee} from another host`);
    const image = { ok: true, libs: libs(WWW, '/libs/utils/utils.js', '/libs/img/logo.png') };
    const unsupported = ['/libs/img/logo.png'];
    assert.match(page(image, unsupported, { unsupported }).reason, /cannot be swapped in/);
    assert.equal(page(image, [...unsupported, '/libs/utils/utils.js'], { unsupported }).status, 'measure');
  });

  it('keeps only /libs/ files from the page host', () => {
    const urls = [`${WWW}/libs/Utils/utils.js`, 'https://milo.adobe.com/libs/x.js', `${WWW}/blocks/x.js`, 'not a url'];
    assert.deepEqual(libsPaths(urls, WWW), ['/libs/utils/utils.js']);
  });
});

describe('evaluateResult', () => {
  it('distinguishes small shifts on either side of the practical thresholds', () => {
    [0.099, 0.1, 0.1001, 0.101, 0.105, 0.11].forEach((shift) => {
      const before = lcps.map(() => ({ lcp: 3000, cls: 0 }));
      const after = before.map(() => ({ lcp: 3000 + 3000 * shift, cls: 0 }));
      const verdict = evaluateResult(compareResult(before, after), config);
      assert.equal(verdict.status, shift > 0.1 ? 'fail' : 'pass', `LCP shift ${shift}`);
    });
    [0.005, 0.005001].forEach((cls) => {
      const before = lcps.map(() => ({ lcp: 3000, cls: 0 }));
      const after = before.map(() => ({ lcp: 3000, cls }));
      assert.equal(
        evaluateResult(compareResult(before, after), config).status,
        cls > config.metrics.cls.absolute ? 'fail' : 'pass',
        `CLS shift ${cls}`,
      );
    });
  });

  it('fails a consistent LCP slowdown above the threshold', () => {
    const verdict = evaluateResult(compareResult(
      lcps.map((lcp) => ({ lcp })),
      lcps.map((lcp) => ({ lcp: lcp * 1.2 })),
    ), config);
    assert.equal(verdict.status, 'fail');
    assert.deepEqual(verdict.regressed, ['lcp']);
    assert.equal(verdict.metrics.lcp.p, 1 / 128);
  });

  it('passes when a single noisy pair causes the slowdown', () => {
    const verdict = evaluateResult(compareResult(
      lcps.map((lcp) => ({ lcp })),
      lcps.map((lcp, i) => ({ lcp: i === 3 ? lcp + 5000 : lcp - 20 })),
    ), config);
    assert.equal(verdict.metrics.lcp.delta, -20);
    assert.equal(verdict.metrics.lcp.significant, false);
    assert.equal(verdict.status, 'pass');
  });

  it('fails a regression that a single outlier load hides from the mean', () => {
    // One 26 s "before" load makes the mean LCP 35% faster; the other 9 pairs are 15% slower.
    const tenPairs = [...lcps, 3040, 2990, 3060];
    const verdict = evaluateResult(compareResult(
      tenPairs.map((lcp, i) => ({ lcp: i === 0 ? 26000 : lcp })),
      tenPairs.map((lcp) => ({ lcp: lcp * 1.15 })),
    ), config);
    assert.equal(verdict.status, 'fail');
    assert.equal(verdict.metrics.lcp.before, 3030);
    assert.equal(Math.round(verdict.metrics.lcp.relative * 100), 15);
    assert.equal(verdict.metrics.lcp.p, 43 / 1024);
  });

  it('passes a consistent slowdown below the threshold', () => {
    const verdict = evaluateResult(compareResult(
      lcps.map((lcp) => ({ lcp })),
      lcps.map((lcp) => ({ lcp: lcp * 1.05 })),
    ), config);
    assert.equal(verdict.metrics.lcp.significant, true);
    assert.equal(verdict.status, 'pass');
  });

  it('uses an absolute CLS threshold and keeps TBT informational', () => {
    const verdict = evaluateResult(compareResult(
      lcps.map((lcp) => ({ lcp })),
      lcps.map((lcp, i) => ({ lcp, cls: 0.05 + i / 1000, tbt: 900 + i })),
    ), config);
    assert.equal(verdict.status, 'fail');
    assert.deepEqual(verdict.regressed, ['cls']);
    assert.deepEqual(verdict.informational, ['tbt']);
  });

  it('only warns for reference pages', () => {
    const verdict = evaluateResult(compareResult(
      lcps.map((lcp) => ({ lcp })),
      lcps.map((lcp) => ({ lcp: lcp * 1.2 })),
      { gate: false },
    ), config);
    assert.equal(verdict.status, 'warn');
  });

  it('discards pairs measured on an unusually slow runner', () => {
    const tenPairs = [...lcps, 3040, 2990, 3060].map((lcp) => ({ lcp }));
    const result = compareResult(tenPairs, tenPairs);
    result.runs[5].benchmarkIndex = 500;
    const verdict = evaluateResult(result, config);
    assert.equal(verdict.discarded, 1);
    assert.equal(verdict.pairs, 9);
    assert.equal(verdict.status, 'pass');
  });

  it('is inconclusive without enough usable pairs', () => {
    const result = compareResult(lcps.map((lcp) => ({ lcp })), lcps.map((lcp) => ({ lcp })));
    result.runs.slice(0, 6).forEach((sample) => {
      sample.ok = false;
      sample.error = 'SI (SPEEDINDEX_OF_ZERO)';
    });
    const verdict = evaluateResult(result, config);
    assert.equal(verdict.status, 'inconclusive');
    assert.equal(verdict.reason, 'only 4 usable pairs (need 7); 3 failed: SI (SPEEDINDEX_OF_ZERO)');
    assert.equal(evaluateResult(undefined, config).status, 'inconclusive');
    assert.equal(evaluateResult({ ...result, error: 'setup' }, config).reason, 'setup');
  });

  it('requires enough finite samples for each gated metric, not just complete loads', () => {
    ['lcp', 'cls'].forEach((key) => {
      const samples = lcps.map(() => ({ [key]: null }));
      const verdict = evaluateResult(compareResult(samples, samples), config);
      assert.equal(verdict.status, 'inconclusive');
      assert.match(verdict.reason, /only 0 usable pairs \(need 7\)/);
    });
    const samples = [...lcps, 3040, 2990, 3060];
    const verdict = evaluateResult(compareResult(
      samples.map((lcp, i) => ({ lcp: i < 6 ? lcp : null })),
      samples.map((lcp, i) => ({ lcp: i < 6 ? lcp * 1.11 : null })),
    ), config);
    assert.equal(verdict.status, 'inconclusive');
    assert.equal(verdict.metrics.lcp.pairs, 6);
    assert.equal(verdict.metrics.lcp.regression, false);
  });

  it('keeps zero differences valid and does not hide an independently measured regression', () => {
    const samples = lcps.map(() => ({ cls: 0, tbt: null }));
    const unchanged = evaluateResult(compareResult(samples, samples), config);
    assert.equal(unchanged.status, 'pass');
    assert.equal(unchanged.metrics.cls.complete, true);
    assert.equal(unchanged.metrics.cls.n, 0);
    const regressed = evaluateResult(compareResult(
      lcps.map((lcp) => ({ lcp, cls: null })),
      lcps.map((lcp) => ({ lcp: lcp * 1.11, cls: null })),
    ), config);
    assert.equal(regressed.status, 'fail');
    assert.deepEqual(regressed.regressed, ['lcp']);
    assert.match(regressed.reason, /CLS: only 0 usable pairs/);
  });

  it('checks new blocks against the green bands, gating only CLS by default', () => {
    const runs = lcps.map((lcp, i) => run('b', i, { lcp: 4000, cls: 0.02, tbt: 900 }));
    const passing = evaluateResult({ id: 'demo-1', kind: 'after-only', gate: true, runs }, config);
    assert.equal(passing.status, 'pass');
    assert.deepEqual(passing.informational, ['lcp', 'tbt']);
    runs.forEach((sample) => { sample.metrics.cls = 0.2; });
    const failing = evaluateResult({ id: 'demo-1', kind: 'after-only', gate: true, runs }, config);
    assert.equal(failing.status, 'fail');
    assert.deepEqual(failing.regressed, ['cls']);
    runs.forEach((sample) => { sample.metrics.cls = null; });
    const missing = evaluateResult({ id: 'demo-1', kind: 'after-only', gate: true, runs }, config);
    assert.equal(missing.status, 'inconclusive');
    assert.match(missing.reason, /CLS: only 0 usable runs/);
  });
});

describe('confirmVerdict', () => {
  const fail = (regressed) => ({ status: 'fail', regressed });

  it('fails only when the re-run reproduces the same regression', () => {
    assert.equal(confirmVerdict(fail(['lcp']), fail(['lcp', 'cls'])).status, 'fail');
    assert.deepEqual(confirmVerdict(fail(['lcp']), fail(['lcp', 'cls'])).regressed, ['lcp']);
    const unconfirmed = confirmVerdict(fail(['lcp']), fail(['cls']));
    assert.equal(unconfirmed.status, 'pass');
    assert.deepEqual(unconfirmed.unconfirmed, ['lcp']);
    assert.equal(confirmVerdict(fail(['lcp']), { status: 'pass', regressed: [] }).status, 'pass');
  });

  it('is inconclusive when the re-run is missing or inconclusive', () => {
    assert.equal(confirmVerdict(fail(['lcp'])).status, 'inconclusive');
    assert.equal(confirmVerdict(fail(['lcp']), { status: 'inconclusive', reason: 'x' }).status, 'inconclusive');
    assert.equal(confirmVerdict({ status: 'pass', regressed: [] }).status, 'pass');
  });

  it('cannot clear a regression with a different failing metric while its samples are missing', () => {
    const first = evaluateResult(compareResult(
      lcps.map((lcp) => ({ lcp })),
      lcps.map((lcp) => ({ lcp: lcp * 1.11 })),
    ), config);
    const second = evaluateResult(compareResult(
      lcps.map(() => ({ lcp: null })),
      lcps.map(() => ({ lcp: null, cls: 0.03 })),
    ), config);
    assert.deepEqual(second.regressed, ['cls']);
    assert.equal(confirmVerdict(first, second).status, 'inconclusive');
    assert.equal(confirmVerdict(second, first).status, 'inconclusive');
  });

  it('preserves a confirmed regression even if another gated metric is incomplete', () => {
    const verdict = evaluateResult(compareResult(
      lcps.map((lcp) => ({ lcp, cls: null })),
      lcps.map((lcp) => ({ lcp: lcp * 1.11, cls: null })),
    ), config);
    assert.equal(confirmVerdict(verdict, verdict).status, 'fail');
    const missing = evaluateResult(compareResult(
      lcps.map(() => ({ lcp: null })),
      lcps.map(() => ({ lcp: null })),
    ), config);
    assert.equal(confirmVerdict(verdict, missing).status, 'inconclusive');
  });
});

describe('renderReport', () => {
  const entry = { id: 'photoshop', label: 'Photoshop', kind: 'compare', gate: true, url: `${WWW}/products/photoshop.html` };
  const plan = { status: 'measure', mergeBase: 'abcdef0123', headSha: '0123456789', entries: [entry], pages: [] };
  const failing = evaluateResult(compareResult(
    lcps.map((lcp) => ({ lcp })),
    lcps.map((lcp) => ({ lcp: lcp * 1.2 })),
    { id: 'photoshop' },
  ), config);

  it('reports a confirmed regression, the compared commits and whether it blocks', () => {
    const verdict = { ...confirmVerdict(failing, failing), id: 'photoshop', kind: 'compare' };
    const report = renderReport({ plan, verdicts: [verdict], config });
    assert.equal(report.status, 'fail');
    assert.ok(report.body.startsWith(REPORT_MARKER));
    assert.match(report.body, /### ❌ Performance regression confirmed \(report only, not blocking\)/);
    assert.match(report.body, /Before: merge base `abcdef0` · After: `0123456`/);
    assert.match(report.body, /\| \[Photoshop\]\(https:\/\/www\.adobe\.com\/products\/photoshop\.html\) \| 3,010 ms → 3,612 ms \| \+603 ms \(\+20\.02%\) \| 0\.008 \|/);
    assert.match(report.body, /Values are medians; Δ is the Hodges–Lehmann estimate/);
    assert.match(report.body, /LCP regression, confirmed by re-run/);
    assert.match(report.body, /`perf-traces-\*` artifacts/);
    assert.match(report.body, /\n- Photoshop: https:\/\/www\.adobe\.com\/products\/photoshop\.html\n/);
    assert.doesNotMatch(renderReport({ plan, verdicts: [verdict], config, enforce: true }).body, /not blocking/);
    assert.doesNotMatch(report.body, /TBT n\/a/);
  });

  it('explains a TBT that Lighthouse could not compute', () => {
    const noTbt = evaluateResult(compareResult(
      lcps.map((lcp) => ({ lcp, tbt: null })),
      lcps.map((lcp) => ({ lcp, tbt: null })),
      { id: 'photoshop' },
    ), config);
    const { body } = renderReport({ plan, verdicts: [noTbt], config });
    assert.match(body, /\| n\/a \| ✅ \|/);
    assert.match(body, /TBT n\/a: Lighthouse measures TBT up to Time to Interactive/);
  });

  it('does not round observed below- and above-limit LCP changes to the same 10.0 percent', () => {
    const samples = lcps.map(() => ({ lcp: 3000 }));
    [0.09992, 0.10017].forEach((shift) => {
      const after = samples.map(() => ({ lcp: 3000 * (1 + shift) }));
      const first = evaluateResult(compareResult(samples, after, { id: entry.id }), config);
      const verdict = confirmVerdict(first, first);
      const { body, status } = renderReport({ plan, verdicts: [verdict], config });
      assert.equal(status, shift > 0.1 ? 'fail' : 'pass');
      assert.ok(body.includes(shift > 0.1 ? '+10.02%' : '+9.99%'));
    });
  });

  it('explains unreproduced slowdowns, files that were not swapped and perf-tools warnings', () => {
    const warned = { ...failing, warnings: [{ kind: 'environment-variability', message: 'spread' }] };
    const passed = { ...confirmVerdict(warned, { status: 'pass', regressed: [] }), id: 'photoshop', kind: 'compare' };
    const report = renderReport({
      plan: {
        ...plan,
        sources: { unsupported: ['libs/img/logo.png'], deleted: ['libs/old.js'] },
        unreleased: ['libs/features/new.js'],
      },
      verdicts: [passed],
      config,
    });
    assert.equal(report.status, 'inconclusive');
    assert.match(report.body, /LCP slower, but not reproduced on re-run/);
    assert.match(report.body, /so these changes were not measured: `libs\/img\/logo\.png`/);
    assert.match(report.body, /Deleting files cannot be emulated \(production still serves them\): `libs\/old\.js`/);
    assert.match(report.body, /`libs\/features\/new\.js` is not on production yet/);
    assert.match(report.body, /Photoshop: perf-tools warned `environment-variability`: spread/);
    assert.doesNotMatch(report.body, /perf-traces/);
  });

  it('gates a demo slowdown even when an MVP requests the same changed file', () => {
    const paths = ['/libs/utils/utils.js'];
    const pages = [
      { ...entry, kind: 'mvp', status: 'measure', hits: paths },
      {
        id: 'demo-1', label: 'Targeted demo', url: `${WWW}/demo.html`, kind: 'demo', status: 'measure', hits: paths,
      },
    ];
    const entries = measurementEntries(pages);
    const samples = lcps.map((lcp) => ({ lcp }));
    const verdicts = entries.map((item) => {
      const ratio = item.id === 'demo-1' ? 1.11 : 1;
      const after = samples.map(({ lcp }) => ({ lcp: lcp * ratio }));
      const result = compareResult(samples, after, { ...item, served: paths });
      const first = evaluateResult(result, config);
      return confirmVerdict(first, first);
    });
    const reportPlan = { ...plan, changed: paths, pages, entries };
    const report = renderReport({ plan: reportPlan, verdicts, config });
    assert.equal(report.status, 'fail');
    assert.match(report.body, /Targeted demo/);
    assert.match(report.body, /LCP regression, confirmed by re-run/);
    assert.doesNotMatch(report.body, /reference only/);
  });

  it('reports incomplete changed-file coverage instead of a partial green', () => {
    const paths = ['/libs/utils/utils.js', '/libs/blocks/accordion/accordion.js'];
    const samples = lcps.map((lcp) => ({ lcp }));
    const result = compareResult(samples, samples, { id: entry.id, served: paths.slice(0, 1) });
    const partial = evaluateResult(result, config);
    const report = renderReport({ plan: { ...plan, changed: paths }, verdicts: [partial], config });
    assert.equal(report.status, 'inconclusive');
    assert.match(report.body, /Changed files not requested in any usable measurement: `\/libs\/blocks\/accordion\/accordion.js`/);
    const covered = { ...partial, served: paths };
    assert.equal(renderReport({ plan: { ...plan, changed: paths }, verdicts: [covered], config }).status, 'pass');
    const first = { ...failing, served: paths };
    const final = confirmVerdict(first, partial);
    assert.equal(renderReport({ plan: { ...plan, changed: paths }, verdicts: [final], config }).status, 'inconclusive');
  });

  it('shows qualified LCP and request diagnostics without turning boundary crossings into failures', () => {
    const samples = lcps.map((lcp) => ({ lcp }));
    const diagnostics = [
      { pair: 1, variant: 'before', lcpElement: { selector: 'h1', path: 'a' }, requestsBeforeLcp: 2 },
      {
        pair: 1,
        variant: 'after',
        lcpElement: { selector: 'img[data-label="a|`b"]', path: 'b' },
        requestsBeforeLcp: 3,
        newMiloPaths: [],
        boundaryCrossings: ['/libs/late.js'],
      },
    ];
    const result = compareResult(samples, samples, { id: entry.id, diagnostics });
    const verdict = evaluateResult(result, config);
    const report = renderReport({ plan, verdicts: [verdict], config });
    assert.equal(report.status, 'pass');
    assert.match(report.body, /<summary>LCP elements and network diagnostics<\/summary>/);
    assert.match(report.body, /2 \(1\/1\) → 3 \(1\/1\) \| 0 \/ 1/);
    assert.ok(report.body.includes('a\\|`b'));
    assert.match(report.body, /not changed-function coverage/);
  });

  it('asks for a demo page, and is inconclusive when pages could not be checked', () => {
    const policy = renderReport({
      plan: { status: 'skip', policy: 'Add a demo page.', entries: [], pages: [] },
      config,
    });
    assert.equal(policy.status, 'fail');
    assert.match(policy.body, /### ❌ Demo page needed/);
    const skipped = { status: 'skip', entries: [], pages: [{ label: 'Homepage', status: 'unaffected' }] };
    assert.equal(renderReport({ plan: skipped, config }).status, 'skipped');
    const errored = {
      ...skipped,
      pages: [...skipped.pages, { label: 'Business', status: 'error', reason: 'did not load Milo' }],
    };
    const report = renderReport({ plan: errored, config });
    assert.equal(report.status, 'inconclusive');
    assert.match(report.body, /### ⚠️ Performance check inconclusive/);
    assert.match(report.body, /Business: could not be checked \(did not load Milo\)/);
  });
});
