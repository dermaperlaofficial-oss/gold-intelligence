// Motor de reglas de fondeo: cuenta simulada con pérdida diaria y máxima sobre el capital FLOTANTE (equity),
// fases, días mínimos, consistencia, retiros, y un guardián de cumplimiento que decide el tamaño ANTES de operar.

/** Hora de reinicio del día del fondeo: 00:00 CE(S)T = 23:00 UTC en invierno y 22:00 UTC en verano (aprox. por mes). */
export function propDay(t) {
  const m = new Date(t * 1000).getUTCMonth(), off = m >= 3 && m <= 9 ? 22 : 23;
  return Math.floor((t - off * 3600) / 86400);
}

export class PropAccount {
  constructor(cfg, size, stage = 0, t0 = 0) {
    this.cfg = cfg; this.size = size; this.stage = stage; this.balance = size; this.equity = size;
    this.day = propDay(t0); this.dayStartBalance = size; this.dayStartEquity = size; this.peakEOD = size;
    this.daysTraded = new Set(); this.dayPnl = new Map(); this.status = 'activa'; this.reason = ''; this.t0 = t0; this.tEnd = null;
    this.minEquity = size; this.lastPayoutT = t0; this.payouts = []; this.feeRefunded = false;
  }
  get funded() { return this.stage >= this.cfg.phases.length; }
  get phase() { return this.cfg.phases[this.stage]; }
  /** Nivel de equity bajo el cual se viola la pérdida diaria. */
  dailyFloor() {
    const d = this.cfg.daily, ref = d.from === 'max(balance,equity)' ? Math.max(this.dayStartBalance, this.dayStartEquity) : this.dayStartBalance;
    return ref - d.pct * this.size;
  }
  maxFloor() {
    const m = this.cfg.maxLoss;
    if (m.type === 'eod-trailing') return Math.max(this.size, this.peakEOD) - m.pct * this.size;
    return this.size * (1 - m.pct);
  }
  /** Cambio de día del fondeo: fija los niveles con el balance y la equity de ese momento. */
  roll(t, openPnl = 0) {
    const d = propDay(t); if (d === this.day) return;
    this.day = d; this.dayStartBalance = this.balance; this.dayStartEquity = this.balance + openPnl;
    if (this.balance > this.peakEOD) this.peakEOD = this.balance;
  }
  /** Marca la equity (balance + flotante) y verifica límites. Devuelve false si la cuenta quedó eliminada. */
  mark(t, openPnl) {
    if (this.status !== 'activa') return false;
    this.roll(t, openPnl);
    this.equity = this.balance + openPnl; this.minEquity = Math.min(this.minEquity, this.equity);
    if (this.equity <= this.dailyFloor() + 1e-9) return this.fail(t, 'pérdida diaria');
    if (this.equity <= this.maxFloor() + 1e-9) return this.fail(t, 'pérdida máxima');
    return true;
  }
  fail(t, why) { this.status = 'eliminada'; this.reason = why; this.tEnd = t; return false; }
  open(t) { this.roll(t); this.daysTraded.add(this.day); }
  close(t, pnl) {
    this.roll(t); this.balance += pnl; const d = this.day; this.dayPnl.set(d, (this.dayPnl.get(d) || 0) + pnl);
    return this.mark(t, 0);
  }
  profit() { return this.balance - this.size; }
  /** ¿Cumple el objetivo de la fase? (balance cerrado, días mínimos y consistencia). */
  phaseDone() {
    if (this.funded || this.status !== 'activa') return false;
    const p = this.phase; if (this.balance < this.size * (1 + p.target) - 1e-9) return false;
    const days = p.profitableDays ? [...this.dayPnl.values()].filter(x => x > 0.005 * this.size).length : this.daysTraded.size;
    if (days < p.minDays) return false;
    const c = this.cfg.consistency;
    if (c && c.bestDayMax) { const best = Math.max(0, ...this.dayPnl.values()); if (best > c.bestDayMax * this.profit() + 1e-9) return false; }
    return true;
  }
  /** Retiro en cuenta fondeada (sin posiciones abiertas): se cobra el reparto y el balance vuelve al inicial. */
  payout(t) {
    if (!this.funded || this.status !== 'activa' || this.profit() <= 0) return 0;
    const due = this.payouts.length ? this.cfg.funded.cycleDays : this.cfg.funded.firstPayoutDays;
    if (t - this.lastPayoutT < due * 86400) return 0;
    const c = this.cfg.consistency;
    if (c && c.bestDayMax) { const best = Math.max(0, ...this.dayPnl.values()); if (best > c.bestDayMax * this.profit()) return 0; }
    const amount = this.profit() * this.cfg.funded.split;
    this.payouts.push({ t, amount }); this.lastPayoutT = t;
    this.balance = this.size; this.equity = this.size; this.peakEOD = this.size; this.dayPnl = new Map(); this.dayStartBalance = this.size; this.dayStartEquity = this.size;
    return amount;
  }
}

/**
 * Guardián de cumplimiento: tamaño de cada operación para que, si toca el stop (más costos y un margen por
 * deslizamiento), la cuenta NO viole la pérdida diaria ni la máxima. Nunca aumenta el riesgo tras pérdidas.
 * opts: { riskPct (del capital nominal), buffer (fracción del nominal que se deja libre), dailyStop (fracción de la
 * pérdida diaria permitida a partir de la cual no se abren más operaciones ese día), ddScale (reduce el riesgo en
 * proporción al colchón restante hasta la pérdida máxima) }
 */
export function guardSize(acc, { riskPct = 0.5, buffer = 0.005, dailyStop = 0.5, ddScale = true, slipMult = 1.3 } = {}, openRiskUsd = 0) {
  if (acc.status !== 'activa') return { usd: 0, why: 'cuenta no activa' };
  const S = acc.size, eq = acc.equity;
  const roomDaily = eq - acc.dailyFloor() - buffer * S - openRiskUsd * slipMult;
  const roomMax = eq - acc.maxFloor() - buffer * S - openRiskUsd * slipMult;
  const usedToday = acc.dayStartBalance - eq, dailyAllowed = acc.cfg.daily.pct * S;
  if (usedToday >= dailyStop * dailyAllowed) return { usd: 0, why: 'tope diario propio alcanzado' };
  let usd = riskPct / 100 * S;
  if (ddScale) { const total = acc.cfg.maxLoss.pct * S, left = eq - acc.maxFloor(); usd *= Math.max(0.25, Math.min(1, left / total)); }
  usd = Math.min(usd, roomDaily / slipMult, roomMax / slipMult);
  if (usd < 0.001 * S) return { usd: 0, why: 'sin margen suficiente hasta los límites' };
  return { usd, why: '' };
}
