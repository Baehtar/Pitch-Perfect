const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('microphone capture preserves samples across transfer blocks and flushes the tail once', () => {
  const messages = [];
  let processor;
  const code = fs.readFileSync(path.join(__dirname, '../dist/capture-worklet.js'), 'utf8');
  vm.runInNewContext(code, {
    Float32Array,
    AudioWorkletProcessor: class {
      constructor() {
        this.port = {postMessage(value, transfer) { messages.push(structuredClone(value, {transfer})); }};
      }
    },
    registerProcessor(name, Processor) {
      assert.equal(name, 'vocal-capture');
      processor = new Processor();
    }
  });
  const input = Float32Array.from({length: 10031}, (_, i) => Math.sin(i / 7));
  processor.process([[]]);
  for (let offset = 0; offset < input.length; offset += 127) {
    const output = new Float32Array(127);
    processor.process([[input.subarray(offset, offset + 127)]], [[output]]);
    assert.ok(output.every(sample => sample === 0), 'microphone audio should stay out of the speakers');
  }
  processor.port.onmessage({data: 'stop'});
  processor.port.onmessage({data: 'stop'});
  assert.equal(processor.process([[input]]), false);
  assert.equal(messages.pop(), 'stopped');
  assert.deepEqual(messages.map(chunk => chunk.length), [4096, 4096, 1839]);
  assert.deepEqual(messages.flatMap(chunk => Array.from(chunk)), Array.from(input));
});
