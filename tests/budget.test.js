/* Budget day: the tax rules live in Tax.YEARS, so a new year is one entry. These tests check that the engine follows that table,
   that the diff script and the Budget article draft work for a made-up next year, and that the draft cannot go live half-written. */
'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const Tax = require(path.join(ROOT, 'assets', 'tax.js')), B = require(path.join(ROOT, 'scripts', 'budget-diff.js')), CTC = require(path.join(ROOT, 'scripts', 'ctc-pages.js'));
const BASE = Tax.YEARS[Tax.CURRENT];
// A made-up next year: a ₹1 lakh standard deduction and a ₹13 lakh tax-free limit in the new regime. Nothing here predicts a Budget.
const withNextYear = fn => { Tax.YEARS['2099-00'] = { ...BASE, label: 'FY 2099-00', rebateNew: 1300000, k: { ...BASE.k, stdNew: 100000 } }; try { return fn(); } finally { delete Tax.YEARS['2099-00']; } };

test('the site engine is the current year of the rules table', () => {
  const T = Tax.forYear(Tax.CURRENT);
  assert.equal(Tax.year, Tax.CURRENT); assert.equal(Tax.label, BASE.label); assert.equal(Tax.K, BASE.k);
  for (let i = 0; i <= 6e7; i += 99991) for (const r of ['new', 'old']) assert.equal(T.computeTax(i, r).total, Tax.computeTax(i, r).total, `${r} ${i}`);
  assert.throws(() => Tax.forYear('1999-00'), /No tax rules for 1999-00/);
});

test('a new year in the table changes only that year', () => withNextYear(() => {
  const N = Tax.forYear('2099-00');
  assert.equal(N.computeTax(1290000, 'new').total, 0, 'under the made-up ₹13 lakh limit');
  assert.ok(Tax.computeTax(1290000, 'new').total > 0, 'the current year keeps the ₹12 lakh limit');
  assert.equal(N.computeTax(1310000, 'new').total, 10000 * 1.04, 'marginal relief follows the new limit');
  const s = N.salary({ ...CTC.BASE, ctc: 2000000 }), c = Tax.salary({ ...CTC.BASE, ctc: 2000000 });
  assert.equal(c.new.taxable - s.new.taxable, 25000, 'the larger standard deduction lowers taxable income by ₹25,000');
}));

test('the Budget diff names what changed and recomputes in-hand pay with both years', () => withNextYear(() => {
  assert.deepEqual(B.pair(), [Tax.CURRENT, '2099-00']);
  assert.deepEqual(B.rulesDiff(Tax.CURRENT, '2099-00').map(d => [d.label, d.before, d.after]),
    [['No tax up to (new regime, section 87A)', '₹12 lakh', '₹13 lakh'], ['Standard deduction (new regime)', '₹75,000', '₹1,00,000']]);
  const row = B.compare(Tax.CURRENT, '2099-00', [20])[0], after = Tax.forYear('2099-00').salary({ ...CTC.BASE, ctc: 2000000 });
  assert.equal(row.after, after[after.best].inHandMonth); assert.ok(row.change > 0);
  const lines = []; assert.equal(B.main([Tax.CURRENT, '2099-00'], l => lines.push(l)), 0); assert.match(lines.join('\n'), /Standard deduction \(new regime\)[\s\S]*₹20 LPA/);
}));

test('the Budget article draft fills every figure, and cannot be published half-written', () => withNextYear(() => {
  const draft = fs.readFileSync(path.join(ROOT, 'drafts', 'budget-tax-changes.html'), 'utf8'), t = B.tokens((h, rows) => `<table>${rows.length}</table>`);
  let html = draft; for (const [k, v] of Object.entries(t)) html = html.split(k).join(v);
  assert.deepEqual([...new Set(html.match(/\{\{[A-Z0-9_]+\}\}/g))].sort(), ['{{MORE_ARTICLES}}', '{{READ_MINS}}', '{{SITE_NAME}}', '{{UPDATED_ON}}'], 'only the tokens every article gets');
  assert.match(html, /\[\[WRITE:/, 'the draft marks what must be written on the day');
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'check.js'), 'utf8'), /\[\[WRITE/, 'the site check refuses a page that still has a placeholder');
  assert.ok(!fs.readdirSync(ROOT).includes('budget-tax-changes.html'), 'the draft stays out of the site until the day');
}));

test('with one year in the table there is nothing to compare', () => { assert.equal(B.pair(), null); assert.deepEqual(B.tokens(() => ''), {}); });
