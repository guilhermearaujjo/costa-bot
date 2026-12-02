// Cliente minimo da Evolution API.
// So usa o que o bot precisa: enviar texto, mostrar "digitando" e listar chats.

import { config } from './config.js';

const BASE = config.evolution.url;
const INSTANCIA = config.evolution.instancia;

async function chamar(caminho, { metodo = 'POST', corpo } = {}) {
  const resposta = await fetch(`${BASE}${caminho}`, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      apikey: config.evolution.apikey,
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });

  const bruto = await resposta.text();
  let dados = null;
  try {
    dados = bruto ? JSON.parse(bruto) : null;
  } catch {
    dados = bruto;
  }

  if (!resposta.ok) {
    throw new Error(
      `Evolution ${metodo} ${caminho} respondeu ${resposta.status}: ${
        typeof dados === 'string' ? dados.slice(0, 300) : JSON.stringify(dados).slice(0, 300)
      }`,
    );
  }

  return dados;
}

// Envia texto e devolve o ID da mensagem, para a gente saber depois que foi o bot.
export async function enviarTexto(telefone, texto, { delayMs = 0 } = {}) {
  const dados = await chamar(`/message/sendText/${INSTANCIA}`, {
    corpo: {
      number: telefone,
      text: texto,
      delay: delayMs,
      linkPreview: false,
    },
  });

  return dados?.key?.id || dados?.messageId || null;
}

// Mostra "digitando..." por alguns segundos antes da resposta.
// Se falhar, nao e motivo para abortar o atendimento.
export async function mostrarDigitando(telefone, duracaoMs) {
  try {
    await chamar(`/chat/sendPresence/${INSTANCIA}`, {
      corpo: { number: telefone, presence: 'composing', delay: duracaoMs },
    });
  } catch (erro) {
    console.warn('[evolution] nao consegui enviar presenca:', erro.message);
  }
}

// Converte um endereco do WhatsApp num identificador prefixado.
// O WhatsApp usa dois enderecos para a mesma pessoa:
//   5515999998888@s.whatsapp.net -> "pn:5515999998888"
//   116097260990691@lid          -> "lid:116097260990691"
// Grupos, listas e status nao viram identificador.
export function identificador(jid) {
  if (typeof jid !== 'string' || !jid.includes('@')) return null;
  const [bruto, dominio] = jid.split('@');
  const digitos = bruto.split(':')[0].replace(/\D/g, '');
  if (!digitos || digitos === '0') return null;
  if (dominio === 's.whatsapp.net') return `pn:${digitos}`;
  if (dominio === 'lid') return `lid:${digitos}`;
  return null; // g.us, broadcast, newsletter
}

// Lista todos os chats da instancia. Usado uma unica vez, na instalacao,
// para congelar quem ja era contato antes do bot existir.
//
// ATENCAO: hoje o WhatsApp devolve esses chats como @lid, sem o telefone.
// Por isso congelamos o identificador que vier, seja pn ou lid, e na hora
// da mensagem conferimos os dois.
export async function listarChats() {
  const dados = await chamar(`/chat/findChats/${INSTANCIA}`, { corpo: {} });
  const lista = Array.isArray(dados) ? dados : dados?.chats || [];

  const ids = new Set();
  for (const c of lista) {
    for (const campo of [c?.remoteJid, c?.id, c?.jid, c?.lastMessage?.key?.remoteJid, c?.lastMessage?.key?.remoteJidAlt]) {
      const id = identificador(campo);
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

export async function estadoDaConexao() {
  return chamar(`/instance/connectionState/${INSTANCIA}`, { metodo: 'GET' });
}
