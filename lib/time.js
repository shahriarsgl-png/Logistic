'use strict';
const TZ = process.env.TZ_NAME || 'Asia/Seoul';
const dateStr = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });
const hm = (ms = Date.now()) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const nowMin = () => { const [h, m] = hm().split(':').map(Number); return h * 60 + m; };
module.exports = { TZ, dateStr, hm, nowMin };
