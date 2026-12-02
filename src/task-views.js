(() => {
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const pad = (value) => String(value).padStart(2, '0');
  function asDate(value) {
    const date = value instanceof Date ? new Date(value) : new Date(value);
    return Number.isNaN(date.getTime()) ? new Date() : date;
  }
  function dateKey(value) {
    const date = asDate(value);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  function atNoon(key) {
    const [year, month, day] = String(key || '').split('-').map(Number);
    return new Date(year || new Date().getFullYear(), (month || 1) - 1, day || 1, 12, 0, 0, 0);
  }
  function formatDate(value, options = { dateStyle: 'full' }) {
    try { return new Intl.DateTimeFormat('pt-BR', options).format(asDate(value)); }
    catch { return 'Data inválida'; }
  }
  function renderTabs(action, view) {
    const tabs = [['list', '▤', 'Lista'], ['week', '▥', 'Semana'], ['calendar', '▦', 'Calendário'], ['dashboard', '▥', 'Dashboard']];
    return `<nav class="task-view-tabs" aria-label="Visualização de tarefas">${tabs.map(([id, icon, label]) => `<button type="button" class="task-view-tab${view === id ? ' active' : ''}" data-action="${esc(action)}" data-view="${id}" aria-pressed="${view === id}"><span aria-hidden="true">${icon}</span>${label}</button>`).join('')}</nav>`;
  }
  function renderFilters(scope, filters, options = {}) {
    const statusOptions = options.statusOptions || [['all', 'Todos'], ['pending', 'Pendentes'], ['today', 'Para hoje'], ['overdue', 'Atrasados'], ['completed', 'Concluídos']];
    const sortOptions = options.sortOptions || [['due', 'Prazo'], ['newest', 'Mais recentes'], ['priority', 'Prioridade']];
    const period = options.period || null;
    return `<div class="task-filter-bar${period ? ' with-period' : ''}"><label class="task-filter-field"><span>Status</span><select data-task-filter="${esc(scope)}" data-filter-key="status">${statusOptions.map(([id, label]) => `<option value="${esc(id)}" ${filters.status === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      ${period ? `<label class="task-filter-field"><span>Período</span><select data-task-filter="${esc(scope)}" data-filter-key="period">${period.map(([id, label]) => `<option value="${esc(id)}" ${filters.period === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>` : ''}
      <label class="task-filter-field"><span>Ordenar</span><select data-task-filter="${esc(scope)}" data-filter-key="sort">${sortOptions.map(([id, label]) => `<option value="${esc(id)}" ${filters.sort === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      <label class="task-filter-field task-filter-search"><span>Buscar</span><input type="search" data-task-search="${esc(scope)}" value="${esc(filters.search || '')}" placeholder="Título, pessoa ou observação…" autocomplete="off"></label>
      <button type="button" class="btn btn-small task-filter-clear" data-action="${esc(scope === 'reminders' ? 'reminder-clear-filters' : 'prod-clear-filters')}">Limpar</button></div>`;
  }
  function renderStats(stats) {
    const cards = [
      ['Pendentes', stats.pending, 'tasks-stat-pending'],
      ['Para hoje', stats.today, 'tasks-stat-today'],
      ['Atrasados', stats.overdue, 'tasks-stat-overdue'],
      ['Concluídos', stats.completed, 'tasks-stat-completed']
    ];
    return `<div class="task-stats-grid">${cards.map(([label, value, cls]) => `<article class="task-stat-card ${cls}"><strong>${Number(value) || 0}</strong><span>${label}</span></article>`).join('')}</div>`;
  }
  function renderCalendar({ actionPrefix, items, month, selectedDate, atOf, statusOf }) {
    const shownMonth = new Date(month.getFullYear(), month.getMonth(), 1, 12);
    const first = new Date(shownMonth.getFullYear(), shownMonth.getMonth(), 1, 12);
    const offset = first.getDay();
    const dayCount = new Date(shownMonth.getFullYear(), shownMonth.getMonth() + 1, 0).getDate();
    const cellCount = Math.ceil((offset + dayCount) / 7) * 7;
    const days = Array.from({ length: cellCount }, (_, i) => {
      const date = new Date(shownMonth.getFullYear(), shownMonth.getMonth(), i - offset + 1, 12);
      const key = dateKey(date);
      const entries = items.filter((item) => dateKey(atOf(item)) === key);
      const isCurrentMonth = date.getMonth() === shownMonth.getMonth();
      const classes = ['task-calendar-day', isCurrentMonth ? '' : 'outside-month', key === dateKey(new Date()) ? 'today' : '', key === selectedDate ? 'selected' : ''].filter(Boolean).join(' ');
      const statusClasses = [...new Set(entries.map((item) => statusOf(item)))].slice(0, 3);
      const marks = statusClasses.map((status) => `<i class="calendar-mark ${esc(status)}" aria-hidden="true"></i>`).join('');
      return `<button type="button" class="${classes}" data-action="${esc(actionPrefix)}-calendar-select" data-date="${key}" aria-pressed="${key === selectedDate}" title="${entries.length} compromisso(s)"><span class="task-calendar-day-number">${date.getDate()}</span>${marks ? `<span class="task-calendar-marks">${marks}</span>` : '<span class="task-calendar-marks"></span>'}${entries.length ? `<small>${entries.length}</small>` : ''}</button>`;
    }).join('');
    const weekdays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((day) => `<span>${day}</span>`).join('');
    return `<section class="card task-calendar-card"><div class="task-calendar-toolbar"><button class="btn btn-small task-calendar-nav" type="button" data-action="${esc(actionPrefix)}-calendar-month" data-delta="-1" aria-label="Mês anterior">‹</button><strong>${esc(formatDate(shownMonth, { month: 'long', year: 'numeric' }))}</strong><button class="btn btn-small task-calendar-nav" type="button" data-action="${esc(actionPrefix)}-calendar-month" data-delta="1" aria-label="Próximo mês">›</button><button class="btn btn-small task-calendar-today" type="button" data-action="${esc(actionPrefix)}-calendar-today">Hoje</button></div><div class="task-calendar-grid"><div class="task-calendar-weekdays">${weekdays}</div><div class="task-calendar-days">${days}</div></div><div class="task-calendar-legend"><span><i class="calendar-mark pending"></i> Pendente</span><span><i class="calendar-mark overdue"></i> Atrasado</span><span><i class="calendar-mark completed"></i> Concluído</span><span><i class="calendar-mark paused"></i> Pausado</span></div></section>`;
  }
  function renderWeek({ actionPrefix, items, selectedDate, atOf, statusOf }) {
    const center = atNoon(selectedDate || dateKey(new Date()));
    const monday = new Date(center); monday.setDate(center.getDate() - ((center.getDay() + 6) % 7));
    const days = Array.from({ length: 7 }, (_, index) => {
      const day = new Date(monday); day.setDate(monday.getDate() + index); const key = dateKey(day);
      const entries = items.filter(item => dateKey(atOf(item)) === key).sort((a,b) => new Date(atOf(a))-new Date(atOf(b)));
      return `<section class="week-day card" data-week-date="${key}" data-action="${esc(actionPrefix)}-week-drop" ondragover="event.preventDefault()"><header><strong>${esc(new Intl.DateTimeFormat('pt-BR',{weekday:'short'}).format(day))}</strong><span>${day.getDate()}/${day.getMonth()+1}</span></header><div class="week-day-items">${entries.map(item => `<article class="week-task status-${esc(statusOf(item))}" draggable="true" data-week-task-id="${esc(item.id)}"><strong>${esc(item.title)}</strong><small>${esc(new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit'}).format(new Date(atOf(item))))}</small></article>`).join('') || '<span class="muted">Livre</span>'}</div></section>`;
    }).join('');
    return `<section class="week-board">${days}</section>`;
  }
  function renderDashboard(items, config) {
    const now = new Date();
    const statusOf = config.statusOf;
    const atOf = config.atOf;
    const pending = items.filter((item) => statusOf(item) === 'pending' || statusOf(item) === 'paused' || statusOf(item) === 'overdue');
    const completed = items.filter((item) => statusOf(item) === 'completed');
    const todayCount = pending.filter((item) => dateKey(atOf(item)) === dateKey(now) && statusOf(item) !== 'paused').length;
    const overdueCount = pending.filter((item) => statusOf(item) === 'overdue').length;
    const stats = { pending: pending.length, today: todayCount, overdue: overdueCount, completed: completed.length };

    const palette = ['#6954df', '#0caa8d', '#e17356', '#e6ae4b', '#4d93b9', '#9970bd', '#61a6a0'];
    const counts = new Map();
    pending.forEach((item) => { const key = config.typeOf(item) || 'outros'; counts.set(key, (counts.get(key) || 0) + 1); });
    const typeEntries = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const total = typeEntries.reduce((sum, [, count]) => sum + count, 0);
    const circumference = 2 * Math.PI * 44;
    let offset = 0;
    const donutSegments = typeEntries.map(([key, count], index) => {
      const length = total ? count / total * circumference : 0;
      const segment = `<circle class="donut-segment chart-tone-${index % palette.length}" cx="60" cy="60" r="44" stroke-dasharray="${length} ${circumference-length}" stroke-dashoffset="${-offset}"/>`;
      offset += length;
      return segment;
    }).join('');
    const donut = `<svg class="task-donut-svg" viewBox="0 0 120 120" role="img" aria-label="Distribuição de tarefas por tipo"><circle class="donut-track" cx="60" cy="60" r="44"/>${donutSegments}</svg>`;
    const typeLegend = typeEntries.length ? typeEntries.map(([key, count], index) => `<div class="task-chart-legend-row"><i class="chart-tone-${index % palette.length}"></i><span>${esc(config.typeLabel(key))}</span><strong>${count}</strong></div>`).join('') : '<p class="empty-inline">Sem tarefas pendentes por enquanto.</p>';

    const priorityKeys = [['urgente', 'Urgente'], ['alta', 'Alta'], ['normal', 'Normal'], ['baixa', 'Baixa']];
    const priorityCounts = priorityKeys.map(([key, label]) => [key, label, pending.filter((item) => config.priorityOf(item) === key).length]);
    const maxPriority = Math.max(1, ...priorityCounts.map(([, , count]) => count));
    const priorityChart = priorityCounts.map(([key, label, count]) => { const level=Math.round(count/maxPriority*10)*10; return `<div class="task-priority-row"><span>${label}</span><div class="task-priority-track" role="progressbar" aria-valuenow="${count}" aria-valuemax="${maxPriority}" aria-label="${label}: ${count}"><i class="priority-fill priority-${key} level-${level}"></i></div><strong>${count}</strong></div>`; }).join('');

    const completeCounts = Array.from({ length: 30 }, (_, index) => {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (29 - index), 12);
      const key = dateKey(day);
      const n = completed.filter((item) => dateKey(config.completedAtOf(item) || atOf(item)) === key).length;
      return { day, count: n };
    });
    const maxComplete = Math.max(1, ...completeCounts.map((item) => item.count));
    const points = completeCounts.map((item, index) => `${12 + index * 296 / 29},${112 - item.count / maxComplete * 88}`).join(' ');
    const gridLines = [24, 46, 68, 90, 112].map((y) => `<line x1="12" y1="${y}" x2="308" y2="${y}" class="chart-grid-line"/>`).join('');
    const chartLabels = [0, 9, 19, 29].map((index) => `<text x="${12 + index * 296 / 29}" y="135" text-anchor="middle">${pad(completeCounts[index].day.getDate())}/${pad(completeCounts[index].day.getMonth() + 1)}</text>`).join('');
    const circles = completeCounts.map((item, index) => `<circle cx="${12 + index * 296 / 29}" cy="${112 - item.count / maxComplete * 88}" r="${item.count ? 2.7 : 1.4}" class="chart-point"/>`).join('');
    const lineChart = `<svg class="task-completion-chart" viewBox="0 0 320 145" role="img" aria-label="Conclusões por dia nos últimos 30 dias">${gridLines}<polyline points="${points}" class="chart-line"/>${circles}${chartLabels}</svg>`;
    return `${renderStats(stats)}<div class="task-dashboard-grid"><article class="card task-dashboard-card"><h2>Pendentes por tipo</h2><div class="task-donut-area"><div class="task-donut">${donut}<span>${pending.length}<small>pendentes</small></span></div><div class="task-chart-legend">${typeLegend}</div></div></article><article class="card task-dashboard-card"><h2>Pendentes por urgência</h2><div class="task-priority-chart">${priorityChart}</div><p class="task-chart-foot">Distribuição das tarefas que ainda precisam de ação.</p></article><article class="card task-dashboard-card"><h2>Concluídos · últimos 30 dias</h2><div class="task-chart-total"><strong>${completedCountsTotal(completeCounts)}</strong><span>conclusões</span></div>${lineChart}<p class="task-chart-foot">Total diário com base na data de conclusão.</p></article></div>`;
  }
  function completedCountsTotal(data) { return data.reduce((sum, item) => sum + item.count, 0); }

  window.taskViews = { dateKey, atNoon, formatDate, renderTabs, renderFilters, renderStats, renderCalendar, renderWeek, renderDashboard };
})();
