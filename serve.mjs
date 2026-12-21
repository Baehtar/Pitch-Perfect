import { createServer } from 'node:http';
import { access, readFile } from 'node:fs/promises';

const assets = new Map([
  ['index.html', 'text/html'], ['style.css', 'text/css'], ['mark.svg', 'image/svg+xml'],
  ['app.js', 'text/javascript'], ['dsp.js', 'text/javascript'], ['demo.js', 'text/javascript'],
  ['recorder.js', 'text/javascript'], ['capture-worklet.js', 'text/javascript'],
  ['stems.js','text/javascript'], ['stems-worker.js','text/javascript']
]);
for (const file of ['apply.js','dsp.js','wav-utils.js','ort.wasm.min.mjs','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm','htdemucs.onnx','LICENSE.md','ORT-NOTICES.txt','ORT-LICENSE.txt']) {
  const type = /\.m?js$/.test(file) ? 'text/javascript' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
  assets.set('stems-engine/' + file, type);
}
try { await Promise.all([...assets.keys()].filter(p => p.startsWith('stems-engine/')).map(p => access(new URL('./dist/' + p, import.meta.url)))); }
catch { await import('./prepare-stems.mjs'); }
const port = Number(process.argv[2] || 8249);
const server = createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
  if (!assets.has(name)) { res.writeHead(404).end(); return; }
  try {
    const file = await readFile(new URL('./dist/' + name, import.meta.url));
    res.writeHead(200, { 'Content-Type': assets.get(name), 'Cross-Origin-Opener-Policy':'same-origin', 'Cross-Origin-Embedder-Policy':'require-corp' }).end(file);
  } catch { res.writeHead(500).end('Could not read the editor files.'); }
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log('Pitchperfect is running at http://127.0.0.1:' + port));
