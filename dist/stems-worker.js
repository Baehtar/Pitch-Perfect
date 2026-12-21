import * as ort from './stems-engine/ort.wasm.min.mjs';
import { separateTracks } from './stems-engine/apply.js';
import './dsp.js';

ort.env.wasm.wasmPaths = new URL('./stems-engine/', self.location.href).href;

self.onmessage = async ({data: {channels: channelData, singleThread}}) => {
  try {
    ort.env.wasm.numThreads = !singleThread && self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    const response = await fetch('./stems-engine/htdemucs.onnx');
    if (!response.ok) throw new Error('Could not read the bundled Demucs model.');
    const weights = await response.arrayBuffer();
    self.postMessage({type:'starting'});
    const session = await ort.InferenceSession.create(weights, {executionProviders:['wasm']});
    const model = {
      sources: ['drums','bass','other','vocals'], samplerate: 44100, segment: 7.8,
      validLength() { return Math.floor(this.samplerate * this.segment); },
      async forward(mix, spectrum) {
        const feeds = {};
        [mix, spectrum].forEach((input,i) => { feeds[session.inputNames[i]] = new ort.Tensor('float32', input.data, input.shape); });
        const result = await session.run(feeds);
        const [x, time] = session.outputNames.map(name => result[name]);
        return {outX:{data:x.data, shape:x.dims}, outXt:{data:time.data, shape:time.dims}};
      }
    };
    const tracks = await separateTracks(model, {channelData, sampleRate:44100}, (step,total) =>
      self.postMessage({type:'progress', step, total}));
    const vocals = tracks.vocals.channelData.map(samples => samples.slice());
    const backing = tracks.drums.channelData.map((samples,c) => {
      const bass = tracks.bass.channelData[c], other = tracks.other.channelData[c];
      return samples.map((drum,i) => drum + bass[i] + other[i]);
    });
    // Retain the balance between stems when a model estimate exceeds full scale.
    const channels = [...backing,...vocals];
    let peak = 1;
    for (const channel of channels) for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]));
    if (peak > 1) for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] /= peak;
    self.postMessage({type:'guide'});
    const notes = self.VocalDSP().analyze(vocals, 44100).notes;
    self.postMessage({type:'done', vocals, backing, notes}, [...vocals,...backing].map(c => c.buffer));
  } catch (error) { self.postMessage({type:'failed', message:String(error.message || error)}); }
};
