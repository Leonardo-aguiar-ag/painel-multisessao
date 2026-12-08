(() => {
  const text = (value) => String(value ?? '').toLocaleLowerCase('pt-BR');
  const unique = (items) => [...new Set(items.filter(Boolean))];
  function matchesRule(rule, payload) {
    const keyword = text(rule?.keyword).trim();
    return Boolean(keyword && text(`${payload?.message || ''} ${payload?.contact || ''}`).includes(keyword));
  }
  function applyRules(rules, payload) {
    const next = { ...(payload || {}), tags: Array.isArray(payload?.tags) ? [...payload.tags] : [] };
    let task = false;
    for (const rule of Array.isArray(rules) ? rules.slice(0, 50) : []) {
      if (!matchesRule(rule, next)) continue;
      next.tags = unique([...next.tags, ...(Array.isArray(rule.tags) ? rule.tags : [])]).slice(0, 12);
      task ||= Boolean(rule.createTask);
    }
    if (task) next.automationTask = true;
    return next;
  }
  function searchAll({ query, accounts = [], leads = [], notes = [], tasks = [], notifications = [] } = {}) {
    const q = text(query).trim(); if (!q) return [];
    const result = [];
    const add = (type, title, detail, page, source) => result.push({ type, title: String(title || ''), detail: String(detail || ''), page, source });
    accounts.forEach((item) => { if (text(`${item.label} ${(item.tags || []).join(' ')}`).includes(q)) add('Perfil', item.label, (item.tags || []).join(', '), 'accounts', item); });
    leads.forEach((item) => { if (text(`${item.name} ${item.phone} ${item.email} ${item.company} ${item.notes}`).includes(q)) add('Lead', item.name, `${item.phone || 'Sem telefone'} · ${item.stage || 'Novo'}`, 'leads', item); });
    notes.forEach((item) => { if (text(`${item.title} ${item.body}`).includes(q)) add('Nota', item.title, item.body, 'notes', item); });
    tasks.forEach((item) => { if (text(`${item.title} ${item.description || ''}`).includes(q)) add('Tarefa', item.title, item.description, 'reminders', item); });
    notifications.forEach((item) => { if (text(`${item.contact || ''} ${item.message || ''} ${item.accountLabel || ''}`).includes(q)) add('Inbox', item.contact || item.title, item.message || item.detail, 'inbox', item); });
    return result.slice(0, 200);
  }
  function summarizeDashboard({ leads = [], tasks = [], notifications = [], messageStats = {}, now = Date.now() } = {}) {
    const stages = {};
    leads.forEach((lead) => { const stage = lead.stage || 'Novo'; stages[stage] = (stages[stage] || 0) + 1; });
    const completed = leads.filter((lead) => lead.stage === 'Concluído').length;
    const overdueTasks = tasks.filter((task) => task.status === 'pending' && Date.parse(task.at) <= now).length;
    const activeLeads = leads.filter((lead) => !['Concluído', 'Sem interesse'].includes(lead.stage));
    const leadIdsWithTasks = new Set(tasks.filter((task) => task.status === 'pending' && task.leadId).map((task) => task.leadId));
    const leadsWithoutReturn = activeLeads.filter((lead) => !leadIdsWithTasks.has(lead.id)).length;
    const byResponsible = {};
    leads.forEach((lead) => { const key = lead.responsible || 'Não atribuído'; byResponsible[key] = (byResponsible[key] || 0) + 1; });
    const sessions = Object.entries(messageStats).map(([accountId, stats]) => ({ accountId, received: Number(stats?.received) || 0, sent: Number(stats?.sent) || 0, total: (Number(stats?.received) || 0) + (Number(stats?.sent) || 0) }));
    return { totalLeads: leads.length, completedLeads: completed, conversionRate: leads.length ? Math.round((completed / leads.length) * 1000) / 10 : 0, stages, overdueTasks, leadsWithoutReturn, unreadMessages: notifications.filter((item) => !item.read && !item.archived).length, byResponsible, sessions };
  }
  function stabilityAlerts({ accounts = [], sessionStatuses = {}, now = Date.now(), prolongedMs = 30 * 60 * 1000 } = {}) {
    return accounts.flatMap((account) => {
      const status = sessionStatuses[account.id] || {};
      const alerts = [];
      const attempts = Number(status.reconnectAttempts || status.attempts || 0);
      if (attempts >= 3) alerts.push({ accountId: account.id, level: 'warning', code: 'reconnect-loop', message: `${attempts} tentativas de reconexão` });
      const updatedAt = Date.parse(status.updatedAt || '');
      if (updatedAt && now - updatedAt > prolongedMs && !['idle', 'suspended'].includes(status.state)) alerts.push({ accountId: account.id, level: 'warning', code: 'stale-session', message: 'Sessão sem atualização prolongada' });
      if (status.state === 'error') alerts.push({ accountId: account.id, level: 'error', code: 'session-error', message: status.detail || 'Falha na sessão' });
      return alerts;
    });
  }
  function memoryLeakSignal(samples = [], thresholdMb = 128) {
    const values = samples.map((sample) => Number(sample?.totalMb)).filter(Number.isFinite).slice(-4);
    if (values.length < 3) return { signal: false, deltaMb: 0, samples: values.length };
    const monotonic = values.every((value, index) => index === 0 || value >= values[index - 1]);
    const deltaMb = values[values.length - 1] - values[0];
    return { signal: monotonic && deltaMb >= thresholdMb, deltaMb, samples: values.length };
  }
  const api = { matchesRule, applyRules, searchAll, summarizeDashboard, stabilityAlerts, memoryLeakSignal };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.operationsCore = api;
})();
