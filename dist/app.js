'use strict';
const $ = id => document.getElementById(id);
const dsp = VocalDSP();
const paths = {
  mic:'<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/>',
  record:'<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none"/>',
  stop:'<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" stroke="none"/>',
  next:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  keyboard:'<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 10h.1m3.7 0h.1m3.7 0h.1m3.7 0h.1M7 14h10"/>',
  upload:'<path d="M12 15V3m-4 4 4-4 4 4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  download:'<path d="M12 3v12m-4-4 4 4 4-4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  timeline:'<path d="M3 3v17h18M6 14h4m1-5h4m1-3h4"/>',
  sliders:'<path d="M5 3v5m0 4v9m7-18v11m0 4v3m7-18v3m0 4v11M2 9h6m1 6h6m1-8h6"/>',
  contour:'<path d="m1 15 4-2 3 3 4-10 4 9 3-5 4 2"/>',
  minus:'<path d="M5 12h14"/>',plus:'<path d="M5 12h14M12 5v14"/>',
  fit:'<path d="M3 8V4h5m8 0h5v4m0 8v4h-5m-8 0H3v-4"/>',
  play:'<path d="m7 4 13 8-13 8Z" fill="currentColor" stroke-width="0"/>',
  pause:'<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  rewind:'<path d="M5 5v14m14-14L8 12l11 7z"/>',
  loop:'<path d="m16 2 4 4-4 4M4 12V9a3 3 0 0 1 3-3h13M8 22l-4-4 4-4m12-2v3a3 3 0 0 1-3 3H4"/>',
  chevron:'<path d="m6 9 6 6 6-6"/>',
  tune:'<path d="M3 14h3l3-8 4 13 3-9 2 4h3"/>',
  history:'<path d="M3 4v5h5M4 9a8 8 0 1 1-.2 6M12 7v5l3 2"/>',
  undo:'<path d="m8 5-5 5 5 5m-5-5h10a6 6 0 0 1 6 6v2"/>',
  redo:'<path d="m16 5 5 5-5 5m5-5H11a6 6 0 0 0-6 6v2"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>'
};
function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';
}
document.querySelectorAll('[data-icon]').forEach(el => el.outerHTML = icon(el.dataset.icon));
const names = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const nameOf = midi => names[Math.round(midi) % 12] + (Math.floor(Math.round(midi) / 12) - 1);
const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const clock = seconds => {
  const ticks = Math.max(0, Math.floor(seconds * 100 + 0.00001));
  return String(Math.floor(ticks / 6000)).padStart(2,'0') + ':' + String(Math.floor(ticks / 100) % 60).padStart(2,'0') + '.' + String(ticks % 100).padStart(2,'0');
};
for (let midi = 24; midi <= 96; midi++) $('target').add(new Option(nameOf(midi), midi));
const keys = new Map();
const roots = ['C','C♯ / D♭','D','D♯ / E♭','E','F','F♯ / G♭','G','G♯ / A♭','A','A♯ / B♭','B'];
for (const scale of ['major', 'minor']) {
  const group = document.createElement('optgroup');
  group.label = scale === 'major' ? 'Major keys' : 'Natural minor keys';
  roots.forEach((rootName, root) => {
    const value = scale + '-' + root;
    const label = rootName + ' ' + scale;
    keys.set(value, { root, scale, label });
    group.append(new Option(label, value));
  });
  $('song-key').append(group);
}

