// costa-bot — atendimento de primeiro contato no WhatsApp da Costa & Montenegro.
//
// Regras que este arquivo garante, nesta ordem:
//  1. Contato que ja existia antes da instalacao nunca recebe mensagem.
//  2. Grupos, listas e status sao ignorados.
//  3. Assim que um humano (Eliana) responde, o bot se cala naquele contato para sempre.
//  4. No MODO=mudo nada e enviado: o bot so registra o que teria feito.

import express from 'express';
import { config } from './config.js';
import {
  migrar,
  pool,
  buscarContato,
  criarContatoSeNovo,
  atualizarContato,
  congelarIdentificadores,
  estaCongelado,
  estaLiberado,
  lerConhecimento,
  salvarConhecimento,
  historicoConhecimento,
  versaoDoConhecimento,
  liberarIdentificadores,
  removerLiberacao,
  listarLiberados,
  resetarContatos,
  zerarTudo,
  totalCongelados,
  registrarMensagemDoBot,
  foiOBot,
  registrarLead,
  registrarEvento,
  listarLeads,
  resumoEventos,
} from './db.js';
import {
  enviarTexto,
  mostrarDigitando,
  listarChats,
  estadoDaConexao,
  identificador,
} from './evolution.js';
import { processar, ESTADOS } from './fluxo.js';
import { instalarRotasDeConexao } from './conectar.js';
import { instalarRotasDeSimulacao } from './simulador.js';
import { instalarRotasDoPainel } from './painel.js';
import { criarGuardaDoPainel, instalarSaida } from './acesso.js';
import { momentoDaMensagem, ehMensagemVelha } from './tempo.js';
import { lerMensagem } from './ia.js';
import { criarAgrupador } from './agrupador.js';

const app = express();
app.use(express.json({ limit: '2mb' }));

// ---------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function atrasoAleatorio() {
  const { delayMinMs, delayMaxMs } = config;
  return Math.floor(delayMinMs + Math.random() * (delayMaxMs - delayMinMs));
}

function soNumeros(valor) {
  return String(valor || '').replace(/\D/g, '');
}

// Extrai identidade, texto e metadados do evento da Evolution.
// Devolve null quando o evento nao interessa (grupo, status, sem identidade).
//
// O WhatsApp migrou para LID: a mensagem chega com
//   key.remoteJid    = 116097260990691@lid           (nao e telefone)
//   key.remoteJidAlt = 5515996782039@s.whatsapp.net  (o telefone)
// Os dois precisam ser lidos: o telefone para registrar e responder,
// o lid porque e so ele que aparece na lista de chats antigos.
function interpretarEvento(corpo) {
  const dados = corpo?.data;
  if (!dados) return null;

  const chave = dados.key || {};
  const brutos = [chave.remoteJid, chave.remoteJidAlt, chave.senderPn].filter(
    (x) => typeof x === 'string',
  );
  if (!brutos.length) return null;

  // Grupos, listas e status ficam de fora.
  if (brutos.some((j) => /@(g\.us|broadcast|newsletter)$/.test(j))) return null;

  const ids = brutos.map(identificador).filter(Boolean);
  if (!ids.length) return null;

  const idTelefone = ids.find((i) => i.startsWith('pn:')) || null;
  const idLid = ids.find((i) => i.startsWith('lid:')) || null;

  // Identidade do contato: o telefone quando existe, senao o lid.
  const telefone = idTelefone ? idTelefone.slice(3) : idLid;
  if (!telefone) return null;

  const m = dados.message || {};
  const texto =
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    '';

  return {
    telefone,
    lid: idLid ? idLid.slice(4) : null,
    identificadores: ids, // ["pn:5515...", "lid:1160..."]
    texto: String(texto || '').trim(),
    fromMe: !!chave.fromMe,
    messageId: chave.id || null,
    nome: dados?.pushName || null,
    enviadaEm: momentoDaMensagem(dados),
  };
}

// Decide se o bot pode realmente enviar, de acordo com o modo de operacao.
function podeEnviar(telefone) {
  if (config.modo === 'ativo') return true;
  if (config.modo === 'piloto') return config.whitelist.includes(telefone);
  return false; // mudo
}

