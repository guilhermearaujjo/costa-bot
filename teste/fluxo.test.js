// Testes do fluxo. Rodam sem banco, sem rede e sem Evolution.
// `npm run teste`

import assert from 'node:assert/strict';
import {
  processar,
  ESTADOS,
  INTERESSES,
  extrairQuantidadeKg,
  detectarIntencao,
  detectarProduto,
} from '../src/fluxo.js';

const MINIMO = 25;
const L11 = 'https://ml.exemplo/bastao-11mm';
const L74 = 'https://ml.exemplo/bastao-74mm';

let passou = 0;
let falhou = 0;

function teste(nome, fn) {
  try {
    fn();
    passou += 1;
    console.log(`  ok   ${nome}`);
  } catch (erro) {
    falhou += 1;
    console.error(`  FALHOU  ${nome}`);
    console.error(`         ${erro.message}`);
  }
}

const rodar = (estado, texto, extra = {}) =>
  processar({ estado, texto, minimoKg: MINIMO, linkBastao11: L11, linkBastao74: L74, ...extra });

// ---------------------------------------------------------------
console.log('\n-- quantidade: numero certo, nao o primeiro --');
for (const [frase, esperado] of [
  ['50', 50],
  ['50kg', 50],
  ['uns 50', 50],
  ['50 por favor', 50],
  ['preciso de 200 kg', 200],
  ['quero 1 tonelada', 1000],
  ['2t', 2000],
  ['2.000 kg', 2000],
  ['2,5 kg', 2.5],
  ['meia tonelada', 500],
  ['duzentos quilos', 200],
  ['mil quilos', 1000],
  ['de 20 a 30 kg', 30],
  ['entre 50 e 100 kg', 100],
  ['industria, voces vendem 20 quilos apenas?', 20],
  ['sou da industria 3M e preciso de 200 kg', 200],
  ['trabalho ha 10 anos com embalagem, quero 500 kg', 500],
  ['preciso de cola pra 2 maquinas, cerca de 300 kg por mes', 300],
  ['sou a Transportadora 24 horas, quero 80 kg', 80],
  ['somos 15 funcionarios, usamos 400 quilos por mes', 400],
  ['3 caixas por semana', null],
  ['3 caixas', null],
  ['10 anos', null],
  ['bastante', null],
  ['oi, voces vendem cola hot melt?', null],
  ['11987654321', null],
  ['0 kg', null],
]) {
  teste(`"${frase.slice(0, 46)}" -> ${esperado}`, () =>
    assert.equal(extrairQuantidadeKg(frase), esperado));
}

// ---------------------------------------------------------------
console.log('\n-- produto: variacoes --');
for (const [frase, esperado] of [
  ['cola granulada', INTERESSES.GRANULADO],
  ['tem em pellets?', INTERESSES.GRANULADO],
  ['quero granulado', INTERESSES.GRANULADO],
  ['vendem a granel?', INTERESSES.GRANULADO],
  ['cola em gotinha', INTERESSES.GRANULADO],
  ['bastão de cola quente', INTERESSES.BASTAO],
  ['refil de cola', INTERESSES.BASTAO],
  ['cola em barra de cola', INTERESSES.BASTAO],
  ['uso pistola', INTERESSES.BASTAO],
  ['bastao 11mm', INTERESSES.BASTAO],
  ['tem de 7,4?', INTERESSES.BASTAO],
  ['granulada ou bastao?', null],
  ['cola hot melt', null],
  ['oi', null],
]) {
  teste(`produto "${frase.slice(0, 34)}" -> ${esperado}`, () =>
    assert.equal(detectarProduto(frase), esperado));
}

// ---------------------------------------------------------------
console.log('\n-- intencao --');
for (const [frase, esperado] of [
  ['9', INTERESSES.OUTRO],
  ['quero falar sobre importacao', INTERESSES.OUTRO],
  ['é sobre a nota fiscal', INTERESSES.OUTRO],
  ['quero mandar meu curriculo', INTERESSES.OUTRO],
  ['é sobre banheiro quimico', INTERESSES.OUTRO],
  ['quero falar com atendente', 'humano'],
  ['tem como me passar pra um vendedor?', 'humano'],
  ['preciso de cola', 'cola'],
  ['hot melt', 'cola'],
  ['bom dia', 'desconhecida'],
]) {
  teste(`intencao "${frase.slice(0, 34)}" -> ${esperado}`, () =>
    assert.equal(detectarIntencao(frase), esperado));
}

