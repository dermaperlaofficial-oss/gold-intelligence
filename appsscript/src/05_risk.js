/* 05_risk.js — risk.py (protecciones con poder de veto). Ninguna estrategia ve la cuenta ni el guardián. */
var EPS = 1e-9;
var RULES = {
  KILL: ['riesgo', 'Interruptor manual'], BREAKER: ['riesgo', 'Cortacircuitos'], LOSS_OVERRUN: ['riesgo', 'Pérdida mayor a la planificada'],
  CONSECUTIVE_LOSSES: ['riesgo', 'Pérdidas seguidas'], TRADES_PER_DAY: ['riesgo', 'Operaciones por día'], MAX_POSITIONS: ['riesgo', 'Posiciones abiertas'],
  DAILY_LOSS: ['riesgo', 'Pérdida diaria'], WEEKLY_LOSS: ['riesgo', 'Pérdida semanal'], MIN_SIZE: ['riesgo', 'Tamaño mínimo del broker'],
  SIZE_ERROR: ['riesgo', 'Error de tamaño'], OPEN_RISK: ['riesgo', 'Riesgo abierto total'],
  OPERATIONAL: ['datos', 'Error operativo'], DATA: ['datos', 'Calidad de datos'], MARKET_CLOSED: ['datos', 'Mercado cerrado'],
  STOP_INVALID: ['datos', 'Stop inválido'], TARGET_INVALID: ['datos', 'Objetivo inválido'], EXPIRED: ['datos', 'Orden vencida'],
  ABNORMAL: ['filtro', 'Shock de precio / volatilidad'], NEWS: ['filtro', 'Ventana de noticias'], CALENDAR: ['filtro', 'Calendario no disponible'],
  FUNDAMENTAL: ['filtro', 'Veto fundamental'], SPREAD: ['filtro', 'Spread ampliado'], COSTS: ['filtro', 'Costos sobre riesgo'],
  REWARD_RISK: ['filtro', 'Beneficio/riesgo mínimo'],
  NOT_VALIDATED: ['validación', 'Estrategia no validada'], DEGRADED: ['validación', 'Estrategia deteriorada']
};
function GuardContext(o) {
  var d = { data_ok: true, data_issues: [], market_open: true, abnormal: false, abnormal_reason: '', news_blackout: false,
            news_reason: '', calendar_ok: true, strategy_validated: true, strategy_degraded: false, operational_error: null,
            fundamental_bias: null, short_term: false };
  if (o) Object.keys(o).forEach(function (k) { d[k] = o[k]; });
  return d;
}

// ---------------------------------------------------------------- cuenta
function Account(initial) {
  this.initial = initial; this.equity = 0.0; this.peak = 0.0; this.max_dd_usd = 0.0; this.max_dd_pct = 0.0;
  this.day_key = ''; this.day_start_equity = 0.0; this.day_pnl = 0.0; this.day_trades = 0; this.consec_losses = 0;
  this.halted_day = ''; this.halted_reason = ''; this.week_key = ''; this.week_start_equity = 0.0; this.week_pnl = 0.0;
  this.breaker = false; this.breaker_reason = '';
  if (this.equity === 0.0) this.equity = this.initial;
  this.peak = Math.max(this.peak, this.equity);
  this.day_start_equity = this.day_start_equity || this.equity;
  this.week_start_equity = this.week_start_equity || this.equity;
}
Account.prototype.roll = function (ts) {
  var dk = tradingDayKey(ts), wk = tradingWeekKey(ts);
  if (dk !== this.day_key) { this.day_key = dk; this.day_start_equity = this.equity; this.day_pnl = 0.0; this.day_trades = 0; this.consec_losses = 0; }
  if (wk !== this.week_key) { this.week_key = wk; this.week_start_equity = this.equity; this.week_pnl = 0.0; }
};
Account.prototype.on_entry = function (ts) { this.roll(ts); this.day_trades += 1; };
Account.prototype.apply = function (net, ts, maxTotalDdPct) {
  this.roll(ts);
  this.equity += net; this.day_pnl += net; this.week_pnl += net;
  this.consec_losses = net < 0 ? this.consec_losses + 1 : 0;
  this.peak = Math.max(this.peak, this.equity);
  var dd = this.peak - this.equity;
  this.max_dd_usd = Math.max(this.max_dd_usd, dd);
  this.max_dd_pct = Math.max(this.max_dd_pct, this.peak > 0 ? dd / this.peak * 100 : 0);
  if (maxTotalDdPct !== undefined && maxTotalDdPct !== null && !this.breaker) {
    var drop = (this.peak - this.equity) / this.initial * 100;
    if (drop >= maxTotalDdPct - EPS) {
      this.breaker = true;
      this.breaker_reason = 'Drawdown de ' + pyFmt(drop, '.2f') + '% del capital inicial (límite ' + pyStr(maxTotalDdPct) + '%). ' +
        'Requiere revisión humana: ejecutá reiniciarCortacircuitos() en Apps Script';
    }
  }
};
Account.prototype.to_dict = function () { var o = {}, s = this; Object.keys(this).forEach(function (k) { o[k] = s[k]; }); return o; };
Account.from_dict = function (d) { var a = new Account(d.initial); Object.keys(d).forEach(function (k) { a[k] = d[k]; }); return a; };

