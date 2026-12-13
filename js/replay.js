/* =========================================================
   FloodWatch AI — ย้อนดูเหตุการณ์ในอดีต (Backtest)
   หลักการ: ณ เวลา T ใด ๆ AI เห็นข้อมูลถึงเวลา T เท่านั้น
   โมเดลเทรนใหม่วันละครั้ง (ตอนเที่ยงคืน) ด้วยข้อมูลก่อนหน้านั้น เหมือนระบบที่ใช้งานจริง
   ========================================================= */
(function (root) {
  'use strict';
  const M = root.FloodModel || (typeof require !== 'undefined' ? require('./model.js') : null);
  const HOUR = 3600e3;

  function createReplay(d) {
    const cache = new Map();
    d._rows = d._rows || {};   // ให้ทุกมุมมองย้อนเวลาใช้ตารางตัวแปรชุดเดียวกัน
    // ชั่วโมงเที่ยงคืน (เวลาไทย) ล่าสุดที่ไม่เกิน T
    const dayStart = T => T - ((d.times[T].getUTCHours() + 7) % 24);

    function modelFor(s, T) {
      const c = dayStart(T), key = s + '|' + c;
      if (!cache.has(key)) cache.set(key, M.trainForecast(M.viewUntil(d, c), s, 72, { light: true }));
      return cache.get(key);
    }
    const forecastFrom = (s, T) => M.forecastAt(d, s, modelFor(s, T), T);
    const isTrained = (s, T) => cache.has(s + '|' + dayStart(T));

    // วิธีเปรียบเทียบแบบง่าย: ลากเส้นแนวโน้ม 24 ชม.ล่าสุดต่อไปข้างหน้า
    const trendFrom = (s, T, h) => d.level[s][T] + (d.level[s][T] - d.level[s][T - 24]) * h / 24;

    // AI เตือนล่วงหน้าได้กี่ชั่วโมง ก่อนน้ำถึงระดับ thr (เช่น ตลิ่ง)
    function leadTime(s, thr, from, to, step = 3) {
      const L = d.level[s];
      let Te = -1;
      for (let t = from; t <= to; t++) if (L[t] >= thr) { Te = t; break; }
      if (Te < 0) return null;
      const scan = (predicts) => {
        // ไล่ย้อนจาก Te: ช่วงต่อเนื่องที่ "ทายว่าจะถึง" ยาวแค่ไหน
        let first = null;
        for (let t = Te - step; t >= Math.max(72, Te - 120); t -= step) {
          if (predicts(t)) first = t; else break;
        }
        return first == null ? 0 : Te - first;
      };
      const ai = scan(t => forecastFrom(s, t).some(f => f.value >= thr && t + f.h <= Te + 24));
      const trend = scan(t => [6, 12, 24, 48, 72].some(h => trendFrom(s, t, h) >= thr && t + h <= Te + 24));
      return { Te, ai, trend };
    }

    // นับการเตือน: ทายว่าจะถึงระดับ thr ภายใน 72 ชม. / เตือนผิด = จริง ๆ ไม่ถึงภายใน 84 ชม.
    function falseAlarms(s, thr, from, to, step = 6) {
      const L = d.level[s];
      const res = { ai: { alarms: 0, wrong: 0 }, trend: { alarms: 0, wrong: 0 } };
      for (let t = from; t <= to; t += step) {
        if (L[t] >= thr) continue; // ถึงแล้ว ไม่นับ
        let hit = false;
        for (let k = t + 1; k <= Math.min(t + 84, d.N - 1); k++) if (L[k] >= thr) { hit = true; break; }
        const said = {
          ai: forecastFrom(s, t).some(f => f.value >= thr),
          trend: [6, 12, 24, 48, 72].some(h => trendFrom(s, t, h) >= thr),
        };
        for (const k of ['ai', 'trend']) if (said[k]) { res[k].alarms++; if (!hit) res[k].wrong++; }
      }
      return res;
    }

    return { modelFor, forecastFrom, isTrained, trendFrom, leadTime, falseAlarms, dayStart };
  }

  const api = { createReplay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FloodReplay = api;
})(this);