// ---------------------------------------------------------------
console.log('\n-- primeiro contato: o atalho --');

teste('volume alto na primeira frase = 1 mensagem e vai pra Eliana', () => {
  const r = rodar(ESTADOS.NOVO, 'bom dia, preciso de 300 kg de cola granulada por mes');
  assert.equal(r.estado, ESTADOS.ENCERRADO);
  assert.equal(r.lead.desfecho, 'lead');
  assert.equal(r.lead.quantidadeKg, 300);
  assert.equal(r.entregarAoHumano, true);
  assert.match(r.resposta, /atendente/i);
});

teste('volume alto sem dizer o produto tambem qualifica direto', () => {
  const r = rodar(ESTADOS.NOVO, 'preciso de 500 kg');
  assert.equal(r.lead.desfecho, 'lead');
});

teste('a frase do Guilherme: 20 kg vira pergunta de produto, nao menu', () => {
  const r = rodar(
    ESTADOS.NOVO,
    'Eu tenho uma industria de embalagens e gostaria de saber se voces podem vender 20 quilos apenas',
  );
  assert.equal(r.estado, ESTADOS.AGUARDANDO_PRODUTO);
  assert.equal(r.quantidadeKg, 20);
  assert.match(r.resposta, /bast/i);
});

teste('20 kg + bastao na mesma frase ja manda os links', () => {
  const r = rodar(ESTADOS.NOVO, 'queria 20 kg de bastao de cola quente');
  assert.equal(r.lead.desfecho, 'mercado_livre');
  assert.ok(r.resposta.includes(L11) && r.resposta.includes(L74));
});

teste('20 kg + granulado nao manda link de bastao', () => {
  const r = rodar(ESTADOS.NOVO, 'queria 20 kg de cola granulada');
  assert.equal(r.lead.desfecho, 'granulado_abaixo_minimo');
  assert.ok(!r.resposta.includes(L11));
  assert.equal(r.entregarAoHumano, true);
});

// Pedido do Anderson (12/12): a saudacao nao pode anunciar o minimo.
// Abrir com "a partir de 25 kg" espanta quem precisa de pouco - e esse
// cliente a gente atende pela loja online. Pergunta primeiro, direciona
// depois.
teste('"oi" pergunta a quantidade sem anunciar o minimo', () => {
  const r = rodar(ESTADOS.NOVO, 'oi');
  assert.equal(r.estado, ESTADOS.AGUARDANDO_QTD);
  assert.match(r.resposta, /quantidade/i);
  assert.doesNotMatch(r.resposta, /25 kg/, 'a saudacao voltou a anunciar o minimo');
  assert.doesNotMatch(r.resposta, /a partir de/i, 'a saudacao voltou a ser taxativa');
});

teste('quem pede pouco e direcionado em vez de recusado', () => {
  const r = rodar(ESTADOS.AGUARDANDO_QTD, '5 kg');
  assert.equal(r.quantidadeKg, 5);
  assert.match(r.resposta, /bastão|granulado/i, 'nao ofereceu caminho para quantidade pequena');
  assert.doesNotMatch(r.resposta, /não (atendemos|trabalhamos|fornecemos)/i);
});

teste('quem pede atendente vai direto pro humano', () => {
  const r = rodar(ESTADOS.NOVO, 'quero falar com um vendedor');
  assert.equal(r.entregarAoHumano, true);
  assert.equal(r.lead.desfecho, 'outro_assunto');
});

teste('assunto fora de cola vai pro humano sem perguntar quantidade', () => {
  const r = rodar(ESTADOS.NOVO, 'quero falar sobre importacao de um container');
  assert.equal(r.lead.desfecho, 'outro_assunto');
});

// ---------------------------------------------------------------
console.log('\n-- esperando a quantidade --');

teste('responde o numero e qualifica', () => {
  const r = rodar(ESTADOS.AGUARDANDO_QTD, '80');
  assert.equal(r.lead.desfecho, 'lead');
});

teste('exatamente o minimo ja conta como lead', () => {
  assert.equal(rodar(ESTADOS.AGUARDANDO_QTD, '25').lead.desfecho, 'lead');
});

