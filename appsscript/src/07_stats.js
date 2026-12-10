/* 07_stats.js — evaluation.py, metrics.py, backtest.py (validación fuera de muestra y deterioro) */

// ---------------------------------------------------------------- random.Random de Python (MT19937, idéntico)
function PyRandom(seed) {
  this.mt = new Uint32Array(624); this.mti = 625;
  var key = [], s = Math.abs(seed);
  if (s === 0) key = [0];
  while (s > 0) { key.push(s % 4294967296); s = Math.floor(s / 4294967296); }
  this._initByArray(key);
}
PyRandom.prototype._initGenrand = function (s) {
  var mt = this.mt; mt[0] = s >>> 0;
  for (var i = 1; i < 624; i++) {
    var p = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = (Math.imul(1812433253, p) + i) >>> 0;
  }
  this.mti = 624;
};
PyRandom.prototype._initByArray = function (key) {
  this._initGenrand(19650218);
  var mt = this.mt, i = 1, j = 0, k = Math.max(624, key.length);
  for (; k; k--) {
    var p = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = ((mt[i] ^ Math.imul(p, 1664525)) + key[j] + j) >>> 0;
    i++; j++;
    if (i >= 624) { mt[0] = mt[623]; i = 1; }
    if (j >= key.length) j = 0;
  }
  for (k = 623; k; k--) {
    var q = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = ((mt[i] ^ Math.imul(q, 1566083941)) - i) >>> 0;
    i++;
    if (i >= 624) { mt[0] = mt[623]; i = 1; }
  }
  mt[0] = 0x80000000;
};
PyRandom.prototype.genrand = function () {
  var mt = this.mt, y, kk;
  if (this.mti >= 624) {
    for (kk = 0; kk < 624 - 397; kk++) { y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff); mt[kk] = mt[kk + 397] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0); }
    for (; kk < 623; kk++) { y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff); mt[kk] = mt[kk - 227] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0); }
    y = (mt[623] & 0x80000000) | (mt[0] & 0x7fffffff); mt[623] = mt[396] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
    this.mti = 0;
  }
  y = mt[this.mti++];
  y ^= (y >>> 11); y ^= (y << 7) & 0x9d2c5680; y ^= (y << 15) & 0xefc60000; y ^= (y >>> 18);
  return y >>> 0;
};
PyRandom.prototype.getrandbits = function (k) { return this.genrand() >>> (32 - k); };   // k <= 32
PyRandom.prototype.randbelow = function (n) {
  var k = n.toString(2).length, r = this.getrandbits(k);
  while (r >= n) r = this.getrandbits(k);
  return r;
};
PyRandom.prototype.choice = function (seq) { return seq[this.randbelow(seq.length)]; };

