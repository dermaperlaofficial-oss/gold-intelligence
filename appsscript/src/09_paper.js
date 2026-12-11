/* 09_paper.js — store.py (en memoria, se guarda comprimido en Google Drive), snapshot.py (panel),
 * notify.py (Telegram) y paper.py + run_cycle_once (un ciclo cada 5 minutos).
 * Paper trading: datos REALES, operaciones 100% simuladas. No existe código para operar con dinero real.
 */
var SIMULATION_ONLY = true;

// ---------------------------------------------------------------- SHA-256 (para huellas de avisos y orígenes)
function sha256Hex(text) {
  var bytes = unescape(encodeURIComponent(String(text))), l = bytes.length, words = [], i;
  for (i = 0; i < l; i++) words[i >> 2] |= (bytes.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
  words[l >> 2] |= 0x80 << (24 - (l % 4) * 8);
  words[((l + 8 >> 6) + 1) * 16 - 1] = l * 8;
  var K = [], H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var primes = [], n = 2;
  while (primes.length < 64) { var p = true; for (var d = 2; d * d <= n; d++) if (n % d === 0) { p = false; break; } if (p) primes.push(n); n++; }
  primes.forEach(function (q, k) { K[k] = (Math.pow(q, 1 / 3) % 1) * 4294967296 | 0; });
  for (i = 0; i < words.length; i += 16) {
    var w = [], a = H[0], b = H[1], c = H[2], dd = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (var j = 0; j < 64; j++) {
      if (j < 16) w[j] = words[i + j] | 0;
      else {
        var x = w[j - 15], y = w[j - 2];
        w[j] = (((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ (x >>> 3)) + w[j - 7] + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ (y >>> 10)) + w[j - 16]) | 0;
      }
      var t1 = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[j] + w[j]) | 0;
      var t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (dd + t1) | 0; dd = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H = [H[0] + a, H[1] + b, H[2] + c, H[3] + dd, H[4] + e, H[5] + f, H[6] + g, H[7] + h].map(function (v) { return v | 0; });
  }
  return H.map(function (v) { return ('00000000' + (v >>> 0).toString(16)).slice(-8); }).join('');
}
function pySlice(s, n) { var a = Array.from(String(s)); return a.length <= n ? String(s) : a.slice(0, n).join(''); }
function pyLen(s) { return Array.from(String(s)).length; }

// ---------------------------------------------------------------- almacenamiento (store.py)
function Store(data, purpose) {
  purpose = purpose || 'real';
  data = data || {};
  this.kv = data.kv || {}; this.candles = {}; this.decisionsList = data.decisions || []; this.fetchLog = data.fetch_log || [];
  this.next_decision_id = data.next_decision_id || 1; this.next_fetch_id = data.next_fetch_id || 1;
  var self = this;
  Object.keys(data.candles || {}).forEach(function (tf) { self.candles[tf] = Store.unpackCandles(data.candles[tf]); });
  var existing = this.get('db_purpose');
  if (existing === null) this.put('db_purpose', purpose);
  else if (existing !== purpose) throw ProvenanceError('La base es de propósito ' + existing + ', no ' + purpose);
  this.purpose = purpose;
}
Store.packCandles = function (cs) {
  var srcs = [], idx = {};
  var rows = cs.map(function (c) { if (idx[c.src] === undefined) { idx[c.src] = srcs.length; srcs.push(c.src); } return [c.ts, c.o, c.h, c.l, c.c, c.v, idx[c.src], c.fetched_at]; });
  return { srcs: srcs, rows: rows };
};
Store.unpackCandles = function (p) { return p.rows.map(function (r) { return { ts: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], src: p.srcs[r[6]], fetched_at: r[7] }; }); };
Store.prototype.toData = function () {
  var self = this, c = {};
  Object.keys(this.candles).forEach(function (tf) { c[tf] = Store.packCandles(self.candles[tf]); });
  return { kv: this.kv, candles: c, decisions: this.decisionsList, fetch_log: this.fetchLog, next_decision_id: this.next_decision_id, next_fetch_id: this.next_fetch_id };
};
Store.prototype.put = function (key, value) { this.kv[key] = value === undefined ? null : clone(value); };
Store.prototype.get = function (key, def) { return (key in this.kv) ? clone(this.kv[key]) : (def === undefined ? null : def); };
Store.prototype.upsert_candles = function (tf, candles) {
  if (!candles.length) return;
  var kind = checkUniform(candles);
  if (this.purpose === 'real' && kind === SYNTHETIC) throw ProvenanceError('La base real no acepta datos sintéticos');
  var cur = this.candles[tf] || [];
  if (cur.length && kindOf(cur[0].src) !== kind) throw ProvenanceError(tf + ': la base ya tiene datos ' + kindOf(cur[0].src) + '; no se mezclan con ' + kind);
  var map = {}; cur.forEach(function (c) { map[c.ts] = c; });
  candles.forEach(function (c) { map[c.ts] = { ts: c.ts, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, src: c.src, fetched_at: c.fetched_at }; });
  this.candles[tf] = Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (t) { return map[t]; });
};
Store.prototype.load_candles = function (tf, limit) { var cs = this.candles[tf] || []; return cs.slice(-(limit || 20000)).map(function (c) { return Object.assign({}, c); }); };
Store.prototype.count_candles = function (tf) { return (this.candles[tf] || []).length; };
Store.prototype.add_fetch_log = function (entry) { this.fetchLog.push({ id: this.next_fetch_id++, entry: clone(entry) }); };
Store.prototype.fetch_log = function (limit) { return this.fetchLog.slice(-(limit || 50)).reverse().map(function (x) { return clone(x.entry); }); };
Store.prototype.add_decision = function (d) { this.decisionsList.push({ id: this.next_decision_id++, ts: d.ts, kind: d.kind, strategy: d.strategy, message: d.message, data: clone(d.data) }); };
Store.prototype.decisions = function (limit, kind) {
  var l = kind ? this.decisionsList.filter(function (d) { return d.kind === kind; }) : this.decisionsList;
  return l.slice(-(limit || 200)).reverse().map(function (d) { return { ts: d.ts, kind: d.kind, strategy: d.strategy, message: d.message, data: clone(d.data) }; });
};
Store.prototype.decisions_since = function (lastId, limit) {
  return this.decisionsList.filter(function (d) { return d.id > lastId; }).slice(0, limit || 500).map(function (d) { return clone(d); });
};
Store.prototype.last_decision_id = function () { var l = this.decisionsList; return l.length ? l[l.length - 1].id : 0; };
Store.prototype.prune = function (keepDecisions, keepFetch, keepCandles) {
  keepDecisions = keepDecisions || 3000; keepFetch = keepFetch || 300; keepCandles = keepCandles || { M5: 9000, H1: 3000 };
  var maxD = this.last_decision_id();
  this.decisionsList = this.decisionsList.filter(function (d) { return d.id > maxD - keepDecisions; });
  var maxF = this.fetchLog.length ? this.fetchLog[this.fetchLog.length - 1].id : 0;
  this.fetchLog = this.fetchLog.filter(function (x) { return x.id > maxF - keepFetch; });
  var self = this;
  Object.keys(keepCandles).forEach(function (tf) { if (self.candles[tf]) self.candles[tf] = self.candles[tf].slice(-keepCandles[tf]); });
};

