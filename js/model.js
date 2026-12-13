/* =========================================================
   FloodWatch AI — ส่วนข้อมูลและโมเดล (ไม่ยุ่งกับหน้าจอ)
   1) simulate()  : สร้างข้อมูลจำลอง ฝน / น้ำปล่อยเขื่อน / น้ำขึ้นน้ำลง / ระดับน้ำ
   2) trainForecast() : โมเดล AI (Ridge Regression) พยากรณ์ 1–72 ชม. ล่วงหน้า
   3) analyze()   : วิเคราะห์ปัจจัยที่ทำให้น้ำขึ้น
   ถ้าจะใช้ข้อมูลจริง ให้เปลี่ยนแค่ simulate() ให้คืนค่าโครงสร้างเดียวกัน
   ========================================================= */
(function (root) {
  'use strict';

  // ---------- สถานีวัดน้ำ (ตำแหน่งโดยประมาณ ตามแนวแม่น้ำเจ้าพระยา) ----------
  const STATIONS = [
    { id: 'NSW', name: 'นครสวรรค์',  lat: 15.700, lng: 100.137, base: 21.0, bank: 25.0, rain: 0.40, rel: 0.6, relLag: 0,  tide: 0.0 },
    { id: 'CNT', name: 'ชัยนาท',     lat: 15.160, lng: 100.183, base: 13.4, bank: 17.4, rain: 0.40, rel: 1.5, relLag: 2,  tide: 0.0 },
    { id: 'AYT', name: 'อยุธยา',      lat: 14.352, lng: 100.577, base: 2.2,  bank: 5.0,  rain: 0.32, rel: 1.1, relLag: 18, tide: 0.05 },
    { id: 'PTM', name: 'ปทุมธานี',    lat: 14.020, lng: 100.534, base: 1.0,  bank: 3.0,  rain: 0.26, rel: 0.8, relLag: 30, tide: 0.30 },
    { id: 'BKK', name: 'กรุงเทพฯ',    lat: 13.739, lng: 100.499, base: 0.5,  bank: 2.5,  rain: 0.20, rel: 0.55, relLag: 40, tide: 0.65 },
  ];

  // เกณฑ์สถานะ ใช้ "ระยะห่างจากตลิ่ง" (เมตร): ยิ่งน้อยยิ่งอันตราย
  const STATUS = [
    { key: 'normal',   label: 'ปกติ',       icon: '●', min: 1.5 },
    { key: 'watch',    label: 'เฝ้าระวัง',   icon: '▲', min: 0.75 },
    { key: 'warning',  label: 'เตือนภัย',    icon: '◆', min: 0 },
    { key: 'critical', label: 'ล้นตลิ่ง',    icon: '✖', min: -Infinity },
  ];
  function statusOf(level, bank) {
    const free = bank - level;
    return STATUS.find(s => free >= s.min);
  }

  // ---------- ตัวสุ่มที่กำหนด seed ได้ (ผลเหมือนเดิมทุกครั้ง) ----------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- 1) จำลองข้อมูลรายชั่วโมง ----------
  function simulate(opts) {
    opts = opts || {};
    const days = opts.days || 90;
    const N = days * 24;
    const rnd = mulberry32(opts.seed || 42);
    const end = opts.end || new Date(Math.floor(Date.now() / 3600e3) * 3600e3);
    const times = Array.from({ length: N }, (_, t) => new Date(end.getTime() - (N - 1 - t) * 3600e3));

    // ฝนระดับภาค: เกิดเป็นพายุ มีช่วงฝนชุก 3 ช่วง (ช่วงสุดท้ายคือ 10 วันล่าสุด)
    const NR = N + 72;                      // ฝนมีเพิ่มอีก 72 ชม. = "ฝนพยากรณ์"
    const regional = new Float64Array(NR);
    const day = t => t / 24;
    const isWet = t => (day(t) > 18 && day(t) < 28) || (day(t) > 50 && day(t) < 58) || t > N - 10 * 24;
    for (let t = 0; t < NR; t++) {
      const wet = isWet(t) ? 0.03 : 0.01;
      if (rnd() < wet) {
        const dur = 3 + Math.floor(rnd() * 10), peak = 3 + rnd() * 14;
        for (let k = 0; k < dur && t + k < NR; k++) {
          regional[t + k] += peak * Math.sin(Math.PI * (k + 0.5) / dur);
        }
      }
    }
    // ฝนแต่ละสถานี = ฝนภาค x ความแปรปรวนท้องถิ่น
    const rain = STATIONS.map(() => {
      const r = new Float64Array(NR);
      for (let t = 0; t < NR; t++) {
        const local = rnd() < 0.006 ? rnd() * 8 : 0;
        r[t] = Math.max(0, regional[t] * (0.5 + rnd()) + local);
      }
      return r;
    });

    // น้ำปล่อยจากเขื่อน (ลบ.ม./วินาที): ปรับวันละครั้ง เพิ่มขึ้นหลังช่วงฝนชุก
    const release = new Float64Array(N);
    let rel = 700;
    for (let t = 0; t < N; t++) {
      if (t % 24 === 6) {
        const target = isWet(t - 72) ? 1500 : 750;
        rel += (target - rel) * 0.25 + (rnd() - 0.5) * 80;
        rel = Math.round(rel / 10) * 10;
      }
      release[t] = rel;
    }

    // น้ำขึ้นน้ำลง (คาดการณ์ล่วงหน้าได้ เพราะเป็นไปตามดาราศาสตร์)
    const tide = new Float64Array(N + 96);
    for (let t = 0; t < N + 96; t++) {
      tide[t] = 0.6 * Math.sin(2 * Math.PI * t / 12.42) + 0.25 * Math.sin(2 * Math.PI * t / 24.07 + 1)
        + 0.15 * Math.sin(2 * Math.PI * t / (14.77 * 24));
    }

    // Unit hydrograph: ฝนตกแล้ว น้ำไหลลงแม่น้ำ ค่อย ๆ มาถึงสูงสุดหลัง ~tau ชม.
    function uh(tau, len) {
      const w = Array.from({ length: len }, (_, k) => k * Math.exp(-k / tau));
      const s = w.reduce((a, b) => a + b, 0);
      return w.map(x => x / s);
    }

    const level = STATIONS.map((st, s) => {
      // พื้นที่รับน้ำ = ฝนของสถานีนี้ + สถานีต้นน้ำทั้งหมด
      const catch_ = new Float64Array(N);
      for (let t = 0; t < N; t++) {
        let sum = 0;
        for (let u = 0; u <= s; u++) sum += rain[u][t];
        catch_[t] = sum / (s + 1);
      }
      const w = uh(20 + 8 * s, 240);
      const out = new Float64Array(N);
      let noise = 0;
      for (let t = 0; t < N; t++) {
        let run = 0;
        for (let k = 0; k < w.length && k <= t; k++) run += catch_[t - k] * w[k];
        const r = release[Math.max(0, t - st.relLag)];
        noise = 0.9 * noise + (rnd() - 0.5) * 0.02;
        out[t] = st.base + st.rain * run * 2.0 + st.rel * (r - 700) / 1000 + st.tide * tide[t] + noise;
      }
      return out;
    });

    const stations = STATIONS.map(st => ({ ...st, ground: st.base - 3 }));
    return { stations, times, rain, release, tide, level, N, simulated: true, hasTide: true,
      source: { name: 'ข้อมูลจำลอง', note: 'ข้อมูลจำลองเพื่อสาธิตระบบ ไม่ใช่ข้อมูลจริง' } };
  }

  // ---------- เครื่องมือคณิตศาสตร์ ----------
  const sumRange = (a, from, to) => { let s = 0; for (let i = Math.max(0, from); i <= to; i++) s += a[i]; return s; };
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const stdRaw = a => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
  const std = a => stdRaw(a) || 1;

  // แก้สมการ Ax=b (Gaussian elimination)
  function solve(A, b) {
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((r, i) => r[n] / r[i]);
  }

  // แยกออกมา เพื่อไม่ให้โมเดลถือข้อมูลที่ใช้เรียนค้างไว้ในหน่วยความจำ
  function makePredict(w, mu, sd, ym) {
    return x => ym + x.reduce((s, v, j) => s + w[j] * (v - mu[j]) / sd[j], 0);
  }

  // Ridge regression บนข้อมูลที่ปรับมาตรฐานแล้ว
  function ridgeFit(X, y, lambda, wts) {
    wts = wts || X.map(() => 1);
    const p = X[0].length;
    const mu = Array.from({ length: p }, (_, j) => mean(X.map(r => r[j])));
    const rawSd = Array.from({ length: p }, (_, j) => stdRaw(X.map(r => r[j])));
    const active = rawSd.map(v => v > 1e-9);              // ตัวแปรที่ค่าคงที่ (ไม่มีข้อมูล) จะไม่ถูกใช้
    const sd = rawSd.map(v => v || 1);
    const Z = X.map(r => r.map((v, j) => (v - mu[j]) / sd[j]));
    const W = wts.reduce((a, b) => a + b, 0);
    const ym = y.reduce((a, v, k) => a + v * wts[k], 0) / W;
    const A = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => {
      let s = 0; Z.forEach((r, k) => s += wts[k] * r[i] * r[j]); return s + (i === j ? lambda : 0);
    }));
    const b = Array.from({ length: p }, (_, i) => { let s = 0; Z.forEach((r, k) => s += wts[k] * r[i] * (y[k] - ym)); return s; });
    const w = solve(A, b);
    return { w, mu, sd, ym, active, predict: makePredict(w, mu, sd, ym) };
  }

  // ---------- ตัวแปรที่ AI ใช้ (features) ----------
  const FEATURES = [
    { key: 'lvl',    label: 'ระดับน้ำปัจจุบันเทียบค่าปกติ (สูง→มักลด, ต่ำ→มักขึ้น)' },
    { key: 'd6',     label: 'แนวโน้มน้ำ 6 ชม.ล่าสุด' },
    { key: 'd24',    label: 'แนวโน้มน้ำ 24 ชม.ล่าสุด' },
    { key: 'rain24', label: 'ฝนสะสม 24 ชม. (ในพื้นที่รับน้ำ)' },
    { key: 'rain72', label: 'ฝนสะสม 72 ชม. (ในพื้นที่รับน้ำ)' },
    { key: 'up24',   label: 'น้ำจากสถานีต้นน้ำ (เปลี่ยน 24 ชม.)' },
    { key: 'rel',    label: 'ปริมาณน้ำปล่อยจากเขื่อน' },
    { key: 'drel',   label: 'การเปลี่ยนแปลงน้ำปล่อยเขื่อน 24 ชม.' },
    { key: 'tide',   label: 'น้ำทะเลหนุน (ช่วงที่พยากรณ์)' },
    { key: 'rainNext', label: 'ฝนที่คาดว่าจะตกในช่วงที่พยากรณ์' },
    { key: 'cyc24',  label: 'รอบน้ำขึ้นลงรายวัน (เวลาเดียวกันเมื่อวาน)' },
    { key: 'cyc25',  label: 'รอบน้ำขึ้นลงตามดวงจันทร์ (~24.8 ชม.)' },
  ];

  // คำนวณตัวแปรพื้นฐานของทุกชั่วโมงไว้ครั้งเดียว (เร็วกว่าคำนวณซ้ำ)
  function baseRows(d, s) {
    d._rows = d._rows || {};
    if (d._rows[s]) return d._rows[s];
    // คำนวณครบทุกชั่วโมงที่มีข้อมูล (แถวที่ t ใช้ข้อมูลถึงเวลา t เท่านั้น จึงใช้ร่วมกันตอนย้อนเวลาได้)
    const L = d.level[s], NL = L.length, rows = new Array(NL).fill(null);
    const NR = d.rain[0].length;   // รวมฝนพยากรณ์ล่วงหน้า
    const rcAll = new Float64Array(NR);
    for (let t = 0; t < NR; t++) { let r = 0; for (let u = 0; u <= s; u++) r += d.rain[u][t] || 0; rcAll[t] = r / (s + 1); }
    const cum = new Float64Array(NR + 1);
    for (let t = 0; t < NR; t++) cum[t + 1] = cum[t] + rcAll[t];
    rows.cum = cum;
    for (let t = 72; t < NL; t++) {
      const up = s > 0 ? d.level[s - 1][t] - d.level[s - 1][t - 24] : 0;
      rows[t] = [L[t], L[t] - L[t - 6], L[t] - L[t - 24], cum[t + 1] - cum[t - 23], cum[t + 1] - cum[t - 71], up,
        d.release[t], d.release[t] - d.release[t - 24]];
    }
    return (d._rows[s] = rows);
  }
  function featureRow(d, s, t, h) {
    const rows = baseRows(d, s), c = rows.cum, end = Math.min(t + h, c.length - 2);
    // ตอนเทรน = ฝนที่ตกจริงในอนาคต / ตอนพยากรณ์จริง = ฝนพยากรณ์
    // รอบรายวัน: ดูว่าเมื่อ k วันก่อน ณ เวลาเดียวกับเป้าหมาย น้ำต่างจากตอนนี้เท่าไร (จับน้ำทะเลหนุน)
    const L = d.level[s], k = Math.ceil(h / 24);
    const cyc24 = L[t + h - 24 * k] - L[t], cyc25 = L[Math.max(0, t + h - 25 * k)] - L[t];
    // d.noRainForecast = ไม่ใช้ฝนในอนาคตเลย (ใช้ตอนย้อนดูเหตุการณ์ เพราะไม่มีฝนพยากรณ์ของวันนั้นเก็บไว้)
    const rainNext = d.noRainForecast ? 0 : c[end + 1] - c[t + 1];
    return [...rows[t], d.tide[t + h] - d.tide[t], rainNext, cyc24, cyc25];
  }

  // ---------- 2) เทรนโมเดลพยากรณ์ 1..H ชั่วโมงล่วงหน้า ----------
  // หนึ่งโมเดลต่อหนึ่งช่วงเวลาล่วงหน้า (direct multi-horizon)
  // ให้น้ำหนักข้อมูลล่าสุดมากกว่า (ครึ่งชีวิต 14 วัน) เพื่อให้ AI ตามทันฤดูกาลที่เปลี่ยน
  const HALF_LIFE = 14 * 24;
  const recency = n => Array.from({ length: n }, (_, i) => Math.pow(0.5, (n - 1 - i) / HALF_LIFE));
  // opts.light = เทรนแบบเร็ว (ไม่แบ่งชุดทดสอบ) ใช้ตอนย้อนดูเหตุการณ์ที่ต้องเทรนหลายรอบ
  function trainForecast(d, s, H, opts) {
    H = H || 72; opts = opts || {};
    const ok = d.valid ? d.valid[s] : null;   // ข้ามชั่วโมงที่ไม่มีค่าวัดจริง (ค่าที่เติมเอง)
    const start = 72, models = [];
    const SERIES_H = [6, 24, 72];      // เก็บค่าที่ทาย-ค่าจริงรายชั่วโมงไว้วาดกราฟ
    const metrics = {}, series = {};
    const HS = [1]; for (let h = 3; h <= H; h += 3) HS.push(h);   // 1, 3, 6, ... 72 ชม.
    for (const h of HS) {
      const X = [], y = [], ts = [];
      for (let t = start; t + h < d.N; t++) {
        if (ok && (!ok[t] || !ok[t + h])) continue;
        X.push(featureRow(d, s, t, h)); y.push(d.level[s][t + h] - d.level[s][t]); ts.push(t);
      }
      if (opts.light) {
        const m = ridgeFit(X, y, 1, recency(X.length));
        const c = Math.floor(X.length * 0.8);
        const rmse = Math.sqrt(mean(X.slice(c).map((x, i) => (m.predict(x) - y[c + i]) ** 2)));
        models.push({ h, m, rmse, alpha: 1 });
        continue;
      }
      // แบ่งตามลำดับเวลา (ไม่สลับ): เรียน 60% → ปรับจูน 20% → ทดสอบ 20%
      const c1 = Math.floor(X.length * 0.6), c2 = Math.floor(X.length * 0.8);
      // (ก) ปรับจูน: ควรเชื่อ AI แค่ไหน (alpha 0–1) เทียบกับ "น้ำจะเท่าเดิม"
      const mVal = ridgeFit(X.slice(0, c1), y.slice(0, c1), 1, recency(c1));
      const pVal = X.slice(c1, c2).map(x => mVal.predict(x));
      const pickAlpha = (preds, from) => {
        let al = 1, best = Infinity;
        for (let a = 0; a <= 1.0001; a += 0.1) {
          const e = mean(preds.map((p, i) => Math.abs(a * p - y[from + i])));
          if (e < best) { best = e; al = +a.toFixed(1); }
        }
        return al;
      };
      const alpha = pickAlpha(pVal, c1);
      // (ข) ทดสอบกับข้อมูล 20% ล่าสุดที่ไม่ได้ใช้ทั้งเรียนและปรับจูน
      const mTest = ridgeFit(X.slice(0, c2), y.slice(0, c2), 1, recency(c2));
      const pTest = X.slice(c2).map(x => mTest.predict(x));
      const errs = pTest.map((p, i) => alpha * p - y[c2 + i]);
      const naive = y.slice(c2).map(v => Math.abs(v)); // baseline: "น้ำจะเท่าเดิม"
      const mae = mean(errs.map(Math.abs));
      const rmse = Math.sqrt(mean(errs.map(e => e * e)));
      // (ค) โมเดลใช้งานจริง: เรียนจากข้อมูลทั้งหมด และเลือกน้ำหนัก AI จากผลช่วงล่าสุด
      const alphaNow = pickAlpha(pTest, c2);
      metrics[h] = {
        n: errs.length, mae, rmse, alpha: alphaNow,
        naiveMae: mean(naive), naiveRmse: Math.sqrt(mean(naive.map(v => v * v))),
        bias: mean(errs),                                            // + = ทายสูงเกิน, − = ทายต่ำไป
        within10: errs.filter(e => Math.abs(e) <= 0.10).length / errs.length,  // สัดส่วนที่คลาดไม่เกิน 10 ซม.
        naiveWithin10: naive.filter(v => v <= 0.10).length / naive.length,
        testFrom: ts[c2], testTo: ts[ts.length - 1] + h,
      };
      if (SERIES_H.includes(h)) {
        // เวลาเป้าหมาย, ค่าจริง, ค่าที่ AI ทาย (ทายไว้ h ชม.ก่อน), ค่าถ้าเดาว่าเท่าเดิม
        series[h] = pTest.map((p, i) => {
          const t = ts[c2 + i], base = d.level[s][t];
          return { t: t + h, real: base + y[c2 + i], ai: base + alpha * p, naive: base };
        });
      }
      const m = ridgeFit(X, y, 1, recency(X.length));
      models.push({ h, m, rmse, alpha: alphaNow });
    }
    const fc = { models, metrics, series };
    fc.forecast = forecastAt(d, s, fc, d.N - 1);
    return fc;
  }

  // พยากรณ์จากเวลา T ด้วยโมเดลที่เทรนไว้แล้ว (ใช้ข้อมูลถึงเวลา T เท่านั้น)
  function forecastAt(d, s, fc, T) {
    return fc.models.map(({ h, m, rmse, alpha }) => {
      const v = d.level[s][T] + alpha * m.predict(featureRow(d, s, T, h));
      return { h, time: new Date(d.times[T].getTime() + h * 3600e3), value: v, lo: v - 1.96 * rmse, hi: v + 1.96 * rmse };
    });
  }

  // มุมมองข้อมูล "ณ เวลา T": AI จะเห็นข้อมูลถึงชั่วโมงที่ T เท่านั้น (ใช้ตอนย้อนดูเหตุการณ์)
  function viewUntil(d, T) {
    return { ...d, N: T + 1 };
  }

  // ---------- 3) วิเคราะห์ปัจจัย ----------
  function analyze(d, s, fc) {
    const tNow = d.N - 1;
    // (ก) ปัจจัยใดดันน้ำขึ้น/ลง ใน 24 ชม.ข้างหน้า = น้ำหนัก x ค่าปัจจุบัน (หน่วยเมตร)
    const o24 = fc.models.find(o => o.h === 24), m24 = o24.m;
    const x = featureRow(d, s, tNow, 24);
    const contrib = FEATURES.map((f, j) => ({ ...f, value: o24.alpha * m24.w[j] * (x[j] - m24.mu[j]) / m24.sd[j] })).filter((f, j) => m24.active[j]);
    // (ข) ความสัมพันธ์ฝน -> ระดับน้ำ ตามเวลาหน่วง (cross-correlation)
    const T0 = 120, L = d.level[s];
    const rain24 = [];
    for (let t = 0; t < d.N; t++) { let r = 0; for (let u = 0; u <= s; u++) r += sumRange(d.rain[u], t - 23, t); rain24.push(r / (s + 1)); }
    const lags = [];
    for (let lag = 3; lag <= 168; lag += 3) {
      const a = [], b = [];
      for (let t = T0; t + lag < d.N; t++) { a.push(rain24[t]); b.push(L[t + lag] - L[t]); }
      const ma = mean(a), mb = mean(b), sa = std(a), sb = std(b);
      lags.push({ lag, r: mean(a.map((v, i) => (v - ma) * (b[i] - mb))) / (sa * sb) });
    }
    const best = lags.reduce((p, c) => (c.r > p.r ? c : p));
    // (ค) การเปลี่ยนแปลงย้อนหลัง 7 วัน
    const change7 = L[tNow] - L[tNow - 168];
    const rain7 = sumRange(d.rain[s], tNow - 167, tNow);
    const rel7 = d.release[tNow] - d.release[tNow - 168];
    const c = baseRows(d, s).cum, NR = c.length - 1;
    const rainNext72 = NR > d.N ? c[Math.min(NR, d.N + 72)] - c[d.N] : null;
    return { contrib, lags, best, change7, rain7, rel7, rainNext72 };
  }

  const api = { STATIONS, STATUS, FEATURES, statusOf, simulate, trainForecast, forecastAt, viewUntil, analyze, sumRange };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FloodModel = api;
})(this);
