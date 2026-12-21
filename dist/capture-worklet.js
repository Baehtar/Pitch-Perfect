// Buffer small Web Audio render blocks before transferring lossless mono PCM to the editor.
class VocalCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(4096);
    this.used = 0;
    this.stopped = false;
    this.port.onmessage = ({data}) => {
      if (data !== 'stop' || this.stopped) return;
      this.stopped = true;
      this.flush();
      this.port.postMessage('stopped');
    };
  }

  flush() {
    if (!this.used) return;
    const samples = this.used === this.block.length ? this.block : this.block.slice(0, this.used);
    this.port.postMessage(samples, [samples.buffer]);
    this.block = new Float32Array(4096);
    this.used = 0;
  }

  process(inputs) {
    if (this.stopped) return false;
    const input = inputs[0][0];
    if (input) {
      for (let offset = 0; offset < input.length;) {
        const count = Math.min(input.length - offset, this.block.length - this.used);
        this.block.set(input.subarray(offset, offset + count), this.used);
        offset += count;
        this.used += count;
        if (this.used === this.block.length) this.flush();
      }
    }
    // Leave the output silent so the mic cannot feed back into the speakers.
    return true;
  }
}
registerProcessor('vocal-capture', VocalCapture);
