// A IA como complemento, nunca como autoridade.
//
// Estes testes existem para garantir uma coisa: o modelo pode errar, demorar,
// cair ou devolver lixo, e nada do que ele faz pode mudar o desfecho de uma
// conversa contra a regra. Quem decide e o fluxo.

import { lerMensagem } from '../src/ia.js';
import { processar, ESTADOS, INTERESSES } from '../src/fluxo.js';

let passaram = 0;
let falharam = 0;

function ok(nome, condicao, detalhe) {
  if (condicao) {
    passaram++;
    console.log(`  ok   ${nome}`);
  } else {
    falharam++;
    console.log(`  FALHOU  ${nome}${detalhe ? '\n         ' + detalhe : ''}`);
  }
}

// Um Groq de mentira: devolve o que o teste mandar devolver.
function groqFalso(resposta, { status = 200, demoraMs = 0 } = {}) {
  return async (_url, opcoes) => {
    if (demoraMs) {
      await new Promise((r, rejeitar) => {
        const t = setTimeout(r, demoraMs);
        opcoes.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          rejeitar(new Error('abortado'));
        });
      });
    }
    return {
      ok: status === 200,
      status,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(resposta) } }] }),
    };
  };
}

const base = { minimoKg: 25, linkBastao11: 'L11', linkBastao74: 'L74' };

console.log('\n-- lendo a resposta do modelo --');

{
  const r = await lerMensagem({
    texto: 'preciso de meia tonelada de cola em pellet',
    chave: 'teste',
    buscar: groqFalso({ intencao: 'cola', produto: 'granulado', quantidade_kg: 500, confianca: 'alta' }),
  });
  ok('leitura normal vira objeto', r?.quantidadeKg === 500 && r.produto === 'granulado');
}

{
  const r = await lerMensagem({ texto: 'oi', chave: '', buscar: groqFalso({}) });
  ok('sem chave nao chama a API', r === null);
}

{
  const r = await lerMensagem({ texto: '   ', chave: 'teste', buscar: groqFalso({}) });
  ok('texto vazio nao chama a API', r === null);
}

{
  const r = await lerMensagem({ texto: 'oi', chave: 'teste', buscar: groqFalso({}, { status: 429 }) });
  ok('limite estourado (429) devolve null', r === null);
}

{
  const buscar = async () => {
    throw new Error('rede caiu');
  };
  const r = await lerMensagem({ texto: 'oi', chave: 'teste', buscar });
  ok('rede caindo devolve null', r === null);
}

{
  const buscar = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'isso nao e json' } }] }) });
  const r = await lerMensagem({ texto: 'oi', chave: 'teste', buscar });
  ok('resposta que nao e JSON devolve null', r === null);
}

{
  const r = await lerMensagem({
    texto: 'oi',
    chave: 'teste',
    timeoutMs: 50,
    buscar: groqFalso({ intencao: 'cola' }, { demoraMs: 2000 }),
  });
  ok('modelo lento e cortado pelo timeout', r === null);
}

console.log('\n-- o modelo nao pode inventar numero --');

{
  const r = await lerMensagem({
    texto: 'minha nota e 20260012',
    chave: 'teste',
    buscar: groqFalso({ intencao: 'cola', produto: null, quantidade_kg: 20260012, confianca: 'alta' }),
  });
  ok('quantidade absurda e descartada', r?.quantidadeKg === null);
}

{
  const r = await lerMensagem({
    texto: 'sei la',
    chave: 'teste',
    buscar: groqFalso({ intencao: 'cola', produto: 'bastao', quantidade_kg: 40, confianca: 'baixa' }),
  });
  ok('chute assumido pelo modelo nao vira quantidade', r?.quantidadeKg === null);
}

{
  const r = await lerMensagem({
    texto: 'oi',
    chave: 'teste',
    buscar: groqFalso({ intencao: 'fazer_pedido', produto: 'cola azul', quantidade_kg: -5 }),
  });
  ok(
    'valores fora do combinado viram desconhecida/null',
    r.intencao === 'desconhecida' && r.produto === null && r.quantidadeKg === null,
  );
}

console.log('\n-- a regra manda, a IA complementa --');

{
  const d = processar({
    ...base,
    estado: ESTADOS.AGUARDANDO_QTD,
    texto: 'trabalho ha 10 anos no ramo, quero 500 kg',
    leitura: { intencao: 'cola', produto: null, quantidadeKg: 10 },
  });
  ok('regex acha 500 e a IA dizendo 10 nao muda nada', d.quantidadeKg === 500, `deu ${d.quantidadeKg}`);
}

{
  const d = processar({
    ...base,
    estado: ESTADOS.AGUARDANDO_QTD,
    texto: 'umas tres sacas',
    leitura: { intencao: 'cola', produto: null, quantidadeKg: 75 },
  });
  ok('onde o regex nao acha, a IA entra', d.quantidadeKg === 75);
}

{
  const d = processar({
    ...base,
    estado: ESTADOS.AGUARDANDO_QTD,
    texto: '9',
    leitura: { intencao: 'cola', produto: null, quantidadeKg: 9 },
  });
  ok('resposta de menu nao vira quantidade nem com a IA mandando', d.quantidadeKg !== 9);
}

{
  const d = processar({
    ...base,
    estado: ESTADOS.NOVO,
    texto: 'bom dia, me chama no zap de voces',
    leitura: { intencao: 'humano', produto: null, quantidadeKg: null },
  });
  ok('IA identifica pedido de atendente que a lista nao pegou', d.entregarAoHumano === true);
}

{
  const d = processar({
    ...base,
    estado: ESTADOS.NOVO,
    texto: 'voces tem vaga de motorista?',
    leitura: { intencao: 'outro', produto: null, quantidadeKg: null },
  });
  ok('IA identifica assunto fora de cola', d.motivo === 'outro_assunto');
}

