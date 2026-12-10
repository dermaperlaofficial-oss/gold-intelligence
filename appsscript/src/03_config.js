/* 03_config.js — config.py y costs.py
 * Los límites de riesgo son INMUTABLES: los objetos se congelan y ningún módulo puede elevarlos.
 */
var HARD_CAPS = Object.freeze({
  risk_per_trade_pct: 0.25, daily_loss_pct: 0.5, weekly_loss_pct: 1.5,
  max_open_positions: 1,           // operaciones simultáneas: el diseño admite más, pero el tope sigue en 1
  max_consecutive_losses: 3, max_trades_per_day: 4, max_total_drawdown_pct: 5.0, max_spread_mult: 2.0,
  loss_overrun_tolerance: 0.10, max_cost_to_risk: 0.30, fundamental_veto: 0.5
});
var MIN_NET_REWARD_RISK = 1.2;
function ConfigError(msg) { var e = new Error(msg); e.name = 'ConfigError'; return e; }

function RiskLimits(opts) {
  opts = opts || {};
  var d = { initial_capital: 1000.0, risk_per_trade_pct: 0.25, daily_loss_pct: 0.5, weekly_loss_pct: 1.5,
            max_open_positions: 1, max_consecutive_losses: 3, max_trades_per_day: 4, max_total_drawdown_pct: 5.0,
            max_spread_mult: 2.0, loss_overrun_tolerance: 0.10, max_cost_to_risk: 0.30, fundamental_veto: 0.5,
            min_net_reward_risk: 1.2 };
  Object.keys(opts).forEach(function (k) { if (!(k in d)) throw ConfigError('parámetro desconocido: ' + k); d[k] = opts[k]; });
  if (!(isNum(d.initial_capital) && isFinite(d.initial_capital) && d.initial_capital > 0))
    throw ConfigError('El capital inicial debe ser un número positivo');
  Object.keys(HARD_CAPS).forEach(function (k) {
    var v = d[k], cap = HARD_CAPS[k];
    if (!isNum(v) || !isFinite(v) || !(0 < v && v <= cap)) throw ConfigError(k + '=' + v + ' fuera del rango permitido (0, ' + cap + ']');
  });
  if (d.min_net_reward_risk < MIN_NET_REWARD_RISK) throw ConfigError('min_net_reward_risk no puede ser menor a ' + MIN_NET_REWARD_RISK);
  d.risk_per_trade = d.risk_per_trade_pct / 100.0;
  d.daily_loss = d.daily_loss_pct / 100.0;
  d.weekly_loss = d.weekly_loss_pct / 100.0;
  return Object.freeze(d);
}

var BROKER = 'broker', FRACTIONAL = 'fraccional';
function Instrument(opts) {
  opts = opts || {};
  var d = { symbol: 'XAU/USD', oz_per_lot: 100.0, min_lot: 0.01, lot_step: 0.01, mode: BROKER };
  Object.keys(opts).forEach(function (k) { d[k] = opts[k]; });
  ['oz_per_lot', 'min_lot', 'lot_step'].forEach(function (k) {
    if (!isNum(d[k]) || !isFinite(d[k]) || d[k] <= 0) throw ConfigError(k + ' debe ser un número positivo');
  });
  if (d.mode !== BROKER && d.mode !== FRACTIONAL) throw ConfigError('modo de instrumento desconocido: ' + d.mode);
  if (d.lot_step > d.min_lot * (1 + 1e-9)) throw ConfigError('lot_step no puede ser mayor que min_lot');
  var r = d.min_lot / d.lot_step;
  if (Math.abs(r - pyRound(r)) > 1e-6) throw ConfigError('min_lot debe ser múltiplo de lot_step');
  if (d.mode === BROKER && !(0.001 - 1e-12 <= d.min_lot && d.min_lot <= 1.0)) throw ConfigError('En modo broker el lote mínimo debe estar entre 0,001 y 1');
  d.min_units = d.min_lot * d.oz_per_lot;
  d.unit_step = d.lot_step * d.oz_per_lot;
  return Object.freeze(d);
}
var FRACTIONAL_INSTRUMENT = Instrument({ min_lot: 0.00001, lot_step: 0.00001, mode: FRACTIONAL });

