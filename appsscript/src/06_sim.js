/* 06_sim.js — journal.py, simulator.py, engine.py, experiments.py
 * Diseño preparado para operaciones simultáneas: las posiciones se guardan en una lista y cada una
 * tiene su propia orden de cierre pendiente. Con el tope actual (1) el comportamiento es idéntico al bot en Python.
 */

// ---------------------------------------------------------------- registro de decisiones
function Journal(sink, keep) { this.items = []; this.sink = sink || null; this.keep = keep || 5000; this.counts = {}; }
Journal.prototype.log = function (ts, kind, strategy, message, data) {
  var d = { ts: Math.trunc(ts), kind: kind, strategy: strategy, message: message, data: data || {} };
  this.items.push(d);
  this.counts[kind] = (this.counts[kind] || 0) + 1;
  if (this.items.length > this.keep) this.items.splice(0, this.items.length - this.keep);
  if (this.sink) this.sink(d);
  return d;
};
Journal.prototype.tail = function (n) { return this.items.slice(-(n || 200)).reverse(); };

function _hhmm(ts) { return strftimeUTC('%H:%M', ts); }

// ---------------------------------------------------------------- simulador
function Simulator(name, limits, instrument, costModel, opts) {
  opts = opts || {};
  this.name = name; this.limits = limits;
  this.costs = new Costs(costModel, instrument);
  this.guard = new RiskGuard(limits, instrument, this.costs);
  this.account = new Account(limits.initial_capital);
  this.journal = opts.journal || new Journal();
  this.base_tf = opts.base_tf || 300;
  this.log_rejections = opts.log_rejections === undefined ? true : opts.log_rejections;
  this.positions = [];        // posiciones abiertas (cada una con su pending_exit)
  this.pendings = [];         // órdenes de entrada aprobadas esperando un precio posterior a la decisión
  this.latency_sec = opts.latency_sec || 0;
  this.ready_floor = 0;
  this.exit_lead_sec = opts.exit_lead_sec || 0;
  this.on_reject = null;
  this.trades = []; this.equity_curve = []; this.rejections = 0; this.rejection_reasons = {};
  this.next_id = 1; this.last_ctx = GuardContext(); this.mode = instrument.mode; this.data_kind = null; this.last_src = ''; this.news = false;
}
Object.defineProperty(Simulator.prototype, 'position', { get: function () { return this.positions[0] || null; } });
Object.defineProperty(Simulator.prototype, 'pending', { get: function () { return this.pendings[0] || null; } });
Simulator.prototype.openCount = function () { return this.positions.length + this.pendings.length; };
Object.defineProperty(Simulator.prototype, 'busy', { get: function () { return this.openCount() >= this.limits.max_open_positions; } });
Simulator.prototype.openRisk = function () { return pySum(this.positions.map(function (p) { return p.risk_usd; })); };
Object.defineProperty(Simulator.prototype, 'delayed', { get: function () { return !!(this.latency_sec || this.ready_floor); } });
Simulator.prototype.ready_time = function (decidedAt) { return Math.max(decidedAt + this.latency_sec, this.ready_floor); };

Simulator.prototype._reject = function (sig, ts, reasons, stage, codes, created) {
  this.rejections += 1;
  var at = (created !== undefined && created !== null) ? created : ts;
  if (this.on_reject) this.on_reject(sig, at, (codes || []).slice(), reasons.slice(), stage, this.ready_time(at), this.last_src);
  var self = this;
  reasons.forEach(function (r) {
    var key = r.split(':')[0].replace(/\d+(?:[.,]\d+)?/g, 'N').trim().slice(0, 70);
    self.rejection_reasons[key] = (self.rejection_reasons[key] || 0) + 1;
  });
  if (this.log_rejections)
    this.journal.log(ts, 'RECHAZO', sig.strategy, sideName(sig.side) + ' rechazada (' + stage + '): ' + reasons.join(' | '),
      { side: sig.side, ref: pyRound(sig.ref_price, 2), stop: pyRound(sig.stop, 2), target: pyRound(sig.target, 2),
        signal_reason: sig.reason, account: this.name, data_source: this.last_src });
};

