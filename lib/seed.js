'use strict';
const crypto = require('crypto');
const token = () => crypto.randomBytes(8).toString('base64url');

const DRIVERS = [
  { id: 'D1', name: 'Minjun Kim', pin: '1111' },
  { id: 'D2', name: 'Seoyeon Park', pin: '2222' },
  { id: 'D3', name: 'Jiho Lee', pin: '3333' },
  { id: 'D4', name: 'Hana Choi', pin: '4444' }
];
const SHOPS = ['Mugunghwa Mart', 'Seoul Sneakers', 'BlueFern Books', 'Gadget Hub'];
const NAMES = ['Ara Han', 'Beom Seok', 'Chae Won', 'Dae Ho', 'Eun Ji', 'Gyu Min', 'Ha Eun', 'In Su', 'Ji Woo', 'Kang Min', 'Lia Yoon', 'Min Seo',
  'Nari Jung', 'Ok Ju', 'Pil Sung', 'Rae Bin', 'Sun Hee', 'Tae Yang', 'Uri Cho', 'Yu Na', 'Won Jae', 'Yeon Woo', 'Zin Ho', 'Bora Kang'];
const PARCELS = ['Shoes (1 box)', 'Books (2)', 'Phone case', 'Kitchen set', 'Jacket', 'Headphones', 'Skincare bundle', 'Backpack'];
const OFFSETS = [-40, 10, 40, 80, 120, 170]; // minutes from "now": the first batch is already late, the rest are still ahead
const hmOf = m => { m = Math.max(15, Math.min(1439, m)); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

function addDemoDay(db, date, nowMin = 600) {
  const base = Math.floor(nowMin / 15) * 15;
  NAMES.forEach((n, i) => {
    const first = n.split(' ')[0].toLowerCase();
    db.stops.push({
      id: 'S' + (++db.seq), date, shop: SHOPS[i % 4], orderRef: 'ORD-' + (1001 + i), customer: n,
      phone: '010-5555-' + String(1000 + i * 7), email: first + i + '@example.com',
      address: (10 + i * 3) + ' Harbor Rd, Zone ' + 'ABCD'[i % 4], parcel: PARCELS[i % PARCELS.length],
      driverId: DRIVERS[i % 4].id, driverIds: [DRIVERS[i % 4].id], due: hmOf(base + OFFSETS[Math.floor(i / 4)]),
      token: token(), status: 'pending', statusAt: 0, history: []
    });
  });
}
function build(date, nowMin) {
  const db = { lastSeen: {}, seq: 0, drivers: DRIVERS, stops: [], events: {}, notifs: [], notifKeys: {}, sessions: {}, counters: {} };
  addDemoDay(db, date, nowMin); return db;
}
module.exports = { build, addDemoDay, DRIVERS };
