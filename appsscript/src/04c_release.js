/* 04c_release.js — resultado de la investigación histórica con datos reales (generado por research/release.mjs). */
var GI_RELEASE = {
 "data": {
  "candles": 175000,
  "first": "2025-01-22",
  "last": "2026-12-11",
  "kind": "real",
  "sha256": "5cd38e7a41162508",
  "train_until": "2026-06-12",
  "holdout_days": 182,
  "variants": 65
 },
 "active": null,
 "validated": [],
 "shadows": [
  "RU30",
  "RE18",
  "RU28",
  "RU29",
  "RU34",
  "swing"
 ],
 "eligible": [
  "RU30",
  "RE18",
  "RU28",
  "RU34",
  "swing"
 ],
 "train": {
  "RU30": {
   "n": 143,
   "exp_r": 0.3451,
   "pf": 1.629,
   "label": "Ruptura 40 velas H1 a favor de D1 · 2.5R · todo el día"
  },
  "RE18": {
   "n": 71,
   "exp_r": 0.3327,
   "pf": 1.8057,
   "label": "Retroceso H4 a EMA20 a favor de D1 · 3R · todo el día"
  },
  "RU28": {
   "n": 191,
   "exp_r": 0.2046,
   "pf": 1.3568,
   "label": "Ruptura 20 velas H1 a favor de D1 · 2.5R · todo el día"
  },
  "RU29": {
   "n": 132,
   "exp_r": 0.188,
   "pf": 1.3571,
   "label": "Ruptura 40 velas H1 a favor de D1 · 1.5R · todo el día"
  },
  "RU34": {
   "n": 294,
   "exp_r": 0.1589,
   "pf": 1.2805,
   "label": "Ruptura 40 velas H1 sin filtro · 2.5R · todo el día"
  },
  "swing": {
   "n": 73,
   "exp_r": 0.1844,
   "pf": 1.4602,
   "label": "Swing H4: retroceso a EMA20 a favor de D1"
  }
 },
 "holdout": {
  "RU30": {
   "n": 67,
   "exp_r": 0.1358,
   "pf": 1.2075,
   "validated": false
  },
  "RE18": {
   "n": 34,
   "exp_r": -0.0731,
   "pf": 0.8635,
   "validated": false
  },
  "RU28": {
   "n": 80,
   "exp_r": 0.0893,
   "pf": 1.161,
   "validated": false
  },
  "RU34": {
   "n": 79,
   "exp_r": -0.1767,
   "pf": 0.7222,
   "validated": false
  },
  "swing": {
   "n": 38,
   "exp_r": -0.0424,
   "pf": 0.9171,
   "validated": false
  }
 },
 "evidence": [],
 "report": "Protocolo: entrenamiento hasta 2026-06-12, reserva de 182 días usada una vez; Holm, estrés de costos ×1,5 y demora ×2. Huella de datos 5cd38e7a41162508."
};