// ---------------------------------------------------------------- guardián
function RiskGuard(limits, instrument, costs) { this.limits = limits; this.inst = instrument; this.costs = costs; this.kill_switch = false; }
RiskGuard.prototype.risk_base = function (acc) { return Math.min(acc.equity, acc.initial); };
RiskGuard.prototype.per_trade_usd = function (acc) { return this.risk_base(acc) * this.limits.risk_per_trade; };
RiskGuard.prototype.daily_limit_usd = function (acc) { return Math.min(acc.day_start_equity, acc.initial) * this.limits.daily_loss; };
RiskGuard.prototype.weekly_limit_usd = function (acc) { return Math.min(acc.week_start_equity, acc.initial) * this.limits.weekly_loss; };
RiskGuard.prototype.remaining_budget = function (acc) {
  return [this.daily_limit_usd(acc) + Math.min(acc.day_pnl, 0.0), this.weekly_limit_usd(acc) + Math.min(acc.week_pnl, 0.0)];
};
RiskGuard.prototype.round_units = function (units) { var step = this.inst.unit_step; return Math.floor(units / step + EPS) * step; };
RiskGuard.prototype.account_block_items = function (acc) {
  var L = this.limits, out = [];
  if (acc.breaker) out.push(['BREAKER', 'Cortacircuitos activado: ' + acc.breaker_reason]);
  if (acc.halted_day && acc.halted_day === acc.day_key) out.push(['LOSS_OVERRUN', 'Pausa hasta el próximo día: ' + acc.halted_reason]);
  if (acc.consec_losses >= L.max_consecutive_losses)
    out.push(['CONSECUTIVE_LOSSES', acc.consec_losses + ' pérdidas seguidas hoy (máximo ' + L.max_consecutive_losses + '): pausa hasta el próximo día']);
  if (acc.day_trades >= L.max_trades_per_day) out.push(['TRADES_PER_DAY', 'Máximo de ' + L.max_trades_per_day + ' operaciones por día alcanzado']);
  return out;
};
RiskGuard.prototype.account_blocks = function (acc) { return this.account_block_items(acc).map(function (x) { return x[1]; }); };

