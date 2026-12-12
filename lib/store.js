'use strict';
// Tiny durable store: whole DB lives in memory, every mutation is flushed with an atomic write (tmp file + rename).
// Photos are kept as separate files so the JSON stays small. On Render's free plan the disk is ephemeral;
// attach a Render Disk (set DATA_DIR) or swap this module for Postgres to survive redeploys.
const fs = require('fs'), path = require('path');
const DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'db.json');
const PHOTOS = path.join(DIR, 'photos');
let db = null;

function init(seedFn) {
  fs.mkdirSync(PHOTOS, { recursive: true });
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { db = null; }
  if (!db) { db = seedFn(); save(); }
  return db;
}
function save() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, FILE);
}
function savePhoto(id, dataUrl) {
  const b64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  fs.writeFileSync(path.join(PHOTOS, id + '.jpg'), Buffer.from(b64, 'base64'));
}
function photoPath(id) { return path.join(PHOTOS, id + '.jpg'); }
function clearPhotos() { for (const f of fs.readdirSync(PHOTOS)) fs.unlinkSync(path.join(PHOTOS, f)); }
module.exports = { init, save, savePhoto, photoPath, clearPhotos, get db() { return db; } };