async function responder(telefone, texto) {
  const atraso = atrasoAleatorio();
  await mostrarDigitando(telefone, atraso);
  await dormir(atraso);
  const messageId = await enviarTexto(telefone, texto);
  await registrarMensagemDoBot(messageId, telefone);
  return messageId;
}

// ---------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------

app.post(`/webhook/:token`, async (req, res) => {
  if (req.params.token !== config.webhookToken) {
    return res.status(404).json({ erro: 'nao encontrado' });
  }

  // Responde rapido: a Evolution nao deve esperar o nosso processamento.
  res.json({ ok: true });

  try {
    await tratarEvento(req.body);
  } catch (erro) {
    console.error('[webhook] falha ao tratar evento:', erro);
  }
});

// A pessoa manda a ideia em pedacos; o bot espera ela terminar.
const agrupador = criarAgrupador({
  esperaMs: config.agruparMs,
  aoFechar: responderAoBalde,
});

async function tratarEvento(corpo) {
  const evento = corpo?.event || corpo?.Event;
  if (evento && !String(evento).toLowerCase().includes('messages.upsert')) return;

  const msg = interpretarEvento(corpo);
  if (!msg) return;

  // ---- trava 0: mensagem velha ---------------------------------
  // Vale para os dois sentidos. Historico reprocessado nao pode nem gerar
  // resposta nem marcar handoff num contato que hoje esta livre.
  if (ehMensagemVelha(msg.enviadaEm, Date.now(), config.idadeMaximaMinutos)) {
    const idadeMin = Math.round((Date.now() - msg.enviadaEm) / 60000);
    await registrarEvento({
      telefone: msg.telefone,
      fromMe: msg.fromMe,
      messageId: msg.messageId,
      texto: msg.texto || '[sem texto]',
      decisao: `ignorado_mensagem_velha_${idadeMin}min`,
      enviado: false,
    });
    console.log(`[velha] ${msg.telefone} | mensagem de ${idadeMin} min atras, ignorada`);
    return;
  }

  // ---- mensagem SAINDO do numero da empresa --------------------
  if (msg.fromMe) {
    const nossa = await foiOBot(msg.messageId);
    if (nossa) return; // foi o proprio bot, nao e handoff

    // Foi gente de verdade respondendo. O bot some desse contato.
    await criarContatoSeNovo(msg.telefone, null, msg.lid);
    await atualizarContato(msg.telefone, {
      atendimento_humano: true,
      estado: ESTADOS.ENCERRADO,
    });
    await registrarEvento({
      telefone: msg.telefone,
      fromMe: true,
      messageId: msg.messageId,
      texto: msg.texto,
      decisao: 'humano_assumiu',
      enviado: false,
    });
    console.log(`[handoff] humano assumiu ${msg.telefone}, bot silenciado`);
    return;
  }

  // ---- mensagem CHEGANDO ---------------------------------------
  if (!msg.texto) {
    await registrarEvento({
      telefone: msg.telefone,
      fromMe: false,
      messageId: msg.messageId,
      texto: '[sem texto: audio, figurinha ou anexo]',
      decisao: 'ignorado_sem_texto',
      enviado: false,
    });
    return;
  }

  // Trava 1: conversa que ja existia antes do bot.
  // Confere os DOIS enderecos da pessoa (telefone e lid), porque a lista de
  // chats antigos so traz o lid e a mensagem pode chegar por qualquer um deles.
  if (await estaCongelado(msg.identificadores)) {
    await registrarEvento({
      telefone: msg.telefone,
      fromMe: false,
      messageId: msg.messageId,
      texto: msg.texto,
      decisao: 'ignorado_contato_pre_existente',
      enviado: false,
    });
    return;
  }

  const contato = await criarContatoSeNovo(msg.telefone, msg.nome, msg.lid);

  // Trava 2: humano ja assumiu.
  if (contato.atendimento_humano) {
    await registrarEvento({
      telefone: msg.telefone,
      fromMe: false,
      messageId: msg.messageId,
      texto: msg.texto,
      decisao: 'ignorado_atendimento_humano',
      enviado: false,
    });
    return;
  }

  // Passou por todas as travas: entra no balde e espera a pessoa terminar de
  // escrever. Quem responde e o responderAoBalde(), alguns segundos depois.
  const partes = agrupador.adicionar(msg.telefone, msg.texto, msg);
  if (partes > 1) console.log(`[agrupando] ${msg.telefone} | ${partes} mensagens no balde`);
}