Simulator.prototype.submit = function (sig, now, ctx) {
  this.account.roll(now);
  this.last_ctx = ctx;
  this.journal.log(now, 'SEÑAL', sig.strategy, sideName(sig.side) + ': ' + sig.reason,
    { side: sig.side, ref: pyRound(sig.ref_price, 2), stop: pyRound(sig.stop, 2), target: pyRound(sig.target, 2),
      account: this.name, data_source: this.last_src });
  var est = this.costs.entry_price(sig.side, sig.ref_price, now, ctx.news_blackout);
  var res = this.guard.evaluate_entry(this.account, sig, est, ctx, this.openCount(), this.openRisk());
  if (!res.ok) { this._reject(sig, now, res.reasons, 'señal', res.codes); return false; }
  var ready = this.ready_time(now);
  this.pendings.push({ signal: sig, created: now, ctx: ctx, ready: ready });
  var when = ready <= now ? 'en la próxima apertura'
    : 'con el primer precio disponible desde las ' + _hhmm(ready) + ' UTC (se considera la demora de los datos)';
  this.journal.log(now, 'ORDEN', sig.strategy, 'Orden de ' + sideName(sig.side) + ' aprobada por las protecciones: ~' + pyFmt(res.units, 'g') +
    ' oz, riesgo ~USD ' + pyFmt(res.risk_usd, '.2f') + ', B/R neto ' + pyFmt(res.net_rr, '.2f') + '. Se ejecuta ' + when + '.',
    { units: res.units, risk: pyRound(res.risk_usd, 2), account: this.name, ready: ready });
  return true;
};

Simulator.prototype.on_bar = function (bar, news) {
  var k = kindOf(bar.src);
  if (this.data_kind === null) this.data_kind = k;
  else if (k !== this.data_kind) throw ProvenanceError('La cuenta ' + this.name + ' recibió datos ' + k + ' tras operar con datos ' + this.data_kind);
  this.last_src = bar.src; this.news = !!news;
  this.account.roll(bar.ts);
  var pend = this.pendings.slice();
  for (var i = 0; i < pend.length; i++) this._fill(bar, pend[i]);
  var pos = this.positions.slice();
  for (var j = 0; j < pos.length; j++) if (this.positions.indexOf(pos[j]) >= 0) this._manage(bar, pos[j]);
};

Simulator.prototype._fill = function (bar, pd) {
  var sig = pd.signal, created = pd.created, ctx = pd.ctx, ready = pd.ready;
  if (bar.ts < ready) return;
  this.pendings.splice(this.pendings.indexOf(pd), 1);
  if (bar.ts - Math.max(ready, created) > 2 * this.base_tf || !marketOpen(bar.ts)) {
    this._reject(sig, bar.ts, ['Orden vencida: no hubo un precio válido poco después de la decisión'], 'ejecución', ['EXPIRED'], created);
    return;
  }
  var entry = this.costs.entry_price(sig.side, bar.o, bar.ts, this.news);
  var res = this.guard.evaluate_entry(this.account, sig, entry, ctx, this.openCount(), this.openRisk());
  if (!res.ok) { this._reject(sig, bar.ts, res.reasons, 'ejecución', res.codes, created); return; }
  var spread = this.costs.spread_at(bar.ts, this.news);
  this.account.on_entry(bar.ts);
  var p = { id: this.next_id, strategy: sig.strategy, side: sig.side, units: res.units, entry_ts: bar.ts, entry_price: entry,
            stop: sig.stop, target: sig.target, risk_usd: res.risk_usd, reason: sig.reason, max_hold_sec: sig.max_hold_sec,
            close_eod: sig.close_eod, spread_entry: spread, slip_entry: this.costs.m.slippage_entry, data_source: bar.src };
  Object.defineProperty(p, 'pending_exit', { value: null, writable: true, enumerable: false });
  this.positions.push(p);
  this.next_id += 1;
  this.journal.log(bar.ts, 'ENTRADA', sig.strategy, sideName(sig.side) + ' ' + pyFmt(res.units, 'g') + ' oz a ' + pyFmt(entry, '.2f') +
    ' (stop ' + pyFmt(sig.stop, '.2f') + ', objetivo ' + pyFmt(sig.target, '.2f') + '). Riesgo USD ' + pyFmt(res.risk_usd, '.2f') +
    ' = ' + pyFmt(res.risk_usd / this.account.equity, '.2%') + ' del capital.', { id: p.id, account: this.name });
};