RiskGuard.prototype.status = function (acc, ctx, openPositions, ts) {
  var L = this.limits, rem = this.remaining_budget(acc), dayRem = rem[0], weekRem = rem[1], perTrade = this.per_trade_usd(acc);
  var spreadOk = true, spreadTxt = 'Normal';
  if (ts !== undefined && ts !== null) {
    var s = this.costs.spread_at(ts, ctx.news_blackout);
    spreadOk = s <= this.costs.m.spread * L.max_spread_mult + EPS;
    spreadTxt = pyFmt(s, '.2f') + ' USD/oz (máx. ' + pyFmt(this.costs.m.spread * L.max_spread_mult, '.2f') + ')';
  }
  var drop = (acc.peak - acc.equity) / acc.initial * 100, halted = acc.halted_day && acc.halted_day === acc.day_key;
  var items = [
    ['Interruptor manual', !this.kill_switch, this.kill_switch ? 'Nuevas entradas detenidas manualmente' : 'Inactivo'],
    ['Cortacircuitos (drawdown total)', !acc.breaker, acc.breaker_reason || ('Drawdown actual ' + pyFmt(drop, '.2f') + '% de ' + pyStr(L.max_total_drawdown_pct) + '% permitido')],
    ['Errores operativos', ctx.operational_error === null || ctx.operational_error === undefined, ctx.operational_error || 'Sin errores'],
    ['Calidad y origen de datos', ctx.data_ok, ctx.data_issues.length ? ctx.data_issues.join('; ') : 'Datos completos, actualizados y con origen verificado'],
    ['Mercado abierto', ctx.market_open, ctx.market_open ? 'Abierto' : 'Cerrado'],
    ['Condiciones normales', !ctx.abnormal, ctx.abnormal_reason || 'Volatilidad normal'],
    ['Spread', spreadOk, spreadTxt],
    ['Ventana de noticias', !ctx.news_blackout, ctx.news_reason || 'Sin eventos de alto impacto cercanos'],
    ['Calendario económico', ctx.calendar_ok, ctx.calendar_ok ? 'Disponible' : 'No disponible'],
    ['Estrategia validada', ctx.strategy_validated && !ctx.strategy_degraded,
      ctx.strategy_degraded ? 'Deterioro detectado' : (ctx.strategy_validated ? 'Validada fuera de muestra' : 'Ninguna estrategia superó la validación')],
    ['Posiciones abiertas', openPositions < L.max_open_positions, openPositions + '/' + L.max_open_positions],
    ['Pérdidas seguidas', acc.consec_losses < L.max_consecutive_losses, acc.consec_losses + '/' + L.max_consecutive_losses + ' hoy'],
    ['Operaciones del día', acc.day_trades < L.max_trades_per_day, acc.day_trades + '/' + L.max_trades_per_day],
    ['Pérdida mayor a la planificada', !halted, (acc.halted_day === acc.day_key && acc.halted_day) ? acc.halted_reason : 'Sin excesos'],
    ['Pérdida diaria', dayRem > perTrade * 0.05, 'Disponible USD ' + pyFmt(Math.max(dayRem, 0), '.2f') + ' de ' + pyFmt(this.daily_limit_usd(acc), '.2f') + ' (' + pyStr(L.daily_loss_pct) + '%)'],
    ['Pérdida semanal', weekRem > perTrade * 0.05, 'Disponible USD ' + pyFmt(Math.max(weekRem, 0), '.2f') + ' de ' + pyFmt(this.weekly_limit_usd(acc), '.2f') + ' (' + pyStr(L.weekly_loss_pct) + '%)'],
    ['Riesgo por operación', true, 'Máx. USD ' + pyFmt(perTrade, '.2f') + ' (' + pyStr(L.risk_per_trade_pct) + '% de min(capital, inicial)) — sin martingala']
  ];
  return items.map(function (x) { return { name: x[0], ok: !!x[1], detail: x[2] }; });
};

