import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function buildHost(source, output, template, revision) {
  if (!/^[0-9a-f]{40}$/.test(revision || '')) throw new Error('Missing verified upstream commit');
  source = path.resolve(source);
  output = path.resolve(output);
  if (fs.existsSync(output)) throw new Error('Build output must be a new directory');
  const selected = ['g2all', '672goldhen', 'style.css', 'img.jpg'];
  const required = ['g2all/index.html', '672goldhen/index.html', 'style.css', 'img.jpg'];
  for (const name of required) if (!fs.statSync(path.join(source, name)).isFile()) throw new Error('Missing: ' + name);
  const files = [];
  function collect(relative) {
    const full = path.join(source, relative);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) throw new Error('Symlink rejected: ' + relative);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(full)) collect(path.join(relative, name));
    } else if (stat.isFile()) {
      if (!stat.size) throw new Error('Empty upstream file: ' + relative);
      files.push(relative);
    } else throw new Error('Unsupported file: ' + relative);
  }
  selected.forEach(collect);
  const approved = new Set(files.map(f => path.resolve(source, f)));
  function localReference(parent, value) {
    value = value.trim().replace(/\\/g, '/');
    if (!value || value.startsWith('#') || /^(?:https?:|data:|mailto:|javascript:|\/\/)/i.test(value)) return;
    if (value.startsWith('/')) throw new Error('Root-relative reference needs review: ' + value);
    const resolved = path.resolve(source, path.dirname(parent), decodeURIComponent(value.split(/[?#]/)[0]));
    if (!approved.has(resolved)) throw new Error('Missing dependency in ' + parent + ': ' + value);
  }
  let manifests = 0;
  for (const file of files) {
    const full = path.join(source, file);
    if (file.endsWith('.manifest')) {
      manifests++;
      const text = fs.readFileSync(full, 'utf8');
      if (!text.startsWith('CACHE MANIFEST')) throw new Error('Invalid manifest: ' + file);
      let section = 'CACHE';
      for (const raw of text.split(/\r?\n/).slice(1)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        if (/^(CACHE|NETWORK|FALLBACK|SETTINGS):$/.test(line)) { section = line.slice(0,-1); continue; }
        if (section === 'CACHE') localReference(file, line);
        if (section === 'FALLBACK') localReference(file, line.split(/\s+/)[1]);
      }
    }
    if (file.endsWith('.html')) {
      const html = fs.readFileSync(full, 'utf8');
      for (const m of html.matchAll(/(?:src|href|manifest)\s*=\s*["']([^"']+)["']/g)) localReference(file, m[1]);
      for (const m of html.matchAll(/script\.src\s*=\s*["']([^"']+)["']/g)) localReference(file, m[1]);
    }
  }
  if (manifests < 2) throw new Error('Offline manifests missing');
  const payloads = files.filter(f => /goldhen[^/\\]*\.bin$/i.test(f));
  for (const folder of ['g2all', '672goldhen']) {
    if (!payloads.some(f => f.startsWith(folder + path.sep))) throw new Error('GoldHEN missing: ' + folder);
  }
  for (const file of payloads) {
    const bytes = fs.readFileSync(path.join(source, file));
    if (bytes.length < 1024 || bytes.subarray(0,128).toString().includes('git-lfs.github.com')) throw new Error('Invalid payload: ' + file);
  }
  fs.mkdirSync(output, {recursive:true});
  for (const file of files) {
    const target = path.join(output, 'host', file);
    fs.mkdirSync(path.dirname(target), {recursive:true});
    if (file.endsWith('.manifest')) {
      const body = fs.readFileSync(path.join(source,file),'utf8').replace(/\\/g,'/');
      fs.writeFileSync(target, body.replace(/^(CACHE MANIFEST[^\n]*\n)/, '$1# SADA upstream ' + revision + '\n'));
    } else fs.copyFileSync(path.join(source,file),target);
  }
  const status = {
    source:'https://github.com/GamerHack/GamerHack.github.io',
    source_commit:revision,
    built_at:new Date().toISOString(),
    update_schedule:'17 */6 * * * (UTC)',
    validation:'File and manifest integrity only; not a PS4 hardware compatibility test.',
    payloads:payloads.map(file => ({file:file.replace(/\\/g,'/'), sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(source,file))).digest('hex')}))
  };
  const html=fs.readFileSync(template,'utf8').replace('<!--BUILD_TIME-->',status.built_at).replace('<!--SOURCE_SHA-->',revision);
  fs.writeFileSync(path.join(output,'index.html'),html);
  fs.writeFileSync(path.join(output,'status.json'),JSON.stringify(status,null,2));
  fs.writeFileSync(path.join(output,'.nojekyll'),'');
  console.log('Validated ' + files.length + ' files, ' + manifests + ' manifests and ' + payloads.length + ' GoldHEN payloads.');
  return status;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'))) {
  buildHost(process.argv[2] || 'upstream', process.argv[3] || '_site', process.argv[4] || 'index.html', process.env.UPSTREAM_SHA);
}
