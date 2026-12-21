import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, copyFile, rename, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { execFileSync } from 'node:child_process';

const root = dirname(fileURLToPath(import.meta.url));
const cache = join(root, 'desktop', '.build');
const output = join(root, 'dist', 'stems-engine');
await Promise.all([mkdir(cache, {recursive:true}), mkdir(output, {recursive:true})]);

async function checksum(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex').toUpperCase();
}
async function get(name, url, expected) {
  const path = join(cache, name);
  if (await checksum(path).catch(() => '') === expected) return path;
  const temp = path + '.' + process.pid + '.part';
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Download failed for ' + name + ' (' + response.status + ')');
    await pipeline(response.body, createWriteStream(temp));
    if (await checksum(temp) !== expected) throw new Error('Checksum mismatch for ' + name);
    await rename(temp, path);
  } finally { await rm(temp, {force:true}); }
  return path;
}
function extract(archive, prefix, files) {
  execFileSync('tar', ['-xzf', archive, '-C', output, '--strip-components', String(prefix.split('/').length), ...files.map(f => prefix + '/' + f)]);
}
const demucs = await get('demucs-1.0.0.tgz', 'https://registry.npmjs.org/demucs/-/demucs-1.0.0.tgz', '83AADD00D48CD2A0C2E81E2A35616F4FA41A41F5C07EFCC4A5C1959377B4EC42');
extract(demucs, 'package', ['htdemucs.onnx','LICENSE.md']);
extract(demucs, 'package/dist', ['apply.js','dsp.js','wav-utils.js']);
const ort = await get('onnxruntime-web-1.23.0.tgz', 'https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.23.0.tgz', '7E0074D9319FDEF002BCF28EF73EB119DD6302083FA0395EC560CB4E5CA0970B');
extract(ort, 'package/dist', ['ort.wasm.min.mjs','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm']);
const upstream = 'https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.23.0/';
for (const [name, remote, hash] of [
  ['ORT-LICENSE.txt','LICENSE','2F07C72751AED99790B8A4869CF2311DF85A860B22DED05FA22803587A48922C'],
  ['ORT-NOTICES.txt','ThirdPartyNotices.txt','E9E90971A8E75A9A8AC0C6412E29C1202D079998389915AA485F46C816C3B4CC']
]) await copyFile(await get(name, upstream + remote, hash), join(output, name));
