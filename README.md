# Air Haifa private fare monitor

A personal Playwright tool for checking round-trip fares from Haifa (HFA) to Larnaca (LCA), Paphos (PFO) and Athens (ATH).

## Recommended mode: use your own Chrome session

Air Haifa has presented an Imperva/Incapsula human security check to fresh automated browser sessions, including GitHub Actions. The most practical private-use experiment is to run the checker on your own Windows PC and attach it to a dedicated, visible Chrome profile. This reuses that profile's cookies and session. It does **not** bypass a CAPTCHA or security check: if one appears, solve it yourself in the visible Chrome window. If the site continues to block the session, stop; do not use proxies, CAPTCHA solvers or browser-fingerprint spoofing.

### 1. Start a dedicated Chrome profile

Close any existing Chrome window that is using the dedicated profile, then run this in PowerShell:

```powershell
$chrome = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
if (!(Test-Path $chrome)) { $chrome = "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe" }
& $chrome --remote-debugging-port=9222 --user-data-dir="$env:LOCALAPPDATA\AirHaifaMonitorChrome"
```

In that Chrome window:
1. Open https://airhaifa.com.
2. If Air Haifa displays a human security check, complete it yourself.
3. Leave this Chrome window open.

Use a dedicated profile rather than your everyday Chrome profile. The debugging port grants local software control over that browser; keep it bound to localhost and never expose port 9222 to the internet.

### 2. Run the checker from the repository folder

Install dependencies once:

```powershell
npm install
npx playwright install chromium
```

Run one test search first:

```powershell
$env:BROWSER_CDP_ENDPOINT = "http://127.0.0.1:9222"
$env:HEADLESS = "false"
$env:TEST_MODE = "true"
$env:TEST_DESTINATION = "ATH"
$env:ADULTS = "2"
$env:CHILDREN = "0"
$env:INFANTS = "0"
$env:SEARCH_DELAY_MS = "20000"
npm run search
```

If the script reports that a human security check is required, complete it in the already-open Chrome window. The script waits up to 3 minutes for the page to show flight results or an explicit no-flights message. It then records the result and stops if the check was not completed.

### 3. Scan the configured summer date matrix

Only after the single-search test works, switch to the configured date matrix:

```powershell
$env:TEST_MODE = "false"
npm run search
```

The current matrix covers LCA, PFO and ATH with the date pairs configured in `scripts/search-airhaifa.mjs`. Review and edit `ALL_DATES` there to match your actual summer flexibility. Set baggage counts with `CHECKED_BAGS_PER_PASSENGER` and `TROLLEYS_PER_PASSENGER`; baggage remains a separate estimate, not a live quote.

### 4. Results

The script writes these files under `results/`:
- `summary.md` – quick comparison and search statuses
- `results.csv` – one row per destination/date pair
- `results.json` – detailed fare data and diagnostics
- screenshots and HTML snapshots when a search fails

Only treat a row with status `verified_offer` as a captured offer. The script does not book flights, submit passenger details or make payments. Verify the fare and baggage on Air Haifa before booking.

## GitHub Actions

GitHub-hosted runners use fresh browser sessions and have already been challenged on the first search. They are therefore not the recommended way to monitor Air Haifa fares. Use the local Chrome mode above for this private experiment.