console.log('\n-- o minimo e do codigo, nao do modelo --');

{
  const d = processar({
    ...base,
    estado: ESTADOS.AGUARDANDO_QTD,
    texto: 'quero 20 quilos de bastao',
    leitura: { intencao: 'cola', produto: 'granulado', quantidadeKg: 900 },
  });
  ok('20 kg continua abaixo do minimo mesmo com a IA dizendo 900', d.quantidadeKg === 20);
  ok('e o produto da regra (bastao) vence o da IA', d.interesse === INTERESSES.BASTAO);
  ok('entao recebe os links do Mercado Livre', /L11|L74/.test(d.resposta || ''));
}

{
  const d = processar({
    ...base,
    estado: ESTADOS.AGUARDANDO_QTD,
    texto: 'nao sei ainda',
    leitura: null,
  });
  ok('com a IA desligada o fluxo roda igual', d.resposta !== null);
}


console.log('\n-- o bot so pode dizer numero que alguem escreveu --');

const { numerosConferem, numerosDe } = await import('../src/ia.js');

const CONHECIMENTO = `Granulado: R$ 32,00 por kg (minimo 25 kg)
Bastao 11mm: R$ 38,00 por kg
Entrega em 5 a 10 dias uteis`;

ok('numero que esta nas informacoes passa',
  numerosConferem('O granulado sai a R$ 32,00 por kg.', CONHECIMENTO));

ok('numero inventado e barrado',
  numerosConferem('O granulado sai a R$ 27,50 por kg.', CONHECIMENTO) === false);

ok('prazo inventado e barrado',
  numerosConferem('Entregamos em 2 dias uteis.', CONHECIMENTO) === false);

ok('prazo que esta escrito passa',
  numerosConferem('Entregamos em 5 a 10 dias uteis.', CONHECIMENTO));

ok('resposta sem numero nenhum passa',
  numerosConferem('Sim, emitimos nota fiscal para todo pedido.', CONHECIMENTO));

ok('numero dito pelo proprio cliente passa',
  numerosConferem('Para 500 kg conseguimos condicao especial.', CONHECIMENTO, 'preciso de 500 kg'));

ok('sem conhecimento nenhum, qualquer numero e barrado',
  numerosConferem('Custa R$ 30,00.', '') === false);

ok('le numeros com milhar e decimal',
  JSON.stringify(numerosDe('R$ 1.250,00 e 25 kg')) === JSON.stringify(['1.250,00', '25']));

console.log('\n-- a resposta so sai com conhecimento cadastrado --');

{
  const r = await lerMensagem({
    texto: 'quanto custa o granulado?',
    chave: 'teste',
    conhecimento: '',
    buscar: groqFalso({ intencao: 'cola', produto: 'granulado', quantidade_kg: null, confianca: 'alta', resposta: 'Custa R$ 32,00 o kg.' }),
  });
  ok('sem informacoes cadastradas, a resposta e descartada', r.resposta === null);
  ok('e o motivo fica registrado', r.respostaDescartada === 'sem informacoes cadastradas');
}

{
  const r = await lerMensagem({
    texto: 'quanto custa o granulado?',
    chave: 'teste',
    conhecimento: CONHECIMENTO,
    buscar: groqFalso({ intencao: 'cola', produto: 'granulado', quantidade_kg: null, confianca: 'alta', resposta: 'O granulado sai a R$ 32,00 por kg.' }),
  });
  ok('com informacoes, a resposta passa', r.resposta === 'O granulado sai a R$ 32,00 por kg.');
}

{
  const r = await lerMensagem({
    texto: 'quanto custa o granulado?',
    chave: 'teste',
    conhecimento: CONHECIMENTO,
    buscar: groqFalso({ intencao: 'cola', produto: 'granulado', quantidade_kg: null, confianca: 'alta', resposta: 'O granulado sai a R$ 19,90 por kg.' }),
  });
  ok('preco que nao esta nas informacoes e descartado', r.resposta === null);
  ok('com o motivo certo', r.respostaDescartada === 'numero que nao esta nas informacoes');
}

{
  const longa = 'Sim. ' + 'muito texto '.repeat(60);
  const r = await lerMensagem({
    texto: 'voces emitem nota?',
    chave: 'teste',
    conhecimento: CONHECIMENTO,
    buscar: groqFalso({ intencao: 'cola', produto: null, quantidade_kg: null, confianca: 'alta', resposta: longa }),
  });
  ok('resposta longa demais e descartada', r.resposta === null && r.respostaDescartada === 'resposta longa demais');
}

console.log('\n-- a resposta nao muda o rumo da conversa --');

{
  const d = processar({
    ...base,
    estado: ESTADOS.NOVO,
    texto: 'quanto custa o granulado?',
    leitura: { intencao: 'cola', produto: 'granulado', quantidadeKg: null, resposta: 'O granulado sai a R$ 32,00 por kg.' },
  });
  ok('o fluxo continua pedindo a quantidade', d.motivo === 'saudacao_pedindo_quantidade');
  ok('e a resposta da IA nao entra no texto do fluxo', !d.resposta.includes('32,00'));
}

{
  const d = processar({
    ...base,
    estado: ESTADOS.AGUARDANDO_QTD,
    texto: 'quanto custa? quero 20 kg de bastao',
    leitura: { intencao: 'cola', produto: 'bastao', quantidadeKg: 20, resposta: 'Bastao 11mm sai a R$ 38,00 por kg.' },
  });
  ok('20 kg continua indo para a loja, com ou sem resposta', d.motivo === 'bastao_abaixo_do_minimo');
}

console.log(`\n${passaram} passaram, ${falharam} falharam`);
if (falharam) process.exit(1);
