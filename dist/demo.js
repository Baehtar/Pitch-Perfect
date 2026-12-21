// A locally synthesized solo vowel phrase with vibrato, scoops and breath gaps.
function makeDemo() {
  const rate = 44100;
  const data = new Float32Array(rate * 12);
  const melody = [
    [0.18, 0.75, 60], [0.83, 1.35, 62], [1.38, 2.22, 64],
    [2.30, 3.12, 67], [3.16, 3.75, 65], [3.80, 4.62, 64],
    [4.88, 5.52, 62], [5.58, 6.38, 64], [6.45, 7.28, 67],
    [7.34, 8.15, 69], [8.28, 8.96, 67], [9.02, 9.78, 64],
    [9.90, 10.55, 62], [10.63, 11.77, 60]
  ];
  const table = Float32Array.from({length: 4096}, (_, i) => Math.sin(i * Math.PI / 2048));
  let phase = 0, seed = 137;
  melody.forEach(([start, end, midi], n) => {
    const formants = [[720, 1220, 2550], [540, 1550, 2450], [480, 980, 2600]][Math.floor(n / 3) % 3];
    const fundamental = 440 * 2 ** ((midi - 69) / 12);
    const harmonics = Array.from({length: 20}, (_, j) => {
      const h = j + 1, f = fundamental * h;
      const resonance = formants.reduce((sum, formant, i) => sum + [1.6, 1, 0.45][i] * Math.exp(-((f - formant) ** 2) / (2 * [110, 160, 240][i] ** 2)), 0);
      return (0.35 + resonance) / h ** 1.25;
    });
    for (let i = Math.round(start * rate); i < Math.round(end * rate); i++) {
      const t = i / rate - start, remaining = end - i / rate;
      const bend = -0.82 * Math.exp(-t * 19) + 0.17 * Math.sin(t * 32 + n * 0.7) + 0.08 * Math.sin(t * 13) + 0.13 * Math.cos(n * 2);
      phase = (phase + fundamental * 2 ** (bend / 12) / rate) % 1;
      let wave = 0;
      for (let h = 0; h < harmonics.length; h++) wave += harmonics[h] * table[Math.floor(phase * (h + 1) * 4096) & 4095];
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const breath = (seed / 4294967296 - 0.5) * 0.035 * (0.3 + Math.exp(-t * 20));
      const env = Math.min(1, t / 0.055, remaining / 0.08) * (0.78 + 0.16 * Math.sin(t * 5 + n));
      data[i] = (wave + breath) * env * 0.75;
    }
  });
  return { channels: [data], rate };
}
if (typeof module !== 'undefined') module.exports = makeDemo;
