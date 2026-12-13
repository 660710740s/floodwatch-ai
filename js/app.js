/* =========================================================
   FloodWatch AI — ส่วนหน้าจอ
   ภาพรวม · ระดับน้ำ · AI พยากรณ์ · แผนที่ · วิเคราะห์
   + อัปเดตอัตโนมัติ · แจ้งเตือน · บันทึกผลพยากรณ์ · ดาวน์โหลด CSV
   ========================================================= */
'use strict';
const M = window.FloodModel;
const $ = id => document.getElementById(id);
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CAT = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac']; // ลำดับสีคงที่ ตามสถานี
const CAT_DARK = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'];
const isDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
const catColor = i => (isDark() ? CAT_DARK : CAT)[i];
const HOUR = 3600e3;
const AUTO_REFRESH_MIN = 30;

const fmt = (v, d = 2) => v.toLocaleString('th-TH', { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (v, d = 2) => (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(v), d);
const tLabel = (d, withDate = true) => d.toLocaleString('th-TH', withDate
  ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
  : { hour: '2-digit', minute: '2-digit' });
const badge = st => `<span class="badge ${st.key}">${st.label}</span>`;
const stName = st => st.code ? `${st.name} (${st.code})` : st.name;
const rank = st => M.STATUS.indexOf(st);

let D, FC = [], AN = [], current = 0;
const charts = {};

// =================== โหลดข้อมูล + เทรน AI ===================
let MODE = new URLSearchParams(location.search).get('mode') || localStorage.getItem('floodwatch-mode') || 'real';
let loadError = null, busy = false;

async function boot(silent = false) {
  if (busy) return;
  busy = true;
  setBusy(true, silent);
  loadError = null;
  let data;
  if (MODE === 'real') {
    try {
      data = await window.FloodData.loadReal(msg => { $('loadtext').textContent = msg; });
    } catch (e) {
      loadError = e.message || String(e);
      if (silent && D && !D.simulated) { busy = false; setBusy(false, silent); toast('อัปเดตไม่สำเร็จ', 'ยังแสดงข้อมูลชุดเดิมอยู่ จะลองใหม่อีกครั้งอัตโนมัติ', 'watch'); return; }
      data = M.simulate();
    }
  } else {
    data = M.simulate();
  }
  const fc = [], an = [];
  let s = 0;
  const step = () => {
    $('loadtext').textContent = `AI กำลังเรียนรู้ข้อมูลสถานี${stName(data.stations[s])} (${s + 1}/${data.stations.length})`;
    setTimeout(() => {
      fc[s] = M.trainForecast(data, s, 72);
      an[s] = M.analyze(data, s, fc[s]);
      s++;
      $('loadbar').style.width = (s / data.stations.length * 100) + '%';
      if (s < data.stations.length) step();
      else { D = data; FC = fc; AN = an; busy = false; setBusy(false, silent); ready(); }
    }, 20);
  };
  step();
}

function setBusy(on, silent) {
  if (!silent) { $('loading').style.display = on ? 'grid' : 'none'; if (on) $('loadbar').style.width = '0'; }
  $('reload').classList.toggle('spin', on);
  $('live').classList.toggle('busy', on);
}

let wired = false;
function ready() {
  if (current >= D.stations.length) current = 0;
  renderSource();
  logForecasts();
  checkAlerts();
  if (!wired) wire();
  render();
}

function wire() {
  wired = true;
  document.querySelectorAll('#source-seg button').forEach(b => b.onclick = () => {
    if (MODE === b.dataset.mode && !loadError) return;
    MODE = b.dataset.mode; localStorage.setItem('floodwatch-mode', MODE); current = 0; boot();
  });
  $('reload').onclick = () => boot(true);
  document.querySelectorAll('.station-select').forEach(sel => sel.onchange = () => { current = +sel.value; render(); });
  segment('level-range', () => renderLevel());
  segment('map-when', () => renderMap());
  segment('acc-h', () => renderAccuracy());
  $('csv-btn').onclick = downloadCSV;
  setupNotify();
  wireReplay();
  setupMenu();
  window.addEventListener('hashchange', render);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);
  setInterval(renderLive, 60e3);
  setInterval(() => { if (MODE === 'real') boot(true); }, AUTO_REFRESH_MIN * 60e3);
}

function segment(id, cb) {
  $(id).querySelectorAll('button').forEach(b => b.onclick = () => {
    $(id).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    cb();
  });
}
const segVal = id => +$(id).querySelector('button.on').dataset.h;

function renderSource() {
  document.querySelectorAll('#source-seg button').forEach(b => b.classList.toggle('on', b.dataset.mode === (D.simulated ? 'sim' : 'real')));
  $('source-note').innerHTML = loadError
    ? `<b>ดึงข้อมูลจริงไม่สำเร็จ</b><br>${esc(loadError)}<br>ตอนนี้แสดงข้อมูลจำลองแทน ตรวจอินเทอร์เน็ตแล้วกด "อัปเดต"`
    : D.simulated
      ? '<b>ข้อมูลจำลอง</b><br>สร้างขึ้นเพื่อสาธิตระบบ ไม่ใช่สถานการณ์จริง'
      : `<b>ข้อมูลจริง</b><br>ระดับน้ำ: ThaiWater (สสน.)<br>ฝน: Open-Meteo<br>อัปเดตอัตโนมัติทุก ${AUTO_REFRESH_MIN} นาที`;
  renderLive();
}

function renderLive() {
  if (!D) return;
  const el = $('live');
  el.classList.toggle('sim', !!D.simulated);
  const dataTime = D.times[now()].toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  if (D.simulated) { el.innerHTML = '<i></i>ข้อมูลจำลอง'; return; }
  const mins = Math.round((Date.now() - D.source.fetchedAt) / 60e3);
  el.innerHTML = `<i></i>ข้อมูลจริง ${dataTime} น. · โหลด${mins < 1 ? 'เมื่อสักครู่' : `เมื่อ ${mins} นาทีที่แล้ว`}`;
}

function render() {
  const page = (location.hash || '#dashboard').slice(1);
  const valid = ['dashboard', 'level', 'forecast', 'accuracy', 'map', 'analysis', 'replay'].includes(page) && (page !== 'replay' || EV) ? page : 'dashboard';
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + valid));
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('active', a.dataset.page === valid));
  $('page-title').textContent = $('page-' + valid).dataset.title;
  $('page-sub').textContent = 'ข้อมูล ณ ' + D.times[now()].toLocaleString('th-TH', { dateStyle: 'long', timeStyle: 'short' }) + ' น.'
    + (D.simulated ? ' · ข้อมูลจำลอง' : ' · ลุ่มน้ำเจ้าพระยา 5 สถานี');
  document.querySelectorAll('.station-select').forEach(sel => {
    sel.innerHTML = D.stations.map((st, i) => `<option value="${i}">สถานี${esc(stName(st))}</option>`).join('');
    sel.value = current;
  });
  if (valid !== 'replay') stopPlay();
  ({ dashboard: renderDashboard, level: renderLevel, forecast: renderForecast, accuracy: renderAccuracy, map: renderMap, analysis: renderAnalysis, replay: renderReplay })[valid]();
}

// =================== ตัวช่วย ===================
function baseOptions(extra = {}) {
  Chart.defaults.font.family = "'IBM Plex Sans Thai', sans-serif";
  Chart.defaults.font.size = 12;
  Chart.defaults.color = css('--text-2');
  return {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { align: 'start', labels: { usePointStyle: true, boxHeight: 6, padding: 14, color: css('--text'), filter: (i, data) => !data.datasets[i.datasetIndex].hidden } },
      tooltip: { backgroundColor: css('--surface'), titleColor: css('--text'), bodyColor: css('--text'),
        borderColor: css('--border'), borderWidth: 1, padding: 10, boxPadding: 4, titleFont: { weight: '600' } },
    },
    scales: {
      x: { grid: { display: false }, ticks: { maxTicksLimit: 8, maxRotation: 0 }, border: { color: css('--grid') } },
      y: { grid: { color: css('--grid') }, border: { display: false } },
    },
    ...extra,
  };
}
function draw(id, config) {
  if (charts[id]) charts[id].destroy();
  charts[id] = new Chart($(id), config);
}
const now = () => D.N - 1;
const levelNow = s => D.level[s][now()];
const fcAt = (s, h) => FC[s].forecast.find(f => f.h === h);
const statusAt = (s, h) => M.statusOf(h ? fcAt(s, h).value : levelNow(s), D.stations[s].bank);
const kpi = (label, value, note) => `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="note">${note}</div></div>`;
const trend = d => `<span class="${d > 0.02 ? 'up-t' : d < -0.02 ? 'down-t' : ''}">${d > 0.02 ? '▲' : d < -0.02 ? '▼' : '▬'} ${signed(d)}</span>`;
const fillPct = (st, v) => (v - st.ground) / (st.bank - st.ground) * 100;

