#!/usr/bin/env node
/* Budget day helper: what changes between two tax years in assets/tax.js (Tax.YEARS).
   As a script:  node scripts/budget-diff.js [from] [to]      e.g. node scripts/budget-diff.js 2026-27 2027-28
     prints the rules that changed, the monthly in-hand and tax at each CTC under both years, and every source line
     that still names the old year in words (most labels come from Tax.label and update by themselves).
   As a module: used by scripts/build.js for the {{BUDGET_*}} tokens of the Budget article (drafts/budget-tax-changes.html). */
const fs = require('fs'), path = require('path');
const Tax = require('../assets/tax.js'), CTC = require('./ctc-pages.js');
const ROOT = path.join(__dirname, '..');
const inr = n => (n < 0 ? '−' : '') + '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.abs(Math.round(n)));
const signed = n => (Math.round(n) > 0 ? '+' : '') + inr(n);
const lakh = n => n >= 1e7 ? '₹' + +(n / 1e7).toFixed(2) + ' crore' : '₹' + +(n / 1e5).toFixed(2) + ' lakh';
const slabs = s => s.map(([lim, r], i) => `${Math.round(r * 100)}% ${lim === Infinity ? 'above ₹' + +(s[i - 1][0] / 1e5) + 'L' : 'up to ₹' + +(lim / 1e5) + 'L'}`).join(', ');
const pct = r => +(r * 100).toFixed(2) + '%';

/** Rules people care about, in words. Each: [label, how to read it from a year, how to show it]. */
const RULES = [
  ['New regime slabs', y => y.newSlabs, slabs], ['Old regime slabs', y => y.oldSlabs, slabs],
  ['No tax up to (new regime, section 87A)', y => y.rebateNew, lakh], ['No tax up to (old regime, section 87A)', y => y.rebateOld, lakh],
  ['Standard deduction (new regime)', y => y.k.stdNew, inr], ['Standard deduction (old regime)', y => y.k.stdOld, inr],
  ['Section 80C limit', y => y.k.cap80c, inr], ['NPS 80CCD(1B) limit', y => y.k.cap1b, inr], ['Home-loan interest limit', y => y.k.capHome, inr],
  ['Employer NPS deduction (new regime)', y => y.k.npsNew, pct], ['Employer NPS deduction (old regime)', y => y.k.npsOld, pct],
  ['Employer PF + NPS tax-free limit', y => y.k.empCap, inr],
  ['Surcharge', y => y.surcharge, s => s.slice().reverse().map(([t, r]) => `${pct(r)} above ${lakh(t)}`).join(', ')],
  ['Top surcharge, new / old regime', y => [y.surchargeNewTop, y.surchargeOldTop], v => v.map(pct).join(' / ')],
  ['Health and education cess', y => y.cess, pct], ['HRA 50% cities', y => y.metros, v => v.join(', ')],
];
const same = (a, b) => JSON.stringify(a, (k, v) => v === Infinity ? 'inf' : v) === JSON.stringify(b, (k, v) => v === Infinity ? 'inf' : v);

