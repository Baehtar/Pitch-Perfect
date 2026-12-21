/* This factory is shared by the audio worker and the offline verification script. */
function VocalDSP() {
  const hop = 0.0125;
  const toMidi = hz => 69 + 12 * Math.log2(hz / 440);
  const toHz = note => 440 * 2 ** ((note - 69) / 12);
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));

  function reference(channels) {
    if (channels.length === 1) return channels[0];
    let best = channels[0], bestEnergy = -1;
    for (const channel of channels) {
      let energy = 0;
      for (let i = 0; i < channel.length; i += 31) energy += channel[i] ** 2;
      if (energy > bestEnergy) { bestEnergy = energy; best = channel; }
    }
    return best;
  }

  function analyze(channels, rate, progress = () => {}) {
    const data = reference(channels);
    const stride = Math.max(1, Math.floor(rate / 10000));
    const analysisRate = rate / stride;
    const signal = new Float32Array(Math.ceil(data.length / stride));
    let peak = 0;
    for (let i = 0; i < signal.length; i++) {
      let sum = 0;
      for (let j = i * stride; j < Math.min((i + 1) * stride, data.length); j++) sum += data[j];
      signal[i] = sum / stride;
      peak = Math.max(peak, Math.abs(signal[i]));
    }
    const maxLag = Math.ceil(analysisRate / 55);
    const minLag = Math.max(2, Math.floor(analysisRate / 1100));
    const window = Math.ceil(analysisRate * 0.028);
    const diff = new Float64Array(maxLag + 1);
    const duration = data.length / rate;
    const pitches = new Float32Array(Math.ceil(duration / hop));
    for (let k = 0; k < pitches.length; k++) {
      if (k % 256 === 0) progress(k / pitches.length);
      const start = clamp(Math.round((k + 0.5) * hop * analysisRate - (window + maxLag) / 2), 0, Math.max(0, signal.length - window - maxLag));
      if (start + window + maxLag > signal.length) break;
      let energy = 0;
      for (let i = start; i < start + window; i++) energy += signal[i] * signal[i];
      if (energy / window < Math.max(0.00000001, peak * peak * 0.00006)) continue;
      // YIN cumulative mean normalized difference; pick the first convincing trough.
      let cumulative = 0, period = 0;
      diff[0] = 1;
      for (let lag = 1; lag <= maxLag; lag++) {
        let sum = 0;
        for (let i = start; i < start + window; i++) {
          const delta = signal[i] - signal[i + lag];
          sum += delta * delta;
        }
        cumulative += sum;
        diff[lag] = cumulative ? sum * lag / cumulative : 1;
        if (lag > minLag + 1 && diff[lag - 1] < 0.16 && diff[lag] >= diff[lag - 1]) {
          period = lag - 1;
          break;
        }
      }
      if (!period) continue;
      const a = diff[period - 1], b = diff[period], c = diff[period + 1];
      const curvature = a + c - 2 * b;
      const exact = period + (curvature > 0 ? clamp((a - c) / (2 * curvature), -0.5, 0.5) : 0);
      pitches[k] = toMidi(analysisRate / exact);
    }
    const notes = [];
    const labels = new Int16Array(pitches.length).fill(-1);
    for (let i = 0; i < pitches.length; i++) {
      if (!pitches[i]) continue;
      const local = [];
      for (let j = Math.max(0, i - 2); j <= Math.min(pitches.length - 1, i + 2); j++) if (pitches[j]) local.push(pitches[j]);
      local.sort((a, b) => a - b);
      labels[i] = Math.round(local[local.length >> 1]);
    }
    for (let start = 0; start < labels.length;) {
      let end = start + 1;
      while (end < labels.length && labels[end] === labels[start]) end++;
      if (labels[start] >= 0 && end - start >= 4) {
        notes.push({ start: start * hop, end: Math.min(end * hop, duration), midi: labels[start] });
      }
      start = end;
    }
    const peaks = new Float32Array(Math.min(2400, data.length));
    for (let i = 0; i < data.length; i++) {
      const bin = Math.min(peaks.length - 1, Math.floor(i * peaks.length / data.length));
      peaks[bin] = Math.max(peaks[bin], Math.abs(data[i]));
    }
    return { pitches, notes, peaks, hop, duration };
  }

  function render(channels, rate, analysis, edits) {
    const result = channels.map(channel => channel.slice());
    const ref = reference(channels);
    const { pitches } = analysis;
    const frame = sample => clamp(Math.floor(sample / rate / hop), 0, pitches.length - 1);
    function pitchAt(sample) {
      const index = clamp(sample / rate / hop - 0.5, 0, pitches.length - 1);
      const left = Math.floor(index);
      const a = pitches[left], b = pitches[Math.min(left + 1, pitches.length - 1)];
      return a && b ? a + (b - a) * (index - left) : a || b;
    }
    function strongest(lo, hi) {
      const first = Math.max(0, Math.round(lo));
      const last = Math.min(ref.length - 1, Math.round(hi));
      let best = first;
      for (let i = first + 1; i <= last; i++) if (ref[i] > ref[best]) best = i;
      return best;
    }
    function tuneVoiced(start, end, edit) {
      if (end - start < rate * 0.018) return;
      const periodAt = i => rate / toHz(pitchAt(i) || edit.target);
      const p0 = periodAt(start);
      const marks = [strongest(Math.max(0, start - p0), start)];
      while (marks[marks.length - 1] < end + periodAt(end - 1)) {
        const last = marks[marks.length - 1];
        const p = periodAt(clamp(last, start, end - 1));
        const next = strongest(last + p * 0.82, last + p * 1.18);
        if (next <= last || next >= ref.length) break;
        marks.push(next);
      }
      const sums = channels.map(() => new Float32Array(end - start));
      const weights = new Float32Array(end - start);
      let mark = 0;
      for (let t = marks[0]; t < end + p0 * 2;) {
        while (mark + 1 < marks.length && Math.abs(marks[mark + 1] - t) < Math.abs(marks[mark] - t)) mark++;
        const center = marks[mark], sample = clamp(t, start, end - 1);
        const pitch = pitchAt(sample) || edit.target;
        const period = rate / toHz(pitch);
        const targetPeriod = rate / toHz(pitch + (edit.target - pitch) * edit.strength / 100);
        const radius = Math.max(2, Math.round(period));
        const pos = Math.round(t);
        const lo = Math.max(-radius, start - pos, -center);
        const hi = Math.min(radius, end - pos, ref.length - center);
        for (let j = lo; j < hi; j++) {
          const weight = 0.5 + 0.5 * Math.cos(Math.PI * j / radius);
          const index = pos + j - start;
          weights[index] += weight;
          for (let c = 0; c < channels.length; c++) sums[c][index] += weight * channels[c][center + j];
        }
        t += targetPeriod;
      }
      const fade = Math.max(1, Math.min(rate * 0.009, (end - start) / 3));
      for (let c = 0; c < channels.length; c++) {
        for (let i = 0; i < weights.length; i++) {
          const wet = Math.min(1, i / fade, (weights.length - 1 - i) / fade);
          result[c][start + i] = channels[c][start + i] * (1 - wet) + wet * sums[c][i] / Math.max(0.45, weights[i]);
        }
      }
    }
    // Edits are evaluated against the original. A later overlapping edit wins.
    for (const edit of edits) {
      const start = clamp(Math.round(edit.start * rate), 0, ref.length);
      const end = clamp(Math.round(edit.end * rate), start, ref.length);
      for (let c = 0; c < channels.length; c++) result[c].set(channels[c].subarray(start, end), start);
      if (!edit.strength) continue;
      let voicedStart = -1;
      for (let i = frame(start); i <= frame(end) + 1; i++) {
        const boundary = clamp(Math.round(i * hop * rate), start, end);
        if (pitches[i] && boundary < end) {
          if (voicedStart < 0) voicedStart = boundary;
        } else if (voicedStart >= 0) {
          tuneVoiced(voicedStart, boundary, edit);
          voicedStart = -1;
        }
      }
    }
    return result;
  }

  // Choose one target per detected note so vibrato doesn't switch targets mid-note.
  function keyCorrections(analysis, root, scale) {
    const intervals = scale === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
    if (!Number.isInteger(root) || root < 0 || root > 11 || !['major', 'minor'].includes(scale)) {
      throw new RangeError('Choose a root note and a major or minor scale.');
    }
    const allowed = new Set(intervals.map(interval => (root + interval) % 12));
    const corrections = [];
    for (const note of analysis.notes) {
      const first = Math.round(note.start / analysis.hop);
      const last = Math.ceil(note.end / analysis.hop - 1e-8);
      const pitches = analysis.pitches.slice(first, last).filter(p => p > 0).sort();
      if (!pitches.length) continue;
      const middle = Math.floor(pitches.length / 2);
      const center = (pitches[middle] + pitches[Math.floor((pitches.length - 1) / 2)]) / 2;
      let lower = Math.floor(center), upper = Math.ceil(center);
      while (!allowed.has((lower % 12 + 12) % 12)) lower--;
      while (!allowed.has((upper % 12 + 12) % 12)) upper++;
      const target = center - lower <= upper - center ? lower : upper;
      const previous = corrections[corrections.length - 1];
      if (previous && previous.target === target && previous.end === note.start) {
        previous.end = note.end;
      } else {
        corrections.push({ start: note.start, end: note.end, target, strength: 100 });
      }
    }
    return corrections;
  }

  function encodeWav(channels, rate) {
    const count = channels.length, length = channels[0].length;
    const bytes = length * count * 2;
    const buffer = new ArrayBuffer(44 + bytes);
    const view = new DataView(buffer);
    const str = (pos, value) => { for (let i = 0; i < value.length; i++) view.setUint8(pos + i, value.charCodeAt(i)); };
    const u16 = (pos, value) => view.setUint16(pos, value, true);
    const u32 = (pos, value) => view.setUint32(pos, value, true);
    str(0, 'RIFF'); u32(4, 36 + bytes); str(8, 'WAVE'); str(12, 'fmt '); u32(16, 16);
    u16(20, 1); u16(22, count); u32(24, rate); u32(28, rate * 2 * count);
    u16(32, 2 * count); u16(34, 16); str(36, 'data'); u32(40, bytes);
    let offset = 44;
    for (let i = 0; i < length; i++) for (const channel of channels) {
      const sample = clamp(channel[i], -1, 1);
      view.setInt16(offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      offset += 2;
    }
    return buffer;
  }
  return { analyze, keyCorrections, render, encodeWav, toMidi, toHz };
}
if (typeof module !== 'undefined') module.exports = VocalDSP;
if (typeof self !== 'undefined') self.VocalDSP = VocalDSP;