// ช่วงแกน y: ซูมตามข้อมูล แต่ถ้าตลิ่งอยู่ใกล้ (ไม่เกิน 1.5 ม.) ให้แสดงเส้นตลิ่งด้วย
function yRange(values, bank) {
  let lo = Math.min(...values), hi = Math.max(...values);
  const showBank = bank - hi <= 1.5;
  if (showBank) hi = Math.max(hi, bank);
  const pad = Math.max(0.1, (hi - lo) * 0.08);
  return { min: +(lo - pad).toFixed(2), max: +(hi + pad).toFixed(2), showBank };
}
const bankNote = (yr, bank, hi) => yr.showBank ? 'เส้นประสีแดง = ระดับตลิ่ง' : `ตลิ่งสูงกว่าน้ำสูงสุดในกราฟ ${fmt(bank - hi)} ม.`;

// =================== 1) ภาพรวม ===================
function renderDashboard() {
  const t = now();
  const rows = D.stations.map((st, s) => {
    const lv = levelNow(s), f24 = fcAt(s, 24).value;
    return { st, s, lv, f24, free: st.bank - lv, d24: lv - D.level[s][t - 24], status: statusAt(s, 0), status24: statusAt(s, 24) };
  });
  const by = k => rows.filter(r => r.status.key === k).map(r => r.st.name);
  const crit = by('critical'), warn = by('warning'), watch = by('watch');
  const worse = rows.filter(r => rank(r.status24) > rank(r.status));
  const list = a => a.join(' ');

  $('headline').textContent = crit.length ? `น้ำล้นตลิ่งที่${list(crit)}`
    : warn.length ? `เตือนภัยที่${list(warn)} น้ำห่างตลิ่งไม่ถึง 75 ซม.`
      : watch.length ? `สถานการณ์ส่วนใหญ่ปกติ เฝ้าระวังที่${list(watch)}`
        : 'สถานการณ์น้ำปกติทุกสถานี';
  const top = rows.reduce((a, b) => (fillPct(b.st, b.lv) > fillPct(a.st, a.lv) ? b : a));
  $('lede').textContent = (worse.length
    ? `AI คาดว่าใน 24 ชม. ความเสี่ยงจะเพิ่มขึ้นที่ ${worse.map(r => `${r.st.name} (→ ${r.status24.label})`).join(', ')}`
    : 'AI คาดว่าใน 24 ชม. ข้างหน้า ระดับความเสี่ยงของทุกสถานีจะไม่เพิ่มขึ้น')
    + ` · น้ำเต็มลำน้ำมากที่สุดที่${top.st.name} ${fmt(fillPct(top.st, top.lv), 0)}% ของความสูงตลิ่ง`;
  $('hero-legend').innerHTML = `<li><span class="sw" style="background:var(--st-critical)"></span>ระดับตลิ่ง</li>
    <li><span class="sw" style="background:#ffd27a"></span>AI พยากรณ์ 24 ชม.</li>
    <li><span class="sw" style="background:var(--water)"></span>ระดับน้ำตอนนี้ (% ความสูงจากท้องน้ำถึงตลิ่ง)</li>`;

  // แผนภาพลำน้ำ: เกจของแต่ละสถานี เรียงจากต้นน้ำไปปลายน้ำ
  $('river').style.setProperty('--n', rows.length);
  $('river').innerHTML = rows.map(r => {
    const p = Math.max(0, Math.min(100, fillPct(r.st, r.lv)));
    const p24 = Math.max(0, Math.min(100, fillPct(r.st, r.f24)));
    return `<div class="gauge" data-s="${r.s}" title="ดูกราฟระดับน้ำสถานี${esc(r.st.name)}">
      <div class="g-name">${esc(r.st.name)}</div><div class="g-code">${esc(r.st.code || 'สถานีจำลอง')}</div>
      <div class="tube"><div class="fill" style="height:${p}%"></div><div class="f24" style="bottom:${p24}%"></div><div class="bank"></div>
        <div class="g-pct" style="bottom:calc(${Math.min(p, 86)}% + 4px)">${fmt(fillPct(r.st, r.lv), 0)}%</div></div>
      <div class="g-base"></div>
      <div class="g-val">${fmt(r.lv)} <small>ม.รทก.</small></div>
      <div class="g-free">${r.free >= 0 ? `ต่ำกว่าตลิ่ง ${fmt(r.free)} ม.` : `สูงกว่าตลิ่ง ${fmt(-r.free)} ม.`}</div>
      ${badge(r.status)}
    </div>`;
  }).join('');
  $('river').querySelectorAll('.gauge').forEach(g => g.onclick = () => { current = +g.dataset.s; location.hash = '#level'; });

  const closest = rows.reduce((a, b) => (b.free < a.free ? b : a));
  const rains = D.rain.map(r => M.sumRange(r, t - 23, t));
  const rainMax = Math.max(...rains), rainSt = rains.indexOf(rainMax);
  const rainNext = Math.max(...AN.map(a => a.rainNext72 ?? 0));
  $('dash-stats').innerHTML = [
    kpi('สถานีที่ต้องติดตาม', `${crit.length + warn.length + watch.length}<small>/ ${rows.length} สถานี</small>`,
      `ล้นตลิ่ง ${crit.length} · เตือนภัย ${warn.length} · เฝ้าระวัง ${watch.length}`),
    kpi('ใกล้ตลิ่งที่สุด', `${fmt(closest.free)}<small>ม.</small>`, `${esc(stName(closest.st))} ${badge(closest.status)}`),
    kpi('ฝนสะสม 24 ชม. สูงสุด', `${fmt(rainMax, 1)}<small>มม.</small>`,
      `บริเวณ${esc(D.stations[rainSt].name)}${D.simulated ? '' : ` · ฝนพยากรณ์ 3 วัน สูงสุด ${fmt(rainNext, 1)} มม.`}`),
    kpi(D.simulated ? 'น้ำปล่อยจากเขื่อน' : 'น้ำไหลผ่านเขื่อนเจ้าพระยา', `${fmt(D.release[t], 0)}<small>ลบ.ม./วินาที</small>`,
      `${signed(D.release[t] - D.release[t - 24], 0)} จากเมื่อวาน`),
  ].join('');

  $('dash-table').innerHTML = `<tr><th>สถานี</th><th class="num">ห่างตลิ่ง</th><th class="num">24 ชม.</th><th>สถานะ</th></tr>` +
    rows.map(r => `<tr class="click" data-s="${r.s}"><td><b>${esc(r.st.name)}</b><span class="code">${esc(r.st.code || '')}</span></td>
      <td class="num">${fmt(r.free)} ม.</td><td class="num">${trend(r.d24)}</td><td>${badge(r.status)}</td></tr>`).join('');
  $('dash-table').querySelectorAll('tr.click').forEach(tr => tr.onclick = () => { current = +tr.dataset.s; location.hash = '#level'; });

  const idx = [...Array(168).keys()].map(i => t - 167 + i);
  draw('dash-chart', {
    type: 'line',
    data: {
      labels: idx.map(i => tLabel(D.times[i])),
      datasets: [
        ...D.stations.map((st, s) => ({
          label: st.name, data: idx.map(i => +(st.bank - D.level[s][i]).toFixed(2)),
          borderColor: catColor(s), backgroundColor: catColor(s), borderWidth: 2, pointRadius: 0, pointHoverRadius: 5,
        })),
        { label: 'ระดับตลิ่ง', data: idx.map(() => 0), borderColor: css('--st-critical'), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointStyle: 'line' },
      ],
    },
    options: baseOptions({
      plugins: { ...baseOptions().plugins, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: c => ` ${c.dataset.label}: ${fmt(c.parsed.y)} ม.` } } },
      scales: { ...baseOptions().scales, y: { ...baseOptions().scales.y, title: { display: true, text: 'ห่างจากตลิ่ง (ม.)' } } },
    }),
  });
}

// =================== 2) ระดับน้ำ ===================
function levelWindow() {
  const t = now(), H = Math.min(segVal('level-range'), D.N - 1);
  return [...Array(H).keys()].map(i => t - H + 1 + i);
}

