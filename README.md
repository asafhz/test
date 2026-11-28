# Air Haifa private fare monitor

Local Playwright fare checker for round trips from Haifa (HFA) to Larnaca (LCA), Paphos (PFO) or Athens (ATH).

## One local search (Windows CMD)

Install once from the repository folder:

```cmd
npm install
npx playwright install firefox
```

Run a search by passing the passenger counts and both dates directly:

```cmd
npm run search -- --destination ATH --adults 2 --children 1 --infants 0 --outbound 2027-07-18 --return 2027-07-22
```

Supported destinations: `LCA`, `PFO`, `ATH`.

Passenger flags:
- `--adults` (default 2)
- `--children` (default 0)
- `--infants` (default 0)

Date flags are required together for a custom search:
- `--outbound YYYY-MM-DD`
- `--return YYYY-MM-DD`

The default departure filters are **10:00–13:00 outbound** and **15:00–19:00 return**. To change them, pass `--departure-from 10:00 --departure-to 13:00 --return-from 15:00 --return-to 19:00`.

Example with baggage quantities (per passenger):
```cmd
set CHECKED_BAGS_PER_PASSENGER=1
set TROLLEYS_PER_PASSENGER=1
npm run search -- --destination ATH --adults 2 --children 1 --infants 0 --outbound 2027-07-18 --return 2027-07-22
```

## Browser and security check

The script opens a **visible Firefox** browser by default and stores cookies/session data in `.airhaifa-playwright-profile`. If Air Haifa presents a human security check, the script saves the page HTML and a screenshot, then stops that search. It does not solve or bypass security checks or wait for a manual challenge to be completed.

Close the browser normally after the run. Do not run two copies of the script at once while the profile is in use.

To explicitly run headless (not recommended for Air Haifa):
```cmd
set HEADLESS=true
npm run search -- --destination ATH --adults 2 --children 0 --infants 0 --outbound 2027-07-18 --return 2027-07-22
```

## Output

The script writes files under `results/`:
- `summary.md` – matching flight options and clickable Air Haifa results links
- `results.json` – full flight details, diagnostics, and all parsed time-window matches
- `results.csv` – selected cheapest qualifying round trip
- screenshots and HTML snapshots when parsing or security checks fail

The outbound list is filtered to 10:00–13:00 and the return gallery to 15:00–19:00. Flight times are read from the full flight card as well as its title, and the departure-window filter does not require an arrival time. When no outbound match is found, `results.json` records the detected times and prices in `outbound_filter_diagnostics` so it is possible to distinguish a real time-window miss from a parsing problem. Return options are specific to the outbound flight selected for the return search. The script lists every qualifying return option for the cheapest qualifying outbound flight, sorted by the displayed prices of both legs.

**Booking links:** Air Haifa's results URL does not encode the selected flight IDs. Each link therefore opens the exact results search with the requested dates and passenger counts; select the displayed outbound/return pair again on Air Haifa to proceed to passenger details. The script does not book flights, submit passenger details, or make payments.

Only treat a row with status `verified_offer` as a verified fare. Baggage is calculated separately as an estimate from the configured rate table, not as a live quote; verify baggage and the final price on Air Haifa before booking.

## Optional environment variables

CLI flags override these variables:
- `ADULTS`, `CHILDREN`, `INFANTS`
- `OUTBOUND_DATE`, `RETURN_DATE`
- `TEST_DESTINATION`
- `DEPARTURE_FROM`, `DEPARTURE_TO`, `RETURN_FROM`, `RETURN_TO`
- `CHECKED_BAGS_PER_PASSENGER`, `TROLLEYS_PER_PASSENGER`
- `HEADLESS=false` (visible browser is the default)

The original date matrix can still be used by running with `TEST_MODE=false` and without explicit dates.