// ---------------------------------------------------------------- panel (snapshot.py)
var LIMIT_FIELDS = ['initial_capital', 'risk_per_trade_pct', 'daily_loss_pct', 'weekly_loss_pct', 'max_open_positions', 'max_consecutive_losses',
  'max_trades_per_day', 'max_total_drawdown_pct', 'max_spread_mult', 'loss_overrun_tolerance', 'max_cost_to_risk', 'fundamental_veto', 'min_net_reward_risk'];
var PROV_LABEL = { real: 'REAL (proveedor verificado)', external: 'EXTERNO (CSV no verificado)', synthetic: 'SINTÉTICO (no son precios reales)' };
function _downsample(points, n) {
  n = n || 400;
  if (points.length <= n) return points.slice();
  var step = points.length / n, out = [];
  for (var k = 0; k < n; k++) out.push(points[Math.trunc(k * step)]);
  out[out.length - 1] = points[points.length - 1];
  return out;
}
function chartBlock(fs, tf, i, trades, position, bars) {
  bars = bars || 150;
  var k = fs.comp[tf][i], f = fs.frames[tf], lo = Math.max(0, k - bars + 1), candles = [], e20 = [], e50 = [];
  for (var j = lo; j <= k; j++) {
    candles.push([f.ts[j], f.o[j], f.h[j], f.l[j], f.c[j]]);
    e20.push(f.ema20[j] === null ? null : pyRound(f.ema20[j], 2)); e50.push(f.ema50[j] === null ? null : pyRound(f.ema50[j], 2));
  }
  var t0 = candles.length ? candles[0][0] : 0, markers = [];
  trades.forEach(function (t) {
    if (t.entry_ts >= t0) markers.push({ ts: t.entry_ts, price: pyRound(t.entry_price, 2), side: t.side, kind: 'entrada' });
    if (t.exit_ts >= t0) markers.push({ ts: t.exit_ts, price: pyRound(t.exit_price, 2), side: t.side, kind: 'salida', net: pyRound(t.net_pnl, 2) });
  });
  if (position && position.entry_ts >= t0) markers.push({ ts: position.entry_ts, price: pyRound(position.entry_price, 2), side: position.side, kind: 'entrada' });
  return { tf: tf, candles: candles, ema20: e20, ema50: e50, markers: markers };
}
function accountBlock(sim) {
  var trades = sim.trades, a = sim.account, rr = sim.rejection_reasons;
  var top = Object.keys(rr).map(function (k) { return [k, rr[k]]; }).sort(function (x, y) { return y[1] - x[1]; }).slice(0, 8), reasons = {};
  top.forEach(function (x) { reasons[x[0]] = x[1]; });
  var pos = sim.position ? _posDict(sim.position) : null;
  return { mode: sim.mode, label: sim.mode === 'broker' ? 'Compatible con broker' : 'Fraccional (teórica, no ejecutable)',
    min_units_oz: sim.guard.inst.min_units, data_kind: sim.data_kind, cost_origin: sim.costs.m.origin, initial: a.initial,
    equity: pyRound(a.equity, 2), net_pnl: pyRound(a.equity - a.initial, 2), return_pct: pyRound((a.equity / a.initial - 1) * 100, 3),
    max_dd_usd: pyRound(a.max_dd_usd, 2), max_dd_pct: pyRound(a.max_dd_pct, 3), day_pnl: pyRound(a.day_pnl, 2), week_pnl: pyRound(a.week_pnl, 2),
    breaker: a.breaker, metrics: cleanMetrics(computeMetrics(trades, a.initial)), position: pos,
    positions: sim.positions.map(_posDict), rejections: sim.rejections, rejection_reasons: reasons,
    equity_curve: _downsample([[trades.length ? trades[0].entry_ts : 0, a.initial]].concat(sim.equity_curve.map(function (p) { return p.slice(); }))),
    trades: trades.slice().reverse().slice(0, 200) };
}
function provenanceBlock(fs, fetchLog) {
  var set = {}; fs.base.slice(-2000).forEach(function (c) { set[c.src] = 1; });
  var srcs = Object.keys(set).sort();
  return { kind: fs.kind, label: PROV_LABEL[fs.kind] || fs.kind, sources: srcs.slice(-6), source_count: srcs.length, first_ts: fs.base[0].ts,
    last_ts: fs.base[fs.base.length - 1].ts, last_fetched_at: pyMax(fs.base.slice(-50).map(function (c) { return c.fetched_at; })), fetch_log: (fetchLog || []).slice(0, 30) };
}
function learningBlock(evaluation, tracker, source) {
  var keep = ['id', 'strategy', 'side', 'decided_at', 'status', 'entry_ts', 'entry_price', 'exit_ts', 'exit_reason', 'r', 'mfe_r', 'mae_r', 'effective_codes', 'unique_code', 'stage'];
  var recent = tracker.records.slice(-60).map(function (r) { var o = {}; keep.forEach(function (k) { o[k] = r[k] === undefined ? null : r[k]; }); return o; }).reverse();
  return { source: source, evaluation: evaluation, counts: tracker.counts(), not_evaluable: tracker.not_evaluable, recent: recent,
    note: 'Contabilidad EXPERIMENTAL separada: simula las oportunidades rechazadas para medir si los rechazos fueron acertados. No afecta al capital ni modifica reglas.' };
}
function _stLabel(key) { var s = catalogStrategy(key); return s ? s.label : key; }
/** Experimentos: cuentas sombra (una por estrategia) y seguimiento de rechazos, netos de costos y en USD. */
function experimentsBlock(shadows, tracker, riskUsd) {
  var rows = [], open = [], closed = [];
  Object.keys(shadows).forEach(function (key) {
    var sim = shadows[key], tr = sim.trades, w = tr.filter(function (t) { return t.net_pnl > 0; });
    var gp = pySum(w.map(function (t) { return t.net_pnl; })), gl = -pySum(tr.filter(function (t) { return t.net_pnl <= 0; }).map(function (t) { return t.net_pnl; }));
    rows.push({ source: 'sombra', key: key, label: _stLabel(key), open: sim.positions.length, closed: tr.length, wins: w.length, losses: tr.length - w.length,
      net_usd: pyRound(pySum(tr.map(function (t) { return t.net_pnl; })), 2), mean_r: tr.length ? pyRound(pySum(tr.map(function (t) { return t.r_multiple; })) / tr.length, 3) : null,
      pf: gl > 0 ? pyRound(gp / gl, 2) : null, equity: pyRound(sim.account.equity, 2) });
    sim.positions.forEach(function (p) { open.push({ source: 'sombra', key: key, side: p.side, entry_ts: p.entry_ts, entry_price: pyRound(p.entry_price, 2), stop: pyRound(p.stop, 2), target: pyRound(p.target, 2), units: p.units, risk_usd: pyRound(p.risk_usd, 2) }); });
    tr.forEach(function (t) { closed.push({ source: 'sombra', key: key, side: t.side, entry_ts: t.entry_ts, entry_price: pyRound(t.entry_price, 2), exit_ts: t.exit_ts, exit_price: pyRound(t.exit_price, 2), reason: t.exit_reason, net_usd: pyRound(t.net_pnl, 2), r: pyRound(t.r_multiple, 3), costs_usd: pyRound(t.spread_cost + t.slippage_cost + t.commission - t.swap, 2) }); });
  });
  var by = {};
  tracker.records.forEach(function (r) {
    var b = by[r.strategy] || (by[r.strategy] = { source: 'rechazos', key: r.strategy, label: _stLabel(r.strategy), open: 0, closed: 0, wins: 0, losses: 0, sum_r: 0, pending: 0, expired: 0 });
    if (r.status === 'abierta') { b.open++; open.push({ source: 'rechazos', key: r.strategy, side: r.side, entry_ts: r.entry_ts, entry_price: pyRound(r.entry_price, 2), stop: pyRound(r.stop, 2), target: pyRound(r.target, 2), blocked_by: (r.effective_codes || []).join(', ') || 'validación' }); }
    else if (r.status === 'cerrada') { b.closed++; b.sum_r += r.r; if (r.r > 0) b.wins++; else b.losses++;
      closed.push({ source: 'rechazos', key: r.strategy, side: r.side, entry_ts: r.entry_ts, entry_price: pyRound(r.entry_price, 2), exit_ts: r.exit_ts, exit_price: pyRound(r.exit_price, 2), reason: r.exit_reason, net_usd: pyRound(r.r * riskUsd, 2), r: pyRound(r.r, 3), blocked_by: (r.effective_codes || []).join(', ') || 'validación' }); }
    else if (r.status === 'pendiente') b.pending++; else b.expired++;
  });
  Object.keys(by).forEach(function (k) { var b = by[k]; b.net_usd = pyRound(b.sum_r * riskUsd, 2); b.mean_r = b.closed ? pyRound(b.sum_r / b.closed, 3) : null; delete b.sum_r; rows.push(b); });
  closed.sort(function (a, b) { return b.exit_ts - a.exit_ts; });
  var tot = function (src) { var rs = rows.filter(function (r) { return r.source === src; }); return { closed: pySum(rs.map(function (r) { return r.closed; })), open: pySum(rs.map(function (r) { return r.open; })), net_usd: pyRound(pySum(rs.map(function (r) { return r.net_usd || 0; })), 2) }; };
  return { risk_usd: pyRound(riskUsd, 2), rows: rows, open: open, closed: closed.slice(0, 120), totals: { sombra: tot('sombra'), rechazos: tot('rechazos') },
    note: 'Simulación separada de la cuenta principal. Entradas sólo con el primer precio posterior a la decisión (sin precios pasados); resultados netos de spread, comisión, deslizamiento y swap. En el seguimiento de rechazos, USD = R × riesgo planificado de USD ' + pyFmt(riskUsd, '.2f') + ' por operación.' };
}
/** Promoción por prueba en vivo: una candidata elegible pasa a la cuenta principal sólo con evidencia NUEVA y significativa. */
var PROMOTION_RULE = Object.freeze({ min_n: 40, min_exp: 0.05, min_pf: 1.15, max_dd_r: 12, alpha: 0.05 });
function promotionCheck(shadows, eligible) {
  var rows = {}, pv = {};
  (eligible || []).forEach(function (k) {
    var sim = shadows[k]; if (!sim) return;
    var tr = sim.trades, m = computeMetrics(tr, sim.account.initial);
    var d = tr.length ? describeRecords(tr.map(function (t) { return { decided_at: t.entry_ts, r: t.r_multiple }; })) : { p_pos: 1 };
    rows[k] = { n: m.trades, exp_r: m.expectancy_r, pf: m.profit_factor, dd_r: m.max_dd_r, p: d.p_pos }; pv[k] = d.p_pos;
  });
  var adj = holm(pv), best = null;
  Object.keys(rows).forEach(function (k) {
    var r = rows[k], R = PROMOTION_RULE;
    r.p_holm = adj[k];
    r.passed = r.n >= R.min_n && r.exp_r >= R.min_exp && (r.pf === Infinity || r.pf >= R.min_pf) && r.dd_r <= R.max_dd_r && adj[k] < R.alpha;
    if (r.passed && (!best || r.exp_r > rows[best].exp_r)) best = k;
  });
  return { best: best, rows: rows };
}
function systemState(ctx, sim, active, degradedReason) {
  if (ctx.operational_error || !ctx.data_ok) return { state: 'DETENIDO', reason: ctx.operational_error || ctx.data_issues.join('; ') };
  if (sim.guard.kill_switch) return { state: 'DETENIDO', reason: 'Interruptor manual activado' };
  if (sim.account.breaker) return { state: 'DETENIDO', reason: 'Cortacircuitos: ' + sim.account.breaker_reason };
  if (!active) return { state: 'OBSERVANDO', reason: 'Ninguna estrategia tiene evidencia suficiente: no se abren operaciones' };
  if (ctx.strategy_degraded) return { state: 'OBSERVANDO', reason: 'Estrategia suspendida por deterioro: ' + degradedReason };
  if (!ctx.market_open) return { state: 'EN PAUSA', reason: 'Mercado cerrado' };
  if (ctx.news_blackout || ctx.abnormal) return { state: 'EN PAUSA', reason: ctx.news_reason || ctx.abnormal_reason };
  return { state: 'OPERANDO', reason: 'Estrategia activa validada: ' + active };
}
function buildSnapshot(o) {
  var fs = o.fs, main = o.main, i = fs.base.length - 1, last = fs.base[i];
  kindOf(last.src);
  var d1 = fs.frames.D1, kd = fs.comp.D1[i], prevClose = kd >= 0 ? d1.c[kd] : null, live = o.live || {};
  var price = live.price !== undefined ? live.price : last.c, spread = main.costs.spread_at(last.ts), now = o.now;
  var mainTrades = main.trades, shadowTrades = [];
  Object.keys(o.shadows).forEach(function (key) { o.shadows[key].trades.forEach(function (t) { shadowTrades.push(Object.assign({}, t, { strategy: key })); }); });
  shadowTrades.sort(function (a, b) { return b.exit_ts - a.exit_ts; });
  var tail = o.journal_tail, signals = tail.filter(function (d) { return ['SEÑAL', 'RECHAZO', 'ORDEN', 'ENTRADA'].indexOf(d.kind) >= 0; }).slice(0, 15);
  var limits = {}; LIMIT_FIELDS.forEach(function (k) { limits[k] = main.limits[k]; });
  var charts = {}, posd = main.position ? _posDict(main.position) : null;
  ['M15', 'H1', 'H4', 'D1'].forEach(function (tf) { charts[tf] = chartBlock(fs, tf, i, mainTrades, posd); });
  var shadowMetrics = {}; Object.keys(o.shadows).forEach(function (k) { shadowMetrics[k] = cleanMetrics(computeMetrics(o.shadows[k].trades, o.shadows[k].account.initial)); });
  var snap = {
    version: GI_VERSION, simulation_only: SIMULATION_ONLY, generated_at: Math.trunc(now || nowSec()), mode: o.mode, source: o.source,
    provenance: provenanceBlock(fs, o.fetch_log), credits: o.credits === undefined ? null : o.credits, notes: o.notes || [], period: o.period || null,
    price: { last: pyRound(price, 2), ts: live.ts !== undefined ? live.ts : last.ts + 300, data_ts: last.ts, fetched_at: last.fetched_at, src: last.src,
      data_age_min: now ? pyRound((Math.trunc(now) - (last.ts + 300)) / 60, 1) : null,
      change_pct: prevClose ? pyRound((price / prevClose - 1) * 100, 2) : null,
      bid_est: pyRound(price - spread / 2, 2), ask_est: pyRound(price + spread / 2, 2), spread_est: pyRound(spread, 2) },
    status: systemState(o.ctx, main, o.active, o.degraded_reason || ''),
    protections: main.guard.status(main.account, o.ctx, main.openCount(), last.ts + 300),
    limits: limits, costs_model: main.costs.describe(), account: accountBlock(main), account_fractional: accountBlock(o.frac), charts: charts,
    analysis: technicalSummary(fs, i), fundamentals: o.fundamentals, active_strategy: o.active || null,
    strategies: (o.reports || []).map(function (r) { var c = {}; Object.keys(r).forEach(function (k) { if (k !== 'oos_trades') c[k] = r[k]; }); return c; }),
    signals: signals, trades: mainTrades.slice().reverse().slice(0, 200), shadow_trades: shadowTrades.slice(0, 200), shadow_metrics: shadowMetrics,
    decisions: tail.slice(0, 300), learning: o.learning || null
  };
  if (o.experiments) snap.experiments = o.experiments;
  if (o.research) snap.research = o.research;
  if (o.promotion) snap.promotion = o.promotion;
  return snap;
}

