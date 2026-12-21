'use strict';

(() => {
  const tabs = [$('tab-editor'), $('tab-record'), $('tab-stems')];
  let session = null, draft = null, takeNumber = 0, preview = null;
  let previewVersion = 0;

  function renderControls() {
    const phase = session?.phase;
    $('mic-state').textContent = {requesting:'Connecting', recording:'Recording', stopping:'Finishing'}[phase] || 'Idle';
    $('mic-state').classList.toggle('is-live', phase === 'recording');
    $('rec-start').disabled = Boolean(session);
    $('monitor-panel').disabled = Boolean(session);
    $('rec-stop').disabled = !session || phase === 'stopping';
    $('rec-stop').querySelector('span').textContent = phase === 'requesting' ? 'Cancel' : 'Stop';
    $('rec-draft').hidden = !draft;
    $('rec-preview').disabled = $('rec-use').disabled = !draft || Boolean(session);
    $('rec-preview').innerHTML = preview ? icon('stop') + 'Stop preview' : icon('play') + 'Listen back';
    $('rec-preview').setAttribute('aria-pressed', String(Boolean(preview)));
  }

  function stopPreview() {
    previewVersion++;
    if (preview) {
      preview.onended = null;
      if (preview.context.state !== 'closed') {
        try { preview.stop(); } catch { /* A failed preview may never have started. */ }
      }
      preview.disconnect();
      preview = null;
    }
    renderControls();
  }

  function selectTab(index) {
    if (tabs[index].getAttribute('aria-selected') === 'true') return;
    if (index !== 0) pause();
    if (index !== 2) coverStems.pauseAuditions();
    if (index !== 1) {
      stopPreview();
      if (session) stopCapture();
    }
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      $(tab.getAttribute('aria-controls')).hidden = i !== index;
    });
    tabs[index].focus();
    if (index === 0) { draw(); drawMini(); }
  }
  tabs.forEach((tab, index) => {
    tab.onclick = () => selectTab(index);
    tab.onkeydown = event => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const direction = event.key === 'ArrowLeft' ? -1 : 1;
      selectTab(event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + direction + tabs.length) % tabs.length);
    };
  });

  function release(active) {
    coverStems.stopMonitor(active);
    clearTimeout(active.stopTimer);
    if (active.node) {
      active.node.port.onmessage = null;
      active.node.port.close();
      active.node.disconnect();
    }
    active.input?.disconnect();
    active.stream?.getTracks().forEach(track => track.stop());
    if (active.context && active.context.state !== 'closed') {
      active.context.onstatechange = null;
      active.context.close().catch(() => {});
    }
  }

  function finish(active, message) {
    if (session !== active) return;
    session = null;
    release(active);
    if (active.frames) {
      try {
        const buffer = new AudioBuffer({numberOfChannels: 1, length: active.frames, sampleRate: active.context.sampleRate});
        const samples = buffer.getChannelData(0);
        let offset = 0;
        for (const chunk of active.chunks) { samples.set(chunk, offset); offset += chunk.length; }
        draft = {buffer, name: 'Vocal take ' + (++takeNumber), guide: active.guide};
        $('draft-heading').textContent = draft.name;
        $('draft-meta').textContent = clock(buffer.duration) + ' · Mono · ' + (buffer.sampleRate / 1000) + ' kHz';
      } catch {
        message = 'This take was too large to keep in memory. Try a shorter recording.';
      }
    }
    $('rec-clock').textContent = clock(draft?.buffer.duration || 0);
    $('rec-level').value = -60;
    $('rec-status').textContent = message || (active.frames
      ? 'Take ready. Listen back or open it in the pitch editor.'
      : 'No audio was captured. Start recording and sing a phrase before stopping.');
    renderControls();
  }

  function stopCapture(message) {
    const active = session;
    if (!active || active.phase === 'stopping') return;
    if (active.phase === 'requesting') {
      finish(active, message || 'Microphone request canceled.');
      return;
    }
    active.phase = 'stopping';
    coverStems.stopMonitor(active);
    active.message = message;
    renderControls();
    // Normally the worklet acknowledges after flushing the last partial block.
    // A disconnected device or a suspended audio thread might never acknowledge.
    active.stopTimer = setTimeout(() => finish(active, active.message), 1000);
    active.node.port.postMessage('stop');
    active.stream.getTracks().forEach(track => track.stop());
  }

  function micError(error) {
    switch (error.name) {
      case 'NotAllowedError': case 'SecurityError':
        return 'Microphone access was blocked. Allow microphone access for Pitchperfect and try again.';
      case 'NotFoundError':
        return 'No microphone was found. Connect a microphone and try again.';
      case 'NotReadableError': case 'AbortError':
        return 'The microphone could not start. Check the input device and try again.';
      default:
        return 'Recording could not start. Check your microphone and try again.';
    }
  }

  async function startCapture() {
    if (session) return;
    stopPreview();
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      $('rec-status').textContent = 'To record, open the Windows app or use a browser with microphone support on localhost or HTTPS.';
      return;
    }
    const active = {phase: 'requesting', chunks: [], frames: 0};
    session = active;
    $('rec-status').textContent = 'Connecting to your microphone. Allow access if prompted.';
    renderControls();
    try {
      active.context = new AudioContext();
      const devices = navigator.mediaDevices.getUserMedia({audio: {
        channelCount: {ideal: 1}, echoCancellation: false, noiseSuppression: false, autoGainControl: false
      }});
      await Promise.all([
        devices.then(stream => {
          if (session === active) active.stream = stream;
          else stream.getTracks().forEach(track => track.stop());
        }),
        active.context.resume(),
        active.context.audioWorklet.addModule('./capture-worklet.js')
      ]);
      if (session !== active) return;
      const mic = active.stream.getAudioTracks()[0];
      if (!mic || mic.readyState === 'ended') throw new DOMException('Microphone disconnected', 'NotFoundError');
      active.input = active.context.createMediaStreamSource(active.stream);
      active.node = new AudioWorkletNode(active.context, 'vocal-capture', {
        channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1]
      });
      active.node.port.onmessage = ({data}) => {
        if (session !== active) return;
        if (data === 'stopped') { finish(active, active.message); return; }
        active.chunks.push(data);
        active.frames += data.length;
        let peak = 0;
        for (const sample of data) peak = Math.max(peak, Math.abs(sample));
        $('rec-level').value = Math.max(-60, 20 * Math.log10(peak || 0.001));
        $('rec-clock').textContent = clock(active.frames / active.context.sampleRate);
      };
      active.node.onprocessorerror = () => finish(active, 'The audio input was interrupted. Check your microphone before the next take.');
      mic.onended = () => { if (session === active) stopCapture('The microphone disconnected.'); };
      active.context.onstatechange = () => {
        if (session === active && active.phase === 'recording' && active.context.state !== 'running')
          stopCapture('Recording stopped because the audio input was interrupted.');
      };
      active.input.connect(active.node);
      active.node.connect(active.context.destination);
      coverStems.startMonitor(active);
      active.phase = 'recording';
      $('rec-clock').textContent = clock(0);
      $('rec-status').textContent = 'Recording. Press Stop when you finish your take.';
      renderControls();
    } catch (error) {
      finish(active, micError(error));
    }
  }

  async function togglePreview() {
    if (!draft || session) return;
    if (preview) { stopPreview(); return; }
    const id = ++previewVersion;
    try {
      audioContext ||= new AudioContext();
      await audioContext.resume();
      if (id !== previewVersion || $('record-panel').hidden) return;
      preview = audioContext.createBufferSource();
      preview.buffer = draft.buffer;
      preview.connect(audioContext.destination);
      preview.onended = () => { preview.disconnect(); preview = null; renderControls(); };
      preview.start();
      renderControls();
    } catch {
      stopPreview();
      $('rec-status').textContent = 'Preview could not start. Check your audio output and try again.';
    }
  }

  $('rec-start').onclick = startCapture;
  $('rec-stop').onclick = () => stopCapture();
  $('rec-preview').onclick = togglePreview;
  $('rec-use').onclick = () => {
    if (!draft || session) return;
    selectTab(0);
    if (track?.original === draft.buffer) return;
    const id = beginLoad();
    try { loadBuffer(draft.buffer, draft.name, false, id, draft.guide); }
    catch { failedLoad('Could not open this take. Your recording is still available in the Record tab.'); }
  };
  window.addEventListener('pagehide', () => {
    stopPreview();
    if (session) finish(session, 'Recording ended when you left the workstation.');
  });
})();
