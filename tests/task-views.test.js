/**
 * Testes de src/task-views.js (renderização das visões de tarefas:
 * lista/semana/calendário/dashboard).
 *
 * O módulo é um IIFE de browser que expõe `window.taskViews`; aqui ele é
 * carregado em Node com stub mínimo de `window` (vm). As funções testadas
 * são geradoras puras de HTML (strings), sem acesso ao DOM, então os testes
 * validam o HTML gerado: estrutura, ordenação, contagens, marcação de
 * hoje/selecionado e escape de dados do usuário.
 *
 * Nota: renderWeek() ainda emite `ondragover="..."` inline (A-01/CSP);
 * isso é coberto pelo teste de regressão em tests/csp-regression.test.js,
 * não aqui.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadTaskViews() {
  const sandbox = { window: {}, console, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'task-views.js'), 'utf8'), sandbox, { filename: 'task-views.js' });
  return sandbox.window.taskViews;
}

const views = loadTaskViews();

// Segunda 2026-12-07 .. domingo 2026-12-13 (semana que contém 2026-12-09, quarta).
function at(day, hour, minute = 0) {
  return new Date(2026, 11, day, hour, minute).toISOString();
}
const WEEK_ITEMS = [
  { id: 't-seg', title: 'Ligar para Ana', at: at(7, 10) },
  { id: 't-qua-tarde', title: 'Enviar proposta', at: at(9, 14, 30) },
  { id: 't-qua-manha', title: 'Reunião de alinhamento', at: at(9, 9) },
  { id: 't-dom', title: 'Revisar semana', at: at(13, 18) },
  { id: 't-xss', title: '<script>alert(1)</script>', at: at(9, 11) },
];
const statusOf = () => 'pending';
const atOf = (item) => item.at;

test('dateKey formata data local como AAAA-MM-DD e atNoon fixa meio-dia', () => {
  assert.equal(views.dateKey(new Date(2026, 11, 8, 15, 30)), '2026-12-08');
  assert.equal(views.dateKey(new Date(2026, 0, 5)), '2026-01-05');
  const noon = views.atNoon('2026-12-09');
  assert.equal(noon.getFullYear(), 2026);
  assert.equal(noon.getMonth(), 11);
  assert.equal(noon.getDate(), 9);
  assert.equal(noon.getHours(), 12);
});

test('formatDate usa pt-BR; entrada inválida recai para hoje e opção inválida sinaliza erro', () => {
  assert.match(views.formatDate(new Date(2026, 11, 8), { dateStyle: 'full' }), /dezembro de 2026/);
  assert.match(views.formatDate(new Date(2026, 11, 8), { month: 'long', year: 'numeric' }), /dezembro de 2026/);
  // asDate() substitui entrada inválida pela data atual (comportamento atual do módulo).
  assert.match(views.formatDate('não-é-data'), /de \d{4}$/);
  assert.equal(views.formatDate(new Date(2026, 11, 8), { dateStyle: 'bogus' }), 'Data inválida');
});

test('renderTabs marca só a visão ativa e expõe as quatro visões', () => {
  const html = views.renderTabs('prod-agenda-view', 'week');
  for (const label of ['Lista', 'Semana', 'Calendário', 'Dashboard']) assert.ok(html.includes(label), `falta aba ${label}`);
  assert.match(html, /data-view="week"[^>]*aria-pressed="true"/);
  assert.ok(!/data-view="list"[^>]*aria-pressed="true"/.test(html));
  assert.ok(html.includes('data-action="prod-agenda-view"'));
  assert.equal((html.match(/data-view="/g) || []).length, 4);
});

test('renderFilters seleciona status/ordenação, preenche a busca e varia a ação de limpar', () => {
  const html = views.renderFilters('reminders', { status: 'overdue', sort: 'priority', search: 'Ana' });
  assert.match(html, /<option value="overdue" selected>/);
  assert.match(html, /<option value="priority" selected>/);
  assert.ok(html.includes('value="Ana"'));
  assert.ok(html.includes('data-action="reminder-clear-filters"'));
  assert.ok(!html.includes('Período'));

  const withPeriod = views.renderFilters('agenda', { status: 'all', sort: 'due', period: 'week' }, {
    period: [['all', 'Qualquer período'], ['week', 'Próximos 7 dias']],
  });
  assert.ok(withPeriod.includes('Período'));
  assert.match(withPeriod, /<option value="week" selected>/);
  assert.ok(withPeriod.includes('data-action="prod-clear-filters"'));
});

test('renderStats exibe os quatro contadores com rótulos', () => {
  const html = views.renderStats({ pending: 3, today: 1, overdue: 2, completed: 5 });
  for (const [label, value] of [['Pendentes', 3], ['Para hoje', 1], ['Atrasados', 2], ['Concluídos', 5]]) {
    assert.ok(html.includes(label), `falta rótulo ${label}`);
    assert.ok(html.includes(`<strong>${value}</strong>`), `falta valor ${value} de ${label}`);
  }
});

test('renderWeek cobre segunda a domingo, ordena por hora e marca dias livres', () => {
  const html = views.renderWeek({ actionPrefix: 'prod', items: WEEK_ITEMS, selectedDate: '2026-12-09', atOf, statusOf });
  const days = [...html.matchAll(/data-week-date="(\d{4}-\d{2}-\d{2})"/g)].map((m) => m[1]);
  assert.deepEqual(days, ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);

  // Quarta: 09:00 antes de 11:00 antes de 14:30 — ordenação por horário.
  const wednesday = html.split('data-week-date="2026-12-09"')[1].split('data-week-date="2026-12-10"')[0];
  const order = ['Reunião de alinhamento', '&lt;script&gt;', 'Enviar proposta'].map((s) => wednesday.indexOf(s));
  assert.ok(order.every((i) => i >= 0), 'itens da quarta não encontrados');
  assert.ok(order[0] < order[1] && order[1] < order[2], 'itens da quarta fora de ordem cronológica');

  // Segunda e domingo têm seus itens; ter, qui, sex e sáb estão livres (4 dias).
  assert.ok(html.includes('Ligar para Ana'));
  assert.ok(html.includes('Revisar semana'));
  assert.equal((html.match(/>Livre</g) || []).length, 4);
});

test('renderWeek escapa título com HTML e marca itens como arrastáveis', () => {
  const html = views.renderWeek({ actionPrefix: 'prod', items: WEEK_ITEMS, selectedDate: '2026-12-09', atOf, statusOf });
  assert.ok(!html.includes('<script>alert(1)</script>'), 'título não escapado');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('draggable="true"'));
  assert.ok(html.includes('data-week-task-id="t-qua-manha"'));
  assert.ok(html.includes('data-action="prod-week-drop"'));
});

test('renderWeek sem itens mostra os 7 dias livres', () => {
  const html = views.renderWeek({ actionPrefix: 'prod', items: [], selectedDate: '2026-12-09', atOf, statusOf });
  assert.equal((html.match(/data-week-date="/g) || []).length, 7);
  assert.equal((html.match(/>Livre</g) || []).length, 7);
});

test('renderCalendar monta a grade do mês com contadores, hoje e data selecionada', () => {
  const items = [
    { id: 'c1', at: at(9, 10), status: 'pending' },
    { id: 'c2', at: at(9, 15), status: 'overdue' },
    { id: 'c3', at: at(15, 9), status: 'completed' },
  ];
  const html = views.renderCalendar({
    actionPrefix: 'prod',
    items,
    month: new Date(2026, 11, 1),
    selectedDate: '2026-12-15',
    atOf: (item) => item.at,
    statusOf: (item) => item.status,
  });
  assert.ok(html.includes('dezembro de 2026'));
  // Dez/2026: dia 1 é terça (offset 2) + 31 dias = 35 células (múltiplo de 7).
  assert.equal((html.match(/task-calendar-day[\s"]/g) || []).length, 35);
  // Dia 9 tem 2 compromissos; dia 15 tem 1 e está selecionado.
  const day9 = html.split('data-date="2026-12-09"')[0].slice(-400) + html.split('data-date="2026-12-09"')[1].split('</button>')[0];
  assert.ok(day9.includes('<small>2</small>'), 'dia 9 deveria mostrar 2 compromissos');
  assert.match(html, /data-date="2026-12-15"[^>]*aria-pressed="true"/);
  assert.ok(html.includes('task-calendar-day selected'));
  // Marcas de status dos dois itens do dia 9.
  assert.ok(day9.includes('calendar-mark pending'));
  assert.ok(day9.includes('calendar-mark overdue'));
  // Navegação de mês e botão Hoje.
  assert.ok(html.includes('data-delta="-1"'));
  assert.ok(html.includes('data-delta="1"'));
  assert.ok(html.includes('data-action="prod-calendar-today"'));
  // Dias fora do mês existem (início da grade) e não contam como do mês.
  assert.ok(html.includes('outside-month'));
  // Cabeçalho dos dias da semana.
  for (const day of ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']) assert.ok(html.includes(`<span>${day}</span>`));
});

test('renderCalendar marca o dia de hoje quando ele está no mês exibido', () => {
  const today = new Date();
  const html = views.renderCalendar({
    actionPrefix: 'prod',
    items: [],
    month: new Date(today.getFullYear(), today.getMonth(), 1),
    selectedDate: null,
    atOf: (item) => item.at,
    statusOf: () => 'pending',
  });
  const todayKey = views.dateKey(today);
  const cell = html.split(`data-date="${todayKey}"`)[1].split('</button>')[0];
  assert.ok(html.includes(`data-date="${todayKey}"`), 'célula de hoje não encontrada');
  assert.ok(/today/.test(html.split(`data-date="${todayKey}"`)[0].slice(-200)), 'célula de hoje sem classe today');
  assert.ok(!cell.includes('<small>'), 'dia sem compromissos não deveria ter contador');
});

test('renderDashboard agrega estatísticas, tipos e urgências', () => {
  const now = new Date();
  const today = (h, m = 0) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m).toISOString();
  const yesterday = (h) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, h).toISOString();
  const items = [
    { id: 'd1', title: 'Hoje 1', at: today(10), status: 'pending', type: 'follow-up', priority: 'urgente' },
    { id: 'd2', title: 'Hoje 2', at: today(15), status: 'pending', type: 'follow-up', priority: 'normal' },
    { id: 'd3', title: 'Atrasado', at: yesterday(9), status: 'overdue', type: 'ligacao', priority: 'alta' },
    { id: 'd4', title: 'Pausado', at: today(11), status: 'paused', type: 'cotacao', priority: 'baixa' },
    { id: 'd5', title: 'Feito hoje', at: today(8), status: 'completed', type: 'follow-up', priority: 'normal', completedAt: today(8, 30) },
    { id: 'd6', title: 'Feito ontem', at: yesterday(8), status: 'completed', type: 'ligacao', priority: 'normal', completedAt: yesterday(8, 30) },
  ];
  const config = {
    statusOf: (i) => i.status,
    atOf: (i) => i.at,
    typeOf: (i) => i.type,
    priorityOf: (i) => i.priority,
    completedAtOf: (i) => i.completedAt || i.at,
    typeLabel: (k) => ({ 'follow-up': 'Follow-up', ligacao: 'Ligação', cotacao: 'Cotação' })[k] || k,
  };
  const html = views.renderDashboard(items, config);
  // Estatísticas: pendentes = 4 (2 hoje + 1 atrasado + 1 pausado), hoje = 2, atrasados = 1, concluídos = 2.
  assert.ok(html.includes('Pendentes') && html.includes('<strong>4</strong>'), 'pendentes deveria ser 4');
  assert.ok(html.includes('Para hoje') && html.includes('<strong>2</strong>'), 'para hoje deveria ser 2');
  assert.ok(html.includes('Atrasados') && html.includes('<strong>1</strong>'), 'atrasados deveria ser 1');
  assert.ok(html.includes('Concluídos') && html.includes('<strong>2</strong>'), 'concluídos deveria ser 2');
  // Legenda por tipo (só pendentes entram): Follow-up 2, Ligação 1, Cotação 1.
  assert.ok(html.includes('Follow-up') && html.includes('<strong>2</strong>'));
  assert.ok(html.includes('Ligação'));
  // Urgências e gráfico de 30 dias.
  for (const label of ['Urgente', 'Alta', 'Normal', 'Baixa']) assert.ok(html.includes(label), `falta urgência ${label}`);
  assert.ok(html.includes('task-completion-chart'));
  assert.ok(html.includes('Concluídos · últimos 30 dias'));
  // Total de conclusões nos últimos 30 dias = 2.
  assert.ok(html.includes('<strong>2</strong><span>conclusões</span>'));
});

test('renderDashboard sem itens mostra zeros e estado vazio', () => {
  const config = {
    statusOf: (i) => i.status, atOf: (i) => i.at, typeOf: (i) => i.type,
    priorityOf: (i) => i.priority, completedAtOf: (i) => i.completedAt || i.at, typeLabel: (k) => k,
  };
  const html = views.renderDashboard([], config);
  assert.ok(html.includes('<strong>0</strong>'));
  assert.ok(html.includes('Sem tarefas pendentes por enquanto.'));
  assert.ok(html.includes('<strong>0</strong><span>conclusões</span>'));
});
