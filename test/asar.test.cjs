'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { readArchive, repack, patchExeIntegrity, headerHash } = require('../tools/prepare.cjs');
function fixture() {
  return { header: { files: { 'package.json': { size: 2, offset: '0' }, electron: { files: { 'main.jsc': { size: 5, offset: '2' }, 'native.node': { size: 999, unpacked: true, integrity: { hash: 'unchanged' } } } }, alias: { link: 'package.json' } } }, files: new Map([['package.json', Buffer.from('{}')], ['electron/main.jsc', Buffer.from([0, 255, 1, 2, 3])]]) };
}
test('ASAR roundtrip retains binary payloads, unpacked metadata and links', () => {
  const original = fixture(), got = readArchive(repack(original));
  for (const [p, data] of original.files) assert.deepEqual(got.files.get(p), data);
  assert.deepEqual(got.header.files.electron.files['native.node'], original.header.files.electron.files['native.node']);
  assert.deepEqual(got.header.files.alias, { link: 'package.json' });
});
test('replacement changes offsets and hashes without changing licensed bytecode', () => {
  const original = fixture(), repl = new Map([['package.json', '{"version":"1.0.0"}'], ['electron/coop-main.cjs', '/* own code */']]);
  const got = readArchive(repack(original, repl));
  assert.deepEqual(got.files.get('electron/main.jsc'), original.files.get('electron/main.jsc'));
  assert.equal(got.files.get('electron/coop-main.cjs').toString(), '/* own code */');
  assert.equal(got.header.files['package.json'].integrity.hash, crypto.createHash('sha256').update(repl.get('package.json')).digest('hex'));
  assert.equal(original.header.files['package.json'].size, 2);
});
test('malformed bounds and path traversal fail closed', () => {
  assert.throws(() => readArchive(Buffer.alloc(16)));
  const b = repack(fixture()); b.writeUInt32LE(0xffffffff, 12); assert.throws(() => readArchive(b));
  assert.throws(() => repack(fixture(), new Map([['../escape', 'x']])));
  const broken = fixture(); broken.header.files['..'] = { size: 0, offset: '0' }; assert.throws(() => repack(broken));
});
test('multiple integrity blocks describe exact bytes', () => {
  const data = Buffer.alloc(4194304 + 15, 71); const got = readArchive(repack(fixture(), new Map([['big', data]])));
  assert.equal(got.header.files.big.integrity.blocks.length, 2);
  assert.deepEqual(got.files.get('big'), data);
});
function fakeExe(hash, encoding = 'utf8') {
  const bytes = Buffer.alloc(2048); bytes.write('MZ'); bytes.writeUInt32LE(64, 60); bytes.write('PE\0\0', 64);
  bytes.writeUInt16LE(1, 70); bytes.writeUInt16LE(240, 84);
  bytes.write('.rsrc', 328); bytes.writeUInt32LE(1024, 344); bytes.writeUInt32LE(512, 348);
  bytes.write(JSON.stringify([{ file: 'resources\\app.asar', alg: 'SHA256', value: hash }]), 512, encoding);
  return bytes;
}
test('PE integrity update changes only resource hash, ASCII and UTF16', () => {
  const original = repack(fixture()), patched = repack(fixture(), new Map([['new.js', 'new']]));
  for (const encoding of ['utf8', 'utf16le']) {
    const exe = fakeExe(headerHash(original), encoding), result = patchExeIntegrity(exe, original, patched);
    const size = Buffer.byteLength(headerHash(original), encoding);
    assert.deepEqual(result.bytes.subarray(0, result.offset), exe.subarray(0, result.offset));
    assert.deepEqual(result.bytes.subarray(result.offset + size), exe.subarray(result.offset + size));
    assert.equal(result.bytes.subarray(result.offset, result.offset + size).toString(encoding), headerHash(patched));
  }
});
test('PE integrity fails on duplicate, missing and misplaced hashes', () => {
  const original = repack(fixture()), hash = headerHash(original);
  const duplicate = fakeExe(hash); duplicate.write(hash, 1600);
  assert.throws(() => patchExeIntegrity(duplicate, original, original), /exactly one/);
  assert.throws(() => patchExeIntegrity(fakeExe('0'.repeat(64)), original, original), /exactly one/);
  const misplaced = fakeExe(hash); misplaced.writeUInt32LE(800, 348);
  assert.throws(() => patchExeIntegrity(misplaced, original, original), /outside PE/);
});
