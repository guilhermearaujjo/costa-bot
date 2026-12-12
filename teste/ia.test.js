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

console.log(`\n${passaram} passaram, ${falharam} falharam`);
if (falharam) process.exit(1);