/** openRiskUsd: riesgo de otras posiciones abiertas (sólo cuenta si se permiten operaciones simultáneas). */
RiskGuard.prototype.evaluate_entry = function (acc, sig, entryPrice, ctx, openPositions, openRiskUsd) {
  var reasons = [], codes = [], L = this.limits;
  function add(code, text) { codes.push(code); reasons.push(text); }
  if (this.kill_switch) add('KILL', 'Interruptor manual activo: nuevas entradas detenidas');
  this.account_block_items(acc).forEach(function (x) { add(x[0], x[1]); });
  if (ctx.operational_error) add('OPERATIONAL', 'Incertidumbre operativa: ' + ctx.operational_error);
  if (!ctx.data_ok) add('DATA', 'Datos incompletos o dudosos: ' + (ctx.data_issues.join('; ') || 'sin detalle'));
  if (!ctx.market_open) add('MARKET_CLOSED', 'Mercado cerrado');
  if (ctx.abnormal) add('ABNORMAL', 'Condición anormal: ' + ctx.abnormal_reason);
  if (ctx.news_blackout) add('NEWS', 'Ventana de noticias de alto impacto: ' + ctx.news_reason);
  if (ctx.short_term && !ctx.calendar_ok) add('CALENDAR', 'Calendario económico no disponible (requerido para scalping/intradía)');
  if (!ctx.strategy_validated) add('NOT_VALIDATED', 'La estrategia no superó la validación fuera de muestra');
  if (ctx.strategy_degraded) add('DEGRADED', 'Rendimiento reciente de la estrategia deteriorado: suspendida');
  if (openPositions >= L.max_open_positions) add('MAX_POSITIONS', 'Ya hay ' + openPositions + ' operación(es) abierta(s); máximo ' + L.max_open_positions);
  if (ctx.fundamental_bias !== null && ctx.fundamental_bias !== undefined && sig.side * ctx.fundamental_bias <= -L.fundamental_veto)
    add('FUNDAMENTAL', 'La señal contradice el sesgo fundamental (' + pyFmt(ctx.fundamental_bias, '+.2f') + ')');
  var spreadNow = this.costs.spread_at(sig.ts, ctx.news_blackout);
  if (spreadNow > this.costs.m.spread * L.max_spread_mult + EPS) add('SPREAD', 'Spread ampliado ' + pyFmt(spreadNow, '.2f') + ' > ' + pyStr(L.max_spread_mult) + '× el normal');
  var stopDist = (entryPrice - sig.stop) * sig.side, rewardDist = (sig.target - entryPrice) * sig.side;
  if (stopDist <= 0) { add('STOP_INVALID', 'Stop inválido (del lado equivocado del precio de entrada)'); return GuardResult(false, reasons, 0, 0, 0, 0, 0, codes); }
  if (rewardDist <= 0) { add('TARGET_INVALID', 'Objetivo inválido (ya alcanzado o del lado equivocado)'); return GuardResult(false, reasons, 0, 0, 0, 0, 0, codes); }
  var comm = this.costs.commission_per_unit();
  var swapRisk = this.costs.worst_swap_per_unit(sig.side, sig.ts, sig.max_hold_sec, sig.close_eod);
  var lossPerUnit = stopDist + this.costs.m.slippage_stop + comm + swapRisk;
  var costPerUnit = this.costs.round_trip_cost_per_unit(sig.ts, ctx.news_blackout) + swapRisk;
  var netRr = (rewardDist - comm - swapRisk) / lossPerUnit;
  if (costPerUnit / lossPerUnit > L.max_cost_to_risk)
    add('COSTS', 'Costos demasiado altos: ' + pyFmt(costPerUnit / lossPerUnit, '.0%') + ' de la pérdida máxima (límite ' + pyFmt(L.max_cost_to_risk, '.0%') + ')');
  if (netRr < L.min_net_reward_risk) add('REWARD_RISK', 'Relación beneficio/riesgo neta ' + pyFmt(netRr, '.2f') + ' < mínimo ' + pyStr(L.min_net_reward_risk));
  var perTrade = this.per_trade_usd(acc), rem = this.remaining_budget(acc), dayRem = rem[0], weekRem = rem[1];
  if (L.max_open_positions > 1 && openRiskUsd > 0) {
    // Operaciones simultáneas (preparado para el futuro): el riesgo ya abierto consume el presupuesto diario y semanal.
    dayRem -= openRiskUsd; weekRem -= openRiskUsd;
    if (dayRem <= perTrade * 0.05 || weekRem <= perTrade * 0.05) add('OPEN_RISK', 'El riesgo de las posiciones abiertas agota el presupuesto disponible');
  }
  if (dayRem <= perTrade * 0.05) add('DAILY_LOSS', 'Límite de pérdida diaria alcanzado (' + pyStr(L.daily_loss_pct) + '%)');
  if (weekRem <= perTrade * 0.05) add('WEEKLY_LOSS', 'Límite de pérdida semanal alcanzado (' + pyStr(L.weekly_loss_pct) + '%)');
  var budget = Math.max(0.0, Math.min(perTrade, dayRem, weekRem));
  var units = budget > 0 ? this.round_units(budget / lossPerUnit) : 0.0;
  if (budget > 0 && units + EPS < this.inst.min_units) {
    var minRisk = this.inst.min_units * lossPerUnit;
    add('MIN_SIZE', 'El tamaño mínimo (' + pyFmt(this.inst.min_units, 'g') + ' oz) arriesgaría USD ' + pyFmt(minRisk, '.2f') +
      ' (' + pyFmt(minRisk / acc.equity, '.2%') + ') > presupuesto USD ' + pyFmt(budget, '.2f'));
  }
  var riskUsd = units * lossPerUnit;
  if (riskUsd > budget + 1e-6) add('SIZE_ERROR', 'Error de cálculo de tamaño: el riesgo supera el presupuesto');
  return GuardResult(!reasons.length && units > 0, reasons, units, riskUsd, lossPerUnit, costPerUnit, netRr, codes);
};
function GuardResult(ok, reasons, units, riskUsd, lossPerUnit, costPerUnit, netRr, codes) {
  return { ok: ok, reasons: reasons, units: units || 0.0, risk_usd: riskUsd || 0.0, loss_per_unit: lossPerUnit || 0.0,
           cost_per_unit: costPerUnit || 0.0, net_rr: netRr || 0.0, codes: codes || [] };
}