// ---------------------------------------------------------------- evaluación estadística (evaluation.py)
var EVAL_MIN_N = 150, EVAL_ALPHA = 0.05, EVAL_BOOT = 2000, EVAL_SEED = 20261210;
function _mean(xs) { return xs.length ? pySum(xs) / xs.length : 0.0; }
function blockBootstrap(records, b, seed) {
  b = b || EVAL_BOOT; seed = seed || EVAL_SEED;
  var days = {}, order = [];
  records.forEach(function (r) { var k = tradingDayKey(r.decided_at); if (!days[k]) { days[k] = []; order.push(k); } days[k].push(r.r); });
  var groups = order.map(function (k) { return days[k]; });
  if (!groups.length) return [];
  var rng = new PyRandom(seed), out = [];
  for (var i = 0; i < b; i++) {
    var sample = [];
    for (var j = 0; j < groups.length; j++) { var gch = rng.choice(groups); for (var q = 0; q < gch.length; q++) sample.push(gch[q]); }
    out.push(_mean(sample));
  }
  return out.sort(function (a, c) { return a - c; });
}
function describeRecords(records) {
  var rs = records.map(function (r) { return r.r; }), n = rs.length;
  if (!n) return { n: 0 };
  var boots = blockBootstrap(records), lo = boots[Math.trunc(0.025 * boots.length)], hi = boots[Math.trunc(0.975 * boots.length) - 1];
  var pPos = boots.filter(function (m) { return m <= 0; }).length / boots.length;
  var pNeg = boots.filter(function (m) { return m >= 0; }).length / boots.length;
  var srt = rs.slice().sort(function (a, b) { return a - b; }), days = {};
  records.forEach(function (r) { days[tradingDayKey(r.decided_at)] = 1; });
  return { n: n, days: Object.keys(days).length, mean_r: pyRound(_mean(rs), 4), median_r: pyRound(srt[floordiv(n, 2)], 4),
           win_rate: pyRound(rs.filter(function (x) { return x > 0; }).length / n * 100, 1),
           ci95: [pyRound(lo, 4), pyRound(hi, 4)], p_pos: pPos, p_neg: pNeg };
}
function holm(pvals) {
  var items = Object.keys(pvals).map(function (k) { return [k, pvals[k]]; }).sort(function (a, b) { return a[1] - b[1]; });
  var m = items.length, out = {}, running = 0.0;
  items.forEach(function (kv, i) { running = Math.max(running, Math.min(1.0, (m - i) * kv[1])); out[kv[0]] = running; });
  return out;
}
function evaluateRecords(records, state, now, minN) {
  minN = minN || EVAL_MIN_N;
  state = Object.assign({}, state || {});
  var closed = records.filter(function (r) { return r.status === 'cerrada' && r.r !== null && r.r !== undefined; });
  var byCode = {}, codeOrder = [];
  closed.forEach(function (r) { if (r.unique_code) { if (!byCode[r.unique_code]) { byCode[r.unique_code] = []; codeOrder.push(r.unique_code); } byCode[r.unique_code].push(r); } });
  var onlyValidation = closed.filter(function (r) { return !(r.effective_codes && r.effective_codes.length); });
  var rows = {}, rowOrder = [];
  codeOrder.forEach(function (code) {
    var d = describeRecords(byCode[code]), row = { code: code, category: (RULES[code] || ['otro', code])[0], name: (RULES[code] || ['', code])[1] };
    Object.keys(d).forEach(function (k) { row[k] = d[k]; });
    rows[code] = row; rowOrder.push(code);
  });
  var pp = {}, pn = {};
  rowOrder.forEach(function (c) { if (rows[c].n >= minN) { pp[c] = rows[c].p_pos; pn[c] = rows[c].p_neg; } });
  var adjPos = holm(pp), adjNeg = holm(pn), hist = state.proposals || {}, proposals = [];
  rowOrder.forEach(function (code) {
    var v = rows[code], cat = v.category;
    if (v.n < minN) { v.verdict = 'evidencia insuficiente (' + v.n + '/' + minN + ')'; return; }
    v.p_pos_holm = pyRound(adjPos[code], 4); v.p_neg_holm = pyRound(adjNeg[code], 4);
    if (adjNeg[code] < EVAL_ALPHA) v.verdict = 'protege: las operaciones que bloqueó habrían perdido';
    else if (adjPos[code] < EVAL_ALPHA) {
      if (cat === 'riesgo') v.verdict = 'habría ganado, pero es una regla de RIESGO: no se ajusta (sólo informativo)';
      else if (cat === 'validación') v.verdict = 'habría ganado: revisar con una nueva validación fuera de muestra';
      else {
        v.verdict = 'posible exceso de restricción';
        var h = hist[code], status;
        if (!h) { hist[code] = { first_seen: now === undefined ? null : now, stats: { n: v.n, mean_r: v.mean_r, ci95: v.ci95 } }; status = 'pendiente de confirmación en un período posterior'; }
        else {
          var later = byCode[code].filter(function (r) { return now === undefined || now === null || r.decided_at > (h.first_seen || 0); });
          var dl = describeRecords(later);
          status = (dl.n >= minN && dl.ci95[0] > 0) ? 'CONFIRMADA: lista para revisión humana'
            : 'pendiente de confirmación (' + (dl.n || 0) + '/' + minN + ' experimentos nuevos)';
        }
        proposals.push({ code: code, name: v.name, status: status,
          text: 'Revisar «' + v.name + '»: las oportunidades bloqueadas sólo por esta regla habrían dado ' + pyFmt(v.mean_r, '+.2f') +
            ' R de media (IC95 ' + pyFmt(v.ci95[0], '+.2f') + ' a ' + pyFmt(v.ci95[1], '+.2f') + ', n=' + v.n + '). ' +
            'No se aplica automáticamente: requiere confirmación, aprobación humana y nueva validación.' });
      }
    } else v.verdict = 'sin diferencia significativa';
  });
  state.proposals = hist;
  return [{ rows: rowOrder.map(function (c) { return rows[c]; }).sort(function (a, b) { return b.n - a.n; }),
            only_validation: describeRecords(onlyValidation), closed: closed.length, min_n: minN, proposals: proposals,
            method: 'bloqueo único · R neto con costos y demora · bootstrap por días (2000) · Holm · n≥150',
            auto_changes: false }, state];
}

