// Reglas de programas de fondeo (verificadas en fuentes públicas el 11/12/2026; ver INVESTIGACION.md).
// Valores marcados con verify:true no pudieron confirmarse en la página oficial y deben revisarse antes de comprar.
// Comisión XAU/USD: USD por lote de 100 oz ida y vuelta. Tarifas en USD (FTMO publica en EUR: se convierte a 1,16).
const EUR = 1.16;
export const FIRMS = [
  { id: 'FTMO-2S', firm: 'FTMO', program: '2-Step Standard', ctrader: true, eaPolicy: 'permitidos (sin HFT ni EAs compartidos)',
    fees: { 10000: 89 * EUR, 25000: 250 * EUR, 50000: 345 * EUR, 100000: 540 * EUR, 200000: 1080 * EUR }, refund: true,
    phases: [{ target: 0.10, minDays: 4 }, { target: 0.05, minDays: 4 }],
    daily: { pct: 0.05, base: 'initial', from: 'balance' }, maxLoss: { pct: 0.10, type: 'static' },
    funded: { split: 0.80, firstPayoutDays: 14, cycleDays: 14, newsBlock: true, weekendFlat: true },
    commission: 7, leverage: 30, consistency: null },
  { id: 'FTMO-2S-SW', firm: 'FTMO', program: '2-Step Swing', ctrader: true, eaPolicy: 'permitidos',
    fees: { 10000: 89 * EUR, 25000: 250 * EUR, 50000: 345 * EUR, 100000: 540 * EUR, 200000: 1080 * EUR }, refund: true,
    phases: [{ target: 0.10, minDays: 4 }, { target: 0.05, minDays: 4 }],
    daily: { pct: 0.05, base: 'initial', from: 'balance' }, maxLoss: { pct: 0.10, type: 'static' },
    funded: { split: 0.80, firstPayoutDays: 14, cycleDays: 14, newsBlock: false, weekendFlat: false },
    commission: 7, leverage: 30, consistency: null, verify: true },
  { id: 'FTMO-1S', firm: 'FTMO', program: '1-Step', ctrader: true, eaPolicy: 'permitidos (sin HFT ni EAs compartidos)',
    fees: { 10000: 79 * EUR, 25000: 199 * EUR, 50000: 319 * EUR, 100000: 499 * EUR, 200000: 999 * EUR }, refund: false,
    phases: [{ target: 0.10, minDays: 0 }],
    daily: { pct: 0.03, base: 'initial', from: 'balance' }, maxLoss: { pct: 0.10, type: 'eod-trailing' },
    funded: { split: 0.90, firstPayoutDays: 14, cycleDays: 14, newsBlock: true, weekendFlat: true },
    commission: 7, leverage: 30, consistency: { bestDayMax: 0.5 } },
  { id: '5ERS-HS', firm: 'The5ers', program: 'High Stakes (Classic)', ctrader: true, eaPolicy: 'permitidos si son propios, con stop en cada operación',
    fees: { 10000: 78, 25000: 195, 50000: 309, 100000: 545 }, refund: true, verify: true,
    phases: [{ target: 0.08, minDays: 3, profitableDays: true }, { target: 0.05, minDays: 3, profitableDays: true }],
    daily: { pct: 0.05, base: 'initial', from: 'max(balance,equity)' }, maxLoss: { pct: 0.10, type: 'static' },
    funded: { split: 0.80, firstPayoutDays: 14, cycleDays: 14, newsBlock: true, weekendFlat: false },
    commission: 7, leverage: 33, consistency: null, newsAllPhases: true },
  { id: 'FN-2S', firm: 'FundedNext', program: 'Stellar 2-Step', ctrader: true, eaPolicy: 'permitidos; complemento pago para EA en cuentas < USD 50.000 (MT4/MT5)',
    fees: { 100000: 549.99, 200000: 1099.99 }, refund: true, verify: true,
    phases: [{ target: 0.08, minDays: 5 }, { target: 0.05, minDays: 5 }],
    daily: { pct: 0.05, base: 'initial', from: 'balance' }, maxLoss: { pct: 0.10, type: 'static' },
    funded: { split: 0.80, firstPayoutDays: 21, cycleDays: 14, newsBlock: false, weekendFlat: true },
    commission: 5, leverage: 15, consistency: null },
  { id: 'FN-1S', firm: 'FundedNext', program: 'Stellar 1-Step', ctrader: true, eaPolicy: 'permitidos; complemento pago para EA en cuentas < USD 50.000 (MT4/MT5)',
    fees: { 200000: 798.99 }, refund: true, verify: true,
    phases: [{ target: 0.10, minDays: 2 }],
    daily: { pct: 0.03, base: 'initial', from: 'balance' }, maxLoss: { pct: 0.06, type: 'static' },
    funded: { split: 0.80, firstPayoutDays: 21, cycleDays: 14, newsBlock: false, weekendFlat: true },
    commission: 5, leverage: 10, consistency: null },
];
export const SIZES = [5000, 10000, 25000, 50000, 100000, 200000];
export const firmById = id => FIRMS.find(f => f.id === id);