var ESTIMATED = 'ESTIMADO', BROKER_COSTS = 'BROKER';
var COST_FIELDS = { spread: 'COST_SPREAD', commission_per_lot_rt: 'COST_COMMISSION_PER_LOT', slippage_entry: 'COST_SLIPPAGE_ENTRY',
  slippage_stop: 'COST_SLIPPAGE_STOP', slippage_market_exit: 'COST_SLIPPAGE_EXIT', swap_long_per_oz_night: 'COST_SWAP_LONG',
  swap_short_per_oz_night: 'COST_SWAP_SHORT' };
function CostModel(opts) {
  opts = opts || {};
  var d = { spread: 0.30, rollover_spread_mult: 3.0, news_spread_mult: 2.0, commission_per_lot_rt: 7.0, slippage_entry: 0.10,
            slippage_stop: 0.25, slippage_market_exit: 0.10, swap_long_per_oz_night: -0.40, swap_short_per_oz_night: -0.10,
            triple_swap_weekday: 2, origin: ESTIMATED,
            reference: 'Supuestos genéricos de GOLD INTELLIGENCE (no son de ningún broker)' };
  Object.keys(opts).forEach(function (k) { d[k] = opts[k]; });
  ['spread', 'commission_per_lot_rt', 'slippage_entry', 'slippage_stop', 'slippage_market_exit'].forEach(function (k) {
    if (!isNum(d[k]) || !isFinite(d[k]) || d[k] < 0) throw ConfigError('Costo ' + k + ' inválido');
  });
  if (d.spread <= 0) throw ConfigError('El spread debe ser positivo');
  if (d.rollover_spread_mult < 1 || d.news_spread_mult < 1) throw ConfigError('multiplicador de spread menor a 1');
  if (d.origin !== ESTIMATED && d.origin !== BROKER_COSTS) throw ConfigError('COST_ORIGIN debe ser ESTIMADO o BROKER');
  if (d.origin === BROKER_COSTS && String(d.reference).trim().length < 10) throw ConfigError('Con COST_ORIGIN=BROKER hay que indicar COST_REFERENCE');
  return Object.freeze(d);
}
function _num(e, key, def) {
  var raw = e[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return def;
  var v = Number(String(raw).trim());
  if (!isFinite(v)) throw ConfigError(key + '=' + raw + ' no es un número');
  return v;
}
function costsFromEnv(e) {
  var origin = String(e.COST_ORIGIN || ESTIMATED).trim().toUpperCase();
  if (origin === BROKER_COSTS) {
    var missing = Object.keys(COST_FIELDS).map(function (f) { return COST_FIELDS[f]; }).filter(function (k) { return !String(e[k] || '').trim(); });
    if (missing.length) throw ConfigError('Con COST_ORIGIN=BROKER todos los costos deben venir del broker. Faltan: ' + missing.join(', '));
  }
  var base = CostModel(), kw = { origin: origin };
  Object.keys(COST_FIELDS).forEach(function (f) { kw[f] = _num(e, COST_FIELDS[f], base[f]); });
  var ref = e.COST_REFERENCE || (origin === ESTIMATED ? base.reference : '');
  var anyUser = Object.keys(COST_FIELDS).some(function (f) { return String(e[COST_FIELDS[f]] || '').trim(); });
  if (origin === ESTIMATED && anyUser) ref = 'Supuestos ajustados por el usuario (no verificados contra un broker)';
  kw.reference = ref;
  return CostModel(kw);
}
var FORBIDDEN_ENV_HINTS = ['BROKER_', 'MT5_', 'MT4_', 'PASSWORD', 'OANDA', 'ACCOUNT_ID', 'SECRET'];
/** Settings a partir de propiedades (equivale a Settings.from_env). Rechaza credenciales de broker. */
function settingsFromEnv(e) {
  e = e || {};
  Object.keys(e).forEach(function (k) {
    if (FORBIDDEN_ENV_HINTS.some(function (h) { return k.toUpperCase().indexOf(h) >= 0; }))
      throw ConfigError(k + ': esta versión no admite credenciales de broker. Eliminá esa propiedad.');
  });
  var minLot = _num(e, 'MIN_LOT', 0.01);
  var budget = Math.trunc(_num(e, 'TD_DAILY_BUDGET', 700)), perMin = Math.trunc(_num(e, 'TD_PER_MINUTE', 7));
  if (!(1 <= budget && budget <= 790)) throw ConfigError('TD_DAILY_BUDGET debe estar entre 1 y 790 (el plan gratuito permite 800)');
  if (!(1 <= perMin && perMin <= 7)) throw ConfigError('TD_PER_MINUTE debe estar entre 1 y 7 (el plan gratuito permite 8)');
  return {
    twelvedata_api_key: e.TWELVEDATA_API_KEY || '', fred_api_key: e.FRED_API_KEY || '',
    telegram_bot_token: String(e.TELEGRAM_BOT_TOKEN || '').trim(), telegram_chat_id: String(e.TELEGRAM_CHAT_ID || '').trim(),
    execution_latency_sec: Math.max(300, Math.trunc(_num(e, 'EXECUTION_LATENCY_SEC', 600))),
    td_daily_budget: budget, td_per_minute: perMin,
    require_calendar: String(e.REQUIRE_CALENDAR === undefined ? 'true' : e.REQUIRE_CALENDAR).toLowerCase() !== 'false',
    news_blackout_minutes: Math.trunc(_num(e, 'NEWS_BLACKOUT_MINUTES', 30)),
    limits: RiskLimits({ initial_capital: _num(e, 'INITIAL_CAPITAL', 1000.0) }),
    instrument: Instrument({ min_lot: minLot, lot_step: _num(e, 'LOT_STEP', minLot), mode: BROKER }),
    costs: costsFromEnv(e)
  };
}

// ---------------------------------------------------------------- costos (costs.py)
var ROLLOVER_START = 20 * 60 + 50, ROLLOVER_END = 22 * 60 + 15;
function Costs(model, instrument) { this.m = model; this.inst = instrument; }
Costs.prototype.spread_at = function (ts, news) {
  var s = this.m.spread, mins = minutesOfDay(ts);
  if (ROLLOVER_START <= mins && mins < ROLLOVER_END) s *= this.m.rollover_spread_mult;
  if (news) s *= this.m.news_spread_mult;
  return s;
};
Costs.prototype.commission_per_unit = function () { return this.m.commission_per_lot_rt / this.inst.oz_per_lot; };
Costs.prototype.commission = function (units) { return this.commission_per_unit() * units; };
Costs.prototype.entry_price = function (side, mid, ts, news) { var hs = this.spread_at(ts, news) / 2; return mid + side * (hs + this.m.slippage_entry); };
Costs.prototype.market_exit_price = function (side, mid, ts, slip) {
  var hs = this.spread_at(ts) / 2, s = (slip === undefined || slip === null) ? this.m.slippage_market_exit : slip;
  return mid - side * (hs + s);
};
Costs.prototype.stop_fill = function (side, stopLevel) { return stopLevel - side * this.m.slippage_stop; };
Costs.prototype.rollovers = function (entryTs, exitTs) {
  var count = 0, day = floordiv(entryTs, 86400) * 86400 + 21 * 3600;
  if (day <= entryTs) day += 86400;
  while (day <= exitTs) { count += utcParts(day).wd === this.m.triple_swap_weekday ? 3 : 1; day += 86400; }
  return count;
};
Costs.prototype.swap = function (side, units, entryTs, exitTs) {
  var rate = side === LONG ? this.m.swap_long_per_oz_night : this.m.swap_short_per_oz_night;
  return rate * units * this.rollovers(entryTs, exitTs);
};
Costs.prototype.round_trip_cost_per_unit = function (ts, news) {
  return this.spread_at(ts, news) + this.m.slippage_entry + this.m.slippage_stop + this.commission_per_unit();
};
Costs.prototype.worst_swap_per_unit = function (side, ts, maxHoldSec, closeEod) {
  var rate = side === LONG ? this.m.swap_long_per_oz_night : this.m.swap_short_per_oz_night;
  if (rate >= 0) return 0.0;
  var end = ts + maxHoldSec, lim = 20 * 3600 + 45 * 60;
  if (closeEod) end = pymod(ts, 86400) < lim ? Math.min(end, ts - pymod(ts, 86400) + lim) : end;
  return -rate * this.rollovers(ts, end);
};
Costs.prototype.describe = function () {
  var o = {}, m = this.m;
  Object.keys(m).forEach(function (k) { o[k] = m[k]; });
  o.is_estimate = m.origin !== 'BROKER';
  return o;
};
