/* =========================================================
   สร้างไฟล์ข้อมูลเหตุการณ์น้ำท่วมในอดีต สำหรับหน้า "ย้อนเหตุการณ์"
   วิธีใช้ (ต้องมี Node.js 18 ขึ้นไป):  node tools/build-event.js
   ผลลัพธ์: data/event-2569.js  (ข้อมูลจริง ไม่ได้แก้ไขค่าใด ๆ)
   ========================================================= */
const fs = require('fs');
const path = require('path');
const { REAL_STATIONS } = require('../js/data-real.js');

const EVENT = {
  id: 'flood-2569',
  title: 'น้ำล้นตลิ่งอยุธยา ก.ย.–ต.ค. 2569',
  dataStart: '2026-06-01',     // เริ่มเก็บข้อมูล (ให้ AI มีประวัติไว้เรียน)
  dataEnd: '2026-11-15',
  replayStart: '2026-09-12',   // ช่วงที่เลื่อนดูได้
  replayEnd: '2026-10-28',
  focus: 'C.35',
};

const TW = 'https://api-v3.thaiwater.net/api/v1/thaiwater30/public';
const getJSON = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`); return r.json(); };

(async () => {
  console.log('ดึงระดับน้ำจาก ThaiWater...');
  const graphs = await Promise.all(REAL_STATIONS.map(st =>
    getJSON(`${TW}/waterlevel_graph?station_type=tele_waterlevel&station_id=${st.id}&start_date=${EVENT.dataStart}&end_date=${EVENT.dataEnd}`)
      .then(j => j.data)));

  console.log('ดึงฝนย้อนหลังจาก Open-Meteo Archive...');
  const om = await getJSON('https://archive-api.open-meteo.com/v1/archive?hourly=precipitation&timezone=Asia%2FBangkok'
    + `&start_date=${EVENT.dataStart}&end_date=${EVENT.dataEnd}`
    + '&latitude=' + REAL_STATIONS.map(s => s.lat).join(',') + '&longitude=' + REAL_STATIONS.map(s => s.lng).join(','));
  const omList = Array.isArray(om) ? om : [om];

  // แกนเวลารายชั่วโมง (เวลาไทย)
  const t0 = new Date(EVENT.dataStart + 'T00:00:00+07:00').getTime();
  const t1 = new Date(EVENT.dataEnd + 'T23:00:00+07:00').getTime();
  const N = (t1 - t0) / 3600e3 + 1;
  const slot = s => Math.round((new Date(s.replace(' ', 'T').slice(0, 16) + ':00+07:00').getTime() - t0) / 3600e3);

  const stations = REAL_STATIONS.map((st, s) => {
    const g = graphs[s], level = new Array(N).fill(null), discharge = new Array(N).fill(null);
    for (const x of g.graph_data) {
      const i = slot(x.datetime);
      if (i >= 0 && i < N) { level[i] = x.value == null ? null : +(+x.value).toFixed(3); discharge[i] = x.discharge == null ? null : +x.discharge; }
    }
    const rain = new Array(N).fill(0);
    omList[s].hourly.time.forEach((ts, k) => { const i = slot(ts); if (i >= 0 && i < N) rain[i] = +(omList[s].hourly.precipitation[k] || 0).toFixed(2); });
    const missing = level.filter(v => v == null).length;
    console.log(`  ${st.code} ${st.name}: ${N - missing}/${N} ชม. มีข้อมูล, ตลิ่ง ${g.min_bank}`);
    return { code: st.code, bank: +g.min_bank, ground: g.ground_level != null ? +g.ground_level : null, level, discharge, rain };
  });

  const out = { ...EVENT, start: t0, N, builtAt: new Date().toISOString(),
    source: 'ระดับน้ำ: ThaiWater (สสน.) / กรมชลประทาน · ฝน: Open-Meteo Historical Weather (ERA5)', stations };
  const file = path.join(__dirname, '..', 'data', 'event-2569.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '/* สร้างโดย tools/build-event.js — ข้อมูลจริง ห้ามแก้ด้วยมือ */\nwindow.FLOOD_EVENTS = (window.FLOOD_EVENTS || []).concat(' + JSON.stringify(out) + ');\n');
  console.log('บันทึกแล้ว:', file, (fs.statSync(file).size / 1024).toFixed(0) + ' KB');
})().catch(e => { console.error('ผิดพลาด:', e.message); process.exit(1); });