// Chamado pelo agrupador quando a pessoa para de escrever. A partir daqui o
// texto ja e o conjunto do que ela mandou, tratado como uma mensagem so.
async function responderAoBalde({ texto, partes, contexto: msg }) {
  if (partes > 1) console.log(`[balde] ${msg.telefone} | ${partes} mensagens viraram uma`);

  // O estado pode ter mudado durante a espera - inclusive a Eliana ter
  // respondido. Por isso le de novo, em vez de confiar no que foi lido antes.
  const contato = await criarContatoSeNovo(msg.telefone, msg.nome, msg.lid);

  if (contato.atendimento_humano) {
    await registrarEvento({
      telefone: msg.telefone,
      fromMe: false,
      messageId: msg.messageId,
      texto,
      decisao: 'ignorado_atendimento_humano',
      enviado: false,
    });
    return;
  }

  // Leitura por IA, quando ligada. So acontece depois de todas as travas:
  // conversa congelada, handoff e mensagem velha nunca chegam ate aqui, entao
  // nao viram chamada de API nem custo.
  let leitura = null;
  if (config.ia.ligada && config.ia.chave) {
    const comecou = Date.now();
    const { texto: conhecimento } = await lerConhecimento();
    leitura = await lerMensagem({
      texto,
      chave: config.ia.chave,
      conhecimento,
      modelo: config.ia.modelo,
      timeoutMs: config.ia.timeoutMs,
    });
    const ms = Date.now() - comecou;
    console.log(
      leitura
        ? `[ia] ${msg.telefone} | ${leitura.intencao}/${leitura.produto ?? '-'}/${leitura.quantidadeKg ?? '-'}${leitura.resposta ? ' +resposta' : ''}${leitura.respostaDescartada ? ' (descartada: ' + leitura.respostaDescartada + ')' : ''} em ${ms}ms`
        : `[ia] ${msg.telefone} | sem leitura em ${ms}ms, seguindo por regra`,
    );
  }

  const decisao = processar({
    estado: contato.estado,
    tentativas: contato.tentativas,
    interesse: contato.interesse,
    quantidadeKg: contato.quantidade_kg === null ? null : Number(contato.quantidade_kg),
    texto,
    minimoKg: config.minimoKg,
    linkBastao11: config.linkBastao11,
    linkBastao74: config.linkBastao74,
    leitura,
  });

  // A resposta da IA entra ANTES do que o fluxo decidiu, nunca no lugar.
  // Ela responde a duvida; o fluxo continua conduzindo a conversa.
  if (leitura?.resposta && decisao.resposta) {
    decisao.resposta = `${leitura.resposta}\n\n${decisao.resposta}`;
    decisao.motivo = `${decisao.motivo}+resposta_ia`;
  }

  const vaiEnviar = !!decisao.resposta && podeEnviar(msg.telefone);

  await registrarEvento({
    telefone: msg.telefone,
    fromMe: false,
    messageId: msg.messageId,
    texto,
    decisao: `${decisao.motivo}${decisao.resposta ? '' : ' (sem resposta)'}`,
    enviado: vaiEnviar,
  });

  if (!decisao.resposta) return;

  // No modo mudo / fora da whitelist a gente para aqui: ja registrou o que faria.
  if (!vaiEnviar) {
    console.log(`[${config.modo}] NAO enviei para ${msg.telefone} | decisao: ${decisao.motivo}`);
    return;
  }

  await atualizarContato(msg.telefone, {
    estado: decisao.estado,
    tentativas: decisao.tentativas,
    interesse: decisao.interesse,
    quantidade_kg: decisao.quantidadeKg ?? null,
    ultima_saudacao_em: contato.ultima_saudacao_em || new Date(),
  });

  if (decisao.lead) {
    await registrarLead({
      telefone: msg.telefone,
      nome: msg.nome || contato.nome,
      interesse: decisao.lead.interesse,
      quantidadeKg: decisao.lead.quantidadeKg,
      desfecho: decisao.lead.desfecho,
    });
  }

  await responder(msg.telefone, decisao.resposta);
  console.log(`[enviado] ${msg.telefone} | ${decisao.motivo}`);
}

