/* Indian income-tax engine — salaried individuals. Pure functions, no DOM. Used by the salary and hike calculators and every page that quotes tax.
   The rules for each tax year are in YEARS below; the site uses CURRENT. Budget day: add the new year to YEARS (copy the last one, change only
   what the Budget changed), run `node scripts/budget-diff.js <old> <new>`, and follow docs/budget-day.md. */
const Tax = (() => {
  const YEARS = {
    // Tax Year 2026-27 (FY 2026-27). Slabs, standard deduction, rebate and surcharge are unchanged from FY 2025-26.
    '2026-27': {
      label: 'FY 2026-27',
      newSlabs: [[400000, 0], [800000, 0.05], [1200000, 0.10], [1600000, 0.15], [2000000, 0.20], [2400000, 0.25], [Infinity, 0.30]],
      oldSlabs: [[250000, 0], [500000, 0.05], [1000000, 0.20], [Infinity, 0.30]],
      rebateNew: 1200000,          // section 87A: no tax up to this taxable income in the new regime (rebate up to ₹60,000), with marginal relief just above
      rebateOld: 500000,           // section 87A in the old regime (rebate up to ₹12,500), no marginal relief
      surcharge: [[5e7, 0.25], [2e7, 0.25], [1e7, 0.15], [5e6, 0.10]],     // descending: above ₹5 crore, ₹2 crore, ₹1 crore, ₹50 lakh
      surchargeNewTop: 0.25, surchargeOldTop: 0.37,                        // above the top threshold: the new regime is capped at 25%
      cess: 0.04,
      metros: ['Delhi', 'Mumbai', 'Kolkata', 'Chennai', 'Bengaluru', 'Hyderabad', 'Pune', 'Ahmedabad'],      // HRA up to 50% of basic; Income-tax Rules 2026 added the last four
      k: { stdNew: 75000, stdOld: 50000, npsNew: 0.14, npsOld: 0.10, cap80c: 150000, cap1b: 50000, capHome: 200000, capDis: 125000,
           empCap: 750000, pfCeiling: 25000, pfRate: 0.12, gratuityRate: 0.0481 },   // pfCeiling: the EPF wage ceiling, ₹25,000 a month from 17 September 2026 (₹15,000 before), so capped PF is ₹3,000 a month
    },
  };
  const CURRENT = '2026-27';

  /** The whole engine for one tax year's rules. Tax itself is make(CURRENT); Tax.forYear(y) gives another year, for comparisons. */
  function make(year) {
  const R = YEARS[year]; if (!R) throw new Error('No tax rules for ' + year);
  const NEW_SLABS = R.newSlabs, OLD_SLABS = R.oldSlabs, SURCHARGE = R.surcharge, SURCHARGE_OLD_TOP = R.surchargeOldTop;
  const SUR_LEVELS = SURCHARGE.map(x => x[0]).sort((a, b) => a - b), SUR_TOP = SUR_LEVELS[SUR_LEVELS.length - 1];

  function slabTax(income, slabs) {
    let prev = 0, tax = 0;
    for (const [limit, rate] of slabs) {
      if (income > prev) tax += (Math.min(income, limit) - prev) * rate;
      if (income <= limit) break;
      prev = limit;
    }
    return tax;
  }

  function baseTax(income, regime) {
    income = Math.max(0, income);
    if (regime === 'new') {
      const t = slabTax(income, NEW_SLABS);
      if (income <= R.rebateNew) return 0;             // 87A rebate
      return Math.min(t, income - R.rebateNew);        // marginal relief
    }
    const t = slabTax(income, OLD_SLABS);
    return income <= R.rebateOld ? 0 : t;              // 87A rebate
  }

  function surchargeRate(income, regime) {
    if (income > SUR_TOP) return regime === 'old' ? SURCHARGE_OLD_TOP : R.surchargeNewTop;
    for (const [t, r] of SURCHARGE) if (income > t) return r;
    return 0;
  }

  function taxBeforeRelief(income, regime) {
    const base = baseTax(income, regime);
    return base * (1 + surchargeRate(income, regime));
  }

  /** Total tax for a given taxable income, incl. surcharge (with marginal relief) and 4% cess. */
  function computeTax(income, regime) {
    income = Math.max(0, Math.round(Number(income) || 0));              // anything that is not a number counts as no income
    const base = baseTax(income, regime);
    let withSur = taxBeforeRelief(income, regime);
    const rate = surchargeRate(income, regime);
    if (rate > 0) {
      const thresholds = SUR_LEVELS.filter(t => income > t);
      const T = thresholds[thresholds.length - 1];
      const atT = taxBeforeRelief(T, regime);
      withSur = Math.min(withSur, atT + (income - T));
    }
    const surcharge = Math.max(0, withSur - base);
    const cess = withSur * R.cess;
    return { base, surcharge, cess, total: withSur + cess };
  }

  /** The working behind computeTax: tax slab by slab, then rebate or marginal relief, surcharge and cess. Totals always equal computeTax. */
  function breakdown(income, regime) {
    income = Math.max(0, Math.round(Number(income) || 0));
    const slabs = regime === 'new' ? NEW_SLABS : OLD_SLABS, rows = []; let prev = 0, slabTax = 0;
    for (const [lim, rate] of slabs) {
      if (income > prev) { const to = Math.min(income, lim), amt = to - prev; rows.push({ from: prev, to: lim, rate, amount: amt, tax: amt * rate }); slabTax += amt * rate; }
      if (income <= lim) break; prev = lim;
    }
    const full = computeTax(income, regime), rebate = Math.max(0, slabTax - full.base);
    const kind = rebate < 0.5 ? 'none' : (regime === 'new' ? (income <= R.rebateNew ? 'rebate' : 'relief') : 'rebate');
    return { income, rows, slabTax, rebate, kind, afterRebate: full.base, surcharge: full.surcharge, cess: full.cess, total: full.total };
  }

  /* ====================================================================================
     Salary engine v2.  Three layers, all pure functions:
       structure(inp)   CTC mode: turns % / ₹ choices into annual amounts (special allowance balances the CTC)
       fromPayslip(p)   Payslip mode: turns monthly payslip lines into the same annual amounts
       assess(a, d)     Taxes the amounts under both regimes; d = deductions / personal details
     salary(legacy)     Backward-compatible wrapper used by the hike / offer / by-CTC pages.
     ==================================================================================== */
  const METRO_CITIES = R.metros;           // cities where the HRA exemption can be up to 50% of basic (old regime)
  const K = R.k;
  /** annual amount from a value entered as 'pct' (of base), 'yr' or 'mo' */
  const per = (mode, v, base) => { v = Number(v) || 0; return mode === 'pct' ? (base || 0) * v / 100 : mode === 'mo' ? v * 12 : v; };

  function employerPf(inp, basic) {
    const m = inp.pfMode || (inp.pfCap ? 'cap' : 'full');
    if (m === 'full') return basic * K.pfRate;
    if (m === 'cap') return Math.min(basic / 12, K.pfCeiling) * 12 * K.pfRate;
    return per(m, inp.pfVal, basic);                      // custom: pct of basic / ₹ per year / ₹ per month
  }

  /** Gratuity accrual inside CTC. Bases: 'basic' (4.81% of basic), 'wages' (4.81% of wages, where wages are at least 50% of
   *  total remuneration excluding the gratuity itself), 'custom' (% of basic or ₹ you enter), 'off'. Legacy: gratuityOn / gratuity booleans. */
  function gratuityOf(inp, ctc, basic) {
    const mode = inp.gratMode || ((inp.gratuityOn != null ? inp.gratuityOn : inp.gratuity) ? 'basic' : 'off');
    if (mode === 'basic') return basic * K.gratuityRate;
    if (mode === 'wages') {
      const r = K.gratuityRate, solved = r * 0.5 * ctc / (1 + r * 0.5);          // wages = 50% of (CTC - gratuity), gratuity = r * wages
      return basic > 0.5 * (ctc - solved) ? basic * r : solved;                  // basic already above 50% -> wages are simply basic
    }
    if (mode === 'custom') return per(inp.gratCustomMode || 'yr', inp.gratVal, basic);
    return 0;
  }

  function structure(inp) {
    const ctc = Math.max(0, Number(inp.ctc) || 0);
    const basic = per(inp.basicMode || 'pct', inp.basicVal == null ? 40 : inp.basicVal, ctc);
    const hra = per(inp.hraMode || 'pct', inp.hraVal == null ? 50 : inp.hraVal, basic);
    const bonusTarget = per(inp.bonusMode || 'pct', inp.bonusVal, ctc);
    const bonus = bonusTarget * (inp.payoutPct == null ? 100 : inp.payoutPct) / 100;     // what is actually paid
    const others = (inp.others || []).map(o => ({ name: o.name || 'Allowance', kind: o.kind || 'other', amt: per(o.mode || 'yr', o.val, 0) }));
    const otherSum = others.reduce((s, o) => s + o.amt, 0);
    const pf = employerPf(inp, basic);
    const gratuity = gratuityOf(inp, ctc, basic);
    const employerNps = Math.min(per(inp.npsMode || 'yr', inp.npsVal, basic), ctc);
    const insurance = per(inp.insMode || 'yr', inp.insVal, 0);
    const vpf = per(inp.vpfMode || 'mo', inp.vpfVal, basic);
    const allocated = basic + hra + bonusTarget + otherSum + pf + gratuity + employerNps + insurance;
    const special = ctc - allocated;
    return { ctc, basic, hra, bonusTarget, bonus, others, otherSum, special: Math.max(0, special), shortfall: Math.max(0, -special),
             employerPf: pf, employeePf: pf, vpf, gratuity, employerNps, insurance, allocated };
  }

  function fromPayslip(p) {
    const m = k => (Number(p[k]) || 0) * 12;
    return { ctc: null, basic: m('basicM'), hra: m('hraM'), bonusTarget: Number(p.bonusYr) || 0, bonus: Number(p.bonusYr) || 0, others: [], otherSum: m('otherM'), special: 0, shortfall: 0,
             employerPf: p.employerPfM == null ? m('pfM') : m('employerPfM'), employeePf: m('pfM'), vpf: m('vpfM'), gratuity: 0, employerNps: m('employerNpsM'), insurance: 0, allocated: 0 };
  }

  /** Smallest total old-regime deductions at which old-regime tax <= newTax (the break-even point). */
  function breakevenOldDeductions(taxableGross, newTax) {
    if (computeTax(Math.max(0, taxableGross), 'old').total <= newTax) return 0;
    let lo = 0, hi = Math.max(0, taxableGross);
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; computeTax(Math.max(0, taxableGross - mid), 'old').total > newTax ? lo = mid : hi = mid; }
    return hi;
  }

  /* Professional tax is a small state tax (at most ₹2,500 a year by law). States change their slabs often, so we do not model them: the user enters the monthly amount from their payslip. */
  const PT_CAP = 2500;

  /**
   * d: { postTaxYear (₹ a year of other payslip deductions, taken after tax), ptMonthly (₹ a month from the payslip, limited to ₹2,500 a year), metro, rentMonthly,
   *      other80c, nps1b, d80 (flat) | d80Self, d80Parents, selfSenior, parentsSenior,
   *      homeLoanInt, eduLoanInt, donations, disability, ltaClaim, otherDed }
   */
  function assess(a, d) {
    d = d || {};
    const fixedMonthly = (a.basic + a.hra + a.otherSum + a.special) / 12;
    const pt = Math.min(PT_CAP, Math.max(0, Number(d.ptMonthly) || 0) * 12);
    const ltaAmt = a.others.filter(o => o.kind === 'lta').reduce((s, o) => s + o.amt, 0);
    const gross = a.basic + a.hra + a.bonus + a.otherSum + a.special;                      // cash salary actually paid
    const excess = Math.max(0, a.employerPf + a.employerNps - K.empCap);                    // employer contributions above ₹7.5L are taxable
    const taxableGross = gross + a.employerNps + excess;                                    // employer NPS counts as salary; 80CCD(2) then deducts the eligible part

    // New regime
    const newNps = Math.min(a.employerNps, a.basic * K.npsNew);
    const newRaw = taxableGross - K.stdNew - newNps;
    // Old regime
    const rent = (Number(d.rentMonthly) || 0) * 12;
    const hraExempt = rent > 0 && a.hra > 0 ? Math.max(0, Math.min(a.hra, rent - 0.10 * a.basic, a.basic * (d.metro ? 0.5 : 0.4))) : 0;
    const ltaExempt = Math.min(Number(d.ltaClaim) || 0, ltaAmt);
    const c80 = Math.min(K.cap80c, a.employeePf + a.vpf + (Number(d.other80c) || 0));
    const oldNps = Math.min(a.employerNps, a.basic * K.npsOld), nps1b = Math.min(Number(d.nps1b) || 0, K.cap1b);
    const d80 = d.d80 != null ? Number(d.d80) || 0 : Math.min(Number(d.d80Self) || 0, d.selfSenior ? 50000 : 25000) + Math.min(Number(d.d80Parents) || 0, d.parentsSenior ? 50000 : 25000);
    const hl = Math.min(Number(d.homeLoanInt) || 0, K.capHome), edu = Number(d.eduLoanInt) || 0, don = Number(d.donations) || 0;
    const dis = Math.min(Number(d.disability) || 0, K.capDis), oth = Number(d.otherDed) || 0;
    const oldList = [['Standard deduction', K.stdOld], ['Professional tax', pt], ['HRA exemption', hraExempt], ['LTA exemption', ltaExempt], ['Section 80C (incl. your PF)', c80],
      ['Employer NPS 80CCD(2)', oldNps], ['NPS 80CCD(1B)', nps1b], ['Health insurance 80D', d80], ['Home-loan interest 24(b)', hl], ['Education-loan interest 80E', edu],
      ['Donations 80G', don], ['Disability 80DD/80U', dis], ['Other deductions', oth]].filter(x => x[1] > 0);
    const oldDed = oldList.reduce((s, x) => s + x[1], 0), oldRaw = taxableGross - oldDed;

    const postTax = Math.max(0, Number(d.postTaxYear) || 0);                                // cab, lunch, ESPP and similar: taken from take-home after tax, so they change nothing about tax
    const mk = (regime, raw, ded, extra) => {
      const taxable = Math.max(0, raw), t = computeTax(taxable, regime), tNo = computeTax(Math.max(0, raw - a.bonus), regime);
      const fixedPay = gross - a.bonus, ptDed = pt;
      const inHandYear = gross - a.employeePf - a.vpf - ptDed - t.total - postTax;
      const bonusTax = t.total - tNo.total;
      return { taxable, taxableGross, breakdown: breakdown(taxable, regime), tax: t.total, cess: t.cess, surcharge: t.surcharge, deductions: ded, inHandYear, inHandMonth: inHandYear / 12,
               fixedMonthly: (fixedPay - a.employeePf - a.vpf - ptDed - tNo.total - postTax) / 12, otherDed: postTax, bonusTax, bonusAfterTax: a.bonus - bonusTax, monthlyTds: t.total / 12, ...extra };
    };
    const newList = [['Standard deduction', K.stdNew], ['Employer NPS 80CCD(2)', newNps]].filter(x => x[1] > 0);
    const n = mk('new', newRaw, K.stdNew + newNps, { list: newList });
    const o = mk('old', oldRaw, oldDed, { hraExempt, c80, list: oldList, ltaExempt });
    const best = n.inHandYear >= o.inHandYear ? 'new' : 'old';
    return { ...a, variable: a.bonus, gross, pt, excess, ltaAmt, new: n, old: o, best, saving: Math.abs(n.inHandYear - o.inHandYear),
             breakeven: breakevenOldDeductions(taxableGross, n.tax) };
  }

  /** Legacy interface (hike calculator, offer comparison, by-CTC pages, home-page quick check). */
  function salary(inp) {
    const ctc = Math.max(0, inp.ctc);
    const a = structure({ ctc, basicMode: 'pct', basicVal: inp.basicPct, hraMode: 'pct', hraVal: inp.hraPct, bonusMode: 'pct', bonusVal: inp.variablePct,
      pfMode: inp.pfCap ? 'cap' : 'full', gratuityOn: !!inp.gratuity, npsMode: 'yr', npsVal: inp.employerNps || 0, payoutPct: inp.payoutPct });
    return assess(a, { ptMonthly: inp.ptMonthly, metro: inp.metro, rentMonthly: inp.rentMonthly, other80c: inp.other80c, nps1b: inp.nps1b, d80: inp.d80 || 0,
      homeLoanInt: inp.homeLoanInt, otherDed: inp.otherDed });
  }

  return { year, label: R.label, rebateNew: R.rebateNew, computeTax, breakdown, METRO_CITIES, salary, structure, fromPayslip, assess, breakevenOldDeductions, slabTax, per, NEW_SLABS, OLD_SLABS, K };
  }

  const api = make(CURRENT);
  api.YEARS = YEARS; api.CURRENT = CURRENT; api.forYear = make;
  return api;
})();
if (typeof module !== 'undefined') module.exports = Tax;
