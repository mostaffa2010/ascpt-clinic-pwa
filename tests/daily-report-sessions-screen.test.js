import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Daily Report Sessions Table (Desktop Screen Copy) ---');

const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8').replace(/\r\n/g, '\n');
const dailyJs = fs.readFileSync(path.join(rootDir, 'js/finance-daily.js'), 'utf-8').replace(/\r\n/g, '\n');
const financeCss = fs.readFileSync(path.join(rootDir, 'css/views/finance.css'), 'utf-8').replace(/\r\n/g, '\n');

const columnLabels = (tableId) => {
  const tableStart = html.indexOf(`id="${tableId}"`);
  assert.ok(tableStart > -1, `#${tableId} must exist in index.html`);
  const theadEnd = html.indexOf('</thead>', tableStart);
  assert.ok(theadEnd > tableStart, `#${tableId} must have a <thead>`);
  const thead = html.slice(tableStart, theadEnd);
  return [...thead.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)]
    .map(m => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
};

// ========================================================
// Scenario 1: The screen copy carries exactly the printed columns
// ========================================================
console.log('Scenario 1: Screen table columns match the printed daily report columns');
{
  const printColumns = columnLabels('finance-report-table');
  const screenColumns = columnLabels('finance-report-screen-table');

  assert.equal(printColumns.length, 7, `The printed daily report must have 7 columns, found ${printColumns.length}`);
  assert.deepEqual(
    screenColumns,
    printColumns,
    `The desktop screen table must repeat the printed columns in the same order.\n` +
    `  printed: ${JSON.stringify(printColumns)}\n  screen:  ${JSON.stringify(screenColumns)}`
  );
  console.log(`✓ Scenario 1 passed: both statements share the same ${screenColumns.length} columns.`);
}

// ========================================================
// Scenario 2: One row builder, used by both tables (no duplicated logic)
// ========================================================
console.log('Scenario 2: A single shared row builder fills both tables');
{
  const builderDeclarations = dailyJs.match(/export function buildDailyReportRowsHTML\s*\(/g) || [];
  assert.equal(
    builderDeclarations.length,
    1,
    'js/finance-daily.js must declare buildDailyReportRowsHTML exactly once (single source of truth)'
  );
  assert.ok(
    /reportTbody\.innerHTML = buildDailyReportRowsHTML\(allSessions\)/.test(dailyJs),
    'The printed report tbody must be filled by the shared builder from the full day sessions'
  );
  assert.ok(
    /const screenRowsHTML = buildDailyReportRowsHTML\(filteredSessions\)/.test(dailyJs),
    'The desktop screen table must be filled by the same builder, from the doctor-filtered sessions'
  );
  assert.ok(
    /if \(list\.length === 0\) return '';/.test(dailyJs),
    'The shared builder must return an empty string when there are no sessions'
  );
  console.log('✓ Scenario 2 passed: both statements are rendered by the same builder.');
}

// ========================================================
// Scenario 3: Empty day shows nothing (no empty box)
// ========================================================
console.log('Scenario 3: The screen card is hidden whenever the day has no rows');
{
  assert.ok(
    /reportScreenCard\.classList\.toggle\('is-visible', screenRowsHTML !== ''\)/.test(dailyJs),
    "The screen card must only receive the 'is-visible' class when the builder produced rows"
  );
  console.log('✓ Scenario 3 passed: empty days keep the card hidden.');
}

// ========================================================
// Scenario 4: Desktop only, never printed
// ========================================================
console.log('Scenario 4: Screen copy is desktop-gated and excluded from print');
{
  const cardIndex = html.indexOf('id="card-finance-report-sessions-screen"');
  assert.ok(cardIndex > -1, 'index.html must contain the desktop screen card');
  const cardTagStart = html.lastIndexOf('<div', cardIndex);
  const cardTag = html.slice(cardTagStart, html.indexOf('>', cardIndex) + 1);
  assert.ok(cardTag.includes('no-print'), 'The screen card must carry .no-print so it never appears in the printed report');
  assert.ok(
    cardIndex < html.indexOf('id="finance-report-table"'),
    'The screen card must sit above the printed report card, directly under the doctors cards'
  );
  assert.ok(
    html.indexOf('id="daily-doctors-mobile-deck"') < cardIndex,
    'The screen card must come after the doctors cards in the daily report'
  );

  assert.ok(
    /#card-finance-report-sessions-screen \{\n\s*display: none;\n\}/.test(financeCss),
    'css/views/finance.css must hide the screen card by default (mobile and every other width)'
  );
  assert.ok(
    /@media screen and \(min-width: 992px\) \{\n\s*#card-finance-report-sessions-screen\.is-visible \{\n\s*display: block;/.test(financeCss),
    'css/views/finance.css must show the screen card only from the 992px desktop breakpoint up'
  );
  console.log('✓ Scenario 4 passed: desktop breakpoint 992px, hidden everywhere else, excluded from print.');
}

// ========================================================
// Scenario 5: The printed report card is untouched
// ========================================================
console.log('Scenario 5: The printed report table keeps its own print-only behaviour');
{
  assert.ok(html.includes('id="card-finance-report-sessions"'), 'The printed report card must still exist in index.html');
  assert.ok(
    /#card-finance-report-sessions \{\n\s*display: none !important;\n\}/.test(
      fs.readFileSync(path.join(rootDir, 'css/base.css'), 'utf-8').replace(/\r\n/g, '\n')
    ),
    'css/base.css must keep hiding the printed report card on screen'
  );
  assert.ok(html.includes('id="finance-report-tbody"'), 'The printed report tbody must still exist');
  console.log('✓ Scenario 5 passed: printing behaviour is unchanged.');
}

console.log('All Daily Report Sessions Table (Desktop Screen Copy) tests passed.');