Simulator.prototype._manage = function (bar, p) {
  var side = p.side, hs = this.costs.spread_at(bar.ts, this.news) / 2, m = this.costs.m;
  var openedNow = p.entry_ts === bar.ts, exitSideOpen = bar.o - side * hs;
  if (p.pending_exit && bar.ts >= p.pending_exit[1] && !openedNow)
    return this._close(p, exitSideOpen - side * m.slippage_market_exit, bar.ts, p.pending_exit[0], 2 * hs, m.slippage_market_exit);
  if (!openedNow) {
    if ((exitSideOpen - p.stop) * side <= 0) return this._close(p, exitSideOpen - side * m.slippage_stop, bar.ts, 'stop (gap de apertura)', 2 * hs, m.slippage_stop);
    if ((exitSideOpen - p.target) * side >= 0) return this._close(p, exitSideOpen, bar.ts, 'objetivo (gap de apertura)', 2 * hs, 0.0);
  }
  var worst = (side > 0 ? bar.l : bar.h) - side * hs, best = (side > 0 ? bar.h : bar.l) - side * hs;
  if ((worst - p.stop) * side <= 0) return this._close(p, this.costs.stop_fill(side, p.stop), bar.ts + this.base_tf, 'stop', 2 * hs, m.slippage_stop);
  if ((best - p.target) * side >= 0) return this._close(p, p.target, bar.ts + this.base_tf, 'objetivo', 2 * hs, 0.0);
  var closeT = bar.ts + this.base_tf;
  if (p.pending_exit) return;
  var reason = null;
  if (closeT - p.entry_ts >= p.max_hold_sec) reason = 'tiempo máximo';
  else if (p.close_eod && nearSessionEnd(closeT + this.exit_lead_sec)) reason = 'fin de jornada';
  else if (beforeWeekend(closeT + this.exit_lead_sec)) reason = 'cierre antes del fin de semana';
  if (reason && !this.delayed) {
    this._close(p, bar.c - side * (hs + m.slippage_market_exit), closeT, reason, 2 * hs, m.slippage_market_exit);
  } else if (reason) {
    var ready = this.ready_time(closeT);
    p.pending_exit = [reason, ready];
    this.journal.log(closeT, 'ORDEN', p.strategy, 'Cierre de ' + sideName(side) + ' por ' + reason + ' decidido; se ejecuta con el primer precio ' +
      'disponible desde las ' + _hhmm(ready) + ' UTC (stop y objetivo siguen activos).', { id: p.id, account: this.name, ready: ready });
  }
};

Simulator.prototype.force_close = function (bar, reason) {
  var self = this;
  this.positions.slice().forEach(function (p) {
    var hs = self.costs.spread_at(bar.ts) / 2;
    self._close(p, self.costs.market_exit_price(p.side, bar.c, bar.ts), bar.ts + self.base_tf, reason || 'fin de datos', 2 * hs, self.costs.m.slippage_market_exit);
  });
  this.pendings = [];
};

