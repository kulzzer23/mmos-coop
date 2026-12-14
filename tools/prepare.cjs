'use strict';
// Copies a licensed installation; only the copy is patched. No external dependencies.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const PINNED_EXE = 'e5c63a0656997fabb500864f440fd8209f4b63e3dfe8aae67e03d4a3c3139dde';
const PINNED_ASAR = '47aad8d4be58aef289a5760adef8dda04d48351e1d580ce7bcb79dedc8a9754e';
const MARKER = '.mmos-coop-isolated.json';
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
function validName(name) {
  if (!name || name === '.' || name === '..' || /[\\/:]/.test(name)) throw new Error('Unsafe ASAR entry');
}
function walk(header, visit, prefix = '') {
  for (const [name, entry] of Object.entries(header.files || {})) {
    validName(name);
    const p = prefix + name;
    if (entry.files) walk(entry, visit, p + '/'); else visit(p, entry);
  }
}
function readArchive(filename) {
  const bytes = Buffer.isBuffer(filename) ? filename : fs.readFileSync(filename);
  if (bytes.length < 16 || bytes.readUInt32LE(0) !== 4) throw new Error('Invalid ASAR prefix');
  const headerSize = bytes.readUInt32LE(4), jsonSize = bytes.readUInt32LE(12);
  const dataOffset = 8 + headerSize;
  if (headerSize < 8 || dataOffset > bytes.length || jsonSize > headerSize - 8 || bytes.readUInt32LE(8) !== headerSize - 4) throw new Error('Invalid ASAR header bounds');
  const header = JSON.parse(bytes.subarray(16, 16 + jsonSize).toString('utf8'));
  const files = new Map();
  walk(header, (p, entry) => {
    if (entry.link || entry.unpacked) return;
    const offset = Number(entry.offset), size = entry.size;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size < 0 || offset + size > bytes.length - dataOffset) throw new Error('Invalid ASAR bounds: ' + p);
    files.set(p, bytes.subarray(dataOffset + offset, dataOffset + offset + size));
  });
  return { header, files };
}
function integrity(data) {
  const blockSize = 4194304, blocks = [];
  for (let i = 0; i < data.length; i += blockSize) blocks.push(sha256(data.subarray(i, i + blockSize)));
  if (!data.length) blocks.push(sha256(data));
  return { algorithm: 'SHA256', hash: sha256(data), blockSize, blocks };
}
function repack(archive, replacements = new Map()) {
  const header = structuredClone(archive.header);
  for (const p of replacements.keys()) {
    const parts = p.split('/'); parts.forEach(validName);
    let node = header;
    for (const part of parts.slice(0, -1)) {
      node.files ||= {};
      node.files[part] ||= { files: {} };
      node = node.files[part];
      if (!node.files) throw new Error('ASAR directory collision: ' + p);
    }
    node.files ||= {}; node.files[parts.at(-1)] = {};
  }
  let offset = 0; const chunks = [];
  walk(header, (p, entry) => {
    if (entry.unpacked || entry.link) return;
    const source = replacements.has(p) ? replacements.get(p) : archive.files.get(p);
    if (source === undefined) throw new Error('Missing ASAR content: ' + p);
    const data = Buffer.isBuffer(source) ? source : Buffer.from(source);
    entry.offset = String(offset); entry.size = data.length; entry.integrity = integrity(data);
    offset += data.length; chunks.push(data);
  });
  const json = Buffer.from(JSON.stringify(header));
  const aligned = (json.length + 3) & ~3;
  const prefix = Buffer.alloc(16 + aligned);
  prefix.writeUInt32LE(4, 0); prefix.writeUInt32LE(8 + aligned, 4);
  prefix.writeUInt32LE(4 + aligned, 8); prefix.writeUInt32LE(json.length, 12); json.copy(prefix, 16);
  return Buffer.concat([prefix, ...chunks]);
}
function inside(a, b) { const rel = path.relative(a, b); return !rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); }
function headerHash(bytes) {
  readArchive(bytes);
  return sha256(bytes.subarray(16, 16 + bytes.readUInt32LE(12)));
}
// Electron stores ASAR integrity JSON in the PE resources. Change only its hash.
function patchExeIntegrity(exe, originalAsar, patchedAsar) {
  const oldHash = headerHash(originalAsar), newHash = headerHash(patchedAsar);
  if (exe.length < 64 || exe.toString('ascii', 0, 2) !== 'MZ') throw new Error('Invalid PE executable');
  const pe = exe.readUInt32LE(60);
  if (pe + 24 > exe.length || exe.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw new Error('Invalid PE signature');
  const count = exe.readUInt16LE(pe + 6), optionalSize = exe.readUInt16LE(pe + 20), sectionStart = pe + 24 + optionalSize;
  if (sectionStart + count * 40 > exe.length) throw new Error('Invalid PE section table');
  let resource;
  for (let i = 0; i < count; i++) {
    const at = sectionStart + i * 40;
    if (exe.toString('ascii', at, at + 8).replace(/\0/g, '') === '.rsrc') {
      if (resource) throw new Error('Ambiguous PE resources');
      resource = { start: exe.readUInt32LE(at + 20), size: exe.readUInt32LE(at + 16) };
    }
  }
  if (!resource || resource.start + resource.size > exe.length) throw new Error('Missing PE resources');
  const matches = [];
  for (const encoding of ['utf8', 'utf16le']) {
    const needle = Buffer.from(oldHash, encoding);
    let at = exe.indexOf(needle);
    while (at !== -1) { matches.push({ at, encoding, length: needle.length }); at = exe.indexOf(needle, at + 1); }
  }
  if (matches.length !== 1) throw new Error('Expected exactly one original ASAR header hash in executable');
  const match = matches[0];
  if (match.at < resource.start || match.at + match.length > resource.start + resource.size) throw new Error('ASAR hash is outside PE resources');
  const prefix = Buffer.from('"file":"resources\\\\app.asar","alg":"SHA256","value":"', match.encoding);
  if (!exe.subarray(match.at - prefix.length, match.at).equals(prefix)) throw new Error('Hash is not the expected ASAR integrity record');
  const output = Buffer.from(exe); Buffer.from(newHash, match.encoding).copy(output, match.at);
  if (!output.subarray(0, match.at).equals(exe.subarray(0, match.at)) || !output.subarray(match.at + match.length).equals(exe.subarray(match.at + match.length))) throw new Error('Unexpected EXE alteration');
  return { bytes: output, offset: match.at, oldHash, newHash };
}
function assertNoLinks(root) {
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    const p = path.join(root, ent.name);
    if (ent.isSymbolicLink()) throw new Error('Refusing linked installation entry: ' + p);
    if (ent.isDirectory()) assertNoLinks(p);
  }
}
function prepare(game, dest) {
  game = fs.realpathSync(path.resolve(game)); dest = path.resolve(dest);
  // Resolve the nearest existing ancestor before validating containment (junction-safe).
  let ancestor = dest; const tail = [];
  while (!fs.existsSync(ancestor)) { tail.unshift(path.basename(ancestor)); ancestor = path.dirname(ancestor); }
  dest = path.join(fs.realpathSync(ancestor), ...tail);
  if (inside(game, dest) || inside(dest, game)) throw new Error('Destination must be separate from the source installation');
  if (sha256(fs.readFileSync(path.join(game, 'MMOS.exe'))) !== PINNED_EXE) throw new Error('Unsupported MMOS executable; expected Steam build 27321324');
  const markerPath = path.join(dest, MARKER);
  let previous;
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) {
    if (!fs.existsSync(markerPath)) throw new Error('Destination is not an isolated MMOS Co-op copy');
    previous = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    if (previous.format !== 1 || previous.source !== game || previous.exeSha256 !== PINNED_EXE) throw new Error('Isolated copy identity mismatch');
    assertNoLinks(dest);
  }
  const original = path.join(game, 'resources', 'app.asar');
  if (sha256(fs.readFileSync(original)) !== PINNED_ASAR) throw new Error('Unsupported game archive; expected Steam build 27321324');
  const archive = readArchive(original);
  const pkg = JSON.parse(archive.files.get('package.json').toString('utf8'));
  const sourceRoot = path.resolve(__dirname, '..', 'src'), replacements = new Map();
  for (const name of ['coop-main.cjs', 'coop-preload.cjs', 'transport.cjs', 'renderer.js', 'local-test-config.cjs', 'local-test.js']) replacements.set('electron/' + name, fs.readFileSync(path.join(sourceRoot, name)));
  replacements.set('electron/bootstrap.cjs', Buffer.concat([Buffer.from("require('./coop-main.cjs');\n"), archive.files.get('electron/bootstrap.cjs')]));
  replacements.set('electron/preload.cjs', Buffer.concat([archive.files.get('electron/preload.cjs'), Buffer.from('\n;\n'), replacements.get('electron/coop-preload.cjs')]));
  const patchFile = path.join(__dirname, 'patch-renderer.cjs');
  if (fs.existsSync(patchFile)) {
    const module = require(patchFile), patch = typeof module === 'function' ? module : module.patchRenderer;
    if (typeof patch !== 'function') throw new Error('Renderer patch module does not export a function');
    const candidates = [...archive.files.keys()].filter(p => /^dist\/assets\/index-[^/]+\.js$/.test(p));
    if (candidates.length !== 1) throw new Error('Expected one main renderer bundle');
    const changed = patch(archive.files.get(candidates[0]).toString('utf8'));
    if (typeof changed !== 'string') throw new Error('Renderer patch must return source text');
    replacements.set(candidates[0], changed);
  }
  const packed = repack(archive, replacements);
  const exePatch = patchExeIntegrity(fs.readFileSync(path.join(game, 'MMOS.exe')), fs.readFileSync(original), packed);
  // Validate every packed byte against the expected source before writing anything.
  const roundtrip = readArchive(packed);
  for (const [p, b] of archive.files) if (!replacements.has(p) && !roundtrip.files.get(p).equals(b)) throw new Error('Roundtrip mismatch: ' + p);
  assertNoLinks(game);
  if (!previous) {
    fs.mkdirSync(dest, { recursive: true });
    fs.cpSync(game, dest, { recursive: true, force: false, errorOnExist: true });
    fs.writeFileSync(markerPath, JSON.stringify({ format: 1, source: game, exeSha256: PINNED_EXE }, null, 2));
  }
  const target = path.join(dest, 'resources', 'app.asar'), backup = target + '.original';
  if (!fs.existsSync(backup)) fs.copyFileSync(original, backup, fs.constants.COPYFILE_EXCL);
  else if (sha256(fs.readFileSync(backup)) !== sha256(fs.readFileSync(original))) throw new Error('Original archive backup mismatch');
  // Rename replacement: never mutate the inode of an accidental hardlink.
  const temp = target + '.tmp-' + crypto.randomBytes(6).toString('hex');
  fs.writeFileSync(temp, packed, { flag: 'wx' }); fs.renameSync(temp, target);
  const exeTarget = path.join(dest, 'MMOS.exe'), exeBackup = exeTarget + '.original';
  if (!fs.existsSync(exeBackup)) fs.copyFileSync(path.join(game, 'MMOS.exe'), exeBackup, fs.constants.COPYFILE_EXCL);
  else if (sha256(fs.readFileSync(exeBackup)) !== PINNED_EXE) throw new Error('Original EXE backup mismatch');
  const exeTemp = exeTarget + '.tmp-' + crypto.randomBytes(6).toString('hex');
  fs.writeFileSync(exeTemp, exePatch.bytes, { flag: 'wx' }); fs.renameSync(exeTemp, exeTarget);
  const metadata = { format: 1, gameVersion: pkg.version, exeSha256: PINNED_EXE, patchedExeSha256: sha256(exePatch.bytes), integrityResourceOffset: exePatch.offset, sourceAsarSha256: sha256(fs.readFileSync(original)), patchedAsarSha256: sha256(packed), modifiedEntries: [...replacements.keys()] };
  const metaTarget = path.join(dest, 'coop-build.json'), metaTemp = metaTarget + '.tmp-' + crypto.randomBytes(6).toString('hex');
  fs.writeFileSync(metaTemp, JSON.stringify(metadata, null, 2), { flag: 'wx' }); fs.renameSync(metaTemp, metaTarget);
  return metadata;
}
if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 4 || args[0] !== '--game' || args[2] !== '--dest') throw new Error('Usage: node tools/prepare.cjs --game <MMOS-win32-x64> --dest <isolated-copy>');
    console.log(JSON.stringify(prepare(args[1], args[3]), null, 2));
  } catch (err) { console.error('Prepare failed: ' + err.message); process.exitCode = 1; }
}
module.exports = { readArchive, repack, prepare, patchExeIntegrity, headerHash, PINNED_EXE, PINNED_ASAR };