let track = null, worker = null, pendingWorker = null, loadId = 0;
let selection = {start:0,end:0,target:60,median:0}, edits = [], redoStack = [];
let mode = 'original', zoom = 1, viewStart = 0, loop = false, busy = true;
let audioContext, source = null, playTime = 0, offset = 0, frameId = 0, version = 0;
let gesture = null, geometry = {}, noticeTimer;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
function notify(message, persist = false) {
  clearTimeout(noticeTimer);
  $('notice').textContent = message;
  $('notice').hidden = !message;
  if (!persist) noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 5500);
}
function workerMain() {
  const engine = VocalDSP();
  let channels, rate, analysis;
  self.onmessage = ({data}) => {
    try {
      if (data.type === 'analyze') {
        channels = data.channels; rate = data.rate;
        analysis = engine.analyze(channels, rate, fraction => self.postMessage({type:'progress',fraction}));
        self.postMessage({type:'analysis',analysis});
      } else {
        const keyEdits = data.key ? engine.keyCorrections(analysis, data.key.root, data.key.scale) : [];
        const rendered = engine.render(channels, rate, analysis, keyEdits.concat(data.edits));
        const measured = engine.analyze(rendered, rate);
        self.postMessage({type:'render', channels:rendered, measured, version:data.version}, rendered.map(c => c.buffer));
      }
    } catch (error) { self.postMessage({type:'error', message:error.message}); }
  };
}
const workerURL = URL.createObjectURL(new Blob([VocalDSP.toString(),'\n(',workerMain.toString(),')();'],{type:'text/javascript'}));
function audioBuffer(channels,rate) {
  const buffer = new AudioBuffer({numberOfChannels:channels.length,length:channels[0].length,sampleRate:rate});
  channels.forEach((c,i) => buffer.copyToChannel(c,i));
  return buffer;
}
function setBusy(message) {
  busy = Boolean(message);
  $('busy').textContent = message;
  $('busy').hidden = !busy;
  syncControls();
}
function syncControls() {
  const disabled = busy || !track;
  $('song-key').disabled = busy;
  for (const id of ['play','rewind','export','original','loop','zoom-in','zoom-out','fit','start','end','strength','target','down','up']) $(id).disabled = disabled;
  $('apply').disabled = disabled || !selection.median || Number($('strength').value) === 0;
  $('tuned').disabled = disabled || !track?.tuned;
  $('undo').disabled = disabled || !edits.length;
  $('redo').disabled = disabled || !redoStack.length;
  $('zoom-out').disabled ||= zoom <= 1;
  $('zoom-in').disabled ||= zoom >= maxZoom();
  $('up').disabled ||= selection.target >= 96;
  $('down').disabled ||= selection.target <= 24;
  $('loop').setAttribute('aria-pressed',String(loop));
  for (const id of ['original','tuned']) $(id).setAttribute('aria-pressed',String(mode === id));
  $('zoom-level').textContent = Number(zoom.toFixed(1)) + '×';
}
function maxZoom() { return track ? Math.max(1,track.analysis.duration / 0.75) : 1; }
function setMode(value) {
  const playing = !!source;
  pause(); mode = value; syncControls(); draw();
  if (playing) startPlayback();
}
function position() {
  if (!source) return offset;
  const time = offset + audioContext.currentTime - playTime;
  if (loop && time >= selection.end) return selection.start + (time - selection.start) % (selection.end - selection.start);
  return Math.min(track.analysis.duration,time);
}
function pause() {
  if (source) {
    offset = position();
    source.onended = null; source.stop(); source.disconnect(); source = null;
  }
  cancelAnimationFrame(frameId);
  $('play').innerHTML = icon('play'); $('play').setAttribute('aria-label','Play');
}
async function startPlayback() {
  if (busy || !track || source) return;
  audioContext ||= new AudioContext();
  const startingTrack = track;
  try {
    await audioContext.resume();
    if (source || busy || track !== startingTrack || $('editor-panel').hidden) return;
    if (loop && (offset < selection.start || offset >= selection.end)) offset = selection.start;
    if (offset >= track.analysis.duration - 0.001) offset = 0;
    source = audioContext.createBufferSource();
    source.buffer = mode === 'tuned' && track.tuned ? track.tuned : track.original;
    source.loop = loop; source.loopStart = selection.start; source.loopEnd = selection.end;
    source.connect(audioContext.destination); playTime = audioContext.currentTime;
    source.onended = () => {
      if (source) source.disconnect();
      source = null; offset = track.analysis.duration; pause(); draw();
    };
    source.start(0,offset);
    $('play').innerHTML = icon('pause'); $('play').setAttribute('aria-label','Pause');
    let last = 0;
    function animate(now) {
      if (!source) return;
      if (now - last > 30) { draw(); last = now; }
      frameId = requestAnimationFrame(animate);
    }
    frameId = requestAnimationFrame(animate);
  } catch { pause(); notify('Playback could not start. Check the audio output and press Play again.'); }
}
function seek(value, follow = true) {
  const playing = !!source; pause();
  offset = clamp(value,0,track.analysis.duration);
  if (follow && (offset < viewStart || offset > viewStart + span())) viewStart = clamp(offset - span()/2,0,track.analysis.duration - span());
  draw(); if (playing) startPlayback();
}
function togglePlayback() { if (source) {pause();draw();} else startPlayback(); }
function toggleLoop() {
  if (busy || !track) return;
  const playing = !!source; pause(); loop = !loop; syncControls();
  if (loop) offset = selection.start;
  draw(); if (playing) startPlayback();
}
function medianIn(start,end,analysis = track.analysis) {
  const {pitches,hop} = analysis;
  const first = Math.max(0,Math.ceil(start/hop - 0.5)), last = Math.min(pitches.length,Math.ceil(end/hop - 0.5));
  const voiced = pitches.slice(first,last).filter(x => x > 0).sort();
  if (voiced.length) return voiced[voiced.length >> 1];
  return end - start < hop ? pitches[Math.min(pitches.length-1,Math.floor((start+end)/2/hop))] || 0 : 0;
}
function selectRange(start,end,target, jump = true) {
  const duration = track.analysis.duration;
  start = clamp(start,0,Math.max(0,duration - 0.01));
  end = clamp(end,Math.min(duration,start + 0.01),duration);
  const median = medianIn(start,end);
  selection = {start,end,median,target:clamp(target ?? (median ? Math.round(median) : 60),24,96)};
  $('start').value = Number(start.toFixed(4)); $('end').value = Number(end.toFixed(4));
  $('start').max = duration; $('end').max = duration;
  $('target').value = selection.target;
  $('detected').textContent = median ? nameOf(median) : '—';
  $('freq').textContent = median ? dsp.toHz(median).toFixed(1) + ' Hz' : 'Unvoiced';
  if (jump) seek(start); else draw();
  drawMini(); syncControls();
}
function setTarget(value) {
  selection.target = clamp(Number(value),24,96);
  $('target').value = selection.target;
  syncControls();
}
function drawHistory() {
  $('count').textContent = edits.length;
  const list = $('history-list'); list.replaceChildren();
  if (!edits.length) {
    const empty = document.createElement('div'); empty.className = 'empty';
    empty.innerHTML = icon('tune') + '<span>Your applied corrections will appear here.</span>'; list.append(empty); return;
  }
  edits.slice().reverse().forEach(edit => {
    if (edit.kind === 'key') {
      const row = document.createElement('div');
      row.className = 'history-row key-history';
      const badge = document.createElement('b');
      badge.className = 'history-note';
      badge.textContent = keys.get(edit.key)?.label || 'Off';
      row.append(badge, document.createTextNode('Whole-vocal auto-tune'));
      list.append(row);
      return;
    }
    const row = document.createElement('button'); row.className = 'history-row';
    row.innerHTML = '<b class="history-note">' + nameOf(edit.target) + '</b><span>' + clock(edit.start) + ' – ' + clock(edit.end) + '</span><small>' + edit.strength + '% strength</small>';
    row.onclick = () => { if (!busy) { selectRange(edit.start,edit.end,edit.target); setStrength(edit.strength); } };
    list.append(row);
  });
}
function setStrength(value) {
  $('strength').value = value; $('amount').value = value + '%';
  $('strength').style.setProperty('--amount', value + '%'); syncControls();
}
function historyKey(history) {
  return history.findLast(edit => edit.kind === 'key')?.key || '';
}
function showKeyStatus() {
  const key = keys.get($('song-key').value);
  let message = 'Choose a key for this vocal and future imports.';
  if (key && track) {
    const count = track.analysis.notes.length;
    message = count ? count + ' detected ' + (count === 1 ? 'note' : 'notes') + ' tuned to ' + key.label + '. Manual edits take priority.'
      : 'No stable notes in this take. The next import will use ' + key.label + '.';
  }
  $('key-status').textContent = message;
}
function renderEdits(next, nextRedo, cursor = selection.start) {
  if (!track || busy) return;
  pause(); version++;
  const previousKey = historyKey(edits), keyValue = historyKey(next), key = keys.get(keyValue);
  const manual = next.filter(edit => edit.kind !== 'key');
  function commit(buffer, measured) {
    track.tuned = buffer; track.measured = measured;
    edits = next; redoStack = nextRedo; mode = buffer ? 'tuned' : 'original'; offset = cursor;
    $('song-key').value = keyValue;
    if (keyValue !== previousKey) {
      const soundingPitch = medianIn(selection.start, selection.end, measured || track.analysis);
      if (soundingPitch) setTarget(Math.round(soundingPitch));
    }
    updateBounds(); drawHistory(); setBusy(''); showKeyStatus(); draw();
  }
  if (!manual.length && !(key && track.analysis.notes.length)) {
    commit(null, null); return;
  }
  const message = key ? 'Tuning vocal to ' + key.label + '…' : 'Rendering correction…';
  setBusy(message);
  if (keyValue !== previousKey) $('key-status').textContent = message;
  const id = version;
  const activeWorker = worker;
  function failed(message) {
    $('song-key').value = historyKey(edits);
    showKeyStatus(); setBusy(''); notify(message, true);
  }
  activeWorker.onmessage = ({data}) => {
    if (activeWorker !== worker || id !== version) return;
    if (data.type === 'error') { failed('Correction failed: ' + data.message); return; }
    if (data.type !== 'render' || data.version !== id) return;
    try {
      commit(audioBuffer(data.channels,track.original.sampleRate), data.measured);
    } catch { failed('There was not enough memory to render this recording. Try a shorter take.'); }
  };
  activeWorker.onmessageerror = () => { if (id === version) failed('Could not read the rendered audio. Try a shorter take.'); };
  activeWorker.onerror = () => { if (id === version) failed('Audio processing failed. Please reimport the recording.'); };
  activeWorker.postMessage({type:'render', key, edits:manual, version:id});
}
function applySongKey() {
  const key = $('song-key').value;
  if (track && !busy && key !== historyKey(edits)) {
    renderEdits([...edits, {kind:'key', key}], [], position());
  }
}
$('song-key').onchange = applySongKey;
function applyEdit() {
  if ($('apply').disabled) return;
  renderEdits([...edits,{start:selection.start,end:selection.end,target:selection.target,strength:Number($('strength').value)}],[]);
}
function undo() { if (!$('undo').disabled) renderEdits(edits.slice(0,-1),[...redoStack,edits[edits.length-1]]); }
function redo() { if (!$('redo').disabled) renderEdits([...edits,redoStack[redoStack.length-1]],redoStack.slice(0,-1)); }
function beginLoad() {
  const id = ++loadId; version++;
  if (pendingWorker) { pendingWorker.terminate(); pendingWorker = null; }
  pause(); notify(''); setBusy('Reading audio…'); return id;
}
function failedLoad(message) {
  if (track) $('song-key').value = historyKey(edits);
  showKeyStatus(); setBusy(''); notify(message,true);
}
function loadBuffer(original,name,demo,id,guide = null) {
  const nextWorker = new Worker(workerURL);
  pendingWorker = nextWorker;
  const fail = message => {
    if (id !== loadId) return;
    if (pendingWorker === nextWorker) { nextWorker.terminate(); pendingWorker = null; }
    failedLoad(message);
  };
  nextWorker.onerror = e => fail('Audio processing failed. ' + (e.message || 'Please reimport the recording.'));
  nextWorker.onmessage = ({data}) => {
    if (id !== loadId) return;
    if (data.type === 'error') {fail('Analysis failed: ' + data.message);return;}
    if (data.type === 'progress') { $('busy').textContent = 'Analyzing vocal… ' + Math.round(data.fraction * 100) + '%';return; }
    if (data.type !== 'analysis') return;
    if (worker) worker.terminate();
    worker = nextWorker; pendingWorker = null;
    track = {original,analysis:data.analysis,name,tuned:null,guide};
    $('guide-row').hidden = !guide?.length;
    $('show-guide').checked = true;
    edits = []; redoStack = []; mode = 'original'; zoom = 1; viewStart = 0; loop = false; offset = 0;
    $('track-name').textContent = name; $('track-name').title = name;
    const channelLabel = original.numberOfChannels === 1 ? 'Mono' : original.numberOfChannels === 2 ? 'Stereo' : original.numberOfChannels + ' channels';
    $('track-meta').textContent = (demo ? 'Demo take · ' : '') + channelLabel + ' · ' + Number((original.sampleRate/1000).toFixed(2)) + ' kHz';
    $('duration').textContent = clock(original.duration);
    $('wave').setAttribute('aria-valuemax',original.duration);
    setBusy(''); setStrength(100); drawHistory(); updateBounds();
    const first = demo ? data.analysis.notes.find(n => n.midi === 67 && n.end-n.start > .3) : data.analysis.notes[0];
    selectRange(first?.start || 0,first?.end ?? Math.min(1,original.duration),first?.midi,demo);
    if ($('song-key').value) applySongKey(); else showKeyStatus();
    if (!data.analysis.pitches.some(x => x > 0)) notify('No stable vocal pitch was detected. Try an isolated, clearly sung vocal.',true);
  };
  const channels = Array.from({length:original.numberOfChannels},(_,c) => original.getChannelData(c).slice());
  setBusy('Analyzing vocal…');
  nextWorker.postMessage({type:'analyze',channels,rate:original.sampleRate},channels.map(c => c.buffer));
}
async function importFile(file) {
  if (!file) return;
  const id = beginLoad();
  try {
    const bytes = await file.arrayBuffer();
    if (id !== loadId) return;
    let rate = 48000;
    // Keep the source sample rate for ordinary RIFF/WAVE files.
    const view = new DataView(bytes);
    if (bytes.byteLength >= 44 && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57415645) {
      for (let i = 12; i + 16 <= bytes.byteLength;) {
        if (view.getUint32(i) === 0x666d7420) {rate = clamp(view.getUint32(i+12,true),8000,96000);break;}
        const size = view.getUint32(i+4,true); i += 8 + size + size % 2;
      }
    }
    const decoded = await new OfflineAudioContext(1,1,rate).decodeAudioData(bytes);
    if (id === loadId) loadBuffer(decoded,file.name,false,id);
  } catch { if (id === loadId) failedLoad('This file could not be decoded. Choose a WAV, MP3, or another supported audio format.'); }
}
function exportAudio() {
  if ($('export').disabled) return;
  const buffer = track.tuned || track.original;
  const channels = Array.from({length:buffer.numberOfChannels},(_,c) => buffer.getChannelData(c));
  const url = URL.createObjectURL(new Blob([dsp.encodeWav(channels,buffer.sampleRate)],{type:'audio/wav'}));
  const a = document.createElement('a'); a.href = url; a.download = track.name.replace(/\.[^.]+$/,'') + (edits.length ? '-tuned' : '-original') + '.wav';
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url),30000);
}

