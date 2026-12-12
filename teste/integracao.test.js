// Teste de integracao: sobe o bot de verdade contra uma Evolution falsa
// e um Postgres de teste, e verifica as quatro travas de seguranca.
//
// Uso:
//   DATABASE_URL=postgres://... node teste/integracao.test.js

import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';

const PORTA_EVOLUTION = 4555;
const PORTA_BOT = 4556;
const TOKEN = 'tk-teste';
const ADMIN = 'ad-teste';
const L11 = 'https://ml.exemplo/bastao-11mm';
const L74 = 'https://ml.exemplo/bastao-74mm';

const DATABASE_URL =
  process.env.DATABASE_URL || 'postgres://postgres@127.0.0.1:5433/costabot';

let passou = 0;
let falhou = 0;

async function teste(nome, fn) {
  try {
    await fn();
    passou += 1;
    console.log(`  ok   ${nome}`);
  } catch (erro) {
    falhou += 1;
    console.error(`  FALHOU  ${nome}`);
    console.error(`         ${erro.message}`);
  }
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Evolution falsa -------------------------------------------

const enviadas = [];
let chatsExistentes = [];
let contadorId = 0;

const evolucaoFalsa = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (c) => (corpo += c));
  req.on('end', () => {
    const dados = corpo ? JSON.parse(corpo) : {};
    res.setHeader('Content-Type', 'application/json');

    if (req.url.startsWith('/message/sendText')) {
      contadorId += 1;
      const id = `BOT_${contadorId}`;
      enviadas.push({ numero: dados.number, texto: dados.text, id });
      return res.end(JSON.stringify({ key: { id } }));
    }
    if (req.url.startsWith('/chat/sendPresence')) return res.end(JSON.stringify({ ok: true }));
    if (req.url.startsWith('/chat/findChats')) {
      return res.end(JSON.stringify(chatsExistentes.map((jid) => ({ remoteJid: jid }))));
    }
    if (req.url.startsWith('/instance/connectionState')) {
      return res.end(JSON.stringify({ state: 'open' }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
});

// --- helpers ---------------------------------------------------

async function enviarWebhook({
  telefone,
  texto,
  fromMe = false,
  messageId,
  jid,
  lid,
  soLid = false,
  minutosAtras = 0,
  semEsperar = false,
}) {
  const key = {
    remoteJid: jid || (lid ? `${lid}@lid` : `${telefone}@s.whatsapp.net`),
    fromMe,
    id: messageId || `MSG_${Math.random().toString(36).slice(2)}`,
  };
  // Como o WhatsApp entrega hoje: lid no remoteJid e o telefone no remoteJidAlt.
  if (lid && !soLid) key.remoteJidAlt = `${telefone}@s.whatsapp.net`;

  const corpo = {
    event: 'messages.upsert',
    data: {
      key,
      pushName: 'Cliente Teste',
      message: { conversation: texto },
      messageTimestamp: Math.floor((Date.now() - minutosAtras * 60 * 1000) / 1000),
    },
  };

  const resposta = await fetch(`http://127.0.0.1:${PORTA_BOT}/webhook/${TOKEN}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  assert.equal(resposta.status, 200);
  if (!semEsperar) await dormir(300); // o webhook responde antes de processar
}

function enviadasPara(telefone) {
  return enviadas.filter((e) => e.numero === telefone);
}

async function esperarEnvio(telefone, quantidade, limiteMs = 3000) {
  const ate = Date.now() + limiteMs;
  while (Date.now() < ate) {
    if (enviadasPara(telefone).length >= quantidade) return;
    await dormir(100);
  }
}

// --- execucao --------------------------------------------------

let bot;

async function subirBot(modo = 'ativo', extra = {}) {
  bot = spawn('node', ['src/index.js'], {
    env: {
      ...process.env,
      PORT: String(PORTA_BOT),
      MODO: modo,
      EVOLUTION_URL: `http://127.0.0.1:${PORTA_EVOLUTION}`,
      EVOLUTION_APIKEY: 'k',
      EVOLUTION_INSTANCE: 'costa',
      WEBHOOK_TOKEN: TOKEN,
      ADMIN_TOKEN: ADMIN,
      DATABASE_URL,
      MINIMO_KG: '25',
      LINK_ML_BASTAO_11MM: L11,
      LINK_ML_BASTAO_74MM: L74,
      DELAY_MIN_MS: '0',
      DELAY_MAX_MS: '1',
      // Janela de agrupamento quase zero: assim cada mensagem do teste e
      // tratada sozinha, como era antes. O teste de agrupamento sobe o bot
      // com uma janela maior de proposito.
      AGRUPAR_MS: '40',
      PAINEL_SENHA: 'SenhaDeTeste',
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  bot.stderr.on('data', (d) => process.stderr.write(`[bot] ${d}`));

  const ate = Date.now() + 15000;
  while (Date.now() < ate) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/saude`);
      if (r.ok) return;
    } catch {
      /* ainda subindo */
    }
    await dormir(200);
  }
  throw new Error('bot nao subiu a tempo');
}

async function limparBanco() {
  const pg = (await import('pg')).default;
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  await pool.query(`
    drop table if exists eventos, leads, mensagens_bot, contatos,
                         contatos_congelados, contatos_liberados, conhecimento cascade;
  `);
  await pool.end();
}

async function principal() {
  await limparBanco();
  await new Promise((r) => evolucaoFalsa.listen(PORTA_EVOLUTION, r));

  const ANTIGO = '5511900000001';
  const NOVO = '5511900000002';
  const PEQUENO = '5511900000003';
  const HANDOFF = '5511900000004';

  chatsExistentes = [`${ANTIGO}@s.whatsapp.net`];

  await subirBot('ativo');

  console.log('\n-- trava 1: contato pre-existente --');

  await teste('congelar-antigos registra os chats que ja existiam', async () => {
    const r = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/admin/congelar-antigos?token=${ADMIN}`,
      { method: 'POST' },
    );
    const dados = await r.json();
    assert.equal(dados.ok, true);
    assert.equal(dados.encontrados, 1);
  });

  await teste('contato antigo escreve e NAO recebe resposta', async () => {
    await enviarWebhook({ telefone: ANTIGO, texto: 'oi, quero cola' });
    await dormir(500);
    assert.equal(enviadasPara(ANTIGO).length, 0);
  });

  console.log('\n-- trava 2: grupos --');

  await teste('mensagem de grupo e ignorada', async () => {
    await enviarWebhook({
      telefone: NOVO,
      texto: 'oi',
      jid: '120363000000000000@g.us',
    });
    await dormir(400);
    assert.equal(enviadas.length, 0);
  });

  console.log('\n-- fluxo completo, contato novo --');

  await teste('"oi" pergunta a quantidade sem anunciar o minimo', async () => {
    await enviarWebhook({ telefone: NOVO, texto: 'oi' });
    await esperarEnvio(NOVO, 1);
    const [msg] = enviadasPara(NOVO);
    assert.ok(msg, 'nenhuma mensagem enviada');
    assert.match(msg.texto, /quantidade/i);
    assert.doesNotMatch(msg.texto, /25 kg/, 'a saudacao voltou a anunciar o minimo');
    assert.ok(!msg.texto.includes(L11), 'nao pode mandar link na saudacao');
  });


  await teste('responde a quantidade e vira lead', async () => {
    await enviarWebhook({ telefone: NOVO, texto: '200' });
    await esperarEnvio(NOVO, 2);
    assert.match(enviadasPara(NOVO)[1].texto, /atendente/i);
  });

  await teste('depois de encerrado o bot nao fala mais', async () => {
    await enviarWebhook({ telefone: NOVO, texto: 'oi de novo' });
    await dormir(500);
    assert.equal(enviadasPara(NOVO).length, 2);
  });

  await teste('volume alto na primeira frase resolve em UMA mensagem', async () => {
    const DIRETO = '5511900000020';
    await enviarWebhook({ telefone: DIRETO, texto: 'bom dia, preciso de 400 kg de cola por mes' });
    await esperarEnvio(DIRETO, 1);
    const msgs = enviadasPara(DIRETO);
    assert.equal(msgs.length, 1, 'gastou mais de uma mensagem');
    assert.match(msgs[0].texto, /atendente/i);
  });

  await teste('saida definitiva depois de duas incompreensoes', async () => {
    const PERDIDO = '5511900000031';
    await enviarWebhook({ telefone: PERDIDO, texto: 'oi' });
    await esperarEnvio(PERDIDO, 1);
    await enviarWebhook({ telefone: PERDIDO, texto: 'depende' });
    await esperarEnvio(PERDIDO, 2);
    await enviarWebhook({ telefone: PERDIDO, texto: 'sei la' });
    await esperarEnvio(PERDIDO, 3);
    const msgs = enviadasPara(PERDIDO);
    assert.match(msgs[2].texto, /atendente/i, 'nao entregou para humano');
    await enviarWebhook({ telefone: PERDIDO, texto: 'ainda ta ai?' });
    await dormir(600);
    assert.equal(enviadasPara(PERDIDO).length, 3, 'continuou falando depois do fallback');
  });

  console.log('\n-- abaixo do minimo --');

  await teste('bastao pequeno recebe os dois links do Mercado Livre', async () => {
    await enviarWebhook({ telefone: PEQUENO, texto: 'queria 5kg de bastao de cola quente' });
    await esperarEnvio(PEQUENO, 1);
    const [msg] = enviadasPara(PEQUENO);
    assert.ok(msg.texto.includes(L11), 'faltou o 11mm');
    assert.ok(msg.texto.includes(L74), 'faltou o 7,4mm');
  });

  await teste('granulado pequeno NAO recebe link de bastao', async () => {
    const GRAN = '5511900000006';
    await enviarWebhook({ telefone: GRAN, texto: 'queria 5kg de cola granulada' });
    await esperarEnvio(GRAN, 1);
    const [msg] = enviadasPara(GRAN);
    assert.ok(!msg.texto.includes(L11), 'mandou link errado');
    assert.ok(!msg.texto.includes(L74), 'mandou link errado');
    assert.match(msg.texto, /atendente/i);
  });

  console.log('\n-- trava 3: a Eliana assume --');

  await teste('contato novo recebe a saudacao', async () => {
    await enviarWebhook({ telefone: HANDOFF, texto: 'bom dia' });
    await esperarEnvio(HANDOFF, 1);
    assert.equal(enviadasPara(HANDOFF).length, 1);
  });

  await teste('resposta humana silencia o bot naquele contato', async () => {
    // fromMe com ID que o bot nao conhece = foi gente de verdade
    await enviarWebhook({
      telefone: HANDOFF,
      texto: 'Oi! Aqui e a Eliana, pode falar',
      fromMe: true,
      messageId: 'HUMANO_1',
    });
    await enviarWebhook({ telefone: HANDOFF, texto: '100' });
    await dormir(600);
    assert.equal(enviadasPara(HANDOFF).length, 1, 'o bot falou depois do humano');
  });

  await teste('eco da propria mensagem do bot nao conta como humano', async () => {
    const ECO = '5511900000005';
    await enviarWebhook({ telefone: ECO, texto: 'oi' });
    await esperarEnvio(ECO, 1);
    const idDoBot = enviadasPara(ECO)[0].id;

    // a Evolution devolve a mensagem do proprio bot como fromMe
    await enviarWebhook({ telefone: ECO, texto: 'menu', fromMe: true, messageId: idDoBot });
    await enviarWebhook({ telefone: ECO, texto: '100' });
    await esperarEnvio(ECO, 2);
    assert.equal(enviadasPara(ECO).length, 2, 'o bot se calou por engano');
  });

  console.log('\n-- LID: o endereco novo do WhatsApp --');

  await teste('mensagem que chega so com lid nao e tratada como grupo', async () => {
    const SOLID = '5511900000010';
    await enviarWebhook({ telefone: SOLID, texto: 'oi', lid: '111222333444555', soLid: true });
    await esperarEnvio(SOLID, 0, 1500);
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/eventos?token=${ADMIN}`);
    const ev = await r.json();
    const meu = ev.find((e) => e.telefone === 'lid:111222333444555');
    assert.ok(meu, 'o evento nem foi registrado: foi descartado como grupo');
    assert.match(meu.decisao, /saudacao/);
  });

  await teste('mensagem com lid + telefone registra pelo telefone', async () => {
    const COMPN = '5511900000011';
    await enviarWebhook({ telefone: COMPN, texto: 'oi', lid: '999888777666555' });
    await esperarEnvio(COMPN, 1);
    assert.equal(enviadasPara(COMPN).length, 1, 'nao respondeu pelo telefone');
  });

  await teste('contato congelado SO pelo lid continua mudo quando escreve', async () => {
    const CONG = '5511900000012';
    const LID = '555444333222111';

    // a lista de chats do WhatsApp hoje devolve apenas @lid, sem telefone
    chatsExistentes = [`${LID}@lid`];
    const r = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/admin/congelar-antigos?token=${ADMIN}`,
      { method: 'POST' },
    );
    const d = await r.json();
    assert.equal(d.porTipo.lid >= 1, true, 'o lid nao foi congelado');

    // a mensagem chega com os dois enderecos; o congelado e so o lid
    await enviarWebhook({ telefone: CONG, texto: 'oi, quero cola', lid: LID });
    await dormir(800);
    assert.equal(enviadasPara(CONG).length, 0, 'respondeu um contato congelado pelo lid');
  });

  await teste('rota /admin/checar confirma o congelamento', async () => {
    const r = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/admin/checar?numero=555444333222111&token=${ADMIN}`,
    );
    const d = await r.json();
    assert.equal(d.congelado, true);
  });

  // -------------------------------------------------------------
  // Liberar numero congelado, um a um.
  // Quem vai testar quase sempre ja conversou com a empresa, entao esta
  // congelado e o bot fica mudo com ele. Sem isto so da para testar com
  // um chip virgem.
  // -------------------------------------------------------------
  console.log('\n-- liberacao pontual de congelados --');

  const PRESO = '5511900000051';
  const PRESO_LID = '777666555444333';

  await teste('numero congelado comeca mudo', async () => {
    chatsExistentes = [`${PRESO}@s.whatsapp.net`];
    await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/congelar-antigos?token=${ADMIN}`, {
      method: 'POST',
    });
    await enviarWebhook({ telefone: PRESO, texto: 'oi, quero cola' });
    await dormir(700);
    assert.equal(enviadasPara(PRESO).length, 0);
  });

  await teste('depois de liberado, o mesmo numero recebe resposta', async () => {
    const r = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/admin/liberar?numeros=${PRESO}&token=${ADMIN}`,
      { method: 'POST' },
    );
    const d = await r.json();
    assert.equal(d.ok, true);

    await enviarWebhook({ telefone: PRESO, texto: 'oi, quero cola' });
    await esperarEnvio(PRESO, 1);
    assert.equal(enviadasPara(PRESO).length, 1, 'continuou mudo depois de liberado');
  });

  await teste('a liberacao pelo telefone vence congelamento pelo lid', async () => {
    const DOIS = '5511900000052';
    const LID2 = '121212121212121'; // diferente do lid usado no bloco LID
    chatsExistentes = [`${LID2}@lid`];
    await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/congelar-antigos?token=${ADMIN}`, {
      method: 'POST',
    });
    await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/liberar?numeros=${DOIS}&token=${ADMIN}`, {
      method: 'POST',
    });

    await enviarWebhook({ telefone: DOIS, texto: 'oi, quero cola', lid: LID2 });
    await esperarEnvio(DOIS, 1);
    assert.equal(enviadasPara(DOIS).length, 1, 'o lid congelado venceu a liberacao');
  });

  await teste('checar mostra congelado e liberado', async () => {
    const r = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/admin/checar?numero=${PRESO}&token=${ADMIN}`,
    );
    const d = await r.json();
    assert.equal(d.liberado, true);
    assert.equal(d.botResponde, true);
  });

  await teste('recongelar devolve o silencio', async () => {
    enviadas.length = 0;
    const r = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/admin/recongelar?numeros=${PRESO}&token=${ADMIN}`,
      { method: 'POST' },
    );
    assert.equal((await r.json()).ok, true);

    await enviarWebhook({ telefone: PRESO, texto: 'oi, quero cola de novo' });
    await dormir(800);
    assert.equal(enviadasPara(PRESO).length, 0, 'continuou falando depois de recongelado');
  });

  await teste('a lista de liberados nao guarda quem foi recongelado', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/liberados?token=${ADMIN}`);
    const d = await r.json();
    assert.equal(d.numeros.includes(PRESO), false);
  });

  // -------------------------------------------------------------
  // Reset de contato, para repetir teste.
  // A trava "humano assumiu" e definitiva de proposito. Quem testa precisa
  // conseguir voltar ao zero sem trocar de chip.
  // -------------------------------------------------------------
  console.log('\n-- reset de contato para reteste --');

  const RETESTE = '5511900000061';

  await teste('depois do handoff o bot fica mudo', async () => {
    enviadas.length = 0;
    await enviarWebhook({ telefone: RETESTE, texto: 'oi, quero cola' });
    await esperarEnvio(RETESTE, 1);
    await enviarWebhook({ telefone: RETESTE, texto: 'ja respondo', fromMe: true });
    await dormir(400);

    enviadas.length = 0;
    await enviarWebhook({ telefone: RETESTE, texto: 'oi de novo' });
    await dormir(700);
    assert.equal(enviadasPara(RETESTE).length, 0, 'respondeu depois do handoff');
  });

  await teste('depois do reset ele volta a ser contato novo', async () => {
    const r = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/admin/resetar?numeros=${RETESTE}&token=${ADMIN}`,
      { method: 'POST' },
    );
    assert.equal((await r.json()).ok, true);

    enviadas.length = 0;
    await enviarWebhook({ telefone: RETESTE, texto: 'oi, quero cola' });
    await esperarEnvio(RETESTE, 1);
    assert.equal(enviadasPara(RETESTE).length, 1, 'continuou mudo depois do reset');
  });

  await teste('o reset nao apaga o log de eventos', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/eventos?token=${ADMIN}`);
    const eventos = await r.json();
    assert.ok(
      eventos.filter((e) => e.telefone === RETESTE).length >= 3,
      'o historico de eventos sumiu junto',
    );
  });

  await teste('o reset nao mexe no congelamento', async () => {
    const r = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/admin/checar?numero=555444333222111&token=${ADMIN}`,
    );
    assert.equal((await r.json()).congelado, true);
  });

  // -------------------------------------------------------------
  // Chat de teste no navegador. Roda o fluxo real sem tocar o banco
  // nem o WhatsApp.
  // -------------------------------------------------------------
  console.log('\n-- simulador --');

  let sessaoSim = null;

  await teste('abre sessao com numero inventado', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/simular/nova?token=${ADMIN}`, {
      method: 'POST',
    });
    const d = await r.json();
    sessaoSim = d.sessao;
    assert.ok(sessaoSim, 'nao devolveu sessao');
    assert.match(d.numero, /^55\d{10,11}$/, `numero estranho: ${d.numero}`);
  });

  const falarNoSimulador = async (texto) => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/simular/mensagem?token=${ADMIN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessao: sessaoSim, texto }),
    });
    return r.json();
  };

  await teste('conversa completa roda igual ao WhatsApp', async () => {
    const a = await falarNoSimulador('bom dia');
    assert.equal(a.motivo, 'saudacao_pedindo_quantidade');
    const b = await falarNoSimulador('preciso de 500 kg');
    assert.equal(b.motivo, 'lead_qualificado');
    assert.equal(b.lead.quantidadeKg, 500);
  });

  await teste('o simulador nao grava lead no banco', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/leads.csv?token=${ADMIN}`);
    const csv = await r.text();
    // o lead de 500 kg que acabou de rodar no simulador nao pode ter ido
    // para o CSV junto com os leads de verdade
    const linhas = csv.trim().split('\n').length;
    assert.ok(linhas < 20, `CSV cresceu demais: ${linhas} linhas`);
  });

  await teste('sessao inexistente devolve 410', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/simular/mensagem?token=${ADMIN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessao: 'naoexiste', texto: 'oi' }),
    });
    assert.equal(r.status, 410);
  });

  await teste('o simulador nao abre sem credencial', async () => {
    const boa = await fetch(`http://127.0.0.1:${PORTA_BOT}/simular?token=${ADMIN}`);
    const ma = await fetch(`http://127.0.0.1:${PORTA_BOT}/simular?token=errado`, { redirect: 'manual' });
    assert.equal(boa.status, 200);
    assert.equal(ma.status, 401, 'deixou entrar sem senha');
  });

  // -------------------------------------------------------------
  // Painel de informacoes: o cliente escreve o que o bot pode dizer.
  // -------------------------------------------------------------
  console.log('\n-- painel de informacoes --');

  await teste('comeca vazio', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel/conhecimento?token=${ADMIN}`);
    const d = await r.json();
    assert.equal(d.texto, '');
  });

  await teste('salva e devolve o que foi escrito', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel/conhecimento?token=${ADMIN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texto: 'Granulado: R$ 32,00 por kg', autor: 'Anderson' }),
    });
    assert.equal((await r.json()).ok, true);

    const lido = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/painel/conhecimento?token=${ADMIN}`,
    ).then((x) => x.json());
    assert.equal(lido.texto, 'Granulado: R$ 32,00 por kg');
    assert.equal(lido.autor, 'Anderson');
  });

  await teste('guarda versao anterior em vez de sobrescrever', async () => {
    await fetch(`http://127.0.0.1:${PORTA_BOT}/painel/conhecimento?token=${ADMIN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texto: 'Granulado: R$ 35,00 por kg', autor: 'Eliana' }),
    });
    const d = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/painel/conhecimento?token=${ADMIN}`,
    ).then((x) => x.json());
    assert.equal(d.texto, 'Granulado: R$ 35,00 por kg');
    assert.ok(d.historico.length >= 2, 'nao guardou o historico');

    const anterior = d.historico[1];
    const v = await fetch(
      `http://127.0.0.1:${PORTA_BOT}/painel/conhecimento/${anterior.id}?token=${ADMIN}`,
    ).then((x) => x.json());
    assert.match(v.texto, /32,00/, 'a versao antiga se perdeu');
  });

  await teste('recusa texto gigante', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel/conhecimento?token=${ADMIN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texto: 'x'.repeat(20001) }),
    });
    assert.equal(r.status, 400);
  });

  await teste('o painel nao abre sem credencial', async () => {
    const boa = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel?token=${ADMIN}`);
    const ma = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel?token=errado`, { redirect: 'manual' });
    assert.equal(boa.status, 200);
    assert.equal(ma.status, 401, 'deixou entrar sem senha');
  });

  await teste('senha errada nao entra', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel/entrar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'senha=errada',
      redirect: 'manual',
    });
    assert.equal(r.status, 401);
    assert.equal(r.headers.get('set-cookie'), null, 'criou sessao com senha errada');
  });

  await teste('senha certa entra e a sessao vale sozinha depois', async () => {
    const entrada = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel/entrar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'senha=SenhaDeTeste',
      redirect: 'manual',
    });
    const cookie = entrada.headers.get('set-cookie');
    assert.ok(cookie, 'nao criou sessao');

    const so = cookie.split(';')[0];
    const comSessao = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel`, { headers: { cookie: so } });
    assert.equal(comSessao.status, 200, 'a sessao nao valeu');

    const dados = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel/conhecimento`, { headers: { cookie: so } });
    assert.equal(dados.status, 200, 'a sessao nao abriu os dados do painel');
  });

  await teste('a sessao do painel NAO abre rotas de administracao', async () => {
    const entrada = await fetch(`http://127.0.0.1:${PORTA_BOT}/painel/entrar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'senha=SenhaDeTeste',
      redirect: 'manual',
    });
    const so = entrada.headers.get('set-cookie').split(';')[0];

    for (const rota of ['/admin/eventos', '/admin/leads.csv', '/admin/conexao', '/conectar']) {
      const r = await fetch(`http://127.0.0.1:${PORTA_BOT}${rota}`, { headers: { cookie: so } });
      assert.equal(r.status, 404, `a senha do painel abriu ${rota}`);
    }
  });

  console.log('\n-- leads --');

  await teste('csv de leads traz os desfechos', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/leads.csv?token=${ADMIN}`);
    const csv = await r.text();
    assert.match(csv, /lead/);
    assert.match(csv, /mercado_livre/);
    assert.match(csv, /granulado_abaixo_minimo/);
  });

  await teste('rota admin sem token nao responde', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/leads.csv`);
    assert.equal(r.status, 404);
  });

  await teste('webhook com token errado nao responde', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/webhook/errado`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(r.status, 404);
  });

  console.log('\n-- trava 4: modo mudo --');

  bot.kill();
  await dormir(500);
  enviadas.length = 0;
  await subirBot('mudo');

  await teste('em modo mudo nada e enviado', async () => {
    await enviarWebhook({ telefone: '5511900000009', texto: 'oi, quero cola' });
    await dormir(700);
    assert.equal(enviadas.length, 0);
  });

  await teste('mas a decisao fica registrada no log', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/eventos?token=${ADMIN}`);
    const eventos = await r.json();
    const meu = eventos.find((e) => e.telefone === '5511900000009');
    assert.ok(meu, 'evento nao registrado');
    assert.equal(meu.enviado, false);
    assert.ok(meu.decisao, 'sem decisao registrada');
  });

  // -------------------------------------------------------------
  // Trava 5: mensagem reprocessada.
  // Em 08/12/2026 a Evolution entrou em ciclo de reconexao e passou a
  // reentregar historico. O bot respondeu conversas de dias atras.
  // -------------------------------------------------------------
  console.log('\n-- trava 5: historico reprocessado --');

  bot.kill();
  await dormir(500);
  enviadas.length = 0;
  await subirBot('ativo');

  await teste('mensagem de 8 dias atras nao recebe resposta', async () => {
    await enviarWebhook({
      telefone: '5511900000041',
      texto: 'oi, preciso de 500 kg',
      minutosAtras: 8 * 24 * 60,
    });
    await dormir(700);
    assert.equal(enviadasPara('5511900000041').length, 0);
  });

  await teste('e fica registrada como ignorada por ser velha', async () => {
    const r = await fetch(`http://127.0.0.1:${PORTA_BOT}/admin/eventos?token=${ADMIN}`);
    const eventos = await r.json();
    const meu = eventos.find((e) => e.telefone === '5511900000041');
    assert.ok(meu, 'evento nao registrado');
    assert.ok(
      String(meu.decisao).startsWith('ignorado_mensagem_velha'),
      `decisao inesperada: ${meu.decisao}`,
    );
  });

  await teste('mensagem recente no mesmo contato volta a funcionar', async () => {
    await enviarWebhook({ telefone: '5511900000041', texto: 'oi, preciso de 500 kg' });
    await esperarEnvio('5511900000041', 1);
    assert.equal(enviadasPara('5511900000041').length, 1);
  });

  await teste('resposta humana antiga nao silencia contato livre', async () => {
    await enviarWebhook({
      telefone: '5511900000042',
      texto: 'ja respondi isso semana passada',
      fromMe: true,
      minutosAtras: 5 * 24 * 60,
    });
    await dormir(500);
    await enviarWebhook({ telefone: '5511900000042', texto: 'bom dia' });
    await esperarEnvio('5511900000042', 1);
    assert.equal(enviadasPara('5511900000042').length, 1);
  });

  // -------------------------------------------------------------
  // Agrupamento de mensagens.
  // -------------------------------------------------------------
  console.log('\n-- mensagens picadas --');

  // Caso real de 11/12: "Boa tarde" e "Tudo bem" chegaram separados e o bot
  // respondeu duas vezes, a segunda dizendo que nao entendeu a quantidade.
  await teste('mensagens em sequencia viram UMA resposta', async () => {
    bot.kill();
    await dormir(400);
    enviadas.length = 0;
    await subirBot('ativo', { AGRUPAR_MS: '1200' });

    const PICADO = '5511900000071';
    await enviarWebhook({ telefone: PICADO, texto: 'Boa tarde', semEsperar: true });
    await enviarWebhook({ telefone: PICADO, texto: 'Tudo bem', semEsperar: true });

    await esperarEnvio(PICADO, 1, 5000);
    await dormir(900);

    assert.equal(enviadasPara(PICADO).length, 1, 'respondeu duas vezes: o agrupamento nao pegou');
    assert.doesNotMatch(
      enviadasPara(PICADO)[0].texto,
      /não consegui entender/i,
      'cumprimento virou "nao entendi"',
    );

    bot.kill();
    await dormir(400);
    await subirBot('ativo');
  });

  bot.kill();
  evolucaoFalsa.close();

  console.log(`\n${passou} passaram, ${falhou} falharam\n`);
  process.exit(falhou > 0 ? 1 : 0);
}

principal().catch((erro) => {
  console.error(erro);
  if (bot) bot.kill();
  process.exit(1);
});
