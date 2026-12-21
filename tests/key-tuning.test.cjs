const test = require('node:test');
const assert = require('node:assert/strict');
const dsp = require('../dist/dsp')();

function detectOne(pitches) {
  const hop = 0.0125;
  return {
    hop, pitches: Float32Array.from(pitches),
    notes: [{ start: 0, end: pitches.length * hop, midi: Math.round(pitches[0]) }]
  };
}

test('all 24 keys choose the nearest scale note across octave boundaries', () => {
  for (const [scale, degrees] of [['major',[0,2,4,5,7,9,11]], ['minor',[0,2,3,5,7,8,10]]]) {
    for (let root = 0; root < 12; root++) {
      const allowed = Array.from({length: 100}, (_, i) => i + 12)
        .filter(note => degrees.includes((note - root) % 12));
      for (let pitch = 34; pitch < 84; pitch += 0.25) {
        const expected = allowed.reduce((best, note) =>
          Math.abs(note - pitch) < Math.abs(best - pitch) ? note : best);
        const edits = dsp.keyCorrections(detectOne([pitch]), root, scale);
        assert.equal(edits[0].target, expected);
      }
    }
  }
});

test('a wavering note keeps one target and a breath receives no correction', () => {
  const analysis = detectOne([65.15,65.3,65.2,64.8,65.3,65.2]);
  assert.equal(dsp.keyCorrections(analysis, 2, 'major')[0].target, 66);
  assert.equal(dsp.keyCorrections(analysis, 2, 'minor')[0].target, 65);
  assert.deepEqual(dsp.keyCorrections(detectOne([0,0,0,0]), 2, 'major'), []);
});

test('rendered audio follows the selected key and manual passage overrides', () => {
  const rate = 16000;
  const samples = Float32Array.from({length: 2 * rate}, (_, i) => {
    const t = i / rate;
    if (t < 0.1 || (t > 0.8 && t < 1.1) || t > 1.8) return 0;
    return 0.4 * Math.sin(2 * Math.PI * dsp.toHz(t < 1 ? 65.3 : 70.3) * t);
  });
  const original = dsp.analyze([samples], rate);
  for (const [scale, expected] of [['major',[66,71]],['minor',[65,70]]]) {
    const base = dsp.keyCorrections(original, 2, scale);
    const manual = {start: 0.5, end: 0.7, target: 68, strength: 100};
    const [output] = dsp.render([samples],rate,original,[...base,manual]);
    const measured = dsp.analyze([output],rate);
    for (const [time, target] of [[0.35,expected[0]],[0.6,68],[1.45,expected[1]]]) {
      assert.ok(Math.abs(measured.pitches[Math.floor(time / measured.hop)] - target) < 0.12);
    }
    assert.equal(output.length, samples.length);
    assert.deepEqual(output.slice(0.9 * rate, rate), samples.slice(0.9 * rate, rate));
  }
});