// ---------------------------------------------------------------
// Rotas administrativas
// ---------------------------------------------------------------

function exigirAdmin(req, res, next) {
  const token = req.query.token || req.get('x-admin-token');
  if (token !== config.adminToken) return res.status(404).json({ erro: 'nao encontrado' });
  next();
}

instalarRotasDeConexao(app, exigirAdmin);

// Painel e simulador sao do cliente: senha propria, sem alcance de
// administracao. O /conectar fica de fora porque entrega o QR do WhatsApp.
const exigirPainel = criarGuardaDoPainel({
  senha: config.painelSenha,
  segredo: config.adminToken,
  tokenAdmin: config.adminToken,
});
app.use(express.urlencoded({ extended: false }));
instalarSaida(app);
// Quem acerta a senha passa pelo guarda e cai aqui; quem erra nem chega.
app.post('/painel/entrar', exigirPainel, (_req, res) => res.redirect('/painel'));
instalarRotasDeSimulacao(app, exigirPainel);
instalarRotasDoPainel(app, exigirPainel);

app.get('/saude', async (_req, res) => {
  try {
    await pool.query('select 1');
    res.json({
      ok: true,
      modo: config.modo,
      minimoKg: config.minimoKg,
      ia: config.ia.ligada ? config.ia.modelo : 'desligada',
      temChaveIA: !!config.ia.chave,
    });
  } catch (erro) {
    res.status(500).json({ ok: false, erro: erro.message });
  }
});

// Congela quem ja era contato antes do bot existir.
// RODAR UMA VEZ, logo depois de conectar o numero e ANTES de sair do modo mudo.
app.post('/admin/congelar-antigos', exigirAdmin, async (_req, res) => {
  try {
    const ids = await listarChats();
    const gravados = await congelarIdentificadores(ids);
    const total = await totalCongelados();
    console.log(`[bootstrap] ${ids.length} identificadores encontrados, ${total} congelados no total`);
    res.json({
      ok: true,
      encontrados: ids.length,
      novos: gravados,
      totalCongelado: total,
      porTipo: {
        telefone: ids.filter((i) => i.startsWith('pn:')).length,
        lid: ids.filter((i) => i.startsWith('lid:')).length,
      },
    });
  } catch (erro) {
    res.status(500).json({ ok: false, erro: erro.message });
  }
});

// Zera a base. So funciona com a palavra de confirmacao, para ninguem
// apagar sem querer. Usado ao trocar o numero conectado.
app.post('/admin/zerar', exigirAdmin, async (req, res) => {
  if (String(req.query.confirmar || '') !== 'sim') {
    return res.status(400).json({ erro: 'faltou ?confirmar=sim' });
  }
  try {
    const apagados = await zerarTudo();
    console.log('[zerar] base limpa:', JSON.stringify(apagados));
    res.json({ ok: true, apagados });
  } catch (erro) {
    res.status(500).json({ ok: false, erro: erro.message });
  }
});

// Confere se um contato especifico esta congelado. Util para validar a trava
// sem precisar mandar mensagem de verdade.
app.get('/admin/checar', exigirAdmin, async (req, res) => {
  const alvo = String(req.query.numero || '').replace(/\D/g, '');
  if (!alvo) return res.status(400).json({ erro: 'use ?numero=5515999998888' });
  const ids = [`pn:${alvo}`, `lid:${alvo}`];
  const liberado = await estaLiberado(ids);
  res.json({
    numero: alvo,
    congelado: await estaCongelado(ids),
    liberado,
    botResponde: !(await estaCongelado(ids)),
  });
});

