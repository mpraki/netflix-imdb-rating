/**
 * Builds a clean, Chrome Web Store-ready ZIP archive in dist/.
 * Only includes runtime extension files (manifest.json, icons/, src/).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const manifestPath = path.join(ROOT, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

// 1. Validate Chrome Web Store manifest constraints
if (manifest.manifest_version !== 3) {
  throw new Error('manifest_version must be 3');
}
if (!manifest.name || manifest.name.length > 45) {
  throw new Error(`Extension name must be 1..45 chars (got ${manifest.name?.length})`);
}
if (!manifest.description || manifest.description.length > 132) {
  throw new Error(`Description must be 1..132 chars (got ${manifest.description?.length})`);
}
if (!/^\d+(\.\d+){0,3}$/.test(manifest.version || '')) {
  throw new Error(`Invalid manifest version: ${manifest.version}`);
}

const referencedFiles = [
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  manifest.action?.default_popup,
  manifest.background?.service_worker,
  ...(manifest.content_scripts || []).flatMap((cs) => [...(cs.js || []), ...(cs.css || [])])
].filter(Boolean);

for (const rel of referencedFiles) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Manifest references missing file: ${rel}`);
  }
}

// 2. Prepare dist/ directory and target archive name
const distDir = path.join(ROOT, 'dist');
fs.mkdirSync(distDir, { recursive: true });

const slug = manifest.name
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '');
const outZip = path.join(distDir, `${slug}-v${manifest.version}.zip`);

if (fs.existsSync(outZip)) {
  fs.unlinkSync(outZip);
}

// 3. Collect strictly runtime files (excluding .DS_Store, tests, docs, etc.)
function walk(dirRel) {
  const results = [];
  const fullDir = path.join(ROOT, dirRel);
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name.startsWith('.')) continue;
    const rel = path.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      results.push(...walk(rel));
    } else {
      results.push(rel);
    }
  }
  return results;
}

const filesToZip = ['manifest.json', ...walk('icons'), ...walk('src')].sort();

execFileSync('zip', ['-X', '-q', outZip, ...filesToZip], { cwd: ROOT });

const stats = fs.statSync(outZip);
console.log(`Built ${path.relative(ROOT, outZip)} (${(stats.size / 1024).toFixed(1)} KB, ${filesToZip.length} files):`);
for (const f of filesToZip) {
  console.log(`  - ${f}`);
}
