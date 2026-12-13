/* =========================================================
   FloodWatch AI — ดึงข้อมูลจริง
   • ระดับน้ำ + น้ำไหลผ่าน : ThaiWater (สสน.) api-v3.thaiwater.net  (รายชั่วโมง ย้อนหลัง 92 วัน)
   • ฝน                    : Open-Meteo (ฝนย้อนหลัง 92 วัน + ฝนพยากรณ์ 3 วัน) — เป็นค่าจากแบบจำลอง
                              สภาพอากาศ ไม่ใช่เครื่องวัดฝน เพราะ ThaiWater ให้ฝนย้อนหลังแค่ ~38 ชม.
   คืนค่าโครงสร้างเดียวกับ FloodModel.simulate() เพื่อให้หน้าจอและ AI ใช้ได้เหมือนเดิม
   ========================================================= */
(function (root) {
  'use strict';

  // สถานีของกรมชลประทานบนแม่น้ำเจ้าพระยา เรียงจากต้นน้ำ → ปลายน้ำ (ลำดับสำคัญ: AI ใช้สถานีก่อนหน้าเป็น "ต้นน้ำ")
  // id = รหัสสถานีใน ThaiWater; ตลิ่ง (bank) ดึงจาก API ทุกครั้ง
  const REAL_STATIONS = [
    { id: 2795, code: 'C.2',  name: 'นครสวรรค์', place: 'ค่ายจิรประวัติ',      lat: 15.67059, lng: 100.10936, tide: 0 },
    { id: 2744, code: 'C.13', name: 'ชัยนาท',    place: 'ท้ายเขื่อนเจ้าพระยา', lat: 15.16384, lng: 100.18792, tide: 0 },
    { id: 2626, code: 'C.7A', name: 'อ่างทอง',   place: 'บ้านบางแก้ว',         lat: 14.59044, lng: 100.45329, tide: 0 },
    { id: 2609, code: 'C.35', name: 'อยุธยา',    place: 'บ้านป้อม',            lat: 14.36910, lng: 100.52873, tide: 0 },
    { id: 2599, code: 'C.12', name: 'กรุงเทพฯ',  place: 'กรมชลประทานสามเสน',   lat: 13.78815, lng: 100.50915, tide: 1 },
  ];
  const RELEASE_STATION = 2744; // น้ำไหลผ่าน C.13 = น้ำที่ปล่อยจากเขื่อนเจ้าพระยา
  const DAYS = 92;
  const TW = 'https://api-v3.thaiwater.net/api/v1/thaiwater30/public';
  const HOUR = 3600e3;

  // เวลาไทย (UTC+7) → Date
  const parseTH = s => new Date(s.replace(' ', 'T').slice(0, 16) + ':00+07:00');
  const ymdTH = date => new Date(date.getTime() + 7 * HOUR).toISOString().slice(0, 10);

  async function getJSON(url, timeoutMs) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs || 45000);
    try {
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  // เติมช่องว่าง: ลากเส้นตรงระหว่างค่าที่มี, หัว/ท้ายใช้ค่าที่ใกล้ที่สุด
  function fillGaps(arr) {
    const out = Float64Array.from(arr, v => (v == null || isNaN(v) ? NaN : v));
    const idx = []; out.forEach((v, i) => { if (!isNaN(v)) idx.push(i); });
    if (!idx.length) return null;
    for (let i = 0; i < idx[0]; i++) out[i] = out[idx[0]];
    for (let i = idx.at(-1) + 1; i < out.length; i++) out[i] = out[idx.at(-1)];
    for (let k = 0; k + 1 < idx.length; k++) {
      const a = idx[k], b = idx[k + 1];
      for (let i = a + 1; i < b; i++) out[i] = out[a] + (out[b] - out[a]) * (i - a) / (b - a);
    }
    return out;
  }

  async function loadReal(onProgress) {
    const say = onProgress || (() => {});
    const end = new Date();
    const start = new Date(end.getTime() - DAYS * 24 * HOUR);

    // 1) ระดับน้ำย้อนหลังของทุกสถานี (ดึงพร้อมกัน)
    say('กำลังดึงระดับน้ำจริงจาก ThaiWater (สสน.)...');
    const graphs = await Promise.all(REAL_STATIONS.map(st =>
      getJSON(`${TW}/waterlevel_graph?station_type=tele_waterlevel&station_id=${st.id}&start_date=${ymdTH(start)}&end_date=${ymdTH(end)}`)
        .then(j => { if (j.result !== 'OK') throw new Error('ThaiWater ตอบกลับไม่สำเร็จ'); return j.data; })));

    // 2) ฝนย้อนหลัง + ฝนพยากรณ์ จาก Open-Meteo (ทุกสถานีในคำขอเดียว)
    say('กำลังดึงข้อมูลฝนจาก Open-Meteo...');
    const om = await getJSON('https://api.open-meteo.com/v1/forecast?hourly=precipitation&timezone=Asia%2FBangkok'
      + `&past_days=${DAYS}&forecast_days=4`
      + '&latitude=' + REAL_STATIONS.map(s => s.lat).join(',')
      + '&longitude=' + REAL_STATIONS.map(s => s.lng).join(','));
    const omList = Array.isArray(om) ? om : [om];

    // 3) สร้างแกนเวลารายชั่วโมง: ใช้ชั่วโมงล่าสุดที่ "ทุกสถานี" มีข้อมูลแล้ว
    const lastValid = graphs.map(g => {
      const v = g.graph_data.filter(x => x.value != null);
      return v.length ? parseTH(v.at(-1).datetime).getTime() : 0;
    });
    const tEnd = Math.min(...lastValid);
    if (!tEnd) throw new Error('บางสถานีไม่มีข้อมูล');
    const tStart = Math.ceil(start.getTime() / HOUR) * HOUR;
    const N = Math.floor((tEnd - tStart) / HOUR) + 1;
    const times = Array.from({ length: N }, (_, t) => new Date(tStart + t * HOUR));
    const slot = ms => Math.round((ms - tStart) / HOUR);

    const level = [], stations = [], valid = [];
    let release = null;
    graphs.forEach((g, s) => {
      const raw = new Array(N).fill(null), dis = new Array(N).fill(null);
      for (const x of g.graph_data) {
        const i = slot(parseTH(x.datetime).getTime());
        if (i >= 0 && i < N) { raw[i] = x.value; dis[i] = x.discharge; }
      }
      const filled = fillGaps(raw);
      valid.push(raw.map(v => v != null));
      if (!filled) throw new Error(`สถานี ${REAL_STATIONS[s].code} ไม่มีข้อมูล`);
      level.push(filled);
      if (REAL_STATIONS[s].id === RELEASE_STATION) release = fillGaps(dis);
      const missing = raw.filter(v => v == null).length;
      stations.push({ ...REAL_STATIONS[s], bank: +g.min_bank, ground: g.ground_level != null ? +g.ground_level : Math.min(...filled) - 1, missingPct: missing / N * 100 });
    });
    if (!release) release = new Float64Array(N);

    // ฝน: ยาว N + 72 ชม. (ส่วนเกิน N คือฝนพยากรณ์)
    const rain = omList.map(o => {
      const r = new Float64Array(N + 72);
      o.hourly.time.forEach((ts, k) => {
        const i = slot(new Date(ts + ':00+07:00').getTime());
        if (i >= 0 && i < N + 72) r[i] = o.hourly.precipitation[k] || 0;
      });
      return r;
    });

    return {
      stations, times, rain, release, level, valid, N,
      tide: new Float64Array(N + 96), hasTide: false, simulated: false,
      source: {
        name: 'ข้อมูลจริง',
        note: 'ระดับน้ำ: ThaiWater (สสน.) / กรมชลประทาน · ฝน: Open-Meteo (ค่าจากแบบจำลองสภาพอากาศ)',
        fetchedAt: new Date(),
      },
    };
  }

  // แปลงไฟล์เหตุการณ์ในอดีต (data/event-*.js) เป็นโครงสร้างเดียวกับข้อมูลสด
  function fromEvent(ev) {
    const times = Array.from({ length: ev.N }, (_, t) => new Date(ev.start + t * HOUR));
    const stations = ev.stations.map((e, s) => {
      const meta = REAL_STATIONS.find(x => x.code === e.code) || REAL_STATIONS[s];
      const filled = fillGaps(e.level);
      return { ...meta, bank: e.bank, ground: e.ground != null ? e.ground : Math.min(...filled) - 1 };
    });
    const level = ev.stations.map(e => fillGaps(e.level));
    const valid = ev.stations.map(e => e.level.map(v => v != null));
    const relSt = ev.stations.find(e => e.code === 'C.13');
    const release = (relSt && fillGaps(relSt.discharge)) || new Float64Array(ev.N);
    const rain = ev.stations.map(e => Float64Array.from(e.rain));
    return { stations, times, rain, release, level, valid, N: ev.N, tide: new Float64Array(ev.N + 96), hasTide: false,
      simulated: false, replay: true, source: { name: 'ข้อมูลย้อนหลัง', note: ev.source, fetchedAt: new Date(ev.builtAt) } };
  }

  const api = { loadReal, fromEvent, REAL_STATIONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FloodData = api;
})(this);