function surface(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const ratio = Math.min(window.devicePixelRatio || 1,2);
  const pw = Math.max(1,Math.round(w*ratio)), ph = Math.max(1,Math.round(h*ratio));
  if (canvas.width !== pw || canvas.height !== ph) {canvas.width = pw;canvas.height = ph;}
  const ctx = canvas.getContext('2d'); ctx.setTransform(ratio,0,0,ratio,0,0); ctx.clearRect(0,0,w,h);
  return {ctx,w,h};
}
let bounds = [59,71];

// Fine parallel curves describe two crossing sheets, like an engraved sound wave.
function drawStudioArt(canvas) {
  const {ctx, w, h} = surface(canvas);
  if (!w || !h) return;
  const frequency = 7.5 * clamp(w / (h * 2.4), 0.5, 1);
  const sheets = [
    { count: 31, phase: 1.05, baseline: 0.59, color: 'rgba(171, 113, 92, 0.37)' },
    { count: 45, phase: -0.88, baseline: 0.49, color: 'rgba(78, 100, 143, 0.47)' }
  ];
  for (const sheet of sheets) {
    ctx.strokeStyle = sheet.color;
    ctx.lineWidth = 0.8;
    for (let i = 0; i < sheet.count; i++) {
      const v = 2 * i / (sheet.count - 1) - 1;
      ctx.beginPath();
      for (let step = 0; step <= 180; step++) {
        const t = step / 150 - 0.1;
        const phase = (t - 0.5) * frequency + 3.75 + sheet.phase;
        const twist = Math.sin(phase);
        const x = w * (t + 0.061 * v * twist);
        const y = h * (sheet.baseline + 0.18 * Math.sin(phase - 0.15)
          + 0.34 * v * Math.cos(phase + 0.4) + 0.11 * (1 - v * v) * twist);
        if (step === 0) ctx.moveTo(x,y);
        else ctx.lineTo(x,y);
      }
      ctx.stroke();
    }
  }
}
function updateBounds() {
  let lo = 128, hi = 0;
  for (const note of track.analysis.notes) {lo = Math.min(lo,note.midi);hi = Math.max(hi,note.midi);}
  if (lo > hi) for (const pitch of track.analysis.pitches) if (pitch) {lo=Math.min(lo,Math.floor(pitch));hi=Math.max(hi,Math.ceil(pitch));}
  for (const note of track.measured?.notes || []) {lo=Math.min(lo,note.midi);hi=Math.max(hi,note.midi);}
  if ($('show-guide').checked) for (const note of track.guide || []) {
    if (note.start >= track.original.duration) break;
    lo=Math.min(lo,note.midi);hi=Math.max(hi,note.midi);
  }
  if (lo > hi) {lo=60;hi=69;}
  const extra = Math.max(0,9 - (hi-lo));
  bounds = [Math.floor(lo-extra/2)-1,Math.ceil(hi+extra/2)+1];
}
const span = () => track.analysis.duration/zoom;
function drawWave() {
  const {ctx,w,h} = surface($('wave'));
  const {peaks,duration} = track.analysis;
  const pos = position()/duration*w;
  let max = 0.0001;
  for (const val of peaks) max = Math.max(val,max);
  ctx.fillStyle='#d6deea';ctx.fillRect(0,h/2,w,1);
  for (let x=1;x<w;x+=3) {
    const first = Math.floor(x/w*peaks.length), last = Math.min(peaks.length,Math.ceil((x+3)/w*peaks.length));
    let amp=0;
    for (let i=first;i<last;i++) amp=Math.max(amp,peaks[i]);
    const height=Math.max(2,(amp/max)**0.82*(h-6));
    ctx.fillStyle=x<=pos?'#455f87':'#a3b4cb';
    ctx.fillRect(x,(h-height)/2,1.7,height);
  }
  ctx.fillStyle='#99563e';ctx.fillRect(Math.min(w-1,pos),1,1,h-2);
  if (zoom > 1) {
    ctx.fillStyle='#8a9fc429';ctx.fillRect(viewStart/duration*w,0,span()/duration*w,h);
    ctx.strokeStyle='#7389a8';ctx.strokeRect(viewStart/duration*w+.5,.5,span()/duration*w-1,h-1);
  }
  $('wave').setAttribute('aria-valuenow',position().toFixed(2));
}
function drawMini() {
  if (!track) return;
  const {ctx,w,h}=surface($('mini')); if (!w || !h) return;
  const {pitches,hop}=track.analysis;
  ctx.strokeStyle='#587399';ctx.lineWidth=1.4;ctx.beginPath();
  let pen=false;
  for(let x=0;x<w;x++) {
    const at=selection.start + x/w*(selection.end-selection.start);
    const midi=pitches[Math.floor(at/hop)];
    if(!midi) {pen=false;continue;}
    const y=h/2-clamp(midi-selection.median,-1,1)*h*.65;
    if(pen)ctx.lineTo(x,y);else ctx.moveTo(x,y);
    pen=true;
  }
  ctx.stroke();
}
const visibleAnalysis = () => mode==='tuned' && track.measured ? track.measured : track.analysis;
function drawPlot() {
  const {ctx,w,h}=surface($('plot'));
  if(!w || !h) return;
  const [lo,hi]=bounds, left=w<500?46:55, top=27, bottom=h-5;
  const width=w-left, row=(bottom-top)/(hi-lo+1), seconds=span();
  const x=time=>left+(time-viewStart)/seconds*width;
  const y=pitch=>top+(hi-pitch+.5)*row;
  geometry={left,top,width};
  ctx.fillStyle='#f4f6fa';ctx.fillRect(0,0,w,h);
  ctx.font='11px Consolas, monospace';ctx.textBaseline='middle';
  for(let midi=lo;midi<=hi;midi++) {
    const line=y(midi)-row/2, sharp=names[midi%12].includes('♯');
    ctx.fillStyle=sharp?'#f3f6fa':'#ffffff';ctx.fillRect(left,line,width,row);
    ctx.fillStyle=sharp?'#e9edf4':'#fafbfc';ctx.fillRect(0,line,left-1,row);
    if(sharp) {ctx.fillStyle='#53617a';ctx.fillRect(0,line+row*.18,Math.min(12,left*.22),row*.65);}
    ctx.fillStyle='#d8dee8';ctx.fillRect(0,Math.round(line),w,.7);
    if(row>=15 || (row>=9 && !sharp) || midi%12===0) {
      ctx.textAlign='right';ctx.fillStyle=sharp?'#536379':'#374762';ctx.fillText(nameOf(midi),left-9,y(midi));
    }
  }
  const rawStep=seconds/Math.max(3,width/76), power=10**Math.floor(Math.log10(rawStep));
  const unit=([1,2,2.5,5,10].find(v=>v*power>=rawStep)||10)*power;
  ctx.textAlign='left';ctx.fillStyle='#556479';
  for(let t=Math.ceil(viewStart/unit-1e-8)*unit;t<viewStart+seconds+1e-6;t+=unit) {
    const px=x(t);ctx.fillStyle='#c8d1e0';ctx.fillRect(Math.round(px),top,1,bottom-top);
    ctx.fillStyle='#57657b';if(px<w-24)ctx.fillText((+t.toFixed(2))+'s',px+5,top/2);
    ctx.fillStyle='#e3e8f0';ctx.fillRect(Math.round(px+unit/seconds*width/2),top,1,bottom-top);
  }
  ctx.fillStyle='#536379';ctx.fillText('NOTE',7,top/2);
  ctx.save();ctx.beginPath();ctx.rect(left,0,width,h);ctx.clip();
  const a=gesture?.dragged?Math.min(gesture.anchor,gesture.current):selection.start;
  const b=gesture?.dragged?Math.max(gesture.anchor,gesture.current):selection.end;
  const xa=x(a),xb=x(b);
  ctx.fillStyle='#e8b49a29';ctx.fillRect(xa,top,xb-xa,bottom-top);
  ctx.strokeStyle='#ad674eaa';ctx.lineWidth=1;ctx.setLineDash([3,4]);
  ctx.beginPath();ctx.moveTo(xa,top);ctx.lineTo(xa,bottom);ctx.moveTo(xb,top);ctx.lineTo(xb,bottom);ctx.stroke();ctx.setLineDash([]);
  ctx.fillStyle='#ac6349';ctx.fillRect(xa,top-2,Math.max(1,xb-xa),2);
  const {notes,pitches,hop}=visibleAnalysis(), viewEnd=viewStart+seconds;
  for(const note of notes) {
    if(note.end<viewStart) continue;
    if(note.start>viewEnd) break;
      const {start:s,end:e,midi}=note, cy=y(midi);
      const px=Math.max(left-4,x(s)+.5), pw=Math.max(1,Math.min(w+4,x(e)-.5)-px);
      const selected=s<b-.001 && e>a+.001, bh=Math.max(3,row*.76);
      ctx.beginPath();ctx.roundRect(px,cy-bh/2,pw,bh,Math.min(4,pw/2,bh/2));
      ctx.fillStyle=selected?'#f2cbb7':'#cbd8ed';ctx.fill();
      ctx.strokeStyle=selected?'#ab644a':'#879dbc';ctx.stroke();
      if(pw>28 && row>11 && cy-row*.65>top+4) {
        ctx.font='10px Consolas, monospace';ctx.fillStyle=selected?'#884931':'#4d6384';ctx.fillText(nameOf(midi),px+2,cy-row*.76);
      }
  }
  const first=Math.max(0,Math.floor(viewStart/hop)-1), last=Math.min(pitches.length,Math.ceil(viewEnd/hop)+1);
  ctx.lineWidth=1.65;ctx.strokeStyle='#364f78';ctx.lineJoin='round';ctx.beginPath();
  let pen=false;
  // Group dense frames by screen column while retaining breaks at breaths.
  const skip=Math.max(1,Math.floor((last-first)/(width*2)));
  for(let i=first;i<last;i+=skip) {
    const t=(i+.5)*hop,p=pitches[i];if(!p){pen=false;continue;}
    const px=x(t),py=y(p);
    if(pen)ctx.lineTo(px,py);else ctx.moveTo(px,py);
    pen=true;
  }
  ctx.stroke();
  if ($('show-guide').checked && track.guide) {
    ctx.strokeStyle='#327266';ctx.lineWidth=2;ctx.setLineDash([5,3]);ctx.beginPath();
    for (const note of track.guide) {
      if (note.end < viewStart) continue;
      if (note.start > viewEnd) break;
      ctx.moveTo(x(note.start), y(note.midi));ctx.lineTo(x(note.end), y(note.midi));
    }
    ctx.stroke();ctx.setLineDash([]);
  }
  const head=x(position());
  ctx.fillStyle='#994f37';ctx.fillRect(Math.round(head),top-8,1,bottom-top+8);
  ctx.beginPath();ctx.moveTo(head-4,top-15);ctx.lineTo(head+4,top-15);ctx.lineTo(head+4,top-10);ctx.lineTo(head,top-6);ctx.lineTo(head-4,top-10);ctx.closePath();ctx.fill();
  ctx.restore();
}
function draw() {
  if(!track)return;
  if(source && zoom>1 && (position()<viewStart || position()>viewStart+span())) viewStart=clamp(position()-span()*.1,0,track.analysis.duration-span());
  drawWave();drawPlot();$('clock').textContent=clock(position());
}
function changeZoom(value) {
  if(!track || busy)return;
  const focus=clamp(position(),viewStart,viewStart+span());
  zoom=clamp(value,1,maxZoom());viewStart=clamp(focus-span()/2,0,track.analysis.duration-span());
  draw();syncControls();
}
function plotTime(event) {
  const rect=$('plot').getBoundingClientRect();
  return clamp(viewStart+(event.clientX-rect.left-geometry.left)/geometry.width*span(),viewStart,Math.min(track.analysis.duration,viewStart+span()));
}
$('plot').onpointerdown=event=>{
  if(!track || busy || event.button!==0 || event.clientX-$('plot').getBoundingClientRect().left<geometry.left)return;
  const time=plotTime(event);
  if(event.clientY-$('plot').getBoundingClientRect().top<geometry.top){seek(time);return;}
  gesture={anchor:time,current:time,clientX:event.clientX,dragged:false,id:event.pointerId};
  $('plot').setPointerCapture(event.pointerId);
};
$('plot').onpointermove=event=>{
  if(!gesture || gesture.id!==event.pointerId)return;
  gesture.current=plotTime(event);gesture.dragged ||= Math.abs(event.clientX-gesture.clientX)>3;drawPlot();
};
$('plot').onpointerup=event=>{
  if(!gesture || gesture.id!==event.pointerId)return;
  const {anchor,dragged}=gesture;gesture=null;
  const time=plotTime(event);
  if(dragged)selectRange(Math.min(anchor,time),Math.max(anchor,time));
  else {
    const note=visibleAnalysis().notes.find(n=>n.start<=time && time<=n.end);
    if(note)selectRange(note.start,note.end,note.midi);
    else selectRange(time,Math.min(time+.2,track.analysis.duration));
  }
};
$('plot').onpointercancel=()=>{gesture=null;draw();};
$('wave').onclick=e=>{if(track && !busy)seek((e.clientX-$('wave').getBoundingClientRect().left)/$('wave').clientWidth*track.analysis.duration);};
$('wave').onkeydown=e=>{
  if(!track || busy || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();e.stopPropagation();
  seek(e.key==='Home'?0:e.key==='End'?track.analysis.duration:position()+(e.key==='ArrowLeft'?-.25:.25));
};
$('zoom-in').onclick=()=>changeZoom(zoom*2);$('zoom-out').onclick=()=>changeZoom(zoom/2);$('fit').onclick=()=>changeZoom(1);
$('play').onclick=togglePlayback;$('rewind').onclick=()=>{if(loop){loop=false;syncControls();}seek(0);};$('loop').onclick=toggleLoop;
$('original').onclick=()=>setMode('original');$('tuned').onclick=()=>setMode('tuned');
$('up').onclick=()=>setTarget(selection.target+1);$('down').onclick=()=>setTarget(selection.target-1);
$('target').onchange=()=>setTarget($('target').value);$('strength').oninput=e=>setStrength(e.target.value);
for(const id of ['start','end']) $(id).onchange=()=>{
  const value=$(id).valueAsNumber;
  if(!Number.isFinite(value)){$(id).value=selection[id];return;}
  const start=id==='start'?clamp(value,0,Math.max(0,selection.end-.01)):selection.start;
  const end=id==='end'?clamp(value,Math.min(track.analysis.duration,start+.01),track.analysis.duration):selection.end;
  selectRange(start,end,selection.target);
};
$('apply').onclick=applyEdit;$('undo').onclick=undo;$('redo').onclick=redo;
$('import').onclick=()=>$('file').click();$('file').onchange=e=>{importFile(e.target.files[0]);e.target.value='';};
$('export').onclick=exportAudio;
$('show-guide').onchange=()=>{if(track){updateBounds();draw();}};
$('help').onclick=()=>$('help-dialog').showModal();$('close-help').onclick=()=>$('help-dialog').close();
$('help-dialog').onclick=e=>{if(e.target===$('help-dialog') && (e.offsetX<0 || e.offsetY<0 || e.offsetX>e.target.clientWidth || e.offsetY>e.target.clientHeight))e.target.close();};
let dragDepth=0;
window.addEventListener('dragenter',e=>{if(!$('editor-panel').hidden && e.dataTransfer.types.includes('Files')){e.preventDefault();dragDepth++;document.body.classList.add('dragging');}});
window.addEventListener('dragleave',e=>{if(e.dataTransfer.types.includes('Files') && --dragDepth<=0){dragDepth=0;document.body.classList.remove('dragging');}});
window.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
window.addEventListener('drop',e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();dragDepth=0;document.body.classList.remove('dragging');if(!$('editor-panel').hidden)importFile(e.dataTransfer.files[0]);});
document.addEventListener('keydown',e=>{
  if(!track || busy || $('editor-panel').hidden || $('help-dialog').open || e.altKey || e.target.closest('input,select,textarea,[role="tab"]'))return;
  if((isMac?e.metaKey:e.ctrlKey) && e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();return;}
  if(e.ctrlKey || e.metaKey)return;
  if(e.code==='Space' && !e.target.closest('button')){e.preventDefault();togglePlayback();}
  else if(e.key.toLowerCase()==='l')toggleLoop();
  else if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();setTarget(selection.target+(e.key==='ArrowUp'?1:-1));}
  else if(['ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault();const notes=track.analysis.notes;
    const n=e.key==='ArrowRight'?notes.find(n=>n.start>selection.start+.001):notes.findLast(n=>n.start<selection.start-.001);
    if(n)selectRange(n.start,n.end);
  } else if(e.key==='Enter' && !e.target.closest('button')){e.preventDefault();applyEdit();}
});
new ResizeObserver(()=>{draw();drawMini();}).observe(document.querySelector('.workspace'));
const artObserver = new ResizeObserver(entries => entries.forEach(entry => drawStudioArt(entry.target)));
document.querySelectorAll('.studio-art').forEach(canvas => artObserver.observe(canvas));
drawHistory();
try {
  const id=beginLoad(), demo=makeDemo();loadBuffer(audioBuffer(demo.channels,demo.rate),'Vocal sketch',true,id);
} catch {setBusy('');notify('Audio tools could not start. Open the editor in a current desktop browser.',true);}
