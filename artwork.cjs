const fs = require('node:fs');
const path = require('node:path');
const { imageSize } = require('image-size');

const maxImage = 8 * 1024 * 1024;
const maxJson = 64 * 1024;
const types = { png: 'png', jpg: 'jpeg', webp: 'webp' };
const slots = { coverImage: 'launcher-icon', heroImage: 'launcher-hero' };

function metadata(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error('Invalid metadata');
  const page = {};
  for (const key of ['title','genre','heroSubtitle','seasonLabel','promoBadge','overview','executable']) {
    if (typeof obj[key] === 'string' && obj[key].trim()) page[key] = obj[key].trim();
  }
  if (Array.isArray(obj.achievements)) {
    page.achievements = obj.achievements.filter(a => typeof a?.title === 'string' && a.title.trim())
      .map(a => ({title:a.title, desc:typeof a.desc === 'string' ? a.desc : '', unlocked:a.unlocked === true}));
  }
  return page;
}

function validateImage(bytes, file) {
  const ext = path.extname(file).slice(1);
  const {type, width, height} = imageSize(bytes);
  if (!types[ext] || type !== ext || !(width > 0 && height > 0) || Math.max(width,height) > 4096) {
    throw Error('Invalid image dimensions or type');
  }
  // Chromium handles WebP in the renderer. NativeImage supports PNG and JPEG buffers.
  if (ext !== 'webp' && require('electron').nativeImage.createFromBuffer(bytes).isEmpty()) {
    throw Error('Image could not be decoded');
  }
  return types[ext];
}

async function readLimited(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw Error('File too large');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw Error('File too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function source(game) {
  return JSON.stringify([game.repo, game.branch, game.artSubpath ?? game.subpath]);
}

function readMeta(dir, game) {
  try {
    const file = path.join(dir,'art-meta.json');
    if (fs.statSync(file).size > maxJson * 2) return {};
    const meta = JSON.parse(fs.readFileSync(file));
    return meta.source === source(game) ? meta : {};
  } catch { return {}; }
}

function cachedArt(dir, game) {
  const meta = readMeta(dir, game);
  let page = {};
  try { page = metadata(meta.page); } catch {}
  for (const [key, stem] of Object.entries(slots)) {
    try {
      const file = meta[key];
      if (!Object.keys(types).some(ext => file === stem + '.' + ext)) continue;
      const full = path.join(dir,file);
      if (fs.statSync(full).size > maxImage) continue;
      const bytes = fs.readFileSync(full);
      const mime = validateImage(bytes,file);
      page[key] = 'data:image/' + mime + ';base64,' + bytes.toString('base64');
    } catch { /* Keep the other slot usable if a cache file is damaged. */ }
  }
  return page;
}

async function resolveArt(dir, game, version, get) {
  fs.mkdirSync(dir, {recursive:true});
  const prior = readMeta(dir,game);
  const meta = {source:source(game), version, page:{}};
  async function probe(key,names) {
    for (const prefix of ['.launcher/','']) {
      for (const name of names) {
        let response;
        try { response = await get(prefix+name); }
        catch (error) {
          if (error.statusCode === 404) continue;
          // Transient failure. Preserve only this slot's last successful result.
          if (prior[key]) meta[key] = prior[key];
          return;
        }
        try {
          if (key === 'page') {
            const bytes = await readLimited(response,maxJson);
            meta.page = metadata(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')));
          } else {
            const bytes = await readLimited(response,maxImage);
            validateImage(bytes,name);
            fs.writeFileSync(path.join(dir,name),bytes);
            meta[key] = name;
          }
          return;
        } catch { /* Invalid candidate. Try the next format or location. */ }
      }
    }
  }
  await Promise.all([
    probe('page',['launcher.json']),
    ...Object.entries(slots).map(([key,stem])=>probe(key,['png','webp','jpg'].map(ext=>stem+'.'+ext)))
  ]);
  fs.writeFileSync(path.join(dir,'art-meta.json'), JSON.stringify(meta));
  return cachedArt(dir,game);
}

module.exports = { cachedArt, resolveArt, metadata, validateImage };
