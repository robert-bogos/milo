# Per-PR performance checks

Measures the [MVP pages](config.json) and demo pages that load the code a pull request changes,
before and after the change, and comments the result on the pull request. Design:
[discussion #393](https://github.com/orgs/adobecom/discussions/393) (MWPW-213684). The pages are
measured with [adobecom/perf-tools](https://github.com/adobecom/perf-tools) (perf-ab) at the commit
pinned in the workflow (`PERF_TOOLS_REF`).

## How a check runs

| Job | What it does |
| --- | --- |
| Find affected pages | Lists the `libs/` files the pull request changes since it branched from the base branch, reads demo pages from the description and loads every MVP and demo page once (production, `martech=off`) to record the `/libs/` files it requests. Pages that request a changed file are measured. Saves the before and after versions of the files to swap. |
| Measure (one job per page) | perf-tools loads the production page with `martech=off` in 10 counterbalanced cold pairs (AB, BA…): Lighthouse 13.6.0 mobile defaults with real DevTools throttling (Slow 4G, 4× CPU), a fresh Chrome and profile per load, and invalid loads retried. One unmeasured load first absorbs the slower first load of a fresh runner. Its proxy replaces the page's Milo files with the before or after versions, served from the runner. |
| Pick pages to re-measure | Pages that fail are measured again on a new runner. |
| Re-measure | Same as Measure. |
| Report | One pull request comment, updated in place, and the job summary. |

- Both sides run the pull request's base code, not production's: files that differ between
  production (`adobecom/milo` `main`) and the merge base are swapped in at their merge-base version
  on both sides, and the changed files at their merge-base (before) and pull request (after)
  versions. Content, other sites' code and third parties are production.
- Lighthouse HTML reports of pages that do not pass are kept as `perf-traces-*` artifacts for 7
  days, with the traces of the first two pairs (one in each order), so custom performance marks and
  the LCP element can be checked.
- After all timed loads finish, the existing Lighthouse reports are read for the LCP element,
  actual device profile and requests started before observed LCP. The comment summarizes these
  diagnostics; measurement JSON keeps the per-load details. No observer or instrumentation is
  injected into the measured page.
- The tooling, thresholds and perf-tools version come from the base branch, so a pull request
  cannot change its own check. The check uses the base branch as it is when the check starts.
- Changes outside `libs/` (tests, docs, Nala, tooling) skip the check.
- Nothing is deployed: the files are read from git, so no branch needs to be served on aem.live.

## When a page fails

A gated metric regresses when **both** are true for the valid pairs:

1. the [Hodges–Lehmann estimate](https://en.wikipedia.org/wiki/Hodges%E2%80%93Lehmann_estimator)
   of the paired differences (the median of the averages of every two of them) is worse by more
   than `max(relative × median before, absolute)`;
2. a one-sided [Wilcoxon signed-rank test](https://en.wikipedia.org/wiki/Wilcoxon_signed-rank_test)
   on the paired differences gives p < 0.05 (exact distribution, tied ranks averaged).

Unlike the mean, the estimate is barely moved by a few outlier loads: one 26.6-second load among
loads of about 5.8 seconds made a page that was 15% slower look 16% faster on average. The report
shows medians and this estimate.

| Metric | Gates | Limit |
| --- | --- | --- |
| LCP | yes | +10% |
| CLS | yes | +0.005 |
| TBT | no, shown only | +20% and at least +50 ms |
| FCP | no, shown only | +10% |

- A page fails only when the same metric regresses in the first round **and** in the re-run.
- **Runner calibration:** a pair is dropped when either run's Lighthouse `benchmarkIndex` is below
  80% of the job's median, meaning the runner was unusually slow. Each gated metric needs at least
  7 finite pairs of its own, not just 7 completed loads. Zero differences are valid samples; missing
  informational TBT does not invalidate LCP or CLS.
- A missing gated metric is inconclusive, including during confirmation. An independently
  confirmed regression still fails even if another metric is incomplete.
- **Incomplete verification is not a pass.** Causes include too few usable metric samples,
  perf-tools errors, a missing confirmation, failed discovery, source-request metadata that could
  not be read, or changed files never requested in usable measurements. Unsupported and deleted
  files also leave verification incomplete, even when other changed files were measured.
- `PERF_ENFORCE=true` blocks both confirmed regressions and inconclusive verification, with distinct
  messages. Report-only mode remains nonblocking.

The p-value tests a positive shift against zero; it is not confidence that the true effect exceeds
10% or 0.005. Limits use unrounded estimates. Close to a limit, finite-sample noise can put the
estimate on either side: ten pairs cannot guarantee detection of every arbitrarily small crossing.

## Demo pages

Add a page with real content that uses the changed code to the pull request description:

    - Demo: https://www.adobe.com/<page>.html

- Production `*.adobe.com` pages, or published Milo pages on `https://main--milo--adobecom.aem.live`
  (for example under `/drafts/`). perf-tools swaps files only on the page's own host: other
  aem.live sites and stage hosts load Milo from another host, and `.aem.page` drafts are not
  published.
- Up to two demo pages. Editing the description re-runs the check.
- All measured demos gate as separate scenarios, even when an MVP requests the same file.
  File-request overlap cannot establish that the same changed function, block variant or state
  executes.
- If a swappable source changed, no MVP page loads the changed files and there is no demo page,
  the check fails with *Demo page needed*.
- Production only shows files that are released. When the pull request changes files that are not
  on production yet, demo pages are measured even if they do not request them.
  Coverage is checked against requests from usable after loads, not discovery or before loads
  alone: new imports can appear only after the PR files are swapped in.
- **New blocks** have no "before": publish a Milo page that uses the block. It is checked against
  the green Core Web Vitals bands (median of the runs). CLS above 0.1 fails. LCP above 2.5 s and
  TBT above 200 ms are shown only, because throttled mobile LCP is above 2.5 s on most Adobe pages.

## Configuration

`config.json` holds the pages, `martechOff`, metric limits, green bands, pair counts (`pairs`, `minPairs`),
runner calibration and the production repository.

| Repository variable | Effect |
| --- | --- |
| `PERF_CHECKS` | `on` enables the workflow. |
| `PERF_RUNNER` | Runner label, default `gh-hosted`. |
| `PERF_ENFORCE` | `true` blocks confirmed regressions, missing required demos and inconclusive verification. Otherwise the check only reports. |

## Requirements

- Runner access to `github.com` (git and perf-tools), `registry.npmjs.org`, the Chrome download
  (unless Chrome is installed), the measured pages and the third-party hosts they load.
- US runners. perf-tools warns when the page reports a non-US visitor (for example a cookie banner
  as LCP); the report shows the warning and records available document-geography metadata.
  This adapter uses `runLocal` on Actions, not perf-tools' native US remote workflow: US egress is
  not independently guaranteed by the adapter.
- Up to 17 page jobs per round (15 MVP pages and 2 demo pages), each about 7–25 minutes. A check
  takes about 30 minutes, or about an hour when a page is re-measured.
- Pull requests from forks get a read-only token, so their report is only in the job summary.

GitHub Actions cannot guarantee a five-minute deadline. A fresh no-change control took 28 minutes;
a positive control with queueing and confirmation took 77 minutes. Viable next steps are dedicated
runner capacity and a separately agreed smaller canary set or fast static budgets, with the full
statistical comparison remaining asynchronous. None makes an uncompleted check a pass, and these
alternatives have not silently replaced the current coverage or thresholds.

## Validation

Historical test pull requests on a fork (GitHub-hosted `ubuntu-latest` runners, November 2026)
added fixed delays calibrated from the pages' LCP. The following table is an offline regrade of
those saved measurements under the Hodges-Lehmann estimator, not a fresh run of every final
workflow revision:

| LCP slowdown | Estimated | Result on the 15 MVP pages |
| --- | --- | --- |
| 9% | +8.0% to +9.4% | all pass |
| 11% | +10.0% to +11.7% | all fail |
| 12% | +11.0% to +13.2% | all fail |
| 15% | +13.5% to +16.2% | 13 fail, 2 inconclusive (late Lighthouse protocol errors, now narrowly guarded) |
| 20% | +19.4% to +21.9% | all fail |

- Without an LCP change (69 page rounds), the estimate was −0.9% to +0.7% and no page failed on
  LCP, so the limit, not noise, decides. A 5% `metrics.lcp.relative` would not have failed any of
  them.
- A 6 px layout shift late in the load (CLS +0.006 to +0.007) failed the 6 pages with a low CLS.
  On the other 9 it fell outside the page's largest burst of shifts or did not change CLS
  consistently.
- With the mean instead of the Hodges–Lehmann estimate, 3 pages passed a 12% or 15% slowdown,
  because of one or two unusually slow loads.

Fresh December 14 controls on the previous tooling revision (S11) passed all 15 no-change pages
and confirmed 13 positive-control failures with no inconclusive pages. The two positive-control
passes measured +9.992% and +9.793%, below the limit; the old "11%" fixture is no longer uniformly
11% as live content and baselines change. Creative Cloud Pro confirmed +10.359% and +10.017%,
demonstrating detection close to the limit. These were reruns: their original workflow definition
does not validate the latest artifact rules.

## Limitations

- Lab data, not field data.
- Only text files (`.js`, `.css`, `.json`, `.html`, `.svg`, `.txt`) are swapped; changed images and
  fonts are listed but not measured. Deleted files are not removed from the page.
- Discovery does not scroll or click, so code that loads only on interaction is not detected.
- Source requests are not proof that the changed function executed. Use a demo that exercises the
  relevant variant or state; inspect its trace when attribution matters.
- Before-LCP request counts are informational. A slower LCP can move existing requests across the
  boundary without adding any resources; the diagnostics distinguish these paths from newly
  observed Milo paths. Overridden scripts can report zero encoded bytes despite nonempty parsed
  code, so these numbers are not used as transfer-size budgets.
- The default matrix is mobile only. Desktop, locale, consent and experiment states can select
  different LCP elements and code paths; mobile results are not a claim of field-wide coverage.
- perf-tools measures at most 10 pairs per page.
- CLS is the page's largest burst of layout shifts. A new shift that lands outside that burst
  and is smaller than it leaves CLS unchanged, so it does not fail the check.
- Speed Index does not gate, so the workflow makes it optional in perf-tools, which otherwise
  rejects a load without one. On US runners, `acrobat.html` is covered by a near-white layer about
  20 seconds into the load, which makes its Speed Index 0. LCP and CLS are not affected.
- Lighthouse 13 can raise a protocol error from its CPU-idle wait after the page closed or
  navigated, outside the load it belongs to. The measure job ignores these errors, which would
  otherwise stop perf-tools and lose the page's finished pairs.

## Local use

```sh
cd .github/performance
npm ci --ignore-scripts
npm test
```

`node cli.js measure` needs a perf-tools checkout (`PERF_TOOLS_DIR`, with
`npm ci --omit=dev --ignore-scripts`), a sources directory from `node cli.js plan`
(`PERF_SOURCES_DIR`) and the page (`PERF_PAGE`, a matrix entry from the plan). Results are written
to `perf-output/`, or to `PERF_OUT_DIR`. Outside the US, pages may show a cookie banner, which
changes LCP.