function renderLevel() {
  const s = current, st = D.stations[s], t = now(), L = D.level[s];
  const idx = levelWindow(), H = idx.length;
  const win = idx.map(i => L[i]);
  const hi = Math.max(...win), lo = Math.min(...win), hiT = idx[win.indexOf(hi)];
  const d24 = L[t] - L[t - 24];

  $('level-stats').innerHTML = [
    kpi('ระดับน้ำตอนนี้', `${fmt(L[t])}<small>ม.รทก.</small>`, badge(statusAt(s, 0))),
    kpi('ห่างจากตลิ่ง', `${fmt(st.bank - L[t])}<small>ม.</small>`, `ตลิ่ง ${fmt(st.bank)} ม.รทก. · เต็มลำน้ำ ${fmt(fillPct(st, L[t]), 0)}%`),
    kpi('เปลี่ยนแปลง 24 ชม.', `${signed(d24)}<small>ม.</small>`, d24 > 0.02 ? 'น้ำกำลังขึ้น' : d24 < -0.02 ? 'น้ำกำลังลด' : 'ทรงตัว'),
    kpi('สูงสุดในช่วงที่เลือก', `${fmt(hi)}<small>ม.รทก.</small>`, `${tLabel(D.times[hiT])} · ต่ำสุด ${fmt(lo)}`),
  ].join('');

  const labels = idx.map(i => tLabel(D.times[i], H > 24));
  const yr = yRange(win, st.bank);
  $('level-note').textContent = bankNote(yr, st.bank, hi);
  draw('level-chart', {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'ระดับน้ำ', data: win.map(v => +v.toFixed(2)), borderColor: css('--series-1'), backgroundColor: css('--series-1'), borderWidth: 2, pointRadius: 0, pointHoverRadius: 5 },
        { label: 'ระดับตลิ่ง', data: idx.map(() => st.bank), borderColor: css('--st-critical'), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointStyle: 'line', hidden: !yr.showBank },
      ],
    },
    options: baseOptions({
      plugins: { ...baseOptions().plugins, legend: { display: false }, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: c => ` ${c.dataset.label}: ${fmt(c.parsed.y)} ม.รทก.` } } },
      scales: { ...baseOptions().scales, y: { ...baseOptions().scales.y, min: yr.min, max: yr.max } },
    }),
  });
  $('rain-note').textContent = D.simulated ? 'ข้อมูลจำลอง' : 'Open-Meteo · ค่าประมาณจากแบบจำลองสภาพอากาศ ไม่ใช่เครื่องวัดฝน';
  draw('rain-chart', {
    type: 'bar',
    data: { labels, datasets: [{ label: 'ฝน (มม./ชม.)', data: idx.map(i => +D.rain[s][i].toFixed(1)), backgroundColor: css('--series-1'), borderRadius: 2, barPercentage: 1, categoryPercentage: 0.9 }] },
    options: baseOptions({
      plugins: { ...baseOptions().plugins, legend: { display: false }, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: c => ` ฝน ${fmt(c.parsed.y, 1)} มม.` } } },
    }),
  });

  const step = H > 168 ? 6 : 1;
  $('level-table').innerHTML = '<tr><th>เวลา</th><th class="num">ระดับน้ำ (ม.รทก.)</th><th class="num">ฝน (มม.)</th><th>สถานะ</th></tr>' +
    idx.filter((_, k) => (idx.length - 1 - k) % step === 0).reverse()
      .map(i => `<tr><td>${tLabel(D.times[i])}</td><td class="num">${fmt(L[i])}</td><td class="num">${fmt(D.rain[s][i], 1)}</td><td>${badge(M.statusOf(L[i], st.bank))}</td></tr>`).join('');
}

