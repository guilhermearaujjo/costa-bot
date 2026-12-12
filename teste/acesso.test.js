// Separacao de acessos.
//
// O token de administracao abre o log de conversas, a base de leads, o QR do
// WhatsApp e a rota que zera o banco. O painel e do cliente e vai ser
// repassado entre a equipe dele. Estes testes garantem que uma coisa nao
// vira a outra.

import { criarBilhete, bilheteValido, criarGuardaDoPainel } from '../src/acesso.js';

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

const SEGREDO = 'segredo-de-teste-123';

console.log('\n-- o bilhete de sessao --');

{
  const b = criarBilhete(SEGREDO);
  ok('bilhete recem-criado vale', bilheteValido(b, SEGREDO));
  ok('nao vale com outro segredo', bilheteValido(b, 'outro') === false);
  ok('bilhete vazio nao vale', bilheteValido('', SEGREDO) === false);
  ok('bilhete sem assinatura nao vale', bilheteValido('soisso', SEGREDO) === false);
}

{
  const b = criarBilhete(SEGREDO);
  const [corpo] = b.split('.');
  ok('assinatura trocada nao vale', bilheteValido(`${corpo}.assinaturafalsa`, SEGREDO) === false);
}

{
  // corpo adulterado para expirar no passado, assinado com o segredo errado
  const corpo = Buffer.from(JSON.stringify({ expira: Date.now() - 1000 })).toString('base64url');
  ok('bilhete vencido nao vale', bilheteValido(`${corpo}.qualquer`, SEGREDO) === false);
}

console.log('\n-- o guarda do painel --');

function resposta() {
  const r = {
    codigo: null,
    corpo: null,
    cabecalhos: {},
    destino: null,
    status(c) { r.codigo = c; return r; },
    send(c) { r.corpo = c; return r; },
    json(c) { r.corpo = c; return r; },
    redirect(d) { r.destino = d; return r; },
    setHeader(k, v) { r.cabecalhos[k] = v; },
    cookie(nome, valor) { r.cabecalhos['Set-Cookie'] = `${nome}=${valor}`; },
  };
  return r;
}

function pedido({ metodo = 'GET', caminho = '/painel', cookie = '', token = null, body = {} } = {}) {
  return {
    method: metodo,
    path: caminho,
    query: token ? { token } : {},
    body,
    get(nome) {
      const n = nome.toLowerCase();
      if (n === 'cookie') return cookie;
      if (n === 'x-admin-token') return null;
      return null;
    },
  };
}

const guarda = criarGuardaDoPainel({ senha: 'Costa123', segredo: SEGREDO, tokenAdmin: 'TOKEN-ADMIN' });

{
  let passou = false;
  guarda(pedido({ token: 'TOKEN-ADMIN' }), resposta(), () => { passou = true; });
  ok('token de admin continua entrando', passou);
}

{
  let passou = false;
  const r = resposta();
  guarda(pedido({ token: 'token-errado' }), r, () => { passou = true; });
  ok('token errado nao entra', passou === false);
  ok('e recebe a tela de senha', typeof r.corpo === 'string' && r.corpo.includes('Senha'));
}

{
  let passou = false;
  guarda(pedido({}), resposta(), () => { passou = true; });
  ok('sem nada nao entra', passou === false);
}

{
  const r = resposta();
  guarda(
    pedido({ metodo: 'POST', caminho: '/painel/entrar', body: { senha: 'Costa123' } }),
    r,
    () => {},
  );
  ok('senha certa cria sessao', !!r.cabecalhos['Set-Cookie']);
  ok('e redireciona para o painel', r.destino === '/painel');
}

{
  const r = resposta();
  guarda(
    pedido({ metodo: 'POST', caminho: '/painel/entrar', body: { senha: 'costa123' } }),
    r,
    () => {},
  );
  ok('senha com caixa diferente nao entra', r.codigo === 401);
  ok('e nao cria sessao', !r.cabecalhos['Set-Cookie']);
}

{
  let passou = false;
  const bilhete = criarBilhete(SEGREDO);
  guarda(pedido({ cookie: `costa_painel=${bilhete}` }), resposta(), () => { passou = true; });
  ok('com a sessao valida entra sem senha de novo', passou);
}

{
  let passou = false;
  const bilheteDeOutro = criarBilhete('segredo-de-outro-sistema');
  guarda(pedido({ cookie: `costa_painel=${bilheteDeOutro}` }), resposta(), () => { passou = true; });
  ok('sessao assinada por outro segredo nao entra', passou === false);
}

{
  const r = resposta();
  guarda(pedido({ caminho: '/painel/conhecimento' }), r, () => {});
  ok('pedido de dados sem sessao responde JSON, nao HTML', r.codigo === 401 && typeof r.corpo === 'object');
}

console.log('\n-- sem senha configurada o painel fica trancado --');

{
  const semSenha = criarGuardaDoPainel({ senha: '', segredo: SEGREDO, tokenAdmin: 'TOKEN-ADMIN' });
  let passou = false;
  const r = resposta();
  semSenha(pedido({}), r, () => { passou = true; });
  ok('nao abre sozinho', passou === false);
  ok('e avisa que falta configurar', r.codigo === 503);

  let comToken = false;
  semSenha(pedido({ token: 'TOKEN-ADMIN' }), resposta(), () => { comToken = true; });
  ok('mas o admin ainda entra', comToken);
}

console.log(`\n${passaram} passaram, ${falharam} falharam`);
if (falharam) process.exit(1);