function rulesDiff(from, to) {
  const A = Tax.YEARS[from], B = Tax.YEARS[to]; if (!A || !B) throw new Error(`Tax.YEARS has no ${!A ? from : to}`);
  return RULES.filter(([, get]) => !same(get(A), get(B))).map(([label, get, show]) => ({ label, before: show(get(A)), after: show(get(B)) }));
}
function compare(from, to, lakhs = CTC.LPAS) {
  const A = Tax.forYear(from), B = Tax.forYear(to);
  return lakhs.map(l => { const a = A.salary({ ...CTC.BASE, ctc: l * 1e5 }), b = B.salary({ ...CTC.BASE, ctc: l * 1e5 }), x = a[a.best], y = b[b.best];
    return { lakh: l, before: x.inHandMonth, after: y.inHandMonth, change: y.inHandMonth - x.inHandMonth, taxBefore: x.tax, taxAfter: y.tax, regimeAfter: b.best }; });
}
/** The two years the Budget article compares: this year and next once the next year is in Tax.YEARS, last year and this year after the switch. */
function pair() {
  const ys = Object.keys(Tax.YEARS).sort(), i = ys.indexOf(Tax.CURRENT);
  if (ys[i + 1]) return [Tax.CURRENT, ys[i + 1]];
  if (i > 0) return [ys[i - 1], Tax.CURRENT];
  return null;
}
function tokens(table) {
  const p = pair(); if (!p) return {};
  const [from, to] = p, rows = compare(from, to), at = l => rows.find(r => r.lakh === l), t = {};
  t['{{BUDGET_FROM}}'] = Tax.YEARS[from].label; t['{{BUDGET_TO}}'] = Tax.YEARS[to].label;
  const diff = rulesDiff(from, to);
  t['{{BUDGET_RULES}}'] = diff.length ? table(['Rule', Tax.YEARS[from].label, Tax.YEARS[to].label], diff.map(d => [d.label, d.before, d.after])) : '<p>No change to the income-tax rules for salaried people.</p>';
  t['{{BUDGET_TABLE}}'] = table(['CTC', `In hand a month, ${Tax.YEARS[from].label}`, `In hand a month, ${Tax.YEARS[to].label}`, 'Change a month', `Income tax a year, ${Tax.YEARS[to].label}`],
    [5, 8, 10, 12, 15, 18, 20, 25, 30, 40, 50].map(at).map(r => [`<a href="${CTC.fileFor(r.lakh)}">₹${r.lakh} LPA</a>`, inr(r.before), inr(r.after), signed(r.change), r.taxAfter >= 1 ? inr(r.taxAfter) : 'Nil']));
  for (const l of [12, 20, 30]) { t[`{{BUDGET_${l}_BEFORE}}`] = inr(at(l).before); t[`{{BUDGET_${l}_AFTER}}`] = inr(at(l).after); t[`{{BUDGET_${l}_CHANGE}}`] = signed(at(l).change); }
  t['{{BUDGET_NEW_SLABS}}'] = table(['Taxable income', 'Tax rate'], Tax.YEARS[to].newSlabs.map(([lim, r], i, s) => [i === 0 ? 'Up to ' + lakh(lim) : lim === Infinity ? 'Above ' + lakh(s[i - 1][0]) : `${lakh(s[i - 1][0])} to ${lakh(lim)}`, r === 0 ? 'Nil' : pct(r)]));
  return t;
}

/** Source lines that name a tax year in words, for a person to read on the day (labels made from Tax.label are not listed). */
function mentions(year) {
  const out = [], files = [...fs.readdirSync(ROOT).filter(f => f.endsWith('.html')), ...['scripts', 'assets'].flatMap(d => fs.readdirSync(path.join(ROOT, d)).filter(f => f.endsWith('.js')).map(f => d + '/' + f))];
  for (const f of files) fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((line, i) => { if (line.includes(year) && !/tax\.js$|budget-diff\.js$/.test(f)) out.push(`${f}:${i + 1}: ${line.trim().slice(0, 140)}`); });
  return out;
}

function main(args, log = console.log) {
  const ys = Object.keys(Tax.YEARS).sort(), [from = Tax.CURRENT, to = ys[ys.indexOf(Tax.CURRENT) + 1]] = args;
  if (!to) { log(`Tax.YEARS has only ${ys.join(', ')}. Add the new year to YEARS in assets/tax.js first (see docs/budget-day.md).`); return 1; }
  const console = { log };
  console.log(`\nRules that change, ${from} → ${to}:`); const d = rulesDiff(from, to);
  if (!d.length) console.log('  none'); for (const r of d) console.log(`  ${r.label}\n    before: ${r.before}\n    after:  ${r.after}`);
  console.log('\nMonthly in-hand at each CTC (typical structure, better regime):');
  for (const r of compare(from, to)) console.log(`  ₹${String(r.lakh).padStart(2)} LPA  ${inr(r.before).padStart(10)} → ${inr(r.after).padStart(10)}  ${signed(r.change).padStart(9)} a month   tax ${inr(r.taxBefore)} → ${inr(r.taxAfter)} (${r.regimeAfter})`);
  const m = mentions(from); console.log(`\n${m.length} source lines name ${from} in words. Most are history ("from FY ${from}") and stay; read each one:`); for (const l of m) console.log('  ' + l);
  return 0;
}

module.exports = { rulesDiff, compare, pair, tokens, mentions, main };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