function downloadCSV() {
  const s = current, st = D.stations[s], idx = levelWindow();
  const ts = d => d.toLocaleString('sv-SE', { hour12: false }).slice(0, 16);
  const lines = [['เวลา', 'ระดับน้ำ (ม.รทก.)', 'ระดับตลิ่ง (ม.รทก.)', 'ห่างตลิ่ง (ม.)', 'ฝน (มม.)', 'สถานะ'].join(',')];
  idx.forEach(i => {
    const v = D.level[s][i];
    lines.push([ts(D.times[i]), v.toFixed(2), st.bank.toFixed(2), (st.bank - v).toFixed(2), D.rain[s][i].toFixed(1), M.statusOf(v, st.bank).label].join(','));
  });
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }); // ﻿ ให้ Excel อ่านภาษาไทยได้
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `floodwatch_${st.code || st.id}_${ts(D.times[now()]).slice(0, 10)}${D.simulated ? '_sim' : ''}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// =================== 3) AI พยากรณ์ ===================
function renderForecast() {
  const s = current, st = D.stations[s], t = now(), fc = FC[s];
  const past = [...Array(73).keys()].map(i => t - 72 + i);
  const peak = fc.forecast.reduce((a, b) => (b.value > a.value ? b : a));
  const f24 = fcAt(s, 24), f72 = fcAt(s, 72), nowV = levelNow(s);
  const firstOver = fc.forecast.find(f => f.value >= st.bank);

  $('fc-stats').innerHTML = [
    kpi('ตอนนี้', `${fmt(nowV)}<small>ม.รทก.</small>`, badge(statusAt(s, 0))),
    kpi('อีก 24 ชม.', `${fmt(f24.value)}<small>ม.รทก.</small>`, `${badge(statusAt(s, 24))} ${signed(f24.value - nowV)} ม.`),
    kpi('อีก 72 ชม.', `${fmt(f72.value)}<small>ม.รทก.</small>`, `${badge(statusAt(s, 72))} ${signed(f72.value - nowV)} ม.`),
    kpi('สูงสุดที่คาดใน 3 วัน', `${fmt(peak.value)}<small>ม.รทก.</small>`,
      firstOver ? `<b>อาจล้นตลิ่งในอีก ${firstOver.h} ชม.</b>` : `อีก ${peak.h} ชม. · ต่ำกว่าตลิ่ง ${fmt(st.bank - peak.value)} ม.`),
  ].join('');

  const xy = (h, v) => ({ x: h, y: +v.toFixed(2) });
  const fcPts = [{ h: 0, value: nowV, lo: nowV, hi: nowV }, ...fc.forecast];
  const timeAt = h => new Date(D.times[t].getTime() + h * HOUR);
  const allV = [...past.map(i => D.level[s][i]), ...fcPts.map(f => f.lo), ...fcPts.map(f => f.hi)];
  const yr = yRange(allV, st.bank);
  $('fc-note').textContent = 'แถบสีอ่อน = ช่วงความเชื่อมั่น 95% · ' + bankNote(yr, st.bank, Math.max(...allV));
  draw('fc-chart', {
    type: 'line',
    data: {
      datasets: [
        { label: '95% (บน)', data: fcPts.map(f => xy(f.h, f.hi)), borderWidth: 0, pointRadius: 0, fill: false },
        { label: 'ช่วงความเชื่อมั่น 95%', data: fcPts.map(f => xy(f.h, f.lo)), borderWidth: 0, pointRadius: 0, backgroundColor: css('--band'), fill: '-1', pointStyle: 'rect' },
        { label: 'ระดับน้ำจริง', data: past.map(i => xy(i - t, D.level[s][i])), borderColor: css('--series-1'), backgroundColor: css('--series-1'), borderWidth: 2, pointRadius: 0, pointHoverRadius: 5 },
        { label: 'AI พยากรณ์', data: fcPts.map(f => xy(f.h, f.value)), borderColor: css('--series-2'), backgroundColor: css('--series-2'), borderWidth: 2, borderDash: [5, 3], pointRadius: 0, pointHoverRadius: 5 },
        { label: 'ระดับตลิ่ง', data: [xy(-72, st.bank), xy(72, st.bank)], borderColor: css('--st-critical'), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointStyle: 'line', hidden: !yr.showBank },
      ],
    },
    options: baseOptions({
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      plugins: {
        ...baseOptions().plugins,
        legend: { ...baseOptions().plugins.legend, labels: { ...baseOptions().plugins.legend.labels, filter: (i, data) => !i.text.includes('(บน)') && !data.datasets[i.datasetIndex].hidden } },
        tooltip: { ...baseOptions().plugins.tooltip,
          filter: i => i.datasetIndex >= 2 && i.datasetIndex < 4,
          callbacks: {
            title: items => items.length ? `${tLabel(timeAt(items[0].parsed.x))} (${items[0].parsed.x > 0 ? '+' : ''}${items[0].parsed.x} ชม.)` : '',
            label: c => {
              if (c.datasetIndex === 3 && c.parsed.x > 0) {
                const f = fcPts[c.dataIndex];
                return ` AI พยากรณ์: ${fmt(f.value)} ม. (ช่วง ${fmt(f.lo)}–${fmt(f.hi)})`;
              }
              return ` ${c.dataset.label}: ${fmt(c.parsed.y)} ม.รทก.`;
            },
          } },
      },
      scales: {
        x: { type: 'linear', min: -72, max: 72, grid: { color: c => (c.tick.value === 0 ? css('--text-2') : 'transparent') },
          ticks: { stepSize: 24, callback: v => (v === 0 ? 'ตอนนี้' : (v > 0 ? '+' : '') + v + ' ชม.') }, border: { color: css('--grid') } },
        y: { ...baseOptions().scales.y, min: yr.min, max: yr.max },
      },
    }),
  });

  $('fc-table').innerHTML = '<tr><th>ล่วงหน้า</th><th>เวลา</th><th class="num">ระดับน้ำ</th><th class="num">ช่วง 95%</th><th>สถานะ</th></tr>' +
    [6, 12, 24, 48, 72].map(h => { const f = fcAt(s, h); return `<tr><td>${h} ชม.</td><td>${tLabel(f.time)}</td><td class="num">${fmt(f.value)}</td>
      <td class="num">${fmt(f.lo)}–${fmt(f.hi)}</td><td>${badge(M.statusOf(f.value, st.bank))}</td></tr>`; }).join('');

  $('fc-metrics').innerHTML = '<tr><th>ล่วงหน้า</th><th class="num">AI</th><th class="num">เท่าเดิม</th><th class="num">AI ดีกว่า</th><th class="num">ใช้ AI</th></tr>' +
    [6, 24, 48, 72].map(h => [h, fc.metrics[h]]).map(([h, m]) => `<tr><td>${h} ชม.</td><td class="num">±${fmt(m.mae * 100, 0)} ซม.</td><td class="num">±${fmt(m.naiveMae * 100, 0)} ซม.</td>
      <td class="num ${m.mae < m.naiveMae ? '' : 'up-t'}">${m.mae < m.naiveMae ? '✔' : '✖'} ${fmt((1 - m.mae / m.naiveMae) * 100, 0)}%</td><td class="num">${fmt(m.alpha * 100, 0)}%</td></tr>`).join('');

  renderHistory(s);
}

// ---------- บันทึกผลพยากรณ์ (เก็บในเบราว์เซอร์) แล้วตรวจกับค่าจริงทีหลัง ----------
const LOG_KEY = 'floodwatch-forecast-log', LOG_H = [6, 12, 24, 48, 72], LOG_DAYS = 21;
const readLog = () => { try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch { return []; } };

function logForecasts() {
  if (D.simulated) return;
  const issued = D.times[now()].getTime();
  const log = readLog().filter(e => e.i > issued - LOG_DAYS * 24 * HOUR);
  const have = new Set(log.map(e => `${e.c}|${e.i}|${e.h}`));
  D.stations.forEach((st, s) => LOG_H.forEach(h => {
    const key = `${st.code}|${issued}|${h}`;
    if (!have.has(key)) log.push({ c: st.code, i: issued, h, v: +fcAt(s, h).value.toFixed(3) });
  }));
  try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch { /* พื้นที่เต็ม: ข้ามไป */ }
}

function renderHistory(s) {
  const box = $('fc-history'), st = D.stations[s];
  if (D.simulated) { box.innerHTML = '<div class="empty">บันทึกผลงานเฉพาะตอนใช้ข้อมูลจริง</div>'; return; }
  const t0 = D.times[0].getTime(), tN = D.times[now()].getTime();
  const at = ms => { const i = Math.round((ms - t0) / HOUR); return i >= 0 && i < D.N ? D.level[D.stations.indexOf(st)][i] : null; };
  const mine = readLog().filter(e => e.c === st.code);
  const done = mine.filter(e => e.i + e.h * HOUR <= tN)
    .map(e => ({ ...e, real: at(e.i + e.h * HOUR), base: at(e.i) }))
    .filter(e => e.real != null && e.base != null);
  if (!done.length) {
    const first = mine.length ? new Date(Math.min(...mine.map(e => e.i))) : new Date();
    box.innerHTML = `<div class="empty">เริ่มบันทึกผลพยากรณ์ตั้งแต่ ${tLabel(first)} น.<br>
      เปิดระบบอีกครั้งหลังจากนี้อย่างน้อย 6 ชั่วโมง ระบบจะนำสิ่งที่ AI ทายไว้มาเทียบกับค่าจริงให้อัตโนมัติ</div>`;
    return;
  }
  const mae = a => a.reduce((x, y) => x + y, 0) / a.length;
  const aiAll = mae(done.map(e => Math.abs(e.v - e.real))), naiveAll = mae(done.map(e => Math.abs(e.base - e.real)));
  const rowsH = LOG_H.map(h => {
    const d = done.filter(e => e.h === h);
    if (!d.length) return '';
    const ai = mae(d.map(e => Math.abs(e.v - e.real))), nv = mae(d.map(e => Math.abs(e.base - e.real)));
    return `<tr><td>${h} ชม.</td><td class="num">${d.length}</td><td class="num">±${fmt(ai * 100, 0)} ซม.</td><td class="num">±${fmt(nv * 100, 0)} ซม.</td>
      <td class="num ${ai <= nv ? '' : 'up-t'}">${ai <= nv ? '✔' : '✖'}</td></tr>`;
  }).join('');
  const recent = done.sort((a, b) => (b.i + b.h * HOUR) - (a.i + a.h * HOUR)).slice(0, 6);
  box.innerHTML = `<div class="hist-sum">
      <div><b>${done.length}</b><span>ครั้งที่ตรวจกับค่าจริงได้แล้ว</span></div>
      <div><b>±${fmt(aiAll * 100, 0)} ซม.</b><span>AI คลาดเคลื่อนเฉลี่ย</span></div>
      <div><b>±${fmt(naiveAll * 100, 0)} ซม.</b><span>ถ้าเดาว่าน้ำเท่าเดิม</span></div>
    </div>
    <div class="grid g-2">
      <div class="tbl"><table class="compact"><tr><th>ล่วงหน้า</th><th class="num">ครั้ง</th><th class="num">AI</th><th class="num">เท่าเดิม</th><th class="num">AI ดีกว่า</th></tr>${rowsH}</table></div>
      <div class="tbl"><table class="compact"><tr><th>เวลาเป้าหมาย</th><th class="num">AI ทาย</th><th class="num">จริง</th><th class="num">ต่าง</th></tr>
        ${recent.map(e => `<tr><td>${tLabel(new Date(e.i + e.h * HOUR))} <span class="code">(${e.h} ชม.)</span></td><td class="num">${fmt(e.v)}</td><td class="num">${fmt(e.real)}</td><td class="num">${signed(e.v - e.real)}</td></tr>`).join('')}
      </table></div>
    </div>`;
}

// =================== 3.5) ความแม่นยำ ===================
const cm = (v, d = 0) => fmt(v * 100, d);
const skill = m => (1 - m.mae / m.naiveMae) * 100;
const skillCell = m => { const k = skill(m); return `<td class="num ${k >= 0 ? '' : 'up-t'}">${k >= 0 ? '✔ +' : '✖ '}${fmt(k, 0)}%</td>`; };

function renderAccuracy() {
  const s = current, st = D.stations[s], fc = FC[s], H = segVal('acc-h'), m = fc.metrics[H];
  $('acc-intro').textContent = `ทดสอบกับข้อมูลช่วง ${tLabel(D.times[m.testFrom])} ถึง ${tLabel(D.times[Math.min(m.testTo, now())])} (${fmt(m.n, 0)} ครั้งที่ทาย ต่อ 1 ช่วงเวลาล่วงหน้า)`
    + ' · ข้อมูลช่วงนี้ AI ไม่เคยเห็นตอนเรียน · เทียบกับวิธีพื้นฐานคือเดาว่า "น้ำจะเท่าเดิม"';

  $('acc-stats').innerHTML = [
    kpi(`คลาดเคลื่อนเฉลี่ย (${H} ชม.)`, `±${cm(m.mae, 1)}<small>ซม.</small>`, `วิธีพื้นฐาน ±${cm(m.naiveMae, 1)} ซม.`),
    kpi('แม่นในระยะ ±10 ซม.', `${fmt(m.within10 * 100, 0)}<small>%</small>`, `วิธีพื้นฐาน ${fmt(m.naiveWithin10 * 100, 0)}%`),
    kpi('ดีกว่าวิธีพื้นฐาน', `${skill(m) >= 0 ? '+' : ''}${fmt(skill(m), 0)}<small>%</small>`, skill(m) >= 0 ? 'AI ลดความคลาดเคลื่อนได้' : 'ช่วงนี้วิธีพื้นฐานแม่นกว่า'),
    kpi('ทายเอียง (Bias)', `${signed(m.bias * 100, 1)}<small>ซม.</small>`, Math.abs(m.bias) < 0.02 ? 'แทบไม่เอียง' : m.bias > 0 ? 'มักทายสูงเกินจริง' : 'มักทายต่ำกว่าจริง'),
  ].join('');

  // กราฟ 1: MAE ตามระยะเวลาล่วงหน้า
  const hs = Object.keys(fc.metrics).map(Number).sort((a, b) => a - b);
  const line = (label, key, color, dash) => ({ label, data: hs.map(h => ({ x: h, y: +(fc.metrics[h][key] * 100).toFixed(1) })),
    borderColor: color, backgroundColor: color, borderWidth: 2, borderDash: dash, pointRadius: hs.map(h => (h === H ? 5 : 0)), pointHoverRadius: 5 });
  draw('acc-horizon', {
    type: 'line',
    data: { datasets: [line('AI', 'mae', css('--series-1')), line('เดาว่าน้ำเท่าเดิม', 'naiveMae', '#8a96a0', [5, 4])] },
    options: baseOptions({
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      plugins: { ...baseOptions().plugins, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { title: i => `ทายล่วงหน้า ${i[0].parsed.x} ชม.`, label: c => ` ${c.dataset.label}: ±${fmt(c.parsed.y, 1)} ซม.` } } },
      scales: {
        x: { type: 'linear', min: 0, max: 72, ticks: { stepSize: 12, callback: v => v + ' ชม.' }, grid: { display: false }, border: { color: css('--grid') } },
        y: { ...baseOptions().scales.y, beginAtZero: true, title: { display: true, text: 'คลาดเคลื่อนเฉลี่ย (ซม.)' } },
      },
    }),
  });

  // กราฟ 2: % ที่แม่นในระยะ ±10 ซม.
  const HB = [1, 6, 12, 24, 48, 72];
  draw('acc-hit', {
    type: 'bar',
    data: {
      labels: HB.map(h => h + ' ชม.'),
      datasets: [
        { label: 'AI', data: HB.map(h => +(fc.metrics[h].within10 * 100).toFixed(0)), backgroundColor: css('--series-1'), borderRadius: 4, barPercentage: 0.8, categoryPercentage: 0.7 },
        { label: 'เดาว่าน้ำเท่าเดิม', data: HB.map(h => +(fc.metrics[h].naiveWithin10 * 100).toFixed(0)), backgroundColor: '#a9b3ba', borderRadius: 4, barPercentage: 0.8, categoryPercentage: 0.7 },
      ],
    },
    options: baseOptions({
      plugins: { ...baseOptions().plugins, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { title: i => `ทายล่วงหน้า ${i[0].label}`, label: c => ` ${c.dataset.label}: ${c.parsed.y}% ของครั้งที่ทาย` } } },
      scales: { ...baseOptions().scales, y: { ...baseOptions().scales.y, min: 0, max: 100, ticks: { callback: v => v + '%' } } },
    }),
  });

  // กราฟ 3: ทาย vs จริง ในช่วงทดสอบ
  const ser = fc.series[H];
  $('acc-series-title').textContent = `ค่าที่ AI ทายไว้ล่วงหน้า ${H} ชม. เทียบกับระดับน้ำจริง · สถานี${stName(st)}`;
  draw('acc-series', {
    type: 'line',
    data: {
      labels: ser.map(p => tLabel(D.times[p.t])),
      datasets: [
        { label: 'ระดับน้ำจริง', data: ser.map(p => +p.real.toFixed(2)), borderColor: css('--series-1'), backgroundColor: css('--series-1'), borderWidth: 2, pointRadius: 0, pointHoverRadius: 4 },
        { label: `AI ทายไว้ ${H} ชม.ก่อน`, data: ser.map(p => +p.ai.toFixed(2)), borderColor: css('--series-2'), backgroundColor: css('--series-2'), borderWidth: 1.8, pointRadius: 0, pointHoverRadius: 4 },
        { label: 'เดาว่าเท่าเดิม', data: ser.map(p => +p.naive.toFixed(2)), borderColor: '#8a96a0', backgroundColor: '#8a96a0', borderWidth: 1.2, borderDash: [4, 4], pointRadius: 0, pointHoverRadius: 4, hidden: false },
      ],
    },
    options: baseOptions({
      plugins: { ...baseOptions().plugins, tooltip: { ...baseOptions().plugins.tooltip, callbacks: {
        label: c => ` ${c.dataset.label}: ${fmt(c.parsed.y)} ม.รทก.`,
        afterBody: it => { const p = ser[it[0].dataIndex]; return `คลาด: AI ${signed((p.ai - p.real) * 100, 0)} ซม. · เท่าเดิม ${signed((p.naive - p.real) * 100, 0)} ซม.`; } } } },
      scales: { ...baseOptions().scales, y: { ...baseOptions().scales.y, title: { display: true, text: 'ม.รทก.' } } },
    }),
  });

  // ตาราง 1: สถานีนี้ ทุกช่วงเวลาล่วงหน้า
  const head = '<tr><th>ทายล่วงหน้า</th><th class="num">MAE</th><th class="num">RMSE</th><th class="num">Bias</th><th class="num">แม่น ±10 ซม.</th><th class="num">MAE เท่าเดิม</th><th class="num">ดีกว่าวิธีพื้นฐาน</th><th class="num">ใช้ AI</th></tr>';
  const row = (label, m, hl) => `<tr${hl ? ' style="font-weight:600"' : ''}><td>${label}</td><td class="num">±${cm(m.mae, 1)} ซม.</td><td class="num">${cm(m.rmse, 1)} ซม.</td>
    <td class="num">${signed(m.bias * 100, 1)} ซม.</td><td class="num">${fmt(m.within10 * 100, 0)}%</td><td class="num">±${cm(m.naiveMae, 1)} ซม.</td>${skillCell(m)}<td class="num">${fmt(m.alpha * 100, 0)}%</td></tr>`;
  $('acc-t1-title').textContent = `สถานี${stName(st)}: ความแม่นยำทุกช่วงเวลาล่วงหน้า`;
  $('acc-table-h').innerHTML = head + [1, 3, 6, 12, 24, 36, 48, 60, 72].map(h => row(h + ' ชม.', fc.metrics[h], h === H)).join('');

  // ตาราง 2: ทุกสถานี ที่ช่วงเวลาที่เลือก
  $('acc-t2-title').textContent = `เทียบทุกสถานี: ทายล่วงหน้า ${H} ชม.`;
  const all = D.stations.map((x, i) => FC[i].metrics[H]);
  const avg = k => all.reduce((a, m) => a + m[k], 0) / all.length;
  const avgM = { mae: avg('mae'), rmse: avg('rmse'), bias: avg('bias'), within10: avg('within10'), naiveMae: avg('naiveMae'), alpha: avg('alpha') };
  $('acc-table-st').innerHTML = head.replace('ทายล่วงหน้า', 'สถานี') + D.stations.map((x, i) => row(esc(stName(x)), all[i], i === s)).join('')
    + row('เฉลี่ยทุกสถานี', avgM, false).replace('<tr>', '<tr style="border-top:2px solid var(--border)">');
}

// =================== 4) แผนที่ ===================
let map, mapLayer;
function renderMap() {
  const h = segVal('map-when');
  if (!map) {
    map = L.map('map', { scrollWheelZoom: true }).setView([14.7, 100.35], 8);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
    mapLayer = L.layerGroup().addTo(map);
  }
  setTimeout(() => {
    map.invalidateSize();
    if (map._fitFor !== D) { map.fitBounds(D.stations.map(st => [st.lat, st.lng]), { padding: [40, 40] }); map._fitFor = D; }
  }, 50);
  mapLayer.clearLayers();
  const RADIUS = { normal: 4000, watch: 9000, warning: 15000, critical: 22000 };
  const rows = D.stations.map((st, s) => {
    const v = h ? fcAt(s, h).value : levelNow(s);
    return { st, s, v, free: st.bank - v, status: M.statusOf(v, st.bank) };
  });
  rows.forEach(r => {
    const c = css('--st-' + r.status.key);
    L.circle([r.st.lat, r.st.lng], { radius: RADIUS[r.status.key], color: c, weight: 1, fillColor: c, fillOpacity: 0.22 }).addTo(mapLayer);
    const m = L.circleMarker([r.st.lat, r.st.lng], { radius: 9, color: '#fff', weight: 2.5, fillColor: c, fillOpacity: 1 }).addTo(mapLayer);
    m.bindTooltip(`${r.status.icon} ${esc(stName(r.st))}`, { permanent: true, direction: 'right', offset: [10, 0], className: 'map-label' });
    m.bindPopup(`<b>สถานี${esc(stName(r.st))}</b>${r.st.place ? `<br>${esc(r.st.place)}` : ''}<br>${h ? `พยากรณ์อีก ${h} ชม.` : 'ตอนนี้'}: <b>${fmt(r.v)}</b> ม.รทก.<br>
      ตลิ่ง ${fmt(r.st.bank)} ม. · ห่างตลิ่ง ${fmt(r.free)} ม.<br>${badge(r.status)}`);
  });
  const txt = { normal: 'ห่างตลิ่ง ≥ 1.5 ม.', watch: '0.75 – 1.5 ม.', warning: '0 – 0.75 ม.', critical: 'สูงกว่าตลิ่ง' };
  $('map-legend').innerHTML = M.STATUS.map(st => `<li>${badge(st)}<span>${txt[st.key]}</span></li>`).join('');
  $('map-list').innerHTML = '<tr><th>สถานี</th><th class="num">ห่างตลิ่ง</th><th>สถานะ</th></tr>' + rows.sort((a, b) => a.free - b.free).map(r =>
    `<tr class="click" data-s="${r.s}"><td>${esc(r.st.name)}</td><td class="num">${fmt(r.free)} ม.</td><td>${badge(r.status)}</td></tr>`).join('');
  $('map-list').querySelectorAll('tr.click').forEach(tr => tr.onclick = () => {
    const st = D.stations[+tr.dataset.s]; map.setView([st.lat, st.lng], 11);
  });
}

// =================== 5) วิเคราะห์ ===================
function renderAnalysis() {
  const s = current, st = D.stations[s], an = AN[s], t = now();
  const contrib = [...an.contrib].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const up = contrib.filter(c => c.value > 0.005), down = contrib.filter(c => c.value < -0.005);
  const ch24 = fcAt(s, 24).value - levelNow(s);

  const li = [];
  li.push(`ใน 7 วันที่ผ่านมา ระดับน้ำสถานี${esc(stName(st))} ${an.change7 >= 0 ? 'เพิ่มขึ้น' : 'ลดลง'} <b>${fmt(Math.abs(an.change7))} ม.</b>
    ฝนสะสม ${fmt(an.rain7, 0)} มม. และเขื่อนเจ้าพระยา${an.rel7 >= 0 ? 'เพิ่ม' : 'ลด'}การปล่อยน้ำ ${fmt(Math.abs(an.rel7), 0)} ลบ.ม./วินาที`);
  li.push(`รวมทุกปัจจัย AI คาดว่าใน 24 ชม. ระดับน้ำจะ${ch24 >= 0 ? 'เพิ่มขึ้น' : 'ลดลง'}ประมาณ <b>${fmt(Math.abs(ch24))} ม.</b> ${badge(statusAt(s, 24))}`);
  if (up.length) li.push(`ปัจจัยหลักที่<b>ดันน้ำขึ้น</b>: ${up.slice(0, 3).map(c => `${c.label} (${signed(c.value)} ม.)`).join(', ')}`);
  if (down.length) li.push(`ปัจจัยที่ทำให้<b>น้ำลด</b>: ${down.slice(0, 2).map(c => `${c.label} (${signed(c.value)} ม.)`).join(', ')}`);
  if (an.rainNext72 != null) li.push(`ฝนพยากรณ์ 72 ชม.ข้างหน้าบริเวณนี้ <b>${fmt(an.rainNext72, 1)} มม.</b> ${an.rainNext72 < 5 ? '(แทบไม่มีฝน)' : an.rainNext72 < 35 ? '(ฝนเล็กน้อยถึงปานกลาง)' : '(ฝนมาก ควรติดตามใกล้ชิด)'}`);
  const amp = [0, 1, 2].map(k => { const seg = Array.from(D.level[s].slice(t - 24 * (k + 1) + 1, t - 24 * k + 1)); return Math.max(...seg) - Math.min(...seg); });
  const ampAvg = amp.reduce((a, b) => a + b, 0) / 3;
  if (ampAvg > 0.25) li.push(`ระดับน้ำขึ้นลงในแต่ละวันเฉลี่ย <b>${fmt(ampAvg)} ม.</b> เพราะได้รับผลจาก<b>น้ำทะเลหนุน</b> ช่วงน้ำขึ้นสูงสุดของวันจึงเสี่ยงที่สุด`);
  li.push(`ฝนในพื้นที่รับน้ำสัมพันธ์กับการเพิ่มขึ้นของระดับน้ำมากที่สุดหลังจากนั้นประมาณ <b>${an.best.lag} ชม.</b> (correlation ${fmt(an.best.r)}${an.best.r < 0.3 ? ' ค่อนข้างต่ำ ช่วงนี้ฝนไม่ใช่ปัจจัยหลัก' : ''})`);
  $('an-insights').innerHTML = li.map(x => `<li>${x}</li>`).join('');

  draw('an-contrib', {
    type: 'bar',
    data: {
      labels: contrib.map(c => c.label),
      datasets: [{ label: 'ผลต่อระดับน้ำ (ม.)', data: contrib.map(c => +c.value.toFixed(3)),
        backgroundColor: contrib.map(c => (c.value >= 0 ? css('--up') : css('--down'))), borderRadius: 4, barPercentage: 0.7 }],
    },
    options: baseOptions({
      indexAxis: 'y',
      interaction: { mode: 'nearest', axis: 'y', intersect: false },
      plugins: { ...baseOptions().plugins, legend: { display: false },
        tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: c => ` ${c.parsed.x >= 0 ? 'ดันน้ำขึ้น' : 'ทำให้น้ำลง'} ${fmt(Math.abs(c.parsed.x))} ม.` } } },
      scales: {
        x: { grid: { color: c => (c.tick.value === 0 ? css('--text-2') : css('--grid')) }, border: { display: false }, title: { display: true, text: '← น้ำลง   |   น้ำขึ้น →' } },
        y: { grid: { display: false }, border: { display: false }, ticks: { color: css('--text') } },
      },
    }),
  });

  draw('an-lag', {
    type: 'line',
    data: {
      labels: an.lags.map(l => l.lag),
      datasets: [{ label: 'ความสัมพันธ์', data: an.lags.map(l => +l.r.toFixed(3)), borderColor: css('--series-1'), backgroundColor: css('--series-1'), borderWidth: 2,
        pointRadius: an.lags.map(l => (l.lag === an.best.lag ? 6 : 0)), pointHoverRadius: 5 }],
    },
    options: baseOptions({
      plugins: { ...baseOptions().plugins, legend: { display: false },
        tooltip: { ...baseOptions().plugins.tooltip, callbacks: { title: i => `น้ำเพิ่มขึ้นใน ${i[0].label} ชม. หลังฝนตก`, label: c => ` correlation ${fmt(c.parsed.y)}${+c.label === an.best.lag ? ' (สูงสุด)' : ''}` } } },
      scales: {
        x: { ...baseOptions().scales.x, title: { display: true, text: 'เวลาหน่วง (ชั่วโมง)' }, ticks: { callback: function (v) { const l = this.getLabelForValue(v); return l % 24 === 0 ? l : ''; }, autoSkip: false, maxRotation: 0 } },
        y: { ...baseOptions().scales.y, title: { display: true, text: 'correlation' } },
      },
    }),
  });
}

// =================== 6) ย้อนเหตุการณ์ ===================
const EV = (window.FLOOD_EVENTS || [])[0] || null;
if (!EV) document.getElementById('nav-replay').hidden = true;
const RPX = {};                       // ข้อมูล + ตัวคำนวณ แยกตามกรณีฝน
const RPSUM = {};                     // ผลสรุปที่คำนวณแล้ว
let rpS = null, rpT = null, rpScn = 'norain', rpTimer = null;

function rpData(scn = rpScn) {
  if (!RPX[scn]) {
    const d = window.FloodData.fromEvent(EV);
    if (scn === 'norain') d.noRainForecast = true;
    RPX[scn] = { d, rp: window.FloodReplay.createReplay(d) };
  }
  return RPX[scn];
}
const evIdx = ymd => Math.round((new Date(ymd + 'T00:00:00+07:00').getTime() - EV.start) / HOUR);
const rpRange = () => [evIdx(EV.replayStart), evIdx(EV.replayEnd)];
const fullDate = d => d.toLocaleString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' น.';

function wireReplay() {
  if (!EV) return;
  const { d } = rpData();
  const [from, to] = rpRange();
  rpS = Math.max(0, d.stations.findIndex(st => st.code === EV.focus));
  const L = d.level[rpS], bank = d.stations[rpS].bank;
  let over = from; while (over < to && L[over] < bank) over++;
  rpT = Math.max(from, over - 72);           // เริ่มที่ 3 วันก่อนน้ำล้นตลิ่ง
  const sl = $('rp-slider');
  sl.min = from; sl.max = to; sl.step = 3; sl.value = rpT;
  sl.oninput = () => { rpT = +sl.value; renderReplay(); };
  $('rp-station').innerHTML = d.stations.map((st, i) => `<option value="${i}">สถานี${esc(stName(st))}</option>`).join('');
  $('rp-station').onchange = () => { rpS = +$('rp-station').value; renderReplay(); };
  $('rp-scn').querySelectorAll('button').forEach(b => b.onclick = () => {
    $('rp-scn').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    rpScn = b.dataset.v; renderReplay();
  });
  $('rp-play').onclick = () => (rpTimer ? stopPlay() : startPlay());
}
function startPlay() {
  const sl = $('rp-slider');
  if (+sl.value >= +sl.max) sl.value = sl.min;
  $('rp-play').innerHTML = '<svg><use href="#i-pause"/></svg>';
  rpTimer = setInterval(() => {
    const v = +sl.value + 6;
    if (v > +sl.max) { stopPlay(); return; }
    sl.value = v; rpT = v; renderReplay(true);
  }, 350);
}
function stopPlay() {
  if (!rpTimer) return;
  clearInterval(rpTimer); rpTimer = null;
  $('rp-play').innerHTML = '<svg><use href="#i-play"/></svg>';
}

function renderReplay(fast = false) {
  if (!EV) return;
  const { d, rp } = rpData();
  const s = rpS, st = d.stations[s], T = rpT, L = d.level[s];
  const [from, to] = rpRange();
  $('rp-title').textContent = EV.title;
  $('page-sub').textContent = 'ข้อมูลจริงย้อนหลัง · ' + EV.source;
  $('rp-station').value = s;
  $('rp-time').textContent = 'เวลาจำลอง: ' + fullDate(d.times[T]);

  // หมุดบนแถบเลื่อน: วันแรก/วันสุดท้าย และเวลาที่น้ำล้นตลิ่งจริง
  const pos = i => ((i - from) / (to - from) * 100).toFixed(2) + '%';
  let over = -1; for (let t = from; t <= to; t++) if (L[t] >= st.bank) { over = t; break; }
  $('rp-marks').innerHTML = `<span style="left:0;transform:none">${d.times[from].toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })}</span>`
    + (over > 0 ? `<span class="ev" style="left:${pos(over)}">▲ น้ำล้นตลิ่งจริง ${d.times[over].toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })}</span>` : '')
    + `<span style="right:0;left:auto;transform:none">${d.times[to].toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })}</span>`;

  const fc = rp.forecastFrom(s, T);
  const f24 = fc.find(f => f.h === 24), peak = fc.reduce((a, b) => (b.value > a.value ? b : a));
  const real24 = L[Math.min(T + 24, d.N - 1)], realMax = Math.max(...Array.from(L.slice(T + 1, Math.min(T + 73, d.N))));
  const aiOver = fc.find(f => f.value >= st.bank);
  $('rp-stats').innerHTML = [
    kpi('ระดับน้ำ ณ เวลานั้น', `${fmt(L[T])}<small>ม.รทก.</small>`, `${badge(M.statusOf(L[T], st.bank))} ห่างตลิ่ง ${fmt(st.bank - L[T])} ม.`),
    kpi('AI ทายอีก 24 ชม.', `${fmt(f24.value)}<small>ม.รทก.</small>`, `จริง ${fmt(real24)} · คลาด ${signed(f24.value - real24)} ม.`),
    kpi('AI ทายสูงสุดใน 3 วัน', `${fmt(peak.value)}<small>ม.รทก.</small>`, `จริงสูงสุด ${fmt(realMax)} ม.รทก.`),
    kpi('AI เตือนน้ำล้นตลิ่งไหม', aiOver ? `เตือน<small>อีก ${aiOver.h} ชม.</small>` : 'ไม่เตือน',
      realMax >= st.bank ? (aiOver ? '✔ ถูก: น้ำล้นจริงใน 3 วัน' : '✖ พลาด: น้ำล้นจริงใน 3 วัน') : (aiOver ? '✖ เตือนผิด: ไม่ล้นใน 3 วัน' : '✔ ถูก: ไม่ล้นใน 3 วัน')),
  ].join('');
  $('rp-note').textContent = rpScn === 'rain' ? 'กรณีนี้ AI ได้ใช้ฝนที่ตกจริงแทนฝนพยากรณ์ (เหมือนพยากรณ์ฝนแม่น 100%)' : 'กรณีนี้ AI รู้เฉพาะฝนที่ตกไปแล้ว ไม่รู้ฝนในอนาคต';

  // กราฟ: แกน x = ชั่วโมงนับจากวันแรกของเหตุการณ์
  const x = i => i - from;
  const step = 3, past = [], future = [];
  for (let i = from; i <= to; i += step) (i <= T ? past : future).push({ x: x(i), y: +L[i].toFixed(2) });
  if (past.length) future.unshift(past.at(-1));
  const fpts = [{ h: 0, value: L[T], lo: L[T], hi: L[T] }, ...fc];
  const trend = [0, 6, 12, 24, 48, 72].map(h => ({ x: x(T + h), y: +rp.trendFrom(s, T, h).toFixed(2) }));
  const allV = Array.from(L.slice(from, to + 1));
  const lo = Math.min(...allV, ...fc.map(f => f.lo)), hi = Math.max(...allV, st.bank, ...fc.map(f => f.hi));
  const pad = (hi - lo) * 0.06;
  const opts = baseOptions({
    interaction: { mode: 'nearest', axis: 'x', intersect: false },
    plugins: {
      ...baseOptions().plugins,
      legend: { ...baseOptions().plugins.legend, labels: { ...baseOptions().plugins.legend.labels, filter: i => !i.text.includes('(บน)') } },
      tooltip: { ...baseOptions().plugins.tooltip, filter: i => i.datasetIndex >= 2,
        callbacks: { title: it => it.length ? tLabel(new Date(EV.start + (from + it[0].parsed.x) * HOUR)) : '',
          label: c => ` ${c.dataset.label}: ${fmt(c.parsed.y)} ม.รทก.` } },
    },
    scales: {
      x: { type: 'linear', min: 0, max: to - from, grid: { color: c => (c.tick.value === x(T) ? css('--text') : 'transparent') },
        afterBuildTicks: ax => { ax.ticks = []; for (let h = 0; h <= to - from; h += 24 * 7) ax.ticks.push({ value: h }); ax.ticks.push({ value: x(T) }); },
        ticks: { maxRotation: 0, autoSkip: false, callback: v => v === x(T) ? '▼ ตอนนี้' : new Date(EV.start + (from + v) * HOUR).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) },
        border: { color: css('--grid') } },
      y: { ...baseOptions().scales.y, min: +(lo - pad).toFixed(2), max: +(hi + pad).toFixed(2) },
    },
  });
  draw('rp-chart', {
    type: 'line',
    data: {
      datasets: [
        { label: '95% (บน)', data: fpts.map(f => ({ x: x(T + f.h), y: f.hi })), borderWidth: 0, pointRadius: 0, fill: false },
        { label: 'ช่วงความเชื่อมั่น 95%', data: fpts.map(f => ({ x: x(T + f.h), y: f.lo })), borderWidth: 0, pointRadius: 0, backgroundColor: css('--band'), fill: '-1', pointStyle: 'rect' },
        { label: 'ระดับน้ำจริง (ที่ AI เห็น)', data: past, borderColor: css('--series-1'), backgroundColor: css('--series-1'), borderWidth: 2, pointRadius: 0 },
        { label: 'สิ่งที่เกิดขึ้นจริงหลังจากนั้น', data: future, borderColor: css('--text-2'), backgroundColor: css('--text-2'), borderWidth: 1.5, borderDash: [2, 3], pointRadius: 0 },
        { label: 'AI พยากรณ์', data: fpts.map(f => ({ x: x(T + f.h), y: +f.value.toFixed(2) })), borderColor: css('--series-2'), backgroundColor: css('--series-2'), borderWidth: 2.5, pointRadius: 0 },
        { label: 'ลากเส้นแนวโน้ม', data: trend, borderColor: '#8a96a0', backgroundColor: '#8a96a0', borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0 },
        { label: 'ระดับตลิ่ง', data: [{ x: 0, y: st.bank }, { x: to - from, y: st.bank }], borderColor: css('--st-critical'), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointStyle: 'line' },
      ],
    },
    options: opts,
  });
  if (!fast) renderReplaySummary();
}

// สรุปทั้งเหตุการณ์: ต้องเทรนโมเดลทุกวัน จึงค่อย ๆ ทำทีละวันเพื่อไม่ให้หน้าเว็บค้าง
function renderReplaySummary() {
  const key = rpScn + '|' + rpS, box = $('rp-summary');
  if (RPSUM[key]) { box.innerHTML = RPSUM[key]; return; }
  const { d, rp } = rpData(), s = rpS, st = d.stations[s];
  const [from, to] = rpRange();
  const days = [];
  for (let t = Math.max(72, from - 120); t <= to; t += 24) days.push(t);
  let k = 0;
  const tick = () => {
    if ($('rp-summary') !== box || key !== rpScn + '|' + rpS) return; // ผู้ใช้เปลี่ยนสถานี/กรณีระหว่างคำนวณ
    const end = Math.min(days.length, k + 2);
    for (; k < end; k++) rp.modelFor(s, days[k]);
    box.innerHTML = `<div class="empty">กำลังย้อนทดสอบ: AI เรียนรู้ใหม่ทีละวัน ${k}/${days.length} วัน...</div>`;
    if (k < days.length) { setTimeout(tick, 0); return; }
    RPSUM[key] = summaryHTML(d, rp, s, st, from, to);
    if (key === rpScn + '|' + rpS) box.innerHTML = RPSUM[key];
  };
  setTimeout(tick, 0);
}

function summaryHTML(d, rp, s, st, from, to) {
  const block = (name, thr) => {
    const lt = rp.leadTime(s, thr, from, to);
    if (!lt) return `<div><h4>${name}</h4><p class="hint">ไม่เกิดขึ้นที่สถานีนี้ในช่วงเหตุการณ์</p></div>`;
    const fa = rp.falseAlarms(s, thr, from, to);
    const startEdge = lt.Te - from < 24;
    const mx = Math.max(lt.ai, lt.trend, 1);
    const row = (label, v, cls, f) => `<span>${label}</span><div class="bar ${cls}" style="width:${(v / mx * 100).toFixed(0)}%"></div><b>${v} ชม.</b>
      <span></span><span class="hint">เตือน ${f.alarms} ครั้ง · ผิด ${f.wrong} ครั้ง</span><span></span>`;
    return `<div><h4>${name}: เกิดจริง ${tLabel(d.times[lt.Te])} น.</h4>
      ${startEdge ? '<p class="hint">เกิดตั้งแต่ต้นช่วงข้อมูล จึงวัดเวลาเตือนล่วงหน้าไม่ได้</p>' : ''}
      <div class="hint" style="margin-bottom:6px">เตือนล่วงหน้าได้ (ต่อเนื่องจนถึงเวลาเกิดจริง)</div>
      <div class="vs">${row('AI', lt.ai, '', fa.ai)}${row('เส้นแนวโน้ม', lt.trend, 'tr', fa.trend)}</div></div>`;
  };
  return `<div class="verdict">${block('น้ำล้นตลิ่ง', st.bank)}${block('ถึงระดับเตือนภัย (ห่างตลิ่ง 75 ซม.)', st.bank - 0.75)}</div>
    <p class="caveat">"เตือน" = ทายว่าจะถึงระดับนั้นภายใน 72 ชม. (ตรวจทุก 6 ชม.) · "ผิด" = ทายว่าถึงแต่จริง ๆ ไม่ถึงภายใน 84 ชม.
    · ข้อมูล มิ.ย.–ส.ค. ขาดช่วงกลางคืน AI จึงเรียนเฉพาะชั่วโมงที่มีค่าวัดจริง
    · ${rpScn === 'rain' ? 'กรณีนี้ใช้ฝนที่ตกจริงแทนฝนพยากรณ์ ผลจึงเป็นกรณีดีที่สุด' : 'กรณีนี้ AI ไม่รู้ฝนในอนาคต ผลจึงเป็นกรณีที่ยากที่สุด'}
    ระบบที่ใช้ฝนพยากรณ์จริงจะได้ผลอยู่ระหว่าง 2 กรณีนี้</p>`;
}

// =================== แจ้งเตือน ===================
const NOTIFY_KEY = 'floodwatch-notify';
function toast(title, body, statusKey) {
  const el = document.createElement('div');
  el.className = 'toast';
  if (statusKey) el.style.setProperty('--c', css('--st-' + statusKey));
  el.innerHTML = `<b>${esc(title)}</b>${esc(body)}<button aria-label="ปิด"><svg><use href="#i-close"/></svg></button>`;
  el.querySelector('button').onclick = () => el.remove();
  $('toasts').append(el);
  setTimeout(() => el.remove(), 15000);
}

// แจ้งเมื่อสถานีใดมีความเสี่ยง (ตอนนี้หรือใน 24 ชม.) สูงขึ้นกว่าครั้งก่อนที่เคยแจ้ง
function checkAlerts() {
  const key = 'floodwatch-alert-' + (D.simulated ? 'sim' : 'real');
  let prev = {};
  try { prev = JSON.parse(localStorage.getItem(key)) || {}; } catch { /* ไม่มีค่าเดิม */ }
  const next = {};
  D.stations.forEach((st, s) => {
    const sNow = statusAt(s, 0), s24 = statusAt(s, 24);
    const lvl = Math.max(rank(sNow), rank(s24)), id = st.code || st.name;
    next[id] = lvl;
    if (lvl >= 1 && lvl > (prev[id] ?? 0)) {
      const worst = rank(sNow) >= rank(s24) ? sNow : s24;
      const title = `สถานี${stName(st)}: ${worst.label}`;
      const body = `ตอนนี้ ${sNow.label} (ห่างตลิ่ง ${fmt(st.bank - levelNow(s))} ม.) · AI คาด 24 ชม.: ${s24.label}`;
      toast(title, body, worst.key);
      if (notifyOn()) { try { new Notification('FloodWatch AI — ' + title, { body }); } catch { /* บางเบราว์เซอร์ไม่อนุญาต */ } }
    }
  });
  localStorage.setItem(key, JSON.stringify(next));
}

const notifyOn = () => 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem(NOTIFY_KEY) !== 'off';
// เมนูแฮมเบอร์เกอร์บนมือถือ: กดเปิด/ปิด, เลือกหน้าแล้วปิดเอง, แตะนอกเมนูหรือกด Esc ก็ปิด
function setupMenu() {
  const side = document.querySelector('.side'), btn = $('menu-btn');
  const set = open => {
    side.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', open);
    btn.setAttribute('aria-label', open ? 'ปิดเมนู' : 'เปิดเมนู');
    btn.querySelector('use').setAttribute('href', open ? '#i-close' : '#i-menu');
  };
  btn.onclick = () => set(!side.classList.contains('open'));
  document.querySelectorAll('nav a').forEach(a => a.addEventListener('click', () => set(false)));
  document.addEventListener('click', e => { if (!side.contains(e.target)) set(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
}

function setupNotify() {
  const btn = $('notify-btn');
  if (!('Notification' in window)) { btn.hidden = true; return; }
  const paint = () => {
    const denied = Notification.permission === 'denied';
    btn.classList.toggle('on', notifyOn());
    $('notify-label').textContent = denied ? 'แจ้งเตือนถูกบล็อก' : notifyOn() ? 'แจ้งเตือนเปิดอยู่' : 'เปิดแจ้งเตือน';
    btn.title = denied ? 'เบราว์เซอร์บล็อกการแจ้งเตือนไว้ เปิดได้ที่ไอคอนแม่กุญแจข้างช่อง URL' : 'แจ้งเตือนบนเครื่องเมื่อสถานีเข้าเกณฑ์เสี่ยง (ต้องเปิดหน้านี้ค้างไว้)';
  };
  btn.onclick = async () => {
    if (notifyOn()) { localStorage.setItem(NOTIFY_KEY, 'off'); paint(); return; }
    localStorage.setItem(NOTIFY_KEY, 'on');
    if (Notification.permission === 'default') await Notification.requestPermission();
    paint();
    if (notifyOn()) new Notification('FloodWatch AI', { body: `เปิดการแจ้งเตือนแล้ว ระบบจะตรวจข้อมูลใหม่ทุก ${AUTO_REFRESH_MIN} นาทีขณะเปิดหน้านี้` });
  };
  paint();
}

boot();
