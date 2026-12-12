// Agrupamento de mensagens.
//
// Caso real que originou isto (11/12): "Boa tarde" e "Tudo bem" chegaram
// separados e o bot respondeu duas vezes, a segunda dizendo que nao entendeu
// a quantidade. Estes testes garantem que pedacos viram uma mensagem so.

import { criarAgrupador } from '../src/agrupador.js';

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

// Relogio falso: o teste controla a passagem do tempo.
function relogioFalso() {
  let agora = 0;
  let proximo = 1;
  const tarefas = new Map();

  return {
    agendar(fn, ms) {
      const id = proximo++;
      tarefas.set(id, { quando: agora + ms, fn });
      return id;
    },
    cancelar(id) {
      tarefas.delete(id);
    },
    async avancar(ms) {
      agora += ms;
      const vencidas = [...tarefas].filter(([, t]) => t.quando <= agora);
      for (const [id, t] of vencidas) {
        tarefas.delete(id);
        await t.fn();
      }
      // deixa as promessas internas resolverem
      await new Promise((r) => setImmediate(r));
    },
  };
}

console.log('\n-- juntando pedacos --');

{
  const r = relogioFalso();
  const fechados = [];
  const a = criarAgrupador({
    esperaMs: 7000,
    aoFechar: async (b) => fechados.push(b),
    agendar: r.agendar,
    cancelar: r.cancelar,
  });

  a.adicionar('555', 'Boa tarde', { telefone: '555' });
  await r.avancar(1000);
  a.adicionar('555', 'Tudo bem', { telefone: '555' });
  await r.avancar(3000);

  ok('ainda nao respondeu enquanto a pessoa escreve', fechados.length === 0);

  await r.avancar(7000);

  ok('depois do silencio, fecha uma vez so', fechados.length === 1);
  ok(
    'e o texto e a juncao dos dois',
    fechados[0]?.texto === 'Boa tarde. Tudo bem',
    `deu: ${fechados[0]?.texto}`,
  );
  ok('sabe quantos pedacos eram', fechados[0]?.partes === 2);
}

{
  const r = relogioFalso();
  const fechados = [];
  const a = criarAgrupador({
    esperaMs: 7000,
    aoFechar: async (b) => fechados.push(b),
    agendar: r.agendar,
    cancelar: r.cancelar,
  });

  a.adicionar('555', 'quero 500 kg', { telefone: '555' });
  await r.avancar(7000);

  ok('mensagem unica fecha normal', fechados.length === 1 && fechados[0].partes === 1);
  ok('e o texto sai inteiro', fechados[0].texto === 'quero 500 kg');
}

console.log('\n-- cada pessoa tem o seu balde --');

{
  const r = relogioFalso();
  const fechados = [];
  const a = criarAgrupador({
    esperaMs: 5000,
    aoFechar: async (b) => fechados.push(b),
    agendar: r.agendar,
    cancelar: r.cancelar,
  });

  a.adicionar('111', 'oi', { telefone: '111' });
  a.adicionar('222', 'bom dia', { telefone: '222' });
  a.adicionar('111', 'quero cola', { telefone: '111' });
  await r.avancar(5000);

  ok('dois contatos, dois baldes', fechados.length === 2);
  const um = fechados.find((f) => f.chave === '111');
  const dois = fechados.find((f) => f.chave === '222');
  ok('nao misturou o texto de um com o do outro', um.texto === 'oi. quero cola' && dois.texto === 'bom dia');
}

console.log('\n-- a espera reinicia a cada mensagem --');

{
  const r = relogioFalso();
  const fechados = [];
  const a = criarAgrupador({
    esperaMs: 5000,
    aoFechar: async (b) => fechados.push(b),
    agendar: r.agendar,
    cancelar: r.cancelar,
  });

  a.adicionar('999', 'um', {});
  await r.avancar(4000);
  a.adicionar('999', 'dois', {});
  await r.avancar(4000);
  a.adicionar('999', 'tres', {});
  await r.avancar(4000);

  ok('quem escreve sem parar nao e interrompido', fechados.length === 0);

  await r.avancar(5000);
  ok('e quando para, recebe uma resposta so', fechados.length === 1);
  ok('com tudo junto', fechados[0].texto === 'um. dois. tres');
}

console.log('\n-- o contexto e o da ultima mensagem --');

{
  const r = relogioFalso();
  const fechados = [];
  const a = criarAgrupador({
    esperaMs: 3000,
    aoFechar: async (b) => fechados.push(b),
    agendar: r.agendar,
    cancelar: r.cancelar,
  });

  a.adicionar('777', 'oi', { messageId: 'A' });
  a.adicionar('777', 'tem cola?', { messageId: 'B' });
  await r.avancar(3000);

  ok('guarda o id da ultima, para o log apontar certo', fechados[0].contexto.messageId === 'B');
}

console.log('\n-- falha ao processar nao derruba o bot --');

{
  const r = relogioFalso();
  const a = criarAgrupador({
    esperaMs: 1000,
    aoFechar: async () => {
      throw new Error('banco caiu');
    },
    agendar: r.agendar,
    cancelar: r.cancelar,
  });

  a.adicionar('444', 'oi', {});
  let explodiu = false;
  try {
    await r.avancar(1000);
  } catch {
    explodiu = true;
  }
  ok('erro no processamento e engolido e registrado', explodiu === false);
  ok('e o balde e liberado mesmo assim', a.pendentes() === 0);
}

console.log(`\n${passaram} passaram, ${falharam} falharam`);
if (falharam) process.exit(1);