Simulator.prototype._close = function (p, exitPrice, exitTs, reason, exitSpread, exitSlip) {
  this.positions.splice(this.positions.indexOf(p), 1);
  p.pending_exit = null;
  var commission = this.costs.commission(p.units), swap = this.costs.swap(p.side, p.units, p.entry_ts, exitTs);
  var net = (exitPrice - p.entry_price) * p.side * p.units - commission + swap;
  var spreadCost = (p.spread_entry / 2 + exitSpread / 2) * p.units, slipCost = (p.slip_entry + exitSlip) * p.units;
  var gross = net + spreadCost + slipCost + commission - swap, r = p.risk_usd > 0 ? net / p.risk_usd : 0.0;
  var t = { id: p.id, strategy: p.strategy, side: p.side, units: p.units, entry_ts: p.entry_ts, entry_price: p.entry_price,
            exit_ts: exitTs, exit_price: exitPrice, exit_reason: reason, stop: p.stop, target: p.target, gross_pnl: gross,
            spread_cost: spreadCost, slippage_cost: slipCost, commission: commission, swap: swap, net_pnl: net, risk_usd: p.risk_usd,
            r_multiple: r, reason: p.reason, data_source: p.data_source, exit_data_source: this.last_src || p.data_source,
            cost_origin: this.costs.m.origin, account_mode: this.mode };
  this.trades.push(t);
  var wasBreaker = this.account.breaker;
  this.account.apply(net, exitTs, this.limits.max_total_drawdown_pct);
  if (net < -p.risk_usd * (1 + this.limits.loss_overrun_tolerance)) {
    this.account.halted_day = this.account.day_key;
    this.account.halted_reason = 'la operación #' + p.id + ' perdió USD ' + pyFmt(-net, '.2f') + ', más que el riesgo planificado USD ' +
      pyFmt(p.risk_usd, '.2f') + ' (+' + pyFmt(this.limits.loss_overrun_tolerance, '.0%') + ')';
    this.journal.log(exitTs, 'BLOQUEO', p.strategy, 'Pausa hasta el próximo día: ' + this.account.halted_reason, { account: this.name });
  }
  if (this.account.breaker && !wasBreaker)
    this.journal.log(exitTs, 'BLOQUEO', 'riesgo', 'CORTACIRCUITOS: ' + this.account.breaker_reason, { account: this.name });
  this.equity_curve.push([exitTs, this.account.equity]);
  this.journal.log(exitTs, 'SALIDA', p.strategy, 'Cierre de ' + sideName(p.side) + ' por ' + reason + ' a ' + pyFmt(exitPrice, '.2f') +
    '. Resultado neto USD ' + pyFmt(net, '+.2f') + ' (' + pyFmt(r, '+.2f') + ' R). Costos: spread ' + pyFmt(spreadCost, '.2f') +
    ', deslizamiento ' + pyFmt(slipCost, '.2f') + ', comisión ' + pyFmt(commission, '.2f') + ', swap ' + pyFmt(swap, '+.2f') +
    '. Saldo USD ' + pyFmt(this.account.equity, '.2f') + '.', { id: p.id, net: pyRound(net, 2), r: pyRound(r, 3), account: this.name });
};

// ---- persistencia: mismo formato que el bot en Python (+ listas para operaciones simultáneas)
function _posDict(p) { var o = {}; Object.keys(p).forEach(function (k) { o[k] = p[k]; }); return o; }
Simulator.prototype.to_dict = function () {
  var p0 = this.positions[0], pd = this.pendings[0];
  return {
    account: this.account.to_dict(),
    position: p0 ? _posDict(p0) : null,
    pending: pd ? { signal: pd.signal, created: pd.created, ctx: pd.ctx, ready: pd.ready } : null,
    pending_exit: (p0 && p0.pending_exit) ? p0.pending_exit.slice() : null,
    trades: this.trades, equity_curve: this.equity_curve, rejections: this.rejections, rejection_reasons: this.rejection_reasons,
    next_id: this.next_id, kill_switch: this.guard.kill_switch, mode: this.mode, data_kind: this.data_kind,
    positions: this.positions.map(function (p) { var o = _posDict(p); o.pending_exit = p.pending_exit; return o; }),
    pendings: this.pendings.map(function (x) { return { signal: x.signal, created: x.created, ctx: x.ctx, ready: x.ready }; })
  };
};
Simulator.prototype.load_dict = function (d) {
  this.account = Account.from_dict(d.account);
  var plist = d.positions || (d.position ? [Object.assign({}, d.position, { pending_exit: d.pending_exit || null })] : []);
  this.positions = plist.map(function (x) {
    var p = {}; Object.keys(x).forEach(function (k) { if (k !== 'pending_exit') p[k] = x[k]; });
    Object.defineProperty(p, 'pending_exit', { value: x.pending_exit ? [x.pending_exit[0], Math.trunc(x.pending_exit[1])] : null, writable: true, enumerable: false });
    return p;
  });
  var pl = d.pendings || (d.pending ? [d.pending] : []);
  this.pendings = pl.map(function (x) { return { signal: x.signal, created: x.created, ctx: GuardContext(x.ctx), ready: x.ready === undefined ? x.created : x.ready }; });
  this.trades = d.trades || []; this.equity_curve = d.equity_curve || []; this.rejections = d.rejections || 0;
  this.rejection_reasons = d.rejection_reasons || {}; this.next_id = d.next_id || 1; this.guard.kill_switch = !!d.kill_switch;
  this.data_kind = d.data_kind === undefined ? null : d.data_kind;
  if (d.mode && d.mode !== this.mode) throw ProvenanceError('Estado guardado de modo ' + d.mode + ' no puede cargarse en una cuenta ' + this.mode);
};

