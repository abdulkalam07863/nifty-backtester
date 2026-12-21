import fs from 'node:fs';
import crypto from 'node:crypto';

let siteUrl = (process.env.CONVEX_SITE_URL || '').replace(/\/+$/, '');
if (!siteUrl) {
  try {
    const cfg = fs.readFileSync('docs/static/auth-config.js', 'utf8');
    const m = cfg.match(/convexSiteUrl:\s*"([^"]+)"/);
    if (m) siteUrl = m[1].replace(/\/+$/, '');
  } catch (e) {}
}
const secret = process.env.CONVEX_DEPLOY_KEY || process.env.DATA_SYNC_SECRET || '';
const dataDir = process.env.STATIC_DATA_DIR || 'docs/data';

if (!siteUrl) { console.error('CONVEX_SITE_URL is required'); process.exit(1); }
if (!secret) { console.error('CONVEX_DEPLOY_KEY (or DATA_SYNC_SECRET) is required'); process.exit(1); }

const CHUNK = 4 * 1024 * 1024;

async function uploadOne(tf, buf) {
  const syncId = crypto.randomUUID();
  const total = Math.max(1, Math.ceil(buf.length / CHUNK));
  for (let i = 0; i < total; i++) {
    const chunk = buf.subarray(i * CHUNK, Math.min((i + 1) * CHUNK, buf.length));
    const url = `${siteUrl}/api/internal/upload?tf=${encodeURIComponent(tf)}&syncId=${syncId}&index=${i}&total=${total}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'X-Sync-Secret': secret, 'Content-Type': 'application/octet-stream' },
      body: chunk,
    });
    if (!res.ok) throw new Error(`upload ${tf} chunk ${i} failed: HTTP ${res.status} ${await res.text()}`);
    process.stdout.write(`  ${tf}: chunk ${i + 1}/${total}\r`);
  }
  const fin = await fetch(`${siteUrl}/api/internal/finalize`, {
    method: 'POST',
    headers: { 'X-Sync-Secret': secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tf, syncId, total, size: buf.length }),
  });
  if (!fin.ok) throw new Error(`finalize ${tf} failed: HTTP ${fin.status} ${await fin.text()}`);
  console.log(`  ${tf}: uploaded ${(buf.length / 1e6).toFixed(2)} MB in ${total} chunk(s)`);
}

async function main() {
  const files = fs.readdirSync(dataDir).filter((f) => f.endsWith('.bin') || f === 'meta.json');
  // upload meta first
  const metaPath = `${dataDir}/meta.json`;
  if (fs.existsSync(metaPath)) {
    await uploadOne('meta', fs.readFileSync(metaPath));
  }
  for (const f of files) {
    if (f === 'meta.json') continue;
    const tf = f.replace(/^nifty_/, '').replace(/\.bin$/, '');
    await uploadOne(tf, fs.readFileSync(`${dataDir}/${f}`));
  }
  console.log('All data synced to Convex.');
}

main().catch((e) => { console.error(e); process.exit(1); });
