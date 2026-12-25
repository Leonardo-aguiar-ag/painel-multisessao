'use strict';
// Gravação de chamada nativa do Painel (0.22.36), implementação própria —
// sem extensão de terceiros. Captura o áudio do sistema (loopback do
// Windows, onde sai a voz da outra parte na chamada do WhatsApp Web) e o
// microfone, mixa os dois e salva localmente via IPC. NUNCA grava sozinho:
// só começa no clique do Leonardo, depois do aviso de consentimento.
(() => {
  const CONSENT_KEY = 'call-recording-consent-v1';

  function formatDuration(totalSec) {
    const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = (v) => String(v).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function pickMimeType(isSupported) {
    const candidates = [
      ['audio/webm;codecs=opus', 'webm'],
      ['audio/webm', 'webm'],
      ['audio/ogg;codecs=opus', 'ogg'],
      ['audio/mp4', 'mp4']
    ];
    for (const [mime, extension] of candidates) {
      if (!isSupported || isSupported(mime)) return { mime, extension };
    }
    return { mime: '', extension: 'webm' };
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`;
    return `${(value / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  }

  const pure = { formatDuration, pickMimeType, formatBytes, CONSENT_KEY };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; return; }

  let deps = null;
  let session = null; // { recorder, chunks, streams, audioContext, startedAt, timer, label, sources, extension }
  let recordings = null;
  let recordingsLoading = false;
  let consentResolve = null;

  const esc = (value) => (deps?.esc ? deps.esc(value) : String(value ?? ''));
  const toast = (message, kind) => deps?.showToast?.(message, kind);

  function isRecording() { return Boolean(session); }
  function elapsedSec() { return session ? (Date.now() - session.startedAt) / 1000 : 0; }

  function updateButton() {
    const button = document.querySelector('#rec-toggle');
    if (!button) return;
    if (session) {
      button.classList.add('is-recording');
      button.textContent = `■ Parar ${formatDuration(elapsedSec())}`;
      button.title = 'Parar e salvar a gravação da chamada';
    } else {
      button.classList.remove('is-recording');
      button.textContent = '● Gravar chamada';
      button.title = 'Gravar o áudio da chamada do WhatsApp (sistema + microfone)';
    }
    const live = document.querySelector('#rec-live-time');
    if (live && session) live.textContent = formatDuration(elapsedSec());
  }

  function ensureConsent() {
    try { if (localStorage.getItem(CONSENT_KEY) === 'true') return Promise.resolve(true); } catch { /* segue para o aviso */ }
    return new Promise((resolve) => {
      consentResolve = resolve;
      deps.openDialog(`<h2>Gravar chamadas: aviso importante</h2>
        <p>A gravação é <strong>manual</strong>: o Painel nunca grava sozinho. Ao clicar em “Gravar chamada”, ele captura o áudio do sistema (a voz da outra parte) e o seu microfone, e salva o arquivo <strong>só neste computador</strong>, na pasta de gravações do Painel.</p>
        <p>Antes de gravar uma chamada com cliente, <strong>avise a outra parte</strong> de que a conversa será gravada e use a gravação apenas para a finalidade combinada (registro do atendimento, qualidade, prova do que foi acordado), conforme a LGPD.</p>
        <label class="checkbox-line"><input id="rec-consent-check" type="checkbox"> Entendi: vou avisar a outra parte antes de gravar</label>
        <div class="dialog-actions"><button class="btn" data-action="rec-consent-cancel">Cancelar</button><button class="btn btn-primary" data-action="rec-consent-accept" disabled>Entendi, continuar</button></div>`);
      document.querySelector('#rec-consent-check')?.addEventListener('change', (event) => {
        document.querySelector('[data-action="rec-consent-accept"]')?.toggleAttribute('disabled', !event.target.checked);
      });
    });
  }

  async function captureStreams() {
    const streams = [];
    const sources = [];
    // Áudio do sistema (loopback): o main responde ao getDisplayMedia com a
    // própria janela + audio:'loopback' no Windows. O vídeo é descartado.
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      display.getVideoTracks().forEach((track) => track.stop());
      if (display.getAudioTracks().length) { streams.push(display); sources.push('sistema'); }
    } catch { /* sem loopback nesta máquina: segue só com microfone */ }
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (mic.getAudioTracks().length) { streams.push(mic); sources.push('microfone'); }
    } catch { /* sem microfone: segue só com o sistema, se houver */ }
    return { streams, sources };
  }

  async function start(label) {
    if (session) return;
    if (!(await ensureConsent())) return;
    const { streams, sources } = await captureStreams();
    if (!streams.length) {
      toast('Não consegui capturar áudio (sistema nem microfone). Confira as permissões de microfone do Windows e tente de novo.', 'error');
      return;
    }
    const audioContext = new AudioContext();
    const destination = audioContext.createMediaStreamDestination();
    streams.forEach((stream) => audioContext.createMediaStreamSource(stream).connect(destination));
    const { mime, extension } = pickMimeType((type) => window.MediaRecorder?.isTypeSupported?.(type));
    const recorder = new MediaRecorder(destination.stream, mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined);
    const chunks = [];
    recorder.addEventListener('dataavailable', (event) => { if (event.data?.size) chunks.push(event.data); });
    session = {
      recorder, chunks, streams, audioContext, extension, sources,
      label: String(label || 'Painel').slice(0, 80),
      startedAt: Date.now(),
      timer: setInterval(updateButton, 500)
    };
    recorder.addEventListener('stop', () => { void finish(); });
    recorder.start(1000);
    updateButton();
    toast(sources.includes('sistema')
      ? 'Gravando a chamada (sistema + microfone). Clique em Parar para salvar.'
      : 'Gravando só o microfone: o áudio do sistema não foi capturado nesta máquina.', sources.includes('sistema') ? '' : 'warn');
    if (deps.state?.page === 'recordings') deps.render();
  }

  function stop() {
    if (!session) return;
    try { session.recorder.stop(); } catch { void finish(); }
  }

  function blobToBase64(blob) {
    return blob.arrayBuffer().then((buffer) => {
      const bytes = new Uint8Array(buffer);
      let binary = '';
      const step = 0x8000;
      for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step));
      return btoa(binary);
    });
  }

  async function finish() {
    const current = session;
    if (!current) return;
    session = null;
    clearInterval(current.timer);
    current.streams.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
    try { await current.audioContext.close(); } catch { /* já fechado */ }
    updateButton();
    const durationSec = (Date.now() - current.startedAt) / 1000;
    const blob = new Blob(current.chunks, { type: current.chunks[0]?.type || 'audio/webm' });
    if (!blob.size) { toast('A gravação ficou vazia e não foi salva.', 'warn'); return; }
    const result = await window.panelApi.recordings.save({
      base64: await blobToBase64(blob),
      sessionLabel: current.label,
      startedAt: new Date(current.startedAt).toISOString(),
      durationSec,
      extension: current.extension,
      sources: current.sources
    }).catch(() => null);
    if (result?.ok) {
      toast(`Gravação salva (${formatDuration(durationSec)}): ${result.recording.storedName}`);
      recordings = null;
      if (deps.state?.page === 'recordings') deps.render();
    } else {
      toast('Não foi possível salvar a gravação neste computador.', 'error');
    }
  }

  async function loadRecordings() {
    if (recordingsLoading) return;
    recordingsLoading = true;
    const result = await window.panelApi.recordings.list().catch(() => null);
    recordingsLoading = false;
    recordings = result?.ok ? result.recordings : [];
    if (deps.state?.page === 'recordings') deps.render();
  }

  function renderPage(state) {
    if (recordings === null) void loadRecordings();
    const rows = (recordings || []).map((item) => {
      const when = item.startedAt ? new Date(item.startedAt).toLocaleString('pt-BR') : '—';
      const sources = (item.sources || []).length ? item.sources.join(' + ') : '—';
      return `<article class="card recording-row">
        <div class="recording-copy"><strong>${esc(item.storedName)}</strong>
        <small>${esc(when)}${item.sessionLabel ? ` · sessão ${esc(item.sessionLabel)}` : ''} · ${item.durationSec != null ? formatDuration(item.durationSec) : 'duração —'} · ${formatBytes(item.sizeBytes)} · fontes: ${esc(sources)}</small></div>
        <div class="toolbar">
          <button class="btn btn-small" data-action="rec-play" data-id="${esc(item.storedName)}">▶ Ouvir</button>
          <button class="btn btn-danger btn-small" data-action="rec-delete" data-id="${esc(item.storedName)}">Excluir</button>
        </div>
      </article>`;
    }).join('');
    const live = session
      ? `<div class="notice"><span class="notice-icon">●</span><div><strong>Gravando agora — <span id="rec-live-time">${formatDuration(elapsedSec())}</span></strong>Sessão ${esc(session.label)} · fontes: ${esc(session.sources.join(' + '))}. Clique em Parar na barra superior para salvar.</div></div>`
      : '';
    return `${deps.heading('CHAMADAS DO WHATSAPP', 'Gravações de chamadas', 'Gravação manual do áudio da chamada (sistema + microfone), salva só neste computador. Avise a outra parte antes de gravar.',
      `<button class="btn" data-action="rec-diagnose">Testar gravação</button><button class="btn" data-action="rec-open-folder">Abrir pasta</button><button class="btn ${session ? 'btn-danger' : 'btn-primary'}" data-action="rec-toggle">${session ? `■ Parar ${formatDuration(elapsedSec())}` : '● Gravar chamada'}</button>`)}
      ${live}
      <audio id="rec-player" class="rec-player" controls hidden></audio>
      ${recordings === null ? '<div class="card empty-state">Carregando gravações…</div>'
        : rows || '<div class="card empty-state"><div class="empty-mark">●</div><strong>Nenhuma gravação ainda</strong><p>Durante uma chamada de voz ou vídeo no WhatsApp, clique em “Gravar chamada” na barra superior. Ao parar, o áudio fica salvo aqui para ouvir de novo.</p></div>'}`;
  }

  async function handleAction(action, button, state) {
    if (action === 'rec-diagnose') {
      // Item 5: diagnóstico honesto; teste real de chamada é no Windows.
      let mic = 'prompt';
      try { mic = (await navigator.permissions?.query?.({ name: 'microphone' }))?.state || 'prompt'; } catch { mic = 'prompt'; }
      const { mime } = pickMimeType((type) => window.MediaRecorder?.isTypeSupported?.(type));
      const diag = window.panelItems?.recordingDiagnostics({
        platform: /win/i.test(navigator.platform || '') ? 'win32' : (navigator.platform || ''),
        hasMediaRecorder: Boolean(window.MediaRecorder), mime, micPermission: mic
      });
      const lines = (diag?.checks || []).map((c) => `${c.ok ? '✓' : '!'} ${c.label}: ${c.detail}`).join('\n');
      deps.openDialog(`<h2>Teste de gravação</h2><pre>${esc(lines)}</pre><p>${esc(diag?.manualTest || '')}</p><div class="dialog-actions"><button class="btn btn-primary" data-action="close-dialog">Fechar</button></div>`);
      return true;
    }
    if (action === 'rec-consent-accept') {
      try { localStorage.setItem(CONSENT_KEY, 'true'); } catch { /* aviso reaparece na próxima */ }
      deps.closeDialog();
      const resolve = consentResolve; consentResolve = null; resolve?.(true);
      return true;
    }
    if (action === 'rec-consent-cancel') {
      deps.closeDialog();
      const resolve = consentResolve; consentResolve = null; resolve?.(false);
      return true;
    }
    if (action === 'rec-toggle') {
      if (session) stop();
      else {
        const account = (state?.accounts || []).find((item) => item.id === state?.selectedAccountId);
        await start(account?.label || 'Painel');
      }
      return true;
    }
    if (action === 'rec-open-folder') {
      const result = await window.panelApi.recordings.openFolder().catch(() => null);
      if (!result?.ok) toast('Não foi possível abrir a pasta de gravações.', 'error');
      return true;
    }
    if (action === 'rec-play') {
      const result = await window.panelApi.recordings.read(button.dataset.id).catch(() => null);
      if (!result?.ok) { toast('Não foi possível abrir essa gravação.', 'error'); return true; }
      const binary = atob(result.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const player = document.querySelector('#rec-player');
      if (player) {
        if (player.dataset.url) URL.revokeObjectURL(player.dataset.url);
        const url = URL.createObjectURL(new Blob([bytes], { type: result.mime || 'audio/webm' }));
        player.dataset.url = url;
        player.src = url;
        player.hidden = false;
        await player.play().catch(() => {});
      }
      return true;
    }
    if (action === 'rec-delete') {
      const name = button.dataset.id || '';
      if (!(await deps.confirmDanger('Excluir gravação', `Excluir “${name}” deste computador? Isso não tem desfazer.`, 'Excluir gravação'))) return true;
      const result = await window.panelApi.recordings.remove(name).catch(() => null);
      if (result?.ok) { recordings = null; deps.render(); toast('Gravação excluída.'); }
      else toast('Não foi possível excluir a gravação.', 'error');
      return true;
    }
    return false;
  }

  window.callRecorder = {
    init(options) { deps = options; updateButton(); },
    renderPage,
    handleAction,
    isRecording,
    pure
  };
})();