// ---------------------------------------------------------------- avisos por Telegram (notify.py)
var TG_MAX = 3900, TREND_TFS = ['H1', 'H4', 'D1'], VOL_TFS = ['M15', 'H1'];
var STRATEGY_NEEDS = [['scalping', 'H1', 'retroceso a la EMA20 en M5 con vela de rechazo, entre 04:00 y 14:00 de Buenos Aires'],
  ['intraday', 'H4', 'ruptura del máximo/mínimo de 20 velas M15, entre 04:00 y 16:00 de Buenos Aires'],
  ['swing', 'D1', 'retroceso a la EMA20 en H4 con cierre a favor']];
var STATE_ICON = { OPERANDO: '🟢', OBSERVANDO: '🟡', 'EN PAUSA': '⏸️', DETENIDO: '🛑' };
function baTime(ts) { return strftimeUTC('%d/%m %H:%M', ts - 3 * 3600); }
function _h(text) { return sha256Hex(text).slice(0, 16); }
function splitMessage(text, n) {
  n = n || TG_MAX;
  var parts = [], cur = '';
  String(text).split('\n').forEach(function (line) {
    var cps = Array.from(line);
    while (cps.length > n) { parts.push(cps.slice(0, n).join('')); cps = cps.slice(n); }
    line = cps.join('');
    if (pyLen(cur) + cps.length + 1 > n) { parts.push(cur); cur = ''; }
    cur = cur ? cur + '\n' + line : line;
  });
  if (cur) parts.push(cur);
  return parts;
}
function whyNotTrading(snap) {
  var out = [], st = snap.status || {};
  if (st.state !== 'OPERANDO') out.push('Estado ' + pyStr(st.state) + ': ' + pyStr(st.reason));
  var trends = {}; ((snap.analysis || {}).timeframes || []).forEach(function (r) { trends[r.tf] = r; });
  var active = snap.active_strategy;
  STRATEGY_NEEDS.forEach(function (x) {
    var key = x[0], tf = x[1], cond = x[2], row = trends[tf], msg;
    if (!row || (row.trend_dir || 0) === 0) msg = key + ': sin tendencia clara en ' + tf + ', no busca entradas';
    else msg = key + ': tendencia ' + tf + ' ' + row.trend + '; espera ' + cond;
    if (key !== active) msg += ' (si aparece señal, se registra pero no se ejecuta: estrategia no validada)';
    out.push(msg);
  });
  (snap.protections || []).filter(function (p) { return !p.ok; }).slice(0, 5).forEach(function (p) { out.push('Protección activa: ' + p.name + ' — ' + p.detail); });
  return out;
}
function accountLine(a) {
  var m = a.metrics || {};
  return a.label + ': USD ' + pyFmt(a.equity, '.2f') + ' (' + pyFmt(a.return_pct, '+.2f') + '% neto), ' + (m.trades === undefined ? 0 : m.trades) +
    ' ops, DD máx ' + pyFmt(a.max_dd_pct, '.2f') + '%';
}
function hourlySummary(snap) {
  var p = snap.price, an = snap.analysis || {}, age = p.data_age_min;
  var lines = ['📊 Análisis XAU/USD · ' + baTime(snap.generated_at),
    'Precio ' + pyFmt(p.last, '.2f') + (p.change_pct !== null && p.change_pct !== undefined ? ' (' + pyFmt(p.change_pct, '+.2f') + '% día)' : '') +
      (age !== null && age !== undefined ? ' · datos con ' + pyFmt(age, '.0f') + ' min de demora' : ''),
    (STATE_ICON[snap.status.state] || '') + ' ' + snap.status.state + ': ' + snap.status.reason, an.summary || ''];
  var vols = (an.timeframes || []).filter(function (r) { return VOL_TFS.indexOf(r.tf) >= 0; }).map(function (r) { return r.tf + ' ' + r.volatility; });
  if (vols.length) lines.push('Volatilidad: ' + vols.join(', '));
  var f = snap.fundamentals || {};
  if (f.bias_text) lines.push('Fundamental: ' + f.bias_text);
  lines.push('Por qué no opera / qué espera:');
  whyNotTrading(snap).forEach(function (x) { lines.push(' • ' + x); });
  ['account', 'account_fractional'].forEach(function (k) { if (snap[k]) lines.push(' ' + accountLine(snap[k])); });
  if (snap.credits) lines.push('Créditos Twelve Data hoy: ' + snap.credits.used + '/' + snap.credits.budget);
  return lines.filter(function (x) { return x; }).join('\n');
}
function decisionMessages(decs) {
  var msgs = [], opp = new Map();
  decs.forEach(function (d) {
    var k = d.kind, data = d.data || {}, acct = data.account || '';
    if (k === 'SEÑAL' || k === 'RECHAZO') {
      var key = d.ts + '|' + d.strategy + '|' + data.side;
      if (!opp.has(key)) opp.set(key, { strategy: d.strategy, ts: d.ts, side: data.side, reason: '', rejected: new Map() });
      var o = opp.get(key);
      if (k === 'SEÑAL') o.reason = d.message;
      else { var idx = d.message.indexOf(': '); o.rejected.set(acct || '-', idx >= 0 ? d.message.slice(idx + 2) : d.message); }
    } else if (k === 'ORDEN' || k === 'ENTRADA' || k === 'SALIDA') {
      msgs.push({ ORDEN: '📝', ENTRADA: '✅', SALIDA: '🏁' }[k] + ' ' + k + ' simulada · cuenta ' + (acct || '-') + ' · ' + d.strategy + ' · ' + baTime(d.ts) + '\n' + d.message);
    } else if (k === 'BLOQUEO' || k === 'ESTRATEGIA') msgs.push('⚠️ ' + k + ' · ' + baTime(d.ts) + '\n' + d.message);
    else if (k === 'INFO') msgs.push('ℹ️ ' + d.message);
  });
  if (opp.size) {
    var all = Array.from(opp.values()), acc = all.filter(function (o) { return !o.rejected.size; }), rej = all.filter(function (o) { return o.rejected.size; });
    var lines = ['🔍 Oportunidades: ' + opp.size + ' detectadas · ' + rej.length + ' descartadas'];
    all.slice(0, 6).forEach(function (o) {
      var side = (o.side === 1 || o.side === -1) ? sideName(o.side) : '', i = o.reason.indexOf(': ');
      lines.push('• ' + baTime(o.ts) + ' ' + o.strategy + ' ' + side + ': ' + pySlice(i >= 0 ? o.reason.slice(i + 2) : o.reason, 220));
      Array.from(o.rejected.entries()).slice(0, 2).forEach(function (x) { lines.push('   ✗ descartada (' + x[0] + '): ' + pySlice(x[1], 260)); });
    });
    if (opp.size > 6) lines.push('… y ' + (opp.size - 6) + ' más (ver panel)');
    if (acc.length) lines.push(acc.length + ' aprobadas por las protecciones (ver órdenes)');
    msgs.unshift(lines.join('\n'));
  }
  return msgs;
}
function weeklyReport(snap, week) {
  var lines = ['🧠 Informe semanal ' + week + ' · GOLD INTELLIGENCE (simulación)'];
  ['account', 'account_fractional'].forEach(function (k) { if (snap[k]) lines.push(accountLine(snap[k])); });
  var sm = snap.shadow_metrics || {};
  if (Object.keys(sm).length) lines.push('Cuentas sombra: ' + Object.keys(sm).map(function (k) { var m = sm[k]; return k + ' ' + (m.trades === undefined ? 0 : m.trades) + ' ops ' + pyFmt(m.expectancy_r || 0, '+.2f') + ' R'; }).join(' · '));
  var L = snap.learning || {}, ev = L.evaluation || {}, cnt = L.counts || {};
  lines.push('Rechazos en seguimiento experimental: ' + Object.keys(cnt).map(function (k) { return k + ' ' + cnt[k]; }).join(', '));
  (ev.rows || []).slice(0, 6).forEach(function (r) {
    var ci = r.ci95 || [0, 0];
    lines.push(' • ' + r.name + ': n=' + r.n + ', ' + pyFmt(r.mean_r === undefined ? 0 : r.mean_r, '+.2f') + ' R (IC95 ' + pyFmt(ci[0], '+.2f') + '/' + pyFmt(ci[1], '+.2f') + ') → ' + (r.verdict || ''));
  });
  var props = ev.proposals || [];
  if (props.length) { lines.push('Propuestas (requieren tu aprobación; no se aplican solas):'); props.forEach(function (p) { lines.push(' ▸ ' + p.text + ' [' + p.status + ']'); }); }
  else lines.push('Sin propuestas: todavía no hay evidencia suficiente para sugerir cambios.');
  return lines.join('\n');
}
var ARROW = { alcista: '⬆️ alcista', bajista: '⬇️ bajista', neutral: '➖ neutral', incierta: '↕️ incierta' };
function newsMessage(n) {
  if (n.direccion === undefined) return '📰 ' + n.title + '\n' + pyStr(n.source) + ' · ' + baTime(n.ts) + ' · ' + (n.tags || []).join(', ');
  var rel = n.relevancia || {}, fuentes = (n.sources && n.sources.length ? n.sources : [n.source || '']).join(', ');
  return '📰 Oro · ' + (n.tipo || 'noticia') + '\n🗞️ Qué pasó: ' + (n.que_paso || n.hecho.texto) + '\n✅ Hecho: ' + n.hecho.estado + ' · ' + fuentes + ' · ' + baTime(n.ts) +
    '\n🎯 Por qué importa para el oro (' + pyStr(rel.nivel) + ' relevancia: ' + (rel.canales || []).join(', ') + '): ' + n.interpretacion +
    '\n📊 Posible impacto: ' + (ARROW[n.direccion] || n.direccion) + ' · magnitud ' + n.magnitud + ' · horizonte ' + n.horizonte + ' · confianza ' + n.confianza +
    '\n🔤 Titular original: ' + n.title + '\nℹ️ ' + n.aviso;
}
function collectMessages(snap, newDecisions, shadows, state, now) {
  var st = Object.assign({}, state || {}), msgs = [], first = !st.started;
  if (!snap || !snap.status) return [msgs, st];
  var status = snap.status;
  if (first) {
    msgs.push('🚀 GOLD INTELLIGENCE en marcha · PAPER TRADING (sin dinero real, sin broker)\nFuente: ' + pyStr(snap.source) + '. Te aviso de análisis, oportunidades, decisiones, ' +
      'operaciones simuladas, noticias, tendencia, volatilidad, errores y pausas.');
    st.started = now;
  } else if (status.state !== st.status) msgs.push((STATE_ICON[status.state] || '') + ' Estado: ' + pyStr(st.status) + ' → ' + status.state + '\nMotivo: ' + status.reason);
  st.status = status.state;
  msgs = msgs.concat(decisionMessages(newDecisions));
  var shPrev = st.shadows || {}, shNew = {};
  Object.keys(shadows).forEach(function (key) {
    var sim = shadows[key], ntr = sim.trades.length, pos = sim.position ? sim.position.id : null;
    var prev = shPrev[key] || { trades: first ? ntr : 0, pos: first ? pos : null };
    if (pos && pos !== prev.pos) {
      var p = sim.position;
      msgs.push('🧪 Sombra ' + key + ': ' + sideName(p.side) + ' ' + pyFmt(p.units, '.3f') + ' oz a ' + pyFmt(p.entry_price, '.2f') + ' (stop ' + pyFmt(p.stop, '.2f') +
        ', objetivo ' + pyFmt(p.target, '.2f') + '). ' + pySlice(p.reason, 200));
    }
    sim.trades.slice(prev.trades || 0).forEach(function (t) {
      msgs.push('🧪 Sombra ' + key + ': cierre de ' + sideName(t.side) + ' por ' + t.exit_reason + ' · ' + pyFmt(t.net_pnl, '+.2f') + ' USD (' + pyFmt(t.r_multiple, '+.2f') + ' R) netos de costos');
    });
    shNew[key] = { trades: ntr, pos: pos };
  });
  st.shadows = shNew;
  var rows = {}; ((snap.analysis || {}).timeframes || []).forEach(function (r) { rows[r.tf] = r; });
  var trPrev = st.trends || {}, volPrev = st.vols || {};
  TREND_TFS.forEach(function (tf) {
    if (rows[tf] && !first && (tf in trPrev) && trPrev[tf] !== rows[tf].trend)
      msgs.push('📈 Cambio de tendencia ' + tf + ': ' + trPrev[tf] + ' → ' + rows[tf].trend + ' (precio ' + pyFmt(rows[tf].close, '.2f') + ', EMA50 ' + pyStr(rows[tf].ema50) + ')');
  });
  VOL_TFS.forEach(function (tf) {
    if (rows[tf] && !first && (tf in volPrev) && volPrev[tf] !== rows[tf].volatility)
      msgs.push('🌡️ Volatilidad ' + tf + ': ' + volPrev[tf] + ' → ' + rows[tf].volatility + ' (ATR ' + pyStr(rows[tf].atr) + ')');
  });
  st.trends = {}; TREND_TFS.forEach(function (tf) { if (rows[tf]) st.trends[tf] = rows[tf].trend; });
  st.vols = {}; VOL_TFS.forEach(function (tf) { if (rows[tf]) st.vols[tf] = rows[tf].volatility; });
  var f = snap.fundamentals || {}, sent = (st.news || []).slice();
  function important(n) {
    if (n.impact === 'alto') return true;
    return (n.relevancia || {}).nivel === 'alta' && n.magnitud === 'media' && (n.direccion === 'alcista' || n.direccion === 'bajista');
  }
  var fresh = (f.news || []).filter(function (n) { return important(n) && now - (n.ts || 0) <= 3 * 3600 && sent.indexOf(_h(n.title)) < 0; });
  fresh.slice(0, 3).forEach(function (n) { msgs.push(newsMessage(n)); if (sent.indexOf(_h(n.title)) < 0) sent.push(_h(n.title)); });
  st.news = sent.slice(-300);
  var evSent = (st.events || []).slice();
  (f.events || []).forEach(function (e) {
    var key = _h(e.title + pyInt(e.ts));
    if (e.impact === 'High' && 0 <= e.ts - now && e.ts - now <= 3600 && evSent.indexOf(key) < 0) {
      msgs.push('🗓️ En ' + floordiv(e.ts - now, 60) + ' min: ' + e.title + ' (' + pyStr(e.country) + ', alto impacto). No se abren operaciones de corto plazo 30 min antes y después.');
      evSent.push(key);
    }
  });
  st.events = evSent.slice(-200);
  var hour = floordiv(now, 3600);
  if (marketOpen(now) && (first || st.hour !== hour)) { msgs.push(hourlySummary(snap)); st.hour = hour; }
  var day = tradingDayKey(now);
  if (st.day && st.day !== day) {
    var dl = ['📅 Resumen del día ' + st.day];
    ['account', 'account_fractional'].forEach(function (k) { if (snap[k]) dl.push(accountLine(snap[k])); });
    if (snap.experiments) { var T = snap.experiments.totals;
      dl.push('🧪 Experimentos: sombras ' + T.sombra.closed + ' cerradas (' + pyFmt(T.sombra.net_usd, '+.2f') + ' USD) · rechazos seguidos ' + T.rechazos.closed + ' cerrados (' + pyFmt(T.rechazos.net_usd, '+.2f') + ' USD), netos de costos');
      snap.experiments.rows.filter(function (r) { return r.closed; }).sort(function (a, b) { return (b.net_usd || 0) - (a.net_usd || 0); }).slice(0, 4).forEach(function (r) { dl.push('   ' + r.source + ' · ' + pySlice(r.label, 60) + ': ' + r.closed + ' ops, ' + pyFmt(r.net_usd || 0, '+.2f') + ' USD'); }); }
    msgs.push(dl.join('\n'));
  }
  st.day = day;
  var week = tradingWeekKey(now);
  if (st.week && st.week !== week) msgs.push(weeklyReport(snap, st.week));
  st.week = week;
  var sentP = (st.proposals_sent || []).slice();
  (((snap.learning || {}).evaluation || {}).proposals || []).forEach(function (prop) {
    var key = prop.code + '|' + prop.status;
    if (sentP.indexOf(key) < 0) { msgs.push('🧪 Evidencia nueva sobre una regla\n' + prop.text + '\nEstado: ' + prop.status); sentP.push(key); }
  });
  st.proposals_sent = sentP.sort().slice(-50);
  return [msgs, st];
}

