# Air Haifa private fare monitor

A personal Playwright tool for monitoring round-trip fares from Haifa (HFA) to Larnaca (LCA), Paphos (PFO) and Athens (ATH).

## Canonical Air Haifa URL

Every search uses the user's specified official route shape:

```
https://airhaifa.com/he/flight-results/HFA-ATH/2026-11-30/2026-11-30/1/0/0/EUR?utm_source=chatgpt.com
```

The script changes only the destination, outbound/return dates and passenger counts for each scan. It keeps the `/he/flight-results/.../EUR?utm_source=chatgpt.com` structure. It does not use a guessed URL or the homepage date-picker form.

## Run locally on Windows

Install dependencies once from the repository folder:

```powershell
npm install
npx playwright install chromium
```

Run the exact one-adult Athens sample URL as a visible full Playwright browser:

```powershell
$env:TEST_MODE = "true"
$env:TEST_DESTINATION = "ATH"
$env:ADULTS = "1"
$env:CHILDREN = "0"
$env:INFANTS = "0"
$env:SEARCH_DELAY_MS = "20000"
npm run search
```

The script now defaults to a visible Playwright browser for local runs. The test dates are set to 30 November 2026 outbound and return, matching the supplied sample URL. If a human security check appears, complete it manually in the visible browser; the script waits up to 3 minutes for flight results or an explicit no-flights message. It will not solve or bypass the check and will stop if it is not cleared.

## Scan the summer date matrix

After the single test succeeds, configure the real party size and scan the configured date matrix:

```powershell
$env:TEST_MODE = "false"
$env:ADULTS = "2"
$env:CHILDREN = "0"
$env:INFANTS = "0"
npm run search
```

The current matrix is in `ALL_DATES` in `scripts/search-airhaifa.mjs`. Edit it to fit the summer date flexibility you want to monitor. Set baggage quantities with `CHECKED_BAGS_PER_PASSENGER` and `TROLLEYS_PER_PASSENGER`. Baggage is a separate estimate, not a live quote.

## Results

The script writes these files under `results/`:
- `summary.md` – quick comparison and search statuses
- `results.csv` – one row per destination/date pair
- `results.json` – detailed fare data and diagnostics
- screenshots and HTML snapshots when a search fails

Only treat a row with status `verified_offer` as a captured offer. The script does not book flights, submit passenger details or make payments. Verify the fare and baggage on Air Haifa before booking.

## GitHub Actions

The cloud workflow is manual-only by default. Local full Playwright runs are preferred for private monitoring because the GitHub-hosted environment previously received a security challenge.
