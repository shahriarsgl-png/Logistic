// Generates public/sample/manifest.csv, manifest-with-errors.csv and manifest.xlsx  (npm run samples)
const fs = require('fs'), path = require('path'), ExcelJS = require('exceljs');
const dir = path.join(__dirname, '..', 'public', 'sample'); fs.mkdirSync(dir, { recursive: true });
const head = ['tracking_number', 'shop', 'order_ref', 'recipient', 'phone', 'email', 'address', 'description', 'weight', 'driver', 'due'];
const good = [
  ['PS-48101', 'Han River Books', 'HR-9001', 'Dong Hyun Oh', '010-7000-1101', 'donghyun@example.com', '5 Pine St, Zone A', 'Books (3)', '2.4', '', '14:00'],
  ['PS-48102', 'Han River Books', 'HR-9002', 'Eun Bi Seo', '010-7000-1102', 'eunbi@example.com', '8 Pine St, Zone A', 'Notebook set', '0.8', 'Minjun Kim', '12:00-15:00'],
  ['PS-48103', 'Han River Books', 'HR-9003', 'Jun Seo Baek', '010-7000-1103', '', '21 Lake Ave, Zone B', 'Atlas', '1.9', 'Seoyeon Park', '16:00'],
  ['PS-48104', 'Han River Books', 'HR-9004', 'Ka Yeon Moon', '', 'kayeon@example.com', '34 Lake Ave, Zone B', 'Stationery box', '1.1', '', '17:30'],
  ['PS-48105', 'Han River Books', 'HR-9005', 'Soo Ah Lee', '010-7000-1105', 'sooah@example.com', '2 Hill Rd, Zone C', 'Comics (6)', '2.0', '', '15:00']];
const bad = [
  ['PS-49101', 'Han River Books', 'HR-9101', 'Tae Min Ko', '010-7100-2201', 'taemin@example.com', '9 Oak St, Zone A', 'Board game', '1.5', '', '14:00'],
  ['PS-49102', 'Han River Books', 'HR-9102', '', '010-7100-2202', '', '11 Oak St, Zone A', 'Puzzle', '0.9', '', ''],
  ['PS-49101', 'Han River Books', 'HR-9103', 'Duplicate Row', '010-7100-2203', '', '13 Oak St, Zone A', 'Cards', '0.2', '', ''],
  ['PS-49104', 'Han River Books', 'HR-9104', 'Min Jae Yu', '010-7100-2204', 'not-an-email', '15 Oak St, Zone A', 'Poster tube', '0.7', '', ''],
  ['PS-49105', 'Han River Books', 'HR-9105', 'Rae Won Jo', '010-7100-2205', '', '17 Oak St, Zone A', 'Mug', '0.6', 'Nobody Here', '']];
const csv = rows => [head, ...rows].map(r => r.map(v => (/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v)).join(',')).join('\n') + '\n';
fs.writeFileSync(path.join(dir, 'manifest.csv'), csv(good)); fs.writeFileSync(path.join(dir, 'manifest-with-errors.csv'), csv(bad));
(async () => {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Manifest'); ws.addRow(head); good.forEach(r => ws.addRow(r)); ws.getRow(1).font = { bold: true }; ws.columns.forEach(c => { c.width = 20; });
  await wb.xlsx.writeFile(path.join(dir, 'manifest.xlsx')); console.log('Samples written to', dir);
})();