// ---------------------------------------------------------------- paper trading (paper.py)
var FUND_REFRESH = 15 * 60, ACCEPTED_VALIDATION = [REAL, EXTERNAL];
function PaperTrader(settings, store, provider, fundRefresh, clock, opts) {
  this.opts = opts || {};
  if (store.purpose !== 'real') throw ProvenanceError("El paper trading sólo puede usar una base de propósito 'real'");
  this.s = settings; this.store = store; this.provider = provider; this.fund_refresh = fundRefresh; this.clock = clock || nowSec;
  this.journal = new Journal(store.add_decision.bind(store));
  var val = store.get('validation') || {};
  if (Object.keys(val).length && ACCEPTED_VALIDATION.indexOf(val.data_kind) < 0) {
    this.journal.log(Math.trunc(this.clock()), 'BLOQUEO', 'sistema', "Validación ignorada: se hizo con datos '" + pyStr(val.data_kind) + "', no reales.");
    val = {};
  }
  var rel = this.opts.release;
  if (!Object.keys(val).length && rel && rel.active && catalogStrategy(rel.active)) {
    // Validación hecha por la investigación histórica con datos REALES (ver research/informe): mismo criterio riguroso
    val = { data_kind: REAL, active: rel.active, source: 'investigación histórica ' + rel.data.first + ' → ' + rel.data.last,
            reports: rel.evidence.map(function (e) { return { key: e.key, passed: true, label: _stLabel(e.key), out_of_sample: { expectancy_r: e.holdout.exp_r }, holdout: e.holdout, train: e.train }; }) };
  }
  this.validation_kind = val.data_kind === undefined ? null : val.data_kind;
  this.reports = val.reports || []; this.active = val.active === undefined ? null : val.active;
  var self = this, rep = this.reports.filter(function (r) { return r.key === self.active; })[0];
  this.baseline = rep ? rep.out_of_sample.expectancy_r : 0.0;
  var L = settings.limits, C = settings.costs;
  this.main = new Simulator('broker', L, settings.instrument, C, { journal: this.journal, exit_lead_sec: 1800 });
  this.frac = new Simulator('fraccional', L, FRACTIONAL_INSTRUMENT, C, { journal: this.journal, exit_lead_sec: 1800 });
  [['sim_broker', this.main], ['sim_fraccional', this.frac]].forEach(function (x) { var st = store.get(x[0]); if (st) x[1].load_dict(st); });
  this.tracker = new CounterfactualTracker(C, FRACTIONAL_INSTRUMENT, { exit_lead_sec: 1800 });
  if (store.get('experiments')) this.tracker.load_dict(store.get('experiments'));
  this.frac.on_reject = this.tracker.on_reject.bind(this.tracker);
  this.shadows = {};
  var shadowList = ALL_STRATEGIES.slice();
  ((rel && rel.shadows) || []).forEach(function (k) { var s = catalogStrategy(k); if (s && shadowList.indexOf(s) < 0) shadowList.push(s); });
  shadowList.forEach(function (s) {
    var sim = new Simulator('sombra:' + s.key, L, FRACTIONAL_INSTRUMENT, C, { journal: new Journal(null, 300), log_rejections: false, exit_lead_sec: 1800 });
    var saved = store.get('sim_shadow_' + s.key);
    if (saved) sim.load_dict(saved);
    self.shadows[s.key] = sim;
  });
  this.last_ts = store.get('last_processed_ts');
  this.fund = FundamentalSnapshot(); this.fund_next = 0; this.h1_next = 0; this.live = null; this.degraded = false; this.degraded_reason = '';
}
PaperTrader.prototype._update_data = function (now) {
  if (!marketOpen(now)) return;
  var bootM5 = !this.store.get('boot_m5'), m5 = this.provider.candles('M5', bootM5 ? 5000 : 150);
  assertReal(m5, 'el paper trading');
  if (m5.length) {
    this.store.upsert_candles('M5', m5.filter(function (c) { return c.ts + 300 <= now; }));
    var l = m5[m5.length - 1];
    this.live = { price: l.c, ts: l.fetched_at, data_ts: l.ts, src: l.src };
    if (bootM5) this.store.put('boot_m5', true);
  }
  if (now >= this.h1_next || !this.store.get('boot_h1')) {
    var h1 = this.provider.candles('H1', 2000);
    assertReal(h1, 'el paper trading');
    this.store.upsert_candles('H1', h1.filter(function (c) { return c.ts + 3600 <= now; }));
    this.store.put('boot_h1', true);
    this.h1_next = now - pymod(now, 3600) + 3600 + 60;
  }
};
PaperTrader.prototype._context = function (now, issues, opError, fs) {
  var fund = this.fund, s = this.s;
  return function (runner, i, t) {
    var bo = fundBlackout(fund, t, s.news_blackout_minutes, runner.strategy.style), exp = runner.experimental;
    var ctx = GuardContext({ data_ok: !issues.length, data_issues: issues.slice(), market_open: marketOpen(t), news_blackout: bo[0] && !exp,
      news_reason: exp ? '' : bo[1], calendar_ok: exp || fund.calendar_ok || !s.require_calendar, strategy_validated: runner.validated,
      strategy_degraded: runner.degraded, operational_error: opError, fundamental_bias: exp ? null : fund.bias, short_term: runner.strategy.short_term });
    var sh = marketShock(fs, i); ctx.abnormal = sh[0]; ctx.abnormal_reason = sh[1];
    return ctx;
  };
};
PaperTrader.prototype._stopped_snapshot = function (now, reason) {
  var prev = this.store.get('snapshot') || {};
  prev.generated_at = now; prev.status = { state: 'DETENIDO', reason: reason };
  this.store.put('snapshot', prev);
  return prev;
};
PaperTrader.prototype.cycle = function () {
  var now = Math.trunc(this.clock()), opError = null, self = this;
  try { this._update_data(now); } catch (e) {
    if (e.name === 'ProvenanceError') { opError = 'origen de datos rechazado: ' + e.message; this.journal.log(now, 'BLOQUEO', 'sistema', 'Datos rechazados y no guardados: ' + e.message); }
    else opError = 'fallo al obtener precios: ' + e.message;
  }
  if (now >= this.fund_next) {
    try { this.fund = this.fund_refresh(this.s.fred_api_key); } catch (e2) { this.fund.errors = ['fundamentales: ' + e2.message]; }
    this.fund_next = now + FUND_REFRESH;
  }
  var base = this.store.load_candles('M5', 8000).filter(function (c) { return c.ts + 300 <= now; });
  var h1 = this.store.load_candles('H1', 2500).filter(function (c) { return c.ts + 3600 <= now; });
  try { assertReal(base, 'el paper trading'); assertReal(h1, 'el paper trading'); } catch (e3) {
    this.journal.log(now, 'BLOQUEO', 'sistema', 'Base con datos no reales: ' + e3.message);
    return this._stopped_snapshot(now, e3.message);
  }
  if (base.length < 300 || h1.length < 200) {
    this.journal.log(now, 'BLOQUEO', 'sistema', 'Historial insuficiente para analizar: no se opera.');
    return this._stopped_snapshot(now, opError || 'Historial insuficiente');
  }
  var fs = new FrameSet(base, { H1: h1 });
  var issues = checkQuality(base, 'M5', now).concat(checkQuality(h1, 'H1', now));
  var kill = !!this.store.get('kill_switch', false);
  [this.main, this.frac].forEach(function (sim) { sim.guard.kill_switch = kill; });
  var mainRunners = this.active
    ? [this.main, this.frac].map(function (sim) { return Runner(catalogStrategy(self.active), sim, { validated: true, degraded: self.degraded }); })
    : [this.main, this.frac].reduce(function (acc, sim) { return acc.concat(ALL_STRATEGIES.map(function (s) { return Runner(s, sim, { validated: false }); })); }, []);
  var shadowRunners = Object.keys(this.shadows).map(function (k) { return Runner(catalogStrategy(k), self.shadows[k], { experimental: true }); });
  var ctxBuilder = this._context(now, issues, opError, fs);
  var engine = new Engine(mainRunners.concat(shadowRunners), ctxBuilder,
    function (ts) { return fundBlackout(self.fund, ts, self.s.news_blackout_minutes)[0]; }, [this.tracker]);
  if (this.last_ts === null || this.last_ts === undefined) {
    this.last_ts = base[base.length - 1].ts;
    this.journal.log(now, 'INFO', 'sistema', 'Paper trading iniciado. Se procesan sólo velas nuevas desde este momento.', { data_source: base[base.length - 1].src });
  }
  var newIdx = []; for (var i = 0; i < base.length; i++) if (base[i].ts > this.last_ts) newIdx.push(i);
  [this.main, this.frac].concat(Object.keys(this.shadows).map(function (k) { return self.shadows[k]; })).forEach(function (sim) { sim.ready_floor = now; sim.account.roll(now); });
  this.tracker.ready_floor = now;
  try {
    newIdx.forEach(function (ix) { engine.step(fs, ix); });
    if (newIdx.length) this.last_ts = base[newIdx[newIdx.length - 1]].ts;
  } catch (e4) {
    opError = 'error interno: ' + e4.message;
    this.journal.log(now, 'BLOQUEO', 'sistema', 'Error interno, nuevas entradas detenidas: ' + e4.message, { trace: String(e4.stack || '').slice(-800) });
  }
  var relP = this.opts.release;
  if (!this.active && relP && relP.eligible && relP.eligible.length) {
    var pc = promotionCheck(this.shadows, relP.eligible);
    this.promotion = pc;
    if (pc.best) {
      var pr = pc.rows[pc.best];
      this.active = pc.best; this.validation_kind = REAL; this.baseline = pr.exp_r;
      this.reports = [{ key: pc.best, passed: true, label: _stLabel(pc.best), out_of_sample: { expectancy_r: pr.exp_r }, forward: pr }];
      this.store.put('validation', { data_kind: REAL, active: pc.best, source: 'prueba en vivo en cuenta sombra (datos nuevos)', reports: this.reports, ts: now });
      this.journal.log(now, 'ESTRATEGIA', pc.best, 'Estrategia VALIDADA con datos nuevos en vivo (' + pr.n + ' operaciones, ' + pyFmt(pr.exp_r, '+.2f') +
        ' R, PF ' + pyFmt(pr.pf, '.2f') + ', p corregido ' + pyFmt(pr.p_holm, '.3f') + '). Pasa a la cuenta principal desde el próximo ciclo, con las mismas protecciones de riesgo.');
    }
  }
  if (this.active) {
    var was = this.degraded, dg = degradation(this.main.trades.length ? this.main.trades : this.frac.trades, this.baseline);
    this.degraded = dg[0]; this.degraded_reason = dg[1];
    if (this.degraded && !was) this.journal.log(now, 'ESTRATEGIA', this.active, 'Estrategia suspendida por deterioro: ' + this.degraded_reason + '. Requiere revalidación.');
  }
  this.store.put('sim_broker', this.main.to_dict()); this.store.put('sim_fraccional', this.frac.to_dict());
  Object.keys(this.shadows).forEach(function (k) { self.store.put('sim_shadow_' + k, self.shadows[k].to_dict()); });
  this.store.put('last_processed_ts', this.last_ts);
  this.store.put('experiments', this.tracker.to_dict());
  var le = evaluateRecords(this.tracker.records, this.store.get('learning_state'), now);
  this.store.put('learning_state', le[1]);
  var learning = learningBlock(le[0], this.tracker, 'en vivo');
  var ctxNow = ctxBuilder(mainRunners[0], base.length - 1, now);
  ctxNow.strategy_validated = !!this.active;
  var meter = this.provider.meter || null;
  var notes = ['Paper trading: precios REALES de Twelve Data, operaciones simuladas. Sin conexión a ningún broker.',
    'Los datos del plan gratuito llegan con ~5 min de demora: las órdenes simuladas se ejecutan con el primer precio posterior a la decisión, nunca a precios pasados.'];
  if (this.validation_kind === EXTERNAL) notes.push('La estrategia activa se validó con un CSV externo no verificado por el sistema.');
  var snap = buildSnapshot({ mode: 'paper', source: 'Twelve Data (XAU/USD)', fs: fs, main: this.main, frac: this.frac, active: this.active,
    reports: this.reports, shadows: this.shadows, ctx: ctxNow, journal_tail: this.store.decisions(300),
    fundamentals: fundToDict(this.fund, now, this.s.news_blackout_minutes), now: now, live: this.live, degraded_reason: this.degraded_reason,
    notes: notes, fetch_log: this.store.fetch_log(30), credits: meter ? meter.status() : null, learning: learning,
    experiments: this.opts.experiments ? experimentsBlock(this.shadows, this.tracker, this.frac.guard.per_trade_usd(this.frac.account)) : null,
    promotion: this.promotion || null,
    research: this.opts.release ? { data: this.opts.release.data, eligible: this.opts.release.eligible, rule: PROMOTION_RULE, active: this.opts.release.active, validated: this.opts.release.validated, shadows: this.opts.release.shadows, evidence: this.opts.release.evidence, report: this.opts.release.report } : null });
  this.store.put('snapshot', snap);
  return snap;
};