// ---------------------------------------------------------------- motor (engine.py)
var GAP_LOOKBACK = 12, MAX_TOLERATED_MISSING = 2;
function Runner(strategy, sim, opts) {
  opts = opts || {};
  return { strategy: strategy, sim: sim, validated: opts.validated === undefined ? true : opts.validated,
           degraded: !!opts.degraded, experimental: !!opts.experimental };
}
function gapFlags(base) {
  var flags = new Array(base.length).fill(false);
  for (var i = 1; i < base.length; i++) {
    var prev = base[i - 1].ts, cur = base[i].ts, missing = floordiv(cur - prev, 300) - 1;
    if (missing > MAX_TOLERATED_MISSING && !isExpectedGap(prev, cur)) flags[i] = true;
  }
  return flags;
}
function recentGap(flags, i) { for (var j = Math.max(0, i - GAP_LOOKBACK + 1); j <= i; j++) if (flags[j]) return true; return false; }
function marketShock(fs, i) {
  var f = fs.frames.M5, ar = f.atr_ratio[i], a = i > 0 ? f.atr14[i - 1] : null;
  if (ar !== null && ar !== undefined && ar > 3.0) return [true, 'volatilidad M5 ' + pyFmt(ar, '.1f') + '× su media'];
  if (a) {
    var rng = f.h[i] - f.l[i];
    if (rng > 4.0 * a) return [true, 'vela M5 de ' + pyFmt(rng, '.2f') + ' USD (> 4× ATR ' + pyFmt(a, '.2f') + ')'];
    var gap = Math.abs(f.o[i] - f.c[i - 1]);
    if (gap > 3.0 * a && !isExpectedGap(fs.base[i - 1].ts, fs.base[i].ts)) return [true, 'salto de ' + pyFmt(gap, '.2f') + ' USD entre velas (> 3× ATR)'];
  }
  return [false, ''];
}
function backtestContext(fs, flags) {
  return function (runner, i, now) {
    var ctx = GuardContext({ short_term: runner.strategy.short_term, strategy_validated: runner.validated, strategy_degraded: runner.degraded });
    ctx.market_open = marketOpen(now);
    if (recentGap(flags, i)) { ctx.data_ok = false; ctx.data_issues = ['faltan velas en la última hora']; }
    var sh = marketShock(fs, i); ctx.abnormal = sh[0]; ctx.abnormal_reason = sh[1];
    return ctx;
  };
}
function Engine(runners, contextBuilder, newsFn, observers) {
  this.runners = runners; this.context_builder = contextBuilder; this.news_fn = newsFn || null; this.observers = observers || [];
}
Engine.prototype.step = function (fs, i) {
  var bar = fs.base[i], now = bar.ts + 300, news = this.news_fn ? !!this.news_fn(bar.ts) : false, seen = [];
  for (var a = 0; a < this.runners.length; a++) {
    var s = this.runners[a].sim;
    if (seen.indexOf(s) < 0) { seen.push(s); s.on_bar(bar, news); }
  }
  this.observers.forEach(function (ob) { ob.on_bar(bar); });
  for (var b = 0; b < this.runners.length; b++) {
    var r = this.runners[b], st = r.strategy;
    if (r.sim.busy || !fs.event(st.decision_tf, i)) continue;
    var mv = fs.view(st.tfs, i);
    if (!mv) continue;
    var sig = st.evaluate(mv, now);
    if (!sig) continue;
    r.sim.submit(sig, now, this.context_builder(r, i, now));
  }
};

