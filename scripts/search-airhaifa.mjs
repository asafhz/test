import fs from 'node:fs/promises';
import path from 'node:path';
import { firefox } from 'playwright';

const BASE = 'https://airhaifa.com';
const RESULTS_CURRENCY = 'EUR';
function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const value = argv[i + 1];
    if (value && !value.startsWith('--')) { values[key] = value; i++; }
    else values[key] = 'true';
  }
  return values;
}
const CLI = parseArgs(process.argv.slice(2));
const setting = (key, env, fallback) => CLI[key] ?? process.env[env] ?? fallback;
const ADULTS = Math.max(0, Number.parseInt(setting('adults','ADULTS','2'),10) || 0);
const CHILDREN = Math.max(0, Number.parseInt(setting('children','CHILDREN','0'),10) || 0);
const INFANTS = Math.max(0, Number.parseInt(setting('infants','INFANTS','0'),10) || 0);
const PASSENGERS = ADULTS + CHILDREN + INFANTS;
if (PASSENGERS < 1) throw new Error('At least one passenger is required');
function buildSearchUrl(destination, outbound, returning) {
  return `${BASE}/he/flight-results/HFA-${destination.code}/${outbound}/${returning}/${ADULTS}/${CHILDREN}/${INFANTS}/${RESULTS_CURRENCY}`;
}
const ALL_DESTINATIONS = [
  { code: 'LCA', baggageRegion: 'CYPRUS' },
  { code: 'PFO', baggageRegion: 'CYPRUS' },
  { code: 'ATH', baggageRegion: 'GREECE_BULGARIA' }
];
const TEST_MODE = process.env.TEST_MODE !== 'false';
const TEST_DESTINATION_CODE = setting('destination','TEST_DESTINATION','ATH').toUpperCase();
const DESTINATIONS = TEST_MODE
  ? ALL_DESTINATIONS.filter(destination => destination.code === TEST_DESTINATION_CODE)
  : ALL_DESTINATIONS;
if (DESTINATIONS.length === 0) throw new Error('destination must be one of LCA, PFO or ATH');
// Published Air Haifa baggage rates (USD, per passenger, per flight).
// Keep rates grouped by destination region so adding a route only requires
// assigning its baggageRegion above. Live prices can differ by flight/date.
const BAGGAGE_RATES = {
  CYPRUS: { checkedUsdPerFlight: 55, trolleyUsdPerFlight: 32 },
  GREECE_BULGARIA: { checkedUsdPerFlight: 75, trolleyUsdPerFlight: 43 }
};
const ALL_DATES = [
  ['2027-07-18', '2027-07-22'], ['2027-07-19', '2027-07-23'],
  ['2027-07-25', '2027-07-29'], ['2027-07-26', '2027-07-30'],
  ['2027-08-01', '2027-08-05'], ['2027-08-02', '2027-08-06'],
  ['2027-08-08', '2027-08-12'], ['2027-08-09', '2027-08-13']
];
const TEST_DATE_PAIRS = [['2026-11-30', '2026-11-30']];
const outboundArg = setting('outbound','OUTBOUND_DATE',null);
const returnArg = setting('return','RETURN_DATE',null);
const datePairsArg = setting('datePairs','DATE_PAIRS',null);
function validIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(value + 'T12:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10) === value;
}
let DATES;
if (datePairsArg) {
  DATES = datePairsArg.split(',').map(pair => pair.trim().split(':'));
} else if (outboundArg || returnArg) {
  if (!validIsoDate(outboundArg) || !validIsoDate(returnArg)) {
    throw new Error('Pass both --outbound YYYY-MM-DD and --return YYYY-MM-DD (or OUTBOUND_DATE and RETURN_DATE).');
  }
  DATES = [[outboundArg, returnArg]];
} else {
  DATES = TEST_MODE ? TEST_DATE_PAIRS : ALL_DATES;
}
for (const pair of DATES) {
  if (pair.length !== 2 || !validIsoDate(pair[0]) || !validIsoDate(pair[1]) || pair[1] < pair[0]) {
    throw new Error('Invalid date pair. Use YYYY-MM-DD for outbound and return dates; return must not precede outbound.');
  }
}
const OUT = 'results';