// ---------------------------------------------------------------- métricas (metrics.py), siempre netas de costos
function computeMetrics(trades, initial) {
  var n = trades.length, nets = trades.map(function (t) { return t.net_pnl; }), rs = trades.map(function (t) { return t.r_multiple; });
  var wins = nets.filter(function (x) { return x > 0; }), losses = nets.filter(function (x) { return x <= 0; });
  var gp = pySum(wins), gl = -pySum(losses), net = pySum(nets);
  var eq = initial, peak = initial, maxDd = 0.0, maxDdPct = 0.0;
  nets.forEach(function (x) { eq += x; peak = Math.max(peak, eq); var dd = peak - eq; maxDd = Math.max(maxDd, dd); maxDdPct = Math.max(maxDdPct, peak ? dd / peak * 100 : 0); });
  var cum = 0.0, pk = 0.0, ddR = 0.0;
  rs.forEach(function (r) { cum += r; pk = Math.max(pk, cum); ddR = Math.max(ddR, pk - cum); });
  var meanR = n ? pySum(rs) / n : 0.0;
  var sdR = n > 1 ? Math.sqrt(pySum(rs.map(function (r) { return (r - meanR) * (r - meanR); })) / (n - 1)) : 0.0;
  var seR = n > 1 ? sdR / Math.sqrt(n) : Infinity;
  var avgWin = wins.length ? gp / wins.length : 0.0, avgLoss = losses.length ? gl / losses.length : 0.0;
  var costs = { spread: pySum(trades.map(function (t) { return t.spread_cost; })), slippage: pySum(trades.map(function (t) { return t.slippage_cost; })),
                commission: pySum(trades.map(function (t) { return t.commission; })), swap: -pySum(trades.map(function (t) { return t.swap; })) };
  costs.total = pySum([costs.spread, costs.slippage, costs.commission, costs.swap]);
  return { trades: n, wins: wins.length, losses: losses.length, win_rate: n ? wins.length / n * 100 : 0.0, net_profit: net,
    gross_profit_before_costs: pySum(trades.map(function (t) { return t.gross_pnl; })), return_pct: initial ? net / initial * 100 : 0.0,
    profit_factor: gl > 0 ? gp / gl : (gp > 0 ? Infinity : 0.0), expectancy_usd: n ? net / n : 0.0, expectancy_r: meanR, sd_r: sdR,
    t_stat: (n > 1 && seR > 0 && seR !== Infinity) ? meanR / seR : 0.0, lcb_r: n > 1 ? meanR - seR : -1.0,
    avg_win: avgWin, avg_loss: avgLoss, payoff: avgLoss > 0 ? avgWin / avgLoss : 0.0, max_dd_usd: maxDd, max_dd_pct: maxDdPct,
    max_dd_r: ddR, costs: costs };
}
function cleanMetrics(m) {
  var out = {};
  Object.keys(m).forEach(function (k) {
    var v = m[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = cleanMetrics(v);
    else if (typeof v === 'number' && !isFinite(v)) out[k] = null;
    else if (typeof v === 'number' && !Number.isInteger(v)) out[k] = pyRound(v, 4);
    else out[k] = v;
  });
  return out;
}

// ---------------------------------------------------------------- validación (backtest.py)
function runBacktest(fs, strategy, limits, instrument, costs, o) {
  o = o || {};
  var start = o.start || 0, end = (o.end === undefined || o.end === null) ? fs.base.length : o.end;
  var flags = o.flags || gapFlags(fs.base), lat = o.latency_sec === undefined ? 600 : o.latency_sec;
  var sim = new Simulator(o.name || 'backtest', limits, instrument, costs, { journal: o.journal || new Journal(null, 20000),
    log_rejections: o.log_rejections === undefined ? true : o.log_rejections, latency_sec: lat, exit_lead_sec: lat ? 1800 : 0 });
  var eng = new Engine([Runner(strategy, sim, { validated: o.validated === undefined ? true : o.validated })], backtestContext(fs, flags));
  for (var i = start; i < end; i++) eng.step(fs, i);
  if (end > start) sim.force_close(fs.base[end - 1]);
  return sim;
}
var CRITERIA = Object.freeze({ oos_fraction: 0.4, folds: 4, min_trades: 30, min_expectancy_r: 0.05, min_profit_factor: 1.15,
  max_dd_r: 12.0, min_positive_folds: 0.6, max_decay: 0.5 });
function validateStrategy(fs, strategy, limits, costs, criteria, flags, latencySec) {
  var c = criteria || CRITERIA; flags = flags || gapFlags(fs.base); latencySec = latencySec === undefined ? 600 : latencySec;
  var n = fs.base.length, split = Math.trunc(n * (1 - c.oos_fraction));
  var common = function (s, e) { return { start: s, end: e, flags: flags, log_rejections: false, latency_sec: latencySec }; };
  var isSim = runBacktest(fs, strategy, limits, FRACTIONAL_INSTRUMENT, costs, common(0, split));
  var oosSim = runBacktest(fs, strategy, limits, FRACTIONAL_INSTRUMENT, costs, common(split, n));
  var mIs = computeMetrics(isSim.trades, limits.initial_capital), mOos = computeMetrics(oosSim.trades, limits.initial_capital);
  var folds = [], size = floordiv(n, c.folds);
  for (var k = 0; k < c.folds; k++) {
    var s = runBacktest(fs, strategy, limits, FRACTIONAL_INSTRUMENT, costs, common(k * size, k < c.folds - 1 ? (k + 1) * size : n));
    var fm = computeMetrics(s.trades, limits.initial_capital);
    folds.push({ fold: k + 1, trades: fm.trades, expectancy_r: pyRound(fm.expectancy_r, 4), net_profit: pyRound(fm.net_profit, 2) });
  }
  var active = folds.filter(function (f) { return f.trades >= 5; });
  var posFrac = active.length ? active.filter(function (f) { return f.expectancy_r > 0; }).length / active.length : 0.0;
  var fails = [];
  if (mOos.trades < c.min_trades) fails.push('Pocas operaciones fuera de muestra (' + mOos.trades + ' < ' + c.min_trades + ')');
  if (mOos.expectancy_r < c.min_expectancy_r) fails.push('Expectativa neta OOS ' + pyFmt(mOos.expectancy_r, '+.3f') + ' R < ' + pyStr(c.min_expectancy_r) + ' R');
  var pf = mOos.profit_factor;
  if (pf === null || (isFinite(pf) && pf < c.min_profit_factor)) fails.push('Factor de beneficio OOS ' + pyFmt(pf, '.2f') + ' < ' + pyStr(c.min_profit_factor));
  if (mOos.max_dd_r > c.max_dd_r) fails.push('Drawdown OOS ' + pyFmt(mOos.max_dd_r, '.1f') + ' R > ' + pyStr(c.max_dd_r) + ' R');
  if (!active.length) fails.push('Ningún tramo walk-forward tiene operaciones suficientes (≥5) para evaluar estabilidad');
  else if (posFrac < c.min_positive_folds) fails.push('Sólo ' + pyFmt(posFrac, '.0%') + ' de los tramos walk-forward son positivos (< ' + pyFmt(c.min_positive_folds, '.0%') + ')');
  if (mIs.expectancy_r <= 0) fails.push('Expectativa negativa también dentro de muestra');
  else if (mOos.expectancy_r < mIs.expectancy_r * c.max_decay) fails.push('Deterioro fuerte entre dentro y fuera de muestra (posible sobreajuste)');
  var info = strategy.info(), srcs = {};
  srcs[fs.base[0].src] = 1; srcs[fs.base[n - 1].src] = 1;
  return Object.assign(info, {
    data_kind: fs.kind, data_sources: Object.keys(srcs).sort(), cost_origin: costs.origin,
    measured_in: 'R (simulación fraccional, neta de costos)', execution_latency_sec: latencySec, passed: !fails.length,
    reasons: fails.length ? fails : ['Cumple todos los criterios de evidencia fuera de muestra'],
    score: mOos.trades > 1 ? pyRound(mOos.lcb_r, 4) : null, in_sample: cleanMetrics(mIs), out_of_sample: cleanMetrics(mOos),
    folds: folds, positive_folds: pyRound(posFrac, 3), oos_rejections: oosSim.rejections, oos_trades: oosSim.trades,
    period: { start: fs.base[0].ts, split: split < n ? fs.base[split].ts : null, end: fs.base[n - 1].ts } });
}
function selectStrategy(reports) {
  var ok = reports.filter(function (r) { return r.passed; });
  if (!ok.length) return null;
  var best = ok[0];
  ok.forEach(function (r) { var a = r.score === null ? -1e9 : r.score, b = best.score === null ? -1e9 : best.score; if (a > b) best = r; });
  return best;
}
function degradation(trades, baselineR, window, zLimit, maxDdR) {
  window = window || 20; zLimit = zLimit === undefined ? -2.0 : zLimit; maxDdR = maxDdR === undefined ? 8.0 : maxDdR;
  var rs = trades.map(function (t) { return t.r_multiple; }).slice(-window);
  if (rs.length < window) return [false, 'Muestra reciente insuficiente (' + rs.length + '/' + window + ' operaciones)'];
  var mean = pySum(rs) / rs.length;
  var sd = Math.sqrt(pySum(rs.map(function (r) { return (r - mean) * (r - mean); })) / (rs.length - 1));
  var se = sd > 0 ? sd / Math.sqrt(rs.length) : 1e-9, z = (mean - baselineR) / se, cum = 0, pk = 0, dd = 0;
  rs.forEach(function (r) { cum += r; pk = Math.max(pk, cum); dd = Math.max(dd, pk - cum); });
  if (mean < 0 && z < zLimit) return [true, 'Expectativa reciente ' + pyFmt(mean, '+.2f') + ' R muy inferior a la validada ' + pyFmt(baselineR, '+.2f') + ' R (z=' + pyFmt(z, '.1f') + ')'];
  if (dd > maxDdR) return [true, 'Drawdown reciente ' + pyFmt(dd, '.1f') + ' R supera ' + pyStr(maxDdR) + ' R'];
  return [false, 'Sin deterioro (reciente ' + pyFmt(mean, '+.2f') + ' R vs validada ' + pyFmt(baselineR, '+.2f') + ' R)'];
}