// ---------------------------------------------------------------- seguimiento experimental (experiments.py)
var MAX_RECORDS = 5000, EVALUABLE_EXCLUDE = { datos: 1 };
function ruleCategory(code) { return (RULES[code] || ['otro', code])[0]; }
function _sortedUnique(arr) { return Object.keys(arr.reduce(function (o, x) { o[x] = 1; return o; }, {})).sort(); }
function CounterfactualTracker(costModel, instrument, opts) {
  opts = opts || {};
  this.costs = new Costs(costModel, instrument);
  this.latency_sec = opts.latency_sec || 0; this.exit_lead_sec = opts.exit_lead_sec === undefined ? 1800 : opts.exit_lead_sec;
  this.base_tf = opts.base_tf || 300; this.ready_floor = 0; this.records = []; this.not_evaluable = {};
  this.last_bar_ts = null; this.next_id = 1; this._keys = {};
}
CounterfactualTracker.prototype.on_reject = function (sig, decidedAt, codes, reasons, stage, ready, dataSource) {
  var dataCodes = codes.filter(function (c) { return EVALUABLE_EXCLUDE[ruleCategory(c)]; });
  if (!codes.length || dataCodes.length) {
    var key0 = dataCodes.length ? dataCodes[0] : 'SIN_CODIGO';
    this.not_evaluable[key0] = (this.not_evaluable[key0] || 0) + 1;
    return;
  }
  var key = [sig.strategy, sig.side, Math.trunc(sig.ts), stage].join('|');
  if (this._keys[key]) return;
  this._keys[key] = 1;
  var effective = _sortedUnique(codes.filter(function (c) { return ruleCategory(c) !== 'validación'; }));
  this.records.push({
    id: this.next_id, strategy: sig.strategy, side: sig.side, decided_at: Math.trunc(decidedAt),
    ready: Math.trunc(Math.max(ready, decidedAt + this.latency_sec, this.ready_floor)), stage: stage, ref: sig.ref_price,
    stop: sig.stop, target: sig.target, max_hold_sec: sig.max_hold_sec, close_eod: sig.close_eod, codes: _sortedUnique(codes),
    effective_codes: effective, unique_code: effective.length === 1 ? effective[0] : null,
    reasons: reasons.map(function (r) { return r.slice(0, 160); }).slice(0, 6), data_source: dataSource,
    status: 'pendiente', entry_ts: null, entry_price: null, loss_per_unit: null, exit_ts: null, exit_price: null,
    exit_reason: null, r: null, mfe_r: 0.0, mae_r: 0.0, pending_exit: null
  });
  this.next_id += 1;
  if (this.records.length > MAX_RECORDS) this.records = this.records.slice(this.records.length - MAX_RECORDS);
};
CounterfactualTracker.prototype.ready_time = function (d) { return Math.max(d + this.latency_sec, this.ready_floor); };
CounterfactualTracker.prototype.on_bar = function (bar) {
  var self = this;
  if (this.last_bar_ts !== null && bar.ts - this.last_bar_ts > 3 * this.base_tf && !isExpectedGap(this.last_bar_ts, bar.ts, this.base_tf))
    this.records.forEach(function (r) { if (r.status === 'pendiente' || r.status === 'abierta') { r.status = 'interrumpida'; r.exit_reason = 'faltan velas (calidad de datos)'; } });
  this.last_bar_ts = bar.ts;
  this.records.forEach(function (r) {
    if (r.status === 'pendiente') self._try_open(r, bar);
    if (r.status === 'abierta') self._manage(r, bar);
  });
};
CounterfactualTracker.prototype._try_open = function (r, bar) {
  if (bar.ts < r.ready) return;
  if (bar.ts - r.ready > 2 * this.base_tf || !marketOpen(bar.ts)) { r.status = 'vencida'; r.exit_reason = 'sin precio válido poco después de la decisión'; return; }
  var side = r.side, c = this.costs, m = c.m, entry = c.entry_price(side, bar.o, bar.ts), stopDist = (entry - r.stop) * side;
  if (stopDist <= 0 || (r.target - entry) * side <= 0) { r.status = 'vencida'; r.exit_reason = 'el precio ya había superado el stop u objetivo'; return; }
  var loss = stopDist + m.slippage_stop + c.commission_per_unit() + c.worst_swap_per_unit(side, r.decided_at, r.max_hold_sec, r.close_eod);
  r.status = 'abierta'; r.entry_ts = bar.ts; r.entry_price = entry; r.loss_per_unit = loss; r.spread_entry = c.spread_at(bar.ts);
};
CounterfactualTracker.prototype._manage = function (r, bar) {
  var side = r.side, c = this.costs, m = c.m, hs = c.spread_at(bar.ts) / 2, entry = r.entry_price, loss = r.loss_per_unit;
  var openedNow = r.entry_ts === bar.ts, eso = bar.o - side * hs;
  var best = (side > 0 ? bar.h : bar.l) - side * hs, worst = (side > 0 ? bar.l : bar.h) - side * hs;
  r.mfe_r = Math.max(r.mfe_r, (best - entry) * side / loss);
  r.mae_r = Math.min(r.mae_r, (worst - entry) * side / loss);
  if (r.pending_exit && bar.ts >= r.pending_exit[1] && !openedNow) return this._close(r, eso - side * m.slippage_market_exit, bar.ts, r.pending_exit[0]);
  if (!openedNow) {
    if ((eso - r.stop) * side <= 0) return this._close(r, eso - side * m.slippage_stop, bar.ts, 'stop (gap de apertura)');
    if ((eso - r.target) * side >= 0) return this._close(r, eso, bar.ts, 'objetivo (gap de apertura)');
  }
  if ((worst - r.stop) * side <= 0) return this._close(r, c.stop_fill(side, r.stop), bar.ts + this.base_tf, 'stop');
  if ((best - r.target) * side >= 0) return this._close(r, r.target, bar.ts + this.base_tf, 'objetivo');
  if (r.pending_exit) return;
  var closeT = bar.ts + this.base_tf, reason = null;
  if (closeT - r.entry_ts >= r.max_hold_sec) reason = 'tiempo máximo';
  else if (r.close_eod && nearSessionEnd(closeT + this.exit_lead_sec)) reason = 'fin de jornada';
  else if (beforeWeekend(closeT + this.exit_lead_sec)) reason = 'cierre antes del fin de semana';
  if (reason) r.pending_exit = [reason, this.ready_time(closeT)];
};
CounterfactualTracker.prototype._close = function (r, exitPrice, exitTs, reason) {
  var side = r.side, c = this.costs, swap = c.swap(side, 1.0, r.entry_ts, exitTs);
  var net = (exitPrice - r.entry_price) * side - c.commission_per_unit() + swap;
  r.status = 'cerrada'; r.exit_ts = exitTs; r.exit_price = exitPrice; r.exit_reason = reason; r.r = net / r.loss_per_unit;
  r.net_per_oz = net; r.pending_exit = null;
};
CounterfactualTracker.prototype.closed = function () { return this.records.filter(function (r) { return r.status === 'cerrada'; }); };
CounterfactualTracker.prototype.counts = function () {
  var out = {}, ne = this.not_evaluable;
  this.records.forEach(function (r) { out[r.status] = (out[r.status] || 0) + 1; });
  out.no_evaluables = pySum(Object.keys(ne).map(function (k) { return ne[k]; }));
  return out;
};
CounterfactualTracker.prototype.to_dict = function () { return { records: this.records, not_evaluable: this.not_evaluable, last_bar_ts: this.last_bar_ts, next_id: this.next_id }; };
CounterfactualTracker.prototype.load_dict = function (d) {
  this.records = d.records || []; this.not_evaluable = d.not_evaluable || {};
  this.last_bar_ts = d.last_bar_ts === undefined ? null : d.last_bar_ts; this.next_id = d.next_id || this.records.length + 1;
  var keys = {}; this.records.forEach(function (r) { keys[[r.strategy, r.side, r.decided_at, r.stage].join('|')] = 1; }); this._keys = keys;
};
