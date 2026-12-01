/** Warner Eats — retrieve the district's rendered public dining menu. */
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const SOURCE = 'https://www.warnerusd.net/dining/';
const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const DAY = /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\s*,?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:\s*,?\s+(\d{4}))?\s*$/i;
const MEAL = /^(Breakfast|Lunch|Dinner|Supper|Snack)(?:\s*:\s*(.*))?$/i;
const END = /^(?:In accordance with Federal Civil Rights|Department of Agriculture \(USDA\) Civil Rights|Persons with disabilities|To file a program discrimination|USDA is an equal opportunity provider|Find Us|Stay Connected|Copyright ©|Powered By)/i;

function dateFrom(m, now) {
  const month = MONTHS.indexOf(m[2].toLowerCase().slice(0,3));
  const day = Number(m[3]);
  const y = now.getUTCFullYear();
  const years = m[4] ? [Number(m[4])] : [y-1,y,y+1];
  const dates = years.map(year => new Date(Date.UTC(year,month,day,12)))
    .filter(d => d.getUTCMonth() === month && d.getUTCDate() === day && DAYS[d.getUTCDay()].toLowerCase() === m[1].toLowerCase());
  dates.sort((a,b) => Math.abs(a-now)-Math.abs(b-now));
  return dates[0]?.toISOString().slice(0,10) ?? null;
}

export function extractLunch(text, now = new Date()) {
  const lines = text.split(/\r?\n/).map(s=>s.replace(/[\u00a0\u202f]/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean);
  const byDate = new Map();
  let current = null, meal = '';
  for (const line of lines) {
    if (END.test(line) && byDate.size) break;
    const dateMatch = line.match(DAY);
    if (dateMatch) {
      const date = dateFrom(dateMatch,now);
      current = date ? {date,parts:[]} : null;
      meal = '';
      continue;
    }
    const label = line.match(MEAL);
    if (label) {
      meal = label[1].toLowerCase();
      if (current && meal === 'lunch') {
        byDate.set(current.date,current);
        if (label[2]) current.parts.push(label[2]);
      }
      continue;
    }
    if (current && meal === 'lunch' && !/^(Explore|Translate|Sign in)$/i.test(line)) current.parts.push(line);
  }
  return [...byDate.values()].map(({date,parts})=>({date,lunch:parts.join(', ').split(/\s*,\s*/).map(s=>s.trim()).filter(Boolean)}))
    .filter(d=>d.lunch.length).sort((a,b)=>a.date.localeCompare(b.date));
}

async function main() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({headless:true});
  let days = [];
  try {
    const page = await browser.newPage({locale:'en-US',timezoneId:'America/Los_Angeles'});
    const response = await page.goto(SOURCE,{waitUntil:'domcontentloaded',timeout:60000});
    if (response && !response.ok()) throw new Error(`District site HTTP ${response.status()}`);
    // Wait for the actual dining content, not merely the site's navigation shell.
    const deadline = Date.now()+45000;
    let renderedText = '';
    while (Date.now()<deadline) {
      renderedText = await page.locator('body').innerText({timeout:10000});
      days = extractLunch(renderedText);
      if (days.length) {
        // Give asynchronously loaded meal cards a moment to finish rendering.
        await page.waitForTimeout(1500);
        const nextText = await page.locator('body').innerText({timeout:10000});
        const next = extractLunch(nextText);
        if (next.length >= days.length) days = next;
        break;
      }
      await page.waitForTimeout(1000);
    }
    if (!days.length) {
      console.error('Rendered page title:',await page.title());
      console.error('Rendered page URL:',page.url());
      console.error('Rendered page text (first 4000 characters):',renderedText.slice(0,4000));
      throw new Error('No lunch dates found in the rendered page. Existing deployment left unchanged.');
    }
    // Do not mark an old menu as a new successful update if the district serves stale data.
    const now = new Date();
    const local = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
    const get = t=>local.find(p=>p.type===t).value;
    const today = new Date(`${get('year')}-${get('month')}-${get('day')}T12:00:00Z`);
    const monday = new Date(today); monday.setUTCDate(today.getUTCDate()-((today.getUTCDay()+6)%7));
    if (!days.some(d=>d.date>=monday.toISOString().slice(0,10))) {
      throw new Error(`District menu contains only past weeks (${days[0].date} through ${days.at(-1).date}); existing deployment left unchanged.`);
    }
    await mkdir('site',{recursive:true});
    await writeFile('site/menu.json',JSON.stringify({source:SOURCE,checkedAt:now.toISOString(),days},null,2)+'\n');
    console.log(`Retrieved ${days.length} lunch dates: ${days[0].date} through ${days.at(-1).date}`);
    for (const day of days) console.log(`${day.date}: ${day.lunch[0]}`);
  } finally { await browser.close(); }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main().catch(e=>{console.error(e);process.exitCode=1;});
