// Deep link CRM -> Painel Multi-sessão (18/12/2026).
// painel-multisessao://conversa?phone=5511...&text=...&nome=...
// O painel NÃO abre a conversa direto: mostra o seletor de sessão e só
// abre no WhatsApp Web da sessão escolhida, sem enviar mensagem.
const PROTOCOL = 'painel-multisessao';
const MAX_TEXT = 1000;
const MAX_NAME = 120;

function normalizeBrazilPhone(value) {
  const input = String(value || '').trim();
  if (!input || !/^[+\d\s().-]+$/.test(input)) return null;
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('55') && [12, 13].includes(digits.length)) digits = digits.slice(2);
  if (![10, 11].includes(digits.length)) return null;
  const ddd = Number(digits.slice(0, 2));
  if (ddd < 11 || ddd > 99) return null;
  return `55${digits}`;
}

function cleanText(value, max) {
  return String(value || '').replace(/\u0000/g, '').slice(0, max);
}

function parseConversationLink(value) {
  let url;
  try { url = new URL(String(value || '')); } catch { return null; }
  if (url.protocol !== `${PROTOCOL}:`) return null;
  const host = (url.hostname || '').toLowerCase();
  const path = (url.pathname || '').replace(/^\/+/, '').toLowerCase();
  if (host !== 'conversa' && path !== 'conversa') return null;
  const phone = normalizeBrazilPhone(url.searchParams.get('phone') || url.searchParams.get('telefone') || '');
  if (!phone) return null;
  return {
    phone,
    text: cleanText(url.searchParams.get('text') || url.searchParams.get('mensagem') || '', MAX_TEXT),
    name: cleanText(url.searchParams.get('nome') || url.searchParams.get('name') || '', MAX_NAME).trim(),
    // &prefer=<numero da sessao>: destaca/ordena a sessao preferida (ultimo
    // numero usado com o lead) no seletor; invalido vira '' (sem preferencia).
    prefer: normalizeBrazilPhone(url.searchParams.get('prefer') || url.searchParams.get('preferido') || '') || ''
  };
}

function findConversationLink(argv) {
  for (const arg of argv || []) {
    const parsed = parseConversationLink(arg);
    if (parsed) return parsed;
  }
  return null;
}

// Links de conversa do WhatsApp clicados dentro do painel/CRM:
// wa.me/<phone>, api.whatsapp.com/send?phone=, web.whatsapp.com/send?phone=
function parseWhatsAppChatLink(value) {
  let url;
  try { url = new URL(String(value || '')); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase();
  let phone = null;
  if (host === 'wa.me' || host === 'www.wa.me') {
    phone = normalizeBrazilPhone(decodeURIComponent(url.pathname.replace(/^\/+/, '')));
  } else if (host === 'api.whatsapp.com' || host === 'web.whatsapp.com' || host === 'chat.whatsapp.com') {
    if (host === 'chat.whatsapp.com') return null; // convite de grupo, não conversa
    phone = normalizeBrazilPhone(url.searchParams.get('phone') || '');
  } else return null;
  if (!phone) return null;
  return { phone, text: cleanText(url.searchParams.get('text') || '', MAX_TEXT), name: '', prefer: '' };
}

function conversationUrl(phone, text) {
  const normalized = normalizeBrazilPhone(phone);
  if (!normalized) return '';
  return `https://web.whatsapp.com/send?phone=${encodeURIComponent(normalized)}`
    + (text ? `&text=${encodeURIComponent(cleanText(text, MAX_TEXT))}` : '');
}

module.exports = { PROTOCOL, MAX_TEXT, MAX_NAME, normalizeBrazilPhone, parseConversationLink, findConversationLink, parseWhatsAppChatLink, conversationUrl };
