'use strict';

const coverStems = (() => {
  let current = null, monitor = null, job = null;
  const parts = ['backing', 'vocals'];
  function pauseAuditions() {
    for (const part of parts) $(part + '-audio').pause();
  }
  function stopJob(message) {
    job?.worker?.terminate();
    job = null;
    $('cancel-split').hidden = $('split-progress').hidden = true;
    $('split-status').textContent = message;
  }

  function showResult(data, name) {
    const result = {name, notes:data.notes, urls:{}};
    try {
      for (const part of parts) {
        const channels = data[part];
        result[part] = audioBuffer(channels, 44100);
        result.urls[part] = URL.createObjectURL(new Blob([dsp.encodeWav(channels, 44100)], {type:'audio/wav'}));
      }
    } catch (error) {
      Object.values(result.urls).forEach(url => URL.revokeObjectURL(url));
      throw error;
    }
    pauseAuditions();
    for (const part of parts) {
      const link = $(part + '-save');
      $(part + '-audio').src = link.href = result.urls[part];
      link.download = name + '-' + part + '.wav';
      if (current) URL.revokeObjectURL(current.urls[part]);
    }
    current = result;
    $('stem-melody').hidden = true;
    $('edit-guide').setAttribute('aria-expanded', 'false');
    $('melody-notes').replaceChildren();
    $('stem-song').textContent = name;
    $('stem-results').hidden = false;
    stopJob('Both tracks are ready · ' + clock(result.backing.duration));
  }

  async function split(file) {
    if (!file) return;
    stopJob('Reading ' + file.name + '…');
    const active = {};
    job = active;
    const progress = $('split-progress');
    progress.removeAttribute('value');
    progress.hidden = $('cancel-split').hidden = false;
    try {
      const context = new OfflineAudioContext(2, 1, 44100);
      let song = await context.decodeAudioData(await file.arrayBuffer());
      if (job !== active) return;
      if (song.numberOfChannels > 2) {
        const mixer = new OfflineAudioContext(2, song.length, 44100);
        const mix = mixer.createBufferSource();
        mix.buffer = song; mix.connect(mixer.destination); mix.start();
        song = await mixer.startRendering();
      }
      if (job !== active) return;
      const channels = [song.getChannelData(0).slice(),song.getChannelData(Math.min(1, song.numberOfChannels - 1)).slice()];
      const worker = new Worker('./stems-worker.js', {type:'module'});
      active.worker = worker;
      $('split-status').textContent = 'Loading the local separation model…';
      worker.onerror = () => {
        if (job === active) stopJob('Could not start the separation engine. Reopen the Windows app or check that the local server has its model files.');
      };
      worker.onmessage = ({data}) => {
        if (job !== active) return;
        if (data.type === 'starting') {
          $('split-status').textContent = 'Starting the separation engine…';
        } else if (data.type === 'progress') {
          progress.max = data.total; progress.value = data.step;
          $('split-status').textContent = 'Separating ' + file.name + ' · ' + Math.round(100 * data.step / data.total) + '%';
        } else if (data.type === 'guide') {
          $('split-status').textContent = 'Finding the original vocal melody…';
        } else if (data.type === 'done') {
          try { showResult(data, file.name.replace(/\.[^.]+$/, '') || file.name); }
          catch { stopJob('There was not enough memory for the separated tracks. Try a shorter song.'); }
        } else if (data.type === 'failed') {
          stopJob('Extraction failed. ' + data.message);
        }
      };
      // WebView2's embedded origin cannot reliably initialize nested WASM pthread workers.
      worker.postMessage({channels, singleThread: Boolean(window.chrome?.webview)}, channels.map(c => c.buffer));
    } catch {
      if (job === active) stopJob('Could not read this song. Choose a supported audio file such as WAV or MP3.');
    }
  }
  $('pick-song').onclick = () => $('song-file').click();
  $('song-file').onchange = event => { split(event.target.files[0]); event.target.value = ''; };
  $('cancel-split').onclick = () => stopJob('Extraction canceled. Choose a song to try again.');
  for (const part of parts) $(part + '-audio').onplay = () => {
    if ($('stems-panel').hidden) { $(part + '-audio').pause(); return; }
    $(parts.find(other => other !== part) + '-audio').pause();
  };
  $('record-with-song').onclick = () => {
    if (!current) return;
    monitor = current;
    $('monitor-song').textContent = 'Headphone mix · ' + current.name;
    $('monitor-panel').hidden = false;
    $('monitor-backing').checked = true;
    $('monitor-guide').checked = false;
    $('tab-record').click();
  };
  $('edit-guide').onclick = () => {
    if (!current) return;
    const panel = $('stem-melody'), list = $('melody-notes');
    panel.hidden = !panel.hidden;
    $('edit-guide').setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden || list.childElementCount) return;
    $('melody-hint').textContent = current.notes.length ? 'Choose a note to hear the original vocal from that point.' : 'No stable vocal notes were detected.';
    const fragment = document.createDocumentFragment();
    for (const note of current.notes) {
      const button = document.createElement('button');
      button.className = 'guide-note';
      button.textContent = nameOf(note.midi) + ' · ' + clock(note.start);
      button.onclick = () => {
        const audio = $('vocals-audio');
        audio.currentTime = note.start;
        audio.play().catch(() => { $('melody-hint').textContent = 'Press Play in the original vocals player to hear this note.'; });
      };
      fragment.append(button);
    }
    list.append(fragment);
  };

  function startMonitor(active) {
    if (!monitor) return;
    const chosen = [];
    if ($('monitor-backing').checked) chosen.push('backing');
    if ($('monitor-guide').checked) chosen.push('vocals');
    if (!chosen.length) return;
    active.guide = monitor.notes;
    const context = active.context;
    active.monitorGain = context.createGain();
    active.monitorGain.gain.value = 0.7;
    active.monitorGain.connect(context.destination);
    active.monitorSources = [];
    const start = context.currentTime;
    for (const part of chosen) {
      const player = context.createBufferSource();
      player.buffer = monitor[part];
      player.connect(active.monitorGain);
      active.monitorSources.push(player);
      player.start(start);
    }
  }
  function stopMonitor(active) {
    for (const player of active.monitorSources || []) { player.stop(); player.disconnect(); }
    active.monitorSources = [];
    active.monitorGain?.disconnect();
  }
  window.addEventListener('pagehide', () => { pauseAuditions(); if (job) stopJob('Extraction stopped.'); });
  return {pauseAuditions, startMonitor, stopMonitor};
})();