// Air Haifa publishes indicative Cyprus baggage prices per passenger, per flight.
// Prices vary by flight and are re-priced live during booking; keep them separate
// from the pre-passenger fare total and label the calculation as an estimate.
const BAGGAGE = {
  // Counts are per passenger. Multiply by the actual passenger count and by
  // both flight legs. Set CHECKED_BAGS_PER_PASSENGER=0 to omit checked baggage.
  checkedBagsPerPassenger: Math.max(0, Number.parseInt(process.env.CHECKED_BAGS_PER_PASSENGER ?? process.env.CHECKED_BAGS ?? '0', 10) || 0),
  trolleysPerPassenger: Math.max(0, Number.parseInt(process.env.TROLLEYS_PER_PASSENGER ?? process.env.TROLLEYS ?? '0', 10) || 0),
  passengers: PASSENGERS,
  currency: 'USD',
  source: 'https://airhaifa.com/travelinfo-he/baggage-information'
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const SEARCH_DELAY_MS = Math.max(0, Number.parseInt(process.env.SEARCH_DELAY_MS || '20000', 10) || 0);
// Local/private runs default to a visible browser so a human can complete any site check.
// GitHub Actions explicitly sets HEADLESS=true in the workflow.
// Local runs are visible by default so a human can complete a site security check.
// CI can explicitly set HEADLESS=true, but fresh cloud sessions may be challenged.
const HEADLESS = String(setting('headless','HEADLESS','true')).toLowerCase() !== 'false';
const PROFILE_DIR = path.resolve(process.env.BROWSER_PROFILE_DIR || '.airhaifa-playwright-profile');
const dmy = iso => { const [y, m, d] = iso.split('-'); return d + '/' + m + '/' + y; };
const OUTBOUND_FROM = setting('departureFrom','DEPARTURE_FROM','10:00');
const OUTBOUND_TO = setting('departureTo','DEPARTURE_TO','13:00');
const RETURN_FROM = setting('returnFrom','RETURN_FROM','15:00');
const RETURN_TO = setting('returnTo','RETURN_TO','19:00');
function inTimeWindow(value, from, to) {
  if (!value || !/^\d{2}:\d{2}$/.test(value)) return false;
  return value >= from && value <= to;
}

async function clickFirst(locator, timeout = 2500) {
  try {
    const el = locator.first();
    if (await el.count() && await el.isVisible()) {
      await el.click({ timeout });
      return true;
    }
  } catch {}
  return false;
}

async function chooseRoute(page, label, code) {
  const placeholder = code === 'HFA' ? 'מאיפה?' : 'לאן?';
  const expectedValue = code === 'HFA' ? /חיפה|Haifa|HFA/i :
    code === 'LCA' ? /לרנקה|Larnaca|LCA/i : /פאפוס|Paphos|PFO/i;
  const city = code === 'HFA' ? 'חיפה' : code === 'LCA' ? 'לרנקה' : 'פאפוס';
  const field = page.locator('input[placeholder="' + placeholder + '"]').first();

  // The current Air Haifa homepage uses INPUT fields, not the old role=button
  // selectors. The previous implementation therefore never selected HFA.
  if (await field.count()) {
    const current = await field.inputValue().catch(() => '');
    if (expectedValue.test(current)) return true;
    await field.click({ timeout: 7000 });
    await field.fill(city, { timeout: 7000 });
    await wait(700);
    const suggestion = page.getByText(expectedValue, { exact: false }).filter({ visible: true }).first();
    if (await suggestion.count()) {
      await suggestion.click({ timeout: 5000 }).catch(async () => {
        await field.press('ArrowDown').catch(() => {});
        await field.press('Enter').catch(() => {});
      });
    } else {
      await field.press('ArrowDown').catch(() => {});
      await field.press('Enter').catch(() => {});
    }
    await wait(350);
    const selected = await field.inputValue().catch(() => '');
    return expectedValue.test(selected);
  }

  // Legacy fallback for alternate widget versions.
  const button = page.getByRole('button', { name: label }).first();
  if (!(await button.count())) return false;
  const current = await button.innerText().catch(() => '');
  if (expectedValue.test(current)) return true;
  if (!(await clickFirst(button))) return false;
  await wait(350);
  return await clickFirst(page.getByText(expectedValue));
}

async function selectTripDates(page, outbound, returning) {
  const expectedOutbound = dmy(outbound);
  const expectedReturn = dmy(returning);
  const inputs = page.locator('input[placeholder="DD/MM/YYYY"]');

  // Try filling the current editable fields first. The widget may ignore fill()
  // unless its React date-picker state receives actual calendar selections.
  if (await inputs.count() >= 2) {
    try {
      await inputs.nth(0).fill(expectedOutbound, { timeout: 3000 });
      await inputs.nth(0).press('Tab').catch(() => {});
      await inputs.nth(1).fill(expectedReturn, { timeout: 3000 });
      await inputs.nth(1).press('Tab').catch(() => {});
      await wait(350);
      const values = await inputs.evaluateAll(nodes => nodes.map(n => n.value));
      if (values.includes(expectedOutbound) && values.includes(expectedReturn)) {
        return { ok: true, expected: [expectedOutbound, expectedReturn], state: { inputs: values }, method: 'direct-date-inputs' };
      }
    } catch {}
  }

  const monthNames = ['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'];
  const monthLabel = iso => {
    const [year, month] = iso.split('-').map(Number);
    return monthNames[month - 1] + ' ' + year;
  };
  const trigger = page.getByRole('button', { name: /בחירת תאריך יציאה|Departure date/i }).first();
  if (!(await page.locator('[role="grid"]').count())) {
    await trigger.click({ timeout: 7000 }).catch(() => {});
    await wait(250);
  }

  async function visibleMonths() {
    return page.locator('[role="grid"]').evaluateAll(grids => grids.map(grid => {
      const caption = document.getElementById(grid.getAttribute('aria-labelledby') || '');
      return { label: (caption?.innerText || '').trim(), id: grid.getAttribute('aria-labelledby') };
    }));
  }

  async function selectCalendarDate(iso, inputIndex) {
    // Explicitly activate the corresponding date input. The date picker keeps
    // its calendar mounted after the first selection, so merely checking for
    // an open grid leaves the departure field active and overwrites it.
    if (await inputs.count() > inputIndex) {
      await inputs.nth(inputIndex).click({ timeout: 5000 }).catch(() => {});
      await wait(200);
    }
    if (!(await page.locator('[role="grid"]').count())) {
      await (inputIndex === 1 ? inputs.nth(1) : trigger).click({ timeout: 5000 }).catch(() => {});
      await wait(250);
    }
    const targetMonth = monthLabel(iso);
    let months = await visibleMonths();
    for (let attempt = 0; attempt < 14 && !months.some(m => m.label.includes(targetMonth)); attempt++) {
      const next = page.locator('button[name="next-month"]:visible').last();
      if (!(await next.count()) || await next.isDisabled().catch(() => true)) break;
      await next.click({ timeout: 5000 });
      await wait(120);
      months = await visibleMonths();
    }
    const month = months.find(m => m.label.includes(targetMonth));
    if (!month) return { ok: false, reason: 'target_month_not_visible', targetMonth, months };
    const day = String(Number(iso.slice(8, 10)));
    const grid = page.locator('[role="grid"][aria-labelledby="' + month.id + '"]');
    const dayButton = grid.locator('button[name="day"]').filter({ hasText: new RegExp('^' + day + '$') }).first();
    if (!(await dayButton.count()) || await dayButton.isDisabled().catch(() => true)) {
      return { ok: false, reason: 'target_day_missing_or_disabled', targetMonth, day, months };
    }
    await dayButton.click({ timeout: 5000 });
    await wait(250);
    const values = await inputs.evaluateAll(nodes => nodes.map(n => n.value)).catch(() => []);
    return { ok: true, targetMonth, day, values };
  }

  const first = await selectCalendarDate(outbound, 0);
  if (!first.ok) return { ok: false, reason: 'outbound_calendar_selection_failed', expected: [expectedOutbound, expectedReturn], state: { first, months: await visibleMonths() } };
  const second = await selectCalendarDate(returning, 1);
  if (!second.ok) return { ok: false, reason: 'return_calendar_selection_failed', expected: [expectedOutbound, expectedReturn], state: { first, second, months: await visibleMonths() } };

  const values = await inputs.evaluateAll(nodes => nodes.map(n => n.value)).catch(() => []);
  const ok = values.includes(expectedOutbound) && values.includes(expectedReturn);
  return { ok, expected: [expectedOutbound, expectedReturn], state: { inputs: values, first, second, months: await visibleMonths() }, method: 'react-day-picker-buttons' };
}

async function diagnostics(page) {
  return page.evaluate(() => ({
    url: location.href, title: document.title,
    inputs: [...document.querySelectorAll('input,select')].map(e => ({
      tag: e.tagName, type: e.type, placeholder: e.placeholder,
      aria: e.getAttribute('aria-label'), value: e.value, name: e.name
    })),
    buttons: [...document.querySelectorAll('button')].slice(0, 90).map(e => ({
      text: (e.innerText || '').trim().slice(0, 90), aria: e.getAttribute('aria-label')
    })),
    body: document.body.innerText.slice(0, 7000)
  }));
}

function parsePrice(value) {
  if (value == null) return null;
  const raw = String(value).trim().replace(/[^\d.,]/g, '');
  if (!raw) return null;
  const normalized = raw.includes('.') ? raw.replace(/,/g, '') : raw.replace(',', '.');
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 && amount < 10000 ? amount : null;
}

async function readFlightOptions(page) {
  return page.evaluate(() => {
    const buttons = [...document.querySelectorAll('.flightChoice_select')];
    const timePattern = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g;
    const priceSelector = '[data-flightsprice], [data-price], [data-fare], [class*="price" i], [class*="fare" i], [class*="amount" i]';
    function parsePrice(value, allowBareNumber = false) {
      if (value == null) return null;
      const text = String(value).trim();
      let match = text.match(/(?:€|EUR)\s*([\d][\d.,]*)|([\d][\d.,]*)\s*(?:€|EUR)/i);
      let raw = match ? (match[1] || match[2]) : (allowBareNumber && /^[\d][\d.,]*$/.test(text) ? text : '');
      if (!raw) return null;
      const comma = raw.lastIndexOf(',');
      const dot = raw.lastIndexOf('.');
      if (comma >= 0 && dot >= 0) {
        raw = comma > dot ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
      } else if (comma >= 0) {
        const decimals = raw.length - comma - 1;
        raw = decimals > 0 && decimals <= 2 ? raw.replace(',', '.') : raw.replace(/,/g, '');
      } else if ((raw.match(/\./g) || []).length > 1) {
        const last = raw.lastIndexOf('.');
        raw = raw.slice(0, last).replace(/\./g, '') + raw.slice(last);
      }
      const amount = Number(raw);
      return Number.isFinite(amount) && amount > 0 && amount < 10000 ? amount : null;
    }
    function attrs(el) {
      return Object.fromEntries([...el.attributes].map(a => [a.name, a.value]).slice(0, 30));
    }
    // Ignore hidden cards in the other leg's gallery. The site keeps both
    // outbound and inbound galleries mounted; their hidden buttons otherwise
    // shift the index and make Playwright click an invisible element.
    const visibleButtons = buttons.filter(button => {
      const style = getComputedStyle(button);
      const rect = button.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' &&
        rect.width > 0 && rect.height > 0;
    });
    return visibleButtons.map((button, index) => {
      // Find the smallest ancestor representing exactly one flight choice and one title.
      // The previous "title + any price descendant" condition could climb to a
      // gallery-wide wrapper and duplicate the same first flight across all buttons.
      let card = null;
      let node = button.parentElement;
      const ancestorTrace = [];
      for (let depth = 0; node && depth < 12; depth++, node = node.parentElement) {
        const buttonCount = node.querySelectorAll('.flightChoice_select').length + (node.matches('.flightChoice_select') ? 1 : 0);
        const titleCount = node.querySelectorAll('.flightItem_title').length + (node.matches('.flightItem_title') ? 1 : 0);
        if (ancestorTrace.length < 8) ancestorTrace.push({
          tag: node.tagName, className: String(node.className || '').slice(0, 180),
          button_count: buttonCount, title_count: titleCount,
          text: (node.innerText || '').trim().slice(0, 300)
        });
        if (buttonCount === 1 && titleCount === 1) {
          card = node;
          break;
        }
      }
      const buttonText = (button.innerText || button.textContent || '').trim();
      if (!card) {
        return {
          index, unresolved_card: true, button_text: buttonText,
          button_attrs: attrs(button), ancestor_trace: ancestorTrace,
          price: null, departure_time: null, arrival_time: null
        };
      }
      const title = card.querySelector('.flightItem_title');
      const titleText = (title?.innerText || title?.textContent || '').trim();
      const cardText = (card.innerText || card.textContent || '').trim();
      const titleTimes = titleText.match(timePattern) || [];
      const cardTimes = cardText.match(timePattern) || [];
      const times = [...new Set([...titleTimes, ...cardTimes])];
      const flightNumber = (titleText + ' ' + cardText).match(/\b[A-Z]\d{3,5}\b/)?.[0] || null;

      const priceNodes = [...card.querySelectorAll(priceSelector)];
      if (button.matches(priceSelector)) priceNodes.unshift(button);
      const priceEvidence = priceNodes.slice(0, 12).map(el => ({
        tag: el.tagName, className: String(el.className || '').slice(0, 160),
        text: (el.innerText || el.textContent || '').trim().slice(0, 160),
        attrs: attrs(el)
      }));
      let price = null;
      let rawPrice = '';
      for (const el of priceNodes) {
        const dataValue = el.getAttribute('data-flightsprice') ||
          el.getAttribute('data-price') || el.getAttribute('data-fare');
        const text = (el.innerText || el.textContent || '').trim();
        const parsed = parsePrice(dataValue, true) ?? parsePrice(text, /^[\d][\d.,]*$/.test(text));
        if (parsed != null) {
          price = parsed;
          rawPrice = dataValue || text;
          break;
        }
      }
      const legacyPriceNode = priceNodes.find(el => el.hasAttribute('data-flightsprice'));
      return {
        index, flight_number: flightNumber,
        departure_time: titleTimes[0] || times[0] || null, arrival_time: titleTimes.length > 1 ? titleTimes[titleTimes.length - 1] : (times[1] || null),
        time_matches: times,
        price, raw_price: String(rawPrice).slice(0, 100),
        title: titleText, text: cardText.slice(0, 1200),
        card_class: String(card.className || '').slice(0, 200),
        button_text: buttonText, button_attrs: attrs(button),
        legacy_data_price: legacyPriceNode ? legacyPriceNode.getAttribute('data-flightsprice') : null,
        price_evidence: priceEvidence
      };
    });
  });
}
async function searchOne(context, destination, outbound, returning) {
  const page = await context.newPage();
  const searchUrl = buildSearchUrl(destination, outbound, returning);
  const browserTrace = { console: [], pageErrors: [], requestFailed: [], responses: [] };
  page.on('console', msg => {
    if (browserTrace.console.length < 30) browserTrace.console.push({ type: msg.type(), text: msg.text().slice(0, 500) });
  });
  page.on('pageerror', error => {
    if (browserTrace.pageErrors.length < 20) browserTrace.pageErrors.push(String(error).slice(0, 700));
  });
  page.on('requestfailed', request => {
    if (browserTrace.requestFailed.length < 30) browserTrace.requestFailed.push({
      url: request.url().slice(0, 500), error: request.failure()?.errorText || null
    });
  });
  page.on('response', response => {
    const url = response.url();
    if ((url.includes('airhaifa.com') || url.includes('flight')) && browserTrace.responses.length < 40) {
      browserTrace.responses.push({ url: url.slice(0, 500), status: response.status(),
        contentType: response.headers()['content-type'] || null });
    }
  });
  const result = {
    destination: destination.code, origin: 'HFA', outbound, return: returning,
    passengers: { adults: ADULTS, children: CHILDREN, infants: INFANTS, total: PASSENGERS },
    status: 'started', outbound_options: [], return_options: [],
    page: searchUrl, search_url: searchUrl
  };
  try {
    // Always open the canonical Air Haifa Hebrew flight-results URL directly.
    // Do not use the homepage form or the older incomplete results URL shape.
    const response = await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    result.http_status = response?.status() ?? null;
    result.final_response_url = response?.url() || null;
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await wait(8000);
    result.page = page.url();
    let pageState = await diagnostics(page);
    let html = await page.content().catch(() => '');
    let pageSnapshot = await page.evaluate(() => ({
      readyState: document.readyState,
      bodyTextLength: document.body?.innerText?.length || 0,
      bodyHtmlLength: document.body?.innerHTML?.length || 0,
      scriptCount: document.scripts.length,
      resourceCount: performance.getEntriesByType('resource').length
    })).catch(() => null);
    result.search_page_diagnostics = {
      url: pageState.url, title: pageState.title,
      body: pageState.body.slice(0, 7000),
      buttons: pageState.buttons.slice(0, 60)
    };
    result.page_snapshot = pageSnapshot;
    result.browser_trace = browserTrace;
    if (result.http_status >= 400 || /^404|הדף הזה כבר טס|page not found/i.test(pageState.body)) {
      result.status = 'search_results_route_http_error';
      result.diagnostics = pageState;
      return result;
    }
    // Do not treat the mere presence of Imperva/Incapsula scripts or resource
    // names in the normal site HTML as a block. Those can be loaded on every page.
    // A challenge is reported only when its actual interstitial text/incident
    // marker is present in the rendered document.
    const securityEvidence = pageState.title + '\\n' + pageState.body + '\\n' + html;
    const hasSecurityChallenge =
      /Additional security check is required|Request unsuccessful|incident_id=|This process is automatic|verify you are human|checking your browser/i.test(securityEvidence);
    if (hasSecurityChallenge) {
      result.status = 'site_security_check_required';
      result.security_provider = 'Imperva Incapsula';
      result.security_incident_id = html.match(/incident_id=([^&"\\s]+)/i)?.[1] || null;
      await fs.writeFile(OUT + '/' + destination.code + '-' + outbound + '-security-check.html', html);
      await page.screenshot({ path: OUT + '/' + destination.code + '-' + outbound + '-security-check.png', fullPage: true }).catch(() => {});
      result.diagnostics = pageState;
      return result;
    }
    if (!pageState.body.trim()) {
      result.status = 'blank_results_page';
      await fs.writeFile(OUT + '/' + destination.code + '-' + outbound + '-blank-page.html', html);
      await page.screenshot({ path: OUT + '/' + destination.code + '-' + outbound + '-blank-page.png', fullPage: true }).catch(() => {});
      result.diagnostics = pageState;
      return result;
    }
    await page.waitForFunction(() => {
      const text = document.body?.innerText || '';
      return document.querySelectorAll('.flightChoice_select').length > 0 ||
        /לא נמצאו טיסות|אין טיסות|no flights|no results|לא זמינות טיסות/i.test(text);
    }, { timeout: 20000 }).catch(() => {});
    await wait(1200);
    result.page = page.url();
    result.outbound_options = await readFlightOptions(page);
    const outboundChoices = result.outbound_options.filter(x => x.price && x.departure_time && inTimeWindow(x.departure_time, OUTBOUND_FROM, OUTBOUND_TO));
    result.outbound_filter_diagnostics = {
      window: { from: OUTBOUND_FROM, to: OUTBOUND_TO },
      cards_found: result.outbound_options.length,
      cards_with_price: result.outbound_options.filter(x => x.price != null).length,
      cards_with_departure_time: result.outbound_options.filter(x => x.departure_time).length,
      cards_with_price_and_departure_time: result.outbound_options.filter(x => x.price != null && x.departure_time).length,
      cards_in_window: outboundChoices.length,
      observed: result.outbound_options.map(x => ({
        flight_number: x.flight_number, departure_time: x.departure_time,
        arrival_time: x.arrival_time, time_matches: x.time_matches,
        price: x.price, raw_price: x.raw_price
      }))
    };
    if (!outboundChoices.length) {
      const hasDepartureTimes = result.outbound_options.some(x => x.departure_time);
      const hasPrices = result.outbound_options.some(x => x.price != null);
      result.status = !result.outbound_options.length ? 'outbound_flights_not_parsed' :
        !hasDepartureTimes ? 'outbound_flight_times_not_parsed' :
        !hasPrices ? 'outbound_flight_prices_not_parsed' :
        'no_outbound_flights_in_time_window';
      result.diagnostics = await diagnostics(page);
      result.browser_trace = browserTrace;
      result.page_snapshot = await page.evaluate(() => ({
        readyState: document.readyState,
        bodyTextLength: document.body?.innerText?.length || 0,
        bodyHtmlLength: document.body?.innerHTML?.length || 0,
        scriptCount: document.scripts.length,
        resourceCount: performance.getEntriesByType('resource').length
      })).catch(() => null);
      const html = await page.content().catch(() => '');
      await fs.writeFile(OUT + '/' + destination.code + '-' + outbound + '-not-parsed.html', html);
      await page.screenshot({ path: OUT + '/' + destination.code + '-' + outbound + '-not-parsed.png', fullPage: true }).catch(() => {});
      return result;
    }
    result.options = [];
    const cheapestOutbound = [...outboundChoices].sort((a, b) => a.price - b.price)[0];
    result.selected_outbound = cheapestOutbound;
    await page.locator('.flightChoice_select:visible').nth(cheapestOutbound.index).click({ timeout: 15000 });
    await wait(3500);

    await page.waitForFunction(() =>
      !!document.querySelector('.inboundResultsGalleryContainer .resultsGallery_item.selected') &&
      document.querySelectorAll('.flightChoice_select').length > 0,
      { timeout: 20000 }
    ).catch(() => {});
    await wait(1500);

    result.return_options = await readFlightOptions(page);
    const returnChoices = result.return_options.filter(x => x.price && x.departure_time && inTimeWindow(x.departure_time, RETURN_FROM, RETURN_TO));
    result.return_filter_diagnostics = {
      window: { from: RETURN_FROM, to: RETURN_TO },
      cards_found: result.return_options.length,
      cards_in_window: returnChoices.length,
      observed: result.return_options.map(x => ({ flight_number: x.flight_number, departure_time: x.departure_time, arrival_time: x.arrival_time, time_matches: x.time_matches, price: x.price, raw_price: x.raw_price }))
    };
    if (!returnChoices.length) {
      result.status = result.return_options.length ? 'no_return_flights_in_time_window' : 'return_flights_not_parsed';
      result.diagnostics = await diagnostics(page);
      return result;
    }
    const cheapestReturn = [...returnChoices].sort((a, b) => a.price - b.price)[0];
    result.selected_return = cheapestReturn;
    result.outbound_time_window_options = outboundChoices;
    result.return_time_window_options_for_selected_outbound = returnChoices;
    // Return choices depend on the outbound flight selected above. Do not invent
    // pairings for other outbound flights without querying their return gallery.
    result.options = returnChoices.map(ret => ({
      outbound_flight: cheapestOutbound.flight_number, outbound_time: cheapestOutbound.departure_time,
      outbound_arrival: cheapestOutbound.arrival_time, outbound_price: cheapestOutbound.price,
      return_flight: ret.flight_number, return_time: ret.departure_time,
      return_arrival: ret.arrival_time, return_price: ret.price,
      displayed_legs_sum: Math.round((cheapestOutbound.price + ret.price) * 100) / 100,
      currency: 'EUR',
      booking_url: searchUrl,
      booking_link_note: 'Opens the exact Air Haifa results page. Re-select this outbound/return pair to continue; Air Haifa does not encode selected flights in this URL.'
    })).sort((a,b) => a.displayed_legs_sum - b.displayed_legs_sum);
    await page.locator('.flightChoice_select:visible').nth(cheapestReturn.index).click({ timeout: 15000 });
    await wait(2500);

    // Capture the fare from the flight-selection summary, before passenger details.
    // This is intentionally independent from baggage, which is an optional add-on.
    const fareSnapshot = await page.evaluate(() => {
      const total = document.querySelector('.totalPrice');
      const passengerForm = document.querySelector(
        'input[autocomplete="given-name"], input[name*="firstName" i], input[placeholder*="שם פרטי"], input[placeholder*="First name" i]'
      );
      return {
        totalText: (total?.innerText || total?.textContent || '').trim(),
        totalVisible: !!total && !!(total.offsetWidth || total.offsetHeight || total.getClientRects().length),
        passengerFormVisible: !!passengerForm &&
          !!(passengerForm.offsetWidth || passengerForm.offsetHeight || passengerForm.getClientRects().length),
        pageText: (document.body?.innerText || '').slice(0, 3500)
      };
    });
    result.fare_capture_stage = 'after_both_flights_selected_before_passenger_details';
    result.passenger_details_started = fareSnapshot.passengerFormVisible;
    result.total_text = fareSnapshot.totalText;
    result.base_fare_total = parsePrice(fareSnapshot.totalText);
    result.outbound_price = cheapestOutbound.price;
    result.return_price = cheapestReturn.price;
    result.currency = 'EUR';
    result.legs_sum = Math.round((cheapestOutbound.price + cheapestReturn.price) * 100) / 100;
    const baggageRates = BAGGAGE_RATES[destination.baggageRegion] || null;
    const checkedBagsTotal = BAGGAGE.checkedBagsPerPassenger * PASSENGERS;
    const trolleysTotal = BAGGAGE.trolleysPerPassenger * PASSENGERS;
    const baggageEstimate = baggageRates
      ? Math.round((checkedBagsTotal * baggageRates.checkedUsdPerFlight +
          trolleysTotal * baggageRates.trolleyUsdPerFlight) * 2 * 100) / 100
      : null;
    result.baggage = {
      passengers: PASSENGERS,
      checked_bags_per_passenger: BAGGAGE.checkedBagsPerPassenger,
      checked_bags_total: checkedBagsTotal,
      trolleys_per_passenger: BAGGAGE.trolleysPerPassenger,
      trolleys_total: trolleysTotal,
      destination_region: destination.baggageRegion || null,
      checked_usd_per_flight_per_bag: baggageRates?.checkedUsdPerFlight ?? null,
      trolley_usd_per_flight_per_bag: baggageRates?.trolleyUsdPerFlight ?? null,
      flights: 2,
      estimated_cost: baggageEstimate,
      currency: BAGGAGE.currency,
      is_estimate: true,
      pricing_note: baggageRates
        ? 'Published Air Haifa rate for ' + destination.baggageRegion + '; estimate only because the airline reprices baggage by flight/date.'
        : 'No published rate mapping for this destination; baggage estimate omitted rather than guessed.',
      source: BAGGAGE.source
    };
    result.estimated_total_with_baggage = null; // Fare is EUR and baggage estimate is USD; never add unlike currencies.
    result.estimated_total_currency = null;
    result.baggage_estimate_separate = result.baggage.estimated_cost;
    result.baggage_estimate_currency = BAGGAGE.currency;
    result.booking_url = page.url();
    result.selected_option_booking_url = searchUrl;

    // Passenger inputs can be mounted by the site before the user reaches that
    // step (including hidden/early-rendered form fields). Their presence alone
    // must not invalidate a fare captured immediately after selecting both legs.
    // Verify the actual visible EUR total and both selected flight identifiers.
    result.fare_snapshot_diagnostics = {
      ...fareSnapshot,
      verification: {
        outbound_flight_identified: Boolean(cheapestOutbound.flight_number),
        return_flight_identified: Boolean(cheapestReturn.flight_number),
        total_visible: fareSnapshot.totalVisible,
        total_has_eur_currency: /€|EUR/i.test(fareSnapshot.totalText),
        total_parsed: result.base_fare_total !== null,
        booking_url_is_https: /^https:\/\//i.test(result.booking_url),
        passenger_form_visible_informational_only: fareSnapshot.passengerFormVisible
      }
    };
    if (!cheapestOutbound.flight_number || !cheapestReturn.flight_number ||
        result.base_fare_total === null || !fareSnapshot.totalVisible ||
        !/€|EUR/i.test(fareSnapshot.totalText) || !/^https:\/\//i.test(result.booking_url)) {
      result.status = 'pre_passenger_fare_not_verified';
      await page.screenshot({ path: OUT + '/' + destination.code + '-' + outbound + '-fare-not-verified.png', fullPage: true }).catch(() => {});
      return result;
    }
    result.outbound_departure_time = cheapestOutbound.departure_time;
    result.departure_time_filter = { from: OUTBOUND_FROM, to: OUTBOUND_TO };
    result.return_time_filter = { from: RETURN_FROM, to: RETURN_TO };
    result.return_departure_time = cheapestReturn.departure_time;
    result.outbound_arrival_time = cheapestOutbound.arrival_time;
    result.return_arrival_time = cheapestReturn.arrival_time;
    result.status = 'verified_offer';
  } catch (error) {
    result.status = 'error';
    result.error = String(error?.message || error).slice(0, 700);
    result.diagnostics = await diagnostics(page).catch(() => null);
    await page.screenshot({ path: OUT + '/' + destination.code + '-' + outbound + '-error.png', fullPage: true }).catch(() => {});
  } finally {
    await page.close().catch(() => {});
  }
  return result;
}
async function main() {
  await fs.mkdir(OUT, { recursive: true });
  // A persistent Playwright-owned profile keeps cookies/session between local runs.
  // This is normal browser automation; any human security check must be completed by the user.
  const context = await firefox.launchPersistentContext(PROFILE_DIR, {
    headless: HEADLESS,
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    args: ['--no-sandbox']
  });
  console.log('Using persistent Playwright profile: ' + PROFILE_DIR);
  console.log('Browser mode: ' + (HEADLESS ? 'headless' : 'visible'));
  const results = [];
  let blockedBySecurity = false;
  let completedSearches = 0;
  const totalSearches = DESTINATIONS.length * DATES.length;
  try {
    for (const destination of DESTINATIONS) {
      for (const [outbound, returning] of DATES) {
        console.log(destination.code + ': ' + outbound + ' -> ' + returning);
        console.log('Canonical search URL: ' + buildSearchUrl(destination, outbound, returning));
        const row = await searchOne(context, destination, outbound, returning);
        results.push(row);
        completedSearches++;
        console.log(row.status + ': ' + JSON.stringify({ outbound: row.selected_outbound, returning: row.selected_return, base_fare_total: row.base_fare_total, total_text: row.total_text, fare_snapshot_diagnostics: row.fare_snapshot_diagnostics, error: row.error, stage: row.fare_capture_stage, outbound_filter_diagnostics: row.outbound_filter_diagnostics }));
        if (row.status === 'site_security_check_required') {
          blockedBySecurity = true;
          console.error('Air Haifa requires a human security check; stopping further searches.');
          break;
        }
        if (SEARCH_DELAY_MS > 0 && completedSearches < totalSearches) {
          console.log('Waiting ' + SEARCH_DELAY_MS + ' ms before the next Air Haifa search.');
          await wait(SEARCH_DELAY_MS);
        }
      }
      if (blockedBySecurity) break;
    }
  } finally {
    await context.close();
  }
  const candidates = results.filter(row => row.status === 'verified_offer').map(row => ({
    destination: row.destination, outbound: row.outbound, return: row.return,
    amount: row.base_fare_total, currency: row.currency, baggage_estimate: row.baggage?.estimated_cost, baggage_currency: row.baggage?.currency, estimated_total_with_baggage: row.estimated_total_with_baggage,
    outbound_departure_time: row.outbound_departure_time,
    return_departure_time: row.return_departure_time,
    booking_url: row.booking_url
  })).sort((a, b) => a.amount - b.amount);
  const report = {
    generated_at: new Date().toISOString(), origin: 'HFA',
    destinations: DESTINATIONS.map(x => x.code), test_mode: TEST_MODE,
    passengers: { adults: ADULTS, children: CHILDREN, infants: INFANTS, total: PASSENGERS },
    baggage_included: false, baggage: BAGGAGE, coupon_applied: false, date_pairs: DATES,
    security_blocked: blockedBySecurity,
    cheapest_verified_offer: candidates[0] || null,
    warning: blockedBySecurity
      ? 'Air Haifa presented an Imperva/Incapsula human security challenge to the automated browser. No fare was read; this is not evidence that flights are unavailable. Complete the check in a normal browser and retry.'
      : 'Base fare is captured from the flight-selection summary before passenger details. Baggage is calculated separately using the rate table for each destination region; estimates are not live quotes and actual prices vary by flight/date. No booking or payment is performed.',
    results
  };
  await fs.writeFile(OUT + '/results.json', JSON.stringify(report, null, 2));
  const csvRows = ['destination,outbound,return,status,outbound_flight,outbound_time,outbound_price,return_flight,return_time,return_price,base_fare_total,currency,checked_bags,trolleys,baggage_estimate,baggage_currency,estimated_total_with_baggage,booking_url'];
  for (const row of results) {
    csvRows.push([
      row.destination, row.outbound, row.return, row.status,
      row.selected_outbound?.flight_number, row.selected_outbound?.departure_time, row.outbound_price,
      row.selected_return?.flight_number, row.selected_return?.departure_time, row.return_price,
      row.base_fare_total, row.currency, row.baggage?.checked_bags_total, row.baggage?.trolleys_total, row.baggage?.estimated_cost, row.baggage?.currency, row.estimated_total_with_baggage, row.booking_url
    ].map(value => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(','));
  }
  await fs.writeFile(OUT + '/results.csv', csvRows.join('\n'));
  const counts = Object.fromEntries([...new Set(results.map(row => row.status))]
    .map(status => [status, results.filter(row => row.status === status).length]));
  const lines = [
    TEST_MODE ? '# Air Haifa – Single Search Test' : '# Air Haifa – Summer 2027', '',
    'Generated: ' + report.generated_at,
    'Passengers: ' + ADULTS + ' adult(s), ' + CHILDREN + ' child(ren), ' + INFANTS + ' infant(s). Base fare before passenger details; baggage estimate shown separately.',
    'Departure window: ' + OUTBOUND_FROM + '–' + OUTBOUND_TO + '; return window: ' + RETURN_FROM + '–' + RETURN_TO, '',
    'Test mode: ' + TEST_MODE,
    'Searches attempted: ' + results.length + ' / ' + totalSearches,
    'Verified round-trip offers: ' + candidates.length,
    'Statuses: ' + JSON.stringify(counts),
    blockedBySecurity ? 'Blocked: Air Haifa requires human security verification; no fare data was captured.' :
      (candidates[0] ? 'Lowest verified base fare: ' + candidates[0].currency + ' ' + candidates[0].amount + ' – ' + candidates[0].destination + ', ' + candidates[0].outbound + ' to ' + candidates[0].return : 'No verified round-trip offer extracted.'),
    '', report.warning, '',
    '| Destination | Dates | Status | Outbound | Return | Base fare |',
    '|---|---|---|---|---|---|',
    ...results.map(row => '| ' + row.destination + ' | ' + row.outbound + ' → ' + row.return + ' | ' +
      row.status + ' | ' + (row.selected_outbound ? row.selected_outbound.departure_time + ' / ' + row.outbound_price : '—') +
      ' | ' + (row.selected_return ? row.selected_return.departure_time + ' / ' + row.return_price : '—') +
      ' | ' + (row.base_fare_total != null ? row.currency + ' ' + row.base_fare_total : '—') + ' |'),
    '',
    '## All time-window matches',
    ...results.flatMap(row => (row.options || []).map((option, index) =>
      '- ' + row.destination + ' ' + row.outbound + ' → ' + row.return +
      ' · Out ' + option.outbound_time + ' (' + option.outbound_flight + ')' +
      ' · Back ' + option.return_time + ' (' + option.return_flight + ')' +
      ' · Displayed legs sum: EUR ' + option.displayed_legs_sum +
      ' · [Open Air Haifa results](' + option.booking_url + ')'
    ))
  ];
  const markdown = lines.join('\n');
  await fs.writeFile(OUT + '/summary.md', markdown);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, markdown + '\n');
  }
  console.log('Completed ' + results.length + ' searches; visible price candidates: ' + candidates.length);
  if (candidates.length === 0) { console.error('No verified offers; marking workflow as failed instead of reporting success.'); process.exitCode = 2; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