// Numeros que podem falar com o bot mesmo estando congelados.
// Serve para teste: quem vai testar quase sempre ja conversou com a empresa.
function numerosDaQuery(req) {
  return String(req.query.numeros || req.query.numero || '')
    .split(',')
    .map((n) => n.replace(/\D/g, ''))
    .filter(Boolean);
}

app.post('/admin/liberar', exigirAdmin, async (req, res) => {
  const numeros = numerosDaQuery(req);
  if (!numeros.length) {
    return res.status(400).json({ erro: 'use ?numeros=5515999998888,5511888887777' });
  }
  const ids = numeros.flatMap((n) => [`pn:${n}`, `lid:${n}`]);
  const novos = await liberarIdentificadores(ids);
  console.log(`[liberado] ${numeros.join(', ')}`);
  res.json({ ok: true, numeros, novos, total: (await listarLiberados()).length });
});

app.post('/admin/recongelar', exigirAdmin, async (req, res) => {
  const numeros = numerosDaQuery(req);
  if (!numeros.length) {
    return res.status(400).json({ erro: 'use ?numeros=5515999998888 ou ?numeros=todos' });
  }
  const ids = numeros.flatMap((n) => [`pn:${n}`, `lid:${n}`]);
  const removidos = await removerLiberacao(ids);
  console.log(`[recongelado] ${numeros.join(', ')}`);
  res.json({ ok: true, numeros, removidos, total: (await listarLiberados()).length });
});

// Zera o estado de conversa de um contato: ele volta a ser desconhecido para
// o bot, inclusive depois de "humano assumiu". So para teste.
app.post('/admin/resetar', exigirAdmin, async (req, res) => {
  const numeros = numerosDaQuery(req);
  if (!numeros.length) {
    return res.status(400).json({ erro: 'use ?numeros=5515999998888,5511888887777' });
  }
  const apagado = await resetarContatos(numeros);
  console.log(`[reset] ${numeros.join(', ')}`);
  res.json({ ok: true, numeros, apagado });
});

app.get('/admin/liberados', exigirAdmin, async (_req, res) => {
  const linhas = await listarLiberados();
  const numeros = [...new Set(linhas.map((l) => l.identificador.split(':')[1]))];
  res.json({ total: numeros.length, numeros, detalhe: linhas });
});

app.get('/admin/conexao', exigirAdmin, async (_req, res) => {
  try {
    res.json(await estadoDaConexao());
  } catch (erro) {
    res.status(500).json({ ok: false, erro: erro.message });
  }
});

app.get('/admin/eventos', exigirAdmin, async (req, res) => {
  const limite = Math.min(Number(req.query.limite) || 200, 2000);
  res.json(await resumoEventos(limite));
});

app.get('/admin/leads.csv', exigirAdmin, async (_req, res) => {
  const linhas = await listarLeads(5000);
  const cabecalho = 'telefone;nome;interesse;quantidade_kg;desfecho;criado_em';
  const corpo = linhas
    .map((l) =>
      [
        l.telefone,
        (l.nome || '').replace(/;/g, ','),
        l.interesse || '',
        l.quantidade_kg ?? '',
        l.desfecho,
        new Date(l.criado_em).toISOString(),
      ].join(';'),
    )
    .join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="leads-costa.csv"');
  res.send(`${cabecalho}\n${corpo}`);
});

// ---------------------------------------------------------------

async function iniciar() {
  await migrar();
  app.listen(config.porta, () => {
    console.log(`costa-bot ouvindo na porta ${config.porta}`);
    console.log(`MODO: ${config.modo.toUpperCase()}  |  minimo: ${config.minimoKg} kg`);
    if (config.modo === 'mudo') {
      console.log('>> Nenhuma mensagem sera enviada. Consulte /admin/eventos para ver as decisoes.');
    }
    if (config.modo === 'piloto') {
      console.log(`>> Respondendo apenas: ${config.whitelist.join(', ')}`);
    }
  });
}

iniciar().catch((erro) => {
  console.error('Falha ao iniciar o costa-bot:', erro);
  process.exit(1);
});
