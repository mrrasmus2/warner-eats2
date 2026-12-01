/**
 * Warner Eats live lunch menu, GitHub Pages scheduled data generator.
 * Reads the public Warner USD dining page and returns its published lunch menu.
 * Requires no packages, keys, or accounts with the school district.
 */
const SOURCE = 'https://www.warnerusd.net/dining/';
const DAY_PATTERN = /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const END_OF_MENU = /^(In accordance with Federal Civil Rights|Persons with disabilities|To file a program discrimination|USDA is an equal opportunity provider|Find Us|Stay Connected|Copyright ©)/i;

function decodeEntities(s) {
  const named = {amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', hellip: '…', copy: '©'};
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, ent) => {
    const key = ent.toLowerCase();
    if (key.startsWith('#')) {
      const n = key.startsWith('#x') ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
      return Number.isInteger(n) && n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
    }
    return named[key] ?? match;
  });
}

function visibleLines(html) {
  return decodeEntities(html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(?:h[1-6]|p|div|section|article|li|br|tr|td|main|pre|dd|dt)\b[^>]*>/gi, '\n')
    .replace(/<\/(?:h[1-6]|p|div|section|article|li|tr|td|main|pre|dd|dt)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' '))
    .split(/\n+/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function getDate(dayName, monthName, dayOfMonth, explicitYear) {
  const month = MONTHS.indexOf(monthName.toLowerCase().slice(0, 3));
  const day = Number(dayOfMonth);
  if (month === -1 || day < 1 || day > 31) return null;
  const now = new Date();
  const year = now.getUTCFullYear();
  const candidates = explicitYear ? [Number(explicitYear)] : [year - 1, year, year + 1];
  const possible = candidates
    .map(y => new Date(Date.UTC(y, month, day, 12)))
    .filter(d => d.getUTCMonth() === month && d.getUTCDate() === day && DAYS[d.getUTCDay()].toLowerCase() === dayName.toLowerCase());
  if (!possible.length) return null;
  possible.sort((a, b) => Math.abs(a - now) - Math.abs(b - now));
  return possible[0].toISOString().slice(0, 10);
}

export function extractLunch(html) {
  const lines = visibleLines(html);
  const byDate = new Map();
  let current = null;
  let meal = null;
  for (const line of lines) {
    if (END_OF_MENU.test(line) && byDate.size) break;
    const m = line.match(DAY_PATTERN);
    if (m) {
      const date = getDate(m[1], m[2], m[3], m[4]);
      current = date ? {date, lunch: []} : null;
      if (current) byDate.set(date, current);
      meal = null;
      continue;
    }
    if (/^Lunch\s*:?$/i.test(line)) { meal = 'lunch'; continue; }
    if (/^Breakfast\s*:?$/i.test(line)) { meal = 'breakfast'; continue; }
    if (!current || meal !== 'lunch') continue;
    if (line.length > 1500 || /^(?:Explore|Translate|Sign in|USDA|Find Us)$/i.test(line)) continue;
    current.lunch.push(line);
  }
  return [...byDate.values()]
    .map(({date, lunch}) => ({
      date,
      lunch: lunch.join(' ')
        .split(/\s*,\s*/)
        .map(item => item.trim())
        .filter(Boolean)
        .slice(0, 60)
    }))
    .filter(day => day.lunch.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}


import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

async function main() {
  const response = await fetch(SOURCE, {
    signal: AbortSignal.timeout(30000),
    headers: {'Accept':'text/html','User-Agent':'Mozilla/5.0 (compatible; Warner-Eats/2.0; school lunch display)'}
  });
  if (!response.ok) throw new Error(`District site HTTP ${response.status}`);
  const html = await response.text();
  const days = extractLunch(html);
  if (!days.length) throw new Error('No lunch dates found. Existing Pages deployment has been left unchanged.');
  await mkdir('site', {recursive:true});
  await writeFile('site/menu.json', JSON.stringify({source:SOURCE, checkedAt:new Date().toISOString(),days},null,2)+'\n');
  console.log(`Retrieved ${days.length} dates: ${days[0].date} to ${days.at(-1).date}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {console.error(error);process.exitCode=1;});
}