/** Un ciclo completo (equivale a run_cycle_once de Python). telegram: {enabled, send(text)->bool}. */
function runCycleOnce(settings, store, provider, telegram, clock, fundRefresh, opts) {
  var now = Math.trunc(clock());
  var trader = new PaperTrader(settings, store, provider, fundRefresh, clock, opts);
  trader.h1_next = store.get('h1_next', 0);
  var fc = store.get('fund_cache');
  if (fc && now - (fc.updated || 0) < FUND_REFRESH) { trader.fund = FundamentalSnapshot(fc); trader.fund_next = fc.updated + FUND_REFRESH; }
  var lastId = store.get('notify_last_id', store.last_decision_id());
  var snap = trader.cycle();
  store.put('h1_next', trader.h1_next);
  store.put('fund_cache', trader.fund);
  var neu = store.decisions_since(lastId);
  var res = collectMessages(snap, neu, trader.shadows, store.get('notify_state', {}), now), msgs = res[0], st = res[1];
  var sent = telegram.enabled ? msgs.filter(function (m) { return telegram.send(m); }).length : 0;
  st.last_send_ok = telegram.enabled ? sent === msgs.length : null;
  store.put('notify_state', st);
  store.put('notify_last_id', neu.length ? neu[neu.length - 1].id : lastId);
  store.prune();
  return { snapshot: snap, messages: msgs, sent: sent, new_decisions: neu.length };
}
