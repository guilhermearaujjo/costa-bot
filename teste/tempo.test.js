// Trava contra mensagem reprocessada.
//
// O incidente: em 08/12/2026 a Evolution entrou em ciclo de reconexao e passou
// a reentregar historico. O bot respondeu mensagens de dias atras como se
// fossem novas. Estes testes existem para isso nunca mais passar batido.

import { momentoDaMensagem, ehMensagemVelha } from '../src/tempo.js';

let passaram = 0;
let falharam = 0;

function ok(nome, condicao) {
  if (condicao) {
    passaram++;
    console.log(`  ok   ${nome}`);
  } else {
    falharam++;
    console.log(`  FALHOU  ${nome}`);
  }
}

const AGORA = Date.UTC(2026, 11, 10, 14, 0, 0); // 10/12/2026 14:00Z
const seg = (ms) => Math.floor(ms / 1000);

console.log('\n-- lendo o carimbo da mensagem --');

ok(
  'numero em segundos',
  momentoDaMensagem({ messageTimestamp: seg(AGORA) }) === AGORA,
);
ok(
  'string em segundos',
  momentoDaMensagem({ messageTimestamp: String(seg(AGORA)) }) === AGORA,
);
ok(
  'objeto Long { low, high }',
  momentoDaMensagem({ messageTimestamp: { low: seg(AGORA), high: 0 } }) === AGORA,
);
ok(
  'ja em milissegundos',
  momentoDaMensagem({ messageTimestamp: AGORA }) === AGORA,
);
ok('sem campo nenhum', momentoDaMensagem({}) === null);
ok('campo vazio', momentoDaMensagem({ messageTimestamp: 0 }) === null);
ok('campo lixo', momentoDaMensagem({ messageTimestamp: 'ontem' }) === null);
ok('dados nulos', momentoDaMensagem(null) === null);

console.log('\n-- decidindo se e velha (limite de 15 min) --');

const velha = (ms) => ehMensagemVelha(ms, AGORA, 15);

ok('agora mesmo', velha(AGORA) === false);
ok('1 minuto atras', velha(AGORA - 60 * 1000) === false);
ok('14 minutos atras ainda vale', velha(AGORA - 14 * 60 * 1000) === false);
ok('16 minutos atras e velha', velha(AGORA - 16 * 60 * 1000) === true);
ok('1 hora atras e velha', velha(AGORA - 60 * 60 * 1000) === true);
ok(
  'o caso real: mensagem de 02/12 chegando em 10/12',
  velha(Date.UTC(2026, 11, 2, 17, 52, 48)) === true,
);
ok('sem carimbo o fluxo segue normal', velha(null) === false);
ok(
  'mensagem com data no futuro nao e velha',
  velha(AGORA + 5 * 60 * 1000) === false,
);

console.log('\n-- o caminho inteiro, do webhook ate a decisao --');

const doWebhook = (dados) => ehMensagemVelha(momentoDaMensagem(dados), AGORA, 15);

ok(
  'evento recem-chegado passa',
  doWebhook({ messageTimestamp: seg(AGORA - 30 * 1000) }) === false,
);
ok(
  'evento reprocessado de 8 dias atras e barrado',
  doWebhook({ messageTimestamp: seg(AGORA - 8 * 24 * 60 * 60 * 1000) }) === true,
);
ok(
  'evento sem carimbo passa, para nao calar o bot a toa',
  doWebhook({ key: { id: 'ABC' } }) === false,
);

console.log(`\n${passaram} passaram, ${falharam} falharam`);
if (falharam) process.exit(1);
