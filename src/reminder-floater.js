(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const itemsRoot = $('#reminder-items');
  let data = { total: 0, items: [] };

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  }
  function duration(ms) {
    let seconds = Math.max(0, Math.floor(ms / 1000));
    const days = Math.floor(seconds / 86400); seconds %= 86400;
    const hours = Math.floor(seconds / 3600); seconds %= 3600;
    const minutes = Math.floor(seconds / 60); seconds %= 60;
    if (days) return `${days}d ${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}min`;
    if (hours) return `${hours}h ${String(minutes).padStart(2, '0')}min ${String(seconds).padStart(2, '0')}s`;
    if (minutes) return `${minutes}min ${String(seconds).padStart(2, '0')}s`;
    return `${seconds}s`;
  }
  function dateLabel(value) {
    try { return new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)); }
    catch { return 'Data não informada'; }
  }
  function typeLabel(value) {
    return ({ 'follow-up': 'Follow-up', ligacao: 'Ligação', retorno: 'Retorno', cotacao: 'Cotação', proposta: 'Proposta', documentacao: 'Documentação', tarefa: 'Tarefa' })[value] || value || 'Retorno';
  }
  function priorityLabel(value) { return ({baixa:'Baixa',normal:'Normal',alta:'Alta',urgente:'Urgente'})[value] || 'Normal'; }
  function statusFor(item, now) {
    if (item.paused) return 'paused';
    return Date.parse(item.at) <= now ? 'overdue' : 'pending';
  }
  function countdown(item, now) {
    const due = Date.parse(item.at);
    if (item.paused) {
      const remaining = Number.isFinite(item.remainingMs) ? Math.max(0, item.remainingMs) : Math.max(0, due - now);
      return `Pausado · faltam ${duration(remaining)}`;
    }
    return due > now ? `Faltam ${duration(due - now)}` : `Vencido há ${duration(now - due)}`;
  }
  function render() {
    const active = Array.isArray(data.items) ? data.items : [];
    $('#reminder-total').textContent = String(data.total || active.length);
    if (!active.length) {
      itemsRoot.innerHTML = '<div class="empty-state"><strong>Nenhum lembrete ativo</strong><span>Quando você salvar um lembrete, ele aparecerá aqui.</span></div>';
      return;
    }
    const now = Date.now();
    itemsRoot.innerHTML = active.map((item) => {
      const status = statusFor(item, now);
      return `<article class="reminder-card ${status}" data-reminder-card="${esc(item.id)}">
        <div class="reminder-card-top"><div class="reminder-title-wrap"><span class="status-dot"></span><strong>${esc(item.title)}</strong></div><span class="priority-badge priority-${esc(item.priority || 'normal')}">${esc(priorityLabel(item.priority || 'normal'))}</span></div>
        <div class="reminder-date">${esc(dateLabel(item.at))}</div>
        <div class="reminder-meta">${esc(typeLabel(item.type))}${status === 'overdue' ? ' · Atrasado' : status === 'paused' ? ' · Pausado' : ' · Agendado'}</div>
        <div class="reminder-countdown" data-countdown="${esc(item.id)}">${esc(countdown(item, now))}</div>
        <div class="reminder-actions">
          ${item.paused ? `<button type="button" class="action-primary" data-action="toggle-reminder-pause" data-id="${esc(item.id)}">Continuar</button>` : `<button type="button" class="action-primary" data-action="toggle-reminder-pause" data-id="${esc(item.id)}">Pausar</button>`}
          <button type="button" data-action="complete-reminder" data-id="${esc(item.id)}">Concluir</button>
          <button type="button" data-action="edit-reminder" data-id="${esc(item.id)}">Editar</button>
          <button type="button" class="action-delete" data-action="delete-reminder" data-id="${esc(item.id)}">Apagar</button>
        </div>
      </article>`;
    }).join('');
  }
  function refreshCountdowns() {
    const now = Date.now();
    for (const item of data.items || []) {
      const node = document.querySelector(`[data-countdown="${CSS.escape(item.id)}"]`);
      if (node) node.textContent = countdown(item, now);
      const card = document.querySelector(`[data-reminder-card="${CSS.escape(item.id)}"]`);
      if (card) card.className = `reminder-card ${statusFor(item, now)}`;
    }
  }

  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const result = await window.reminderFloater.action(action, button.dataset.id || '');
    if (action === 'hide' && result?.ok) return;
    if (!result?.ok) {
      button.disabled = false;
      return;
    }
    button.disabled = true;
    setTimeout(() => { if (button.isConnected) button.disabled = false; }, 700);
  });

  window.reminderFloater.onData((next) => {
    data = next && Array.isArray(next.items) ? next : { total: 0, items: [] };
    render();
  });
  window.reminderFloater.getData().then((next) => {
    data = next && Array.isArray(next.items) ? next : { total: 0, items: [] };
    render();
  }).catch(() => {
    itemsRoot.innerHTML = '<div class="empty-state"><strong>Não foi possível carregar</strong><span>Abra o painel e tente novamente.</span></div>';
  });
  setInterval(refreshCountdowns, 1000);
})();