teste('um abaixo do minimo pergunta o produto', () => {
  const r = rodar(ESTADOS.AGUARDANDO_QTD, '24');
  assert.equal(r.estado, ESTADOS.AGUARDANDO_PRODUTO);
});

teste('"9" sai do funil, nao vira 9 kg', () => {
  const r = rodar(ESTADOS.AGUARDANDO_QTD, '9');
  assert.equal(r.lead.desfecho, 'outro_assunto');
});

teste('nao entendeu: reperguta UMA vez', () => {
  const r = rodar(ESTADOS.AGUARDANDO_QTD, 'depende do mes', { tentativas: 0 });
  assert.equal(r.estado, ESTADOS.AGUARDANDO_QTD);
  assert.equal(r.tentativas, 1);
});

// ---------------------------------------------------------------
console.log('\n-- saida definitiva: nunca quebra, nunca repete --');

teste('segunda vez sem entender = fallback definitivo, nao outro "nao entendi"', () => {
  const r = rodar(ESTADOS.AGUARDANDO_QTD, 'sei la', { tentativas: 1 });
  assert.equal(r.estado, ESTADOS.ENCERRADO);
  assert.equal(r.entregarAoHumano, true);
  assert.match(r.resposta, /25 kg/, 'o fallback tem que informar o minimo');
  assert.match(r.resposta, /loja online/i, 'o fallback tem que citar a loja');
  assert.match(r.resposta, /atendente/i, 'o fallback tem que entregar para humano');
  assert.ok(!/não entendi/i.test(r.resposta), 'o fallback nao pode ser mais um "nao entendi"');
});

teste('o fallback encerra: depois dele o bot nao fala mais', () => {
  const r1 = rodar(ESTADOS.AGUARDANDO_QTD, 'sei la', { tentativas: 1 });
  const r2 = rodar(r1.estado, 'e ai?');
  assert.equal(r2.resposta, null);
});

teste('produto indefinido duas vezes manda a loja e entrega', () => {
  const r = rodar(ESTADOS.AGUARDANDO_PRODUTO, 'nao sei', { tentativas: 1, quantidadeKg: 10 });
  assert.equal(r.estado, ESTADOS.ENCERRADO);
  assert.ok(r.resposta.includes(L11));
  assert.equal(r.entregarAoHumano, true);
});

teste('nenhum caminho fica sem resposta antes de encerrar', () => {
  const entradas = ['oi', 'asdfgh', '???', '50', 'bastao', 'granulado', '9', 'quero cola'];
  for (const estado of [ESTADOS.NOVO, ESTADOS.AGUARDANDO_QTD, ESTADOS.AGUARDANDO_PRODUTO]) {
    for (const texto of entradas) {
      for (const tentativas of [0, 1]) {
        const r = rodar(estado, texto, { tentativas, quantidadeKg: 10 });
        assert.ok(
          r.resposta !== null,
          `estado ${estado} + "${texto}" (tentativa ${tentativas}) ficou sem resposta`,
        );
      }
    }
  }
});

teste('toda conversa termina em no maximo 4 mensagens do bot', () => {
  let estado = ESTADOS.NOVO;
  let tentativas = 0;
  let quantidadeKg = null;
  let enviadas = 0;
  for (let i = 0; i < 10 && estado !== ESTADOS.ENCERRADO; i += 1) {
    const r = rodar(estado, 'blablabla', { tentativas, quantidadeKg });
    if (r.resposta) enviadas += 1;
    estado = r.estado;
    tentativas = r.tentativas;
    quantidadeKg = r.quantidadeKg;
  }
  assert.equal(estado, ESTADOS.ENCERRADO, 'a conversa nao encerrou');
  assert.ok(enviadas <= 4, `bot mandou ${enviadas} mensagens`);
});

// ---------------------------------------------------------------
console.log('\n-- silencio --');
teste('encerrado nao responde mais nada', () =>
  assert.equal(rodar(ESTADOS.ENCERRADO, 'oi de novo').resposta, null));
teste('ignorado nao responde nada', () =>
  assert.equal(rodar(ESTADOS.IGNORADO, 'oi').resposta, null));

console.log(`\n${passou} passaram, ${falhou} falharam\n`);
process.exit(falhou > 0 ? 1 : 0);
