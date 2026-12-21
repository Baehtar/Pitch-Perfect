const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function workstation() {
  const elements = new Map(), workers = [], revoked = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, {hidden:true, pause() {}, click() {}, removeAttribute() {}, setAttribute() {}, replaceChildren() {}});
    return elements.get(id);
  };
  class OfflineAudioContext {
    async decodeAudioData() { return {numberOfChannels:1, getChannelData:() => Float32Array.of(.25, -.25)}; }
  }
  class Worker {
    constructor() { workers.push(this); }
    postMessage(data) { this.input = data; }
    terminate() { this.terminated = true; }
  }
  let next = 0;
  const context = vm.createContext({
    $:element, window:{addEventListener() {}}, OfflineAudioContext, Worker, Blob,
    URL:{createObjectURL:() => 'blob:' + (++next), revokeObjectURL:url => revoked.push(url)},
    audioBuffer:channels => ({duration:1,channels}), dsp:{encodeWav:() => new ArrayBuffer(44)}, clock:String
  });
  const code = fs.readFileSync(path.join(__dirname,'../dist/stems.js'),'utf8');
  const stems = vm.runInContext(code + '\ncoverStems', context);
  async function choose(name) {
    element('song-file').onchange({target:{files:[{name, arrayBuffer:async () => new ArrayBuffer(1)}]}});
    await new Promise(resolve => setImmediate(resolve));
    return workers.at(-1);
  }
  function done(worker, notes = []) {
    const audio = [Float32Array.of(.3),Float32Array.of(.2)];
    worker.onmessage({data:{type:'done',backing:audio,vocals:audio,notes}});
  }
  return {element, stems, choose, done, revoked};
}

test('cancel and late worker results keep the last completed pair of stems', async () => {
  const w = workstation();
  const first = await w.choose('first.wav');
  assert.deepEqual(first.input.channels[0], first.input.channels[1]);
  w.done(first);
  const initial = w.element('backing-audio').src;
  const old = await w.choose('old.wav');
  const next = await w.choose('next.wav');
  assert.ok(old.terminated);
  w.done(old);
  w.element('cancel-split').onclick();
  assert.ok(next.terminated);
  w.done(next);
  assert.equal(w.element('backing-audio').src, initial);
  assert.equal(w.element('stem-song').textContent, 'first');
  assert.deepEqual(w.revoked, []);
  w.done(await w.choose('new.wav'));
  assert.equal(w.element('backing-save').download, 'new-backing.wav');
  assert.equal(w.revoked.length, 2);
});

test('headphone stems start on one clock and never connect to the capture input', async () => {
  const w = workstation(), notes = [{start:0, end:1, midi:60}];
  w.done(await w.choose('guide.wav'), notes);
  w.element('record-with-song').onclick();
  w.element('monitor-guide').checked = true;
  const output = {}, gain = {gain:{},connect:node=>assert.equal(node,output),disconnect() {}};
  const sources = [];
  const active = {context:{currentTime:2, destination:output, createGain:() => gain, createBufferSource() {
    const source = {connect:node=>assert.equal(node,gain),start:t=>assert.equal(t,2),stop(){this.stopped = true;},disconnect() {}};
    sources.push(source); return source;
  }}};
  w.stems.startMonitor(active);
  assert.equal(sources.length, 2);
  assert.equal(active.guide,notes);
  w.stems.stopMonitor(active);
  assert.ok(sources.every(source=>source.stopped));
});
