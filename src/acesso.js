// Dois acessos diferentes, de propósito.
//
// O token de administracao abre tudo: log de conversas, base de leads, QR do
// WhatsApp e a rota que zera o banco. Esse fica com quem cuida do sistema.
//
// O painel e o simulador sao do cliente: ele precisa entrar sozinho, varias
// vezes, e vai repassar o acesso para a equipe. Mandar o token de admin para
// um grupo de WhatsApp seria entregar a chave da casa para trocar a lampada.
//
// Por isso aqui tem senha propria. Quem entra com ela edita as informacoes e
// testa a conversa - e nao alcanca nenhuma rota de administracao.

import crypto from 'node:crypto';

const NOME_COOKIE = 'costa_painel';
const DURACAO_DIAS = 30;

function assinar(valor, segredo) {
  return crypto.createHmac('sha256', segredo).update(valor).digest('base64url');
}

// Comparacao em tempo constante: evita descobrir a senha medindo o tempo de
// resposta, caractere por caractere.
function igual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

export function criarBilhete(segredo) {
  const expira = Date.now() + DURACAO_DIAS * 24 * 60 * 60 * 1000;
  const corpo = Buffer.from(JSON.stringify({ expira })).toString('base64url');
  return `${corpo}.${assinar(corpo, segredo)}`;
}

export function bilheteValido(bilhete, segredo) {
  if (typeof bilhete !== 'string' || !bilhete.includes('.')) return false;
  const [corpo, assinatura] = bilhete.split('.');
  if (!corpo || !assinatura) return false;
  if (!igual(assinatura, assinar(corpo, segredo))) return false;
  try {
    const { expira } = JSON.parse(Buffer.from(corpo, 'base64url').toString());
    return typeof expira === 'number' && expira > Date.now();
  } catch {
    return false;
  }
}

function lerCookies(cabecalho) {
  const saida = {};
  for (const parte of String(cabecalho || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) saida[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return saida;
}

// Deixa passar quem tem a sessao do painel OU o token de admin. O token
// continua valendo para as minhas ferramentas; a equipe usa a senha.
export function criarGuardaDoPainel({ senha, segredo, tokenAdmin }) {
  return function exigirPainel(req, res, next) {
    const token = req.query.token || req.get('x-admin-token');
    if (token && tokenAdmin && igual(token, tokenAdmin)) return next();

    const cookies = lerCookies(req.get('cookie'));
    if (bilheteValido(cookies[NOME_COOKIE], segredo)) return next();

    // Sem senha configurada o painel fica trancado, nao aberto.
    if (!senha) {
      return res.status(503).send(pagina({ erro: 'Acesso ainda não configurado. Fale com a NTF Digital.', semSenha: true }));
    }

    if (req.method === 'POST' && req.path === '/painel/entrar') {
      if (igual(String(req.body?.senha ?? ''), senha)) {
        res.cookie?.(NOME_COOKIE, criarBilhete(segredo), {
          httpOnly: true,
          sameSite: 'lax',
          secure: true,
          maxAge: DURACAO_DIAS * 24 * 60 * 60 * 1000,
        });
        if (!res.cookie) {
          res.setHeader(
            'Set-Cookie',
            `${NOME_COOKIE}=${criarBilhete(segredo)}; HttpOnly; SameSite=Lax; Secure; Max-Age=${DURACAO_DIAS * 24 * 60 * 60}; Path=/`,
          );
        }
        return res.redirect('/painel');
      }
      return res.status(401).send(pagina({ erro: 'Senha incorreta.' }));
    }

    // Pedido de dados (fetch da propria pagina) responde JSON, nao HTML.
    if (req.path.startsWith('/painel/') || req.path.startsWith('/simular/')) {
      return res.status(401).json({ erro: 'nao autenticado' });
    }

    return res.status(401).send(pagina({}));
  };
}

export function instalarSaida(app) {
  app.get('/painel/sair', (_req, res) => {
    res.setHeader('Set-Cookie', `${NOME_COOKIE}=; HttpOnly; SameSite=Lax; Secure; Max-Age=0; Path=/`);
    res.redirect('/painel');
  });
}

function pagina({ erro, semSenha } = {}) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Entrar · Costa &amp; Montenegro</title>
<style>
  :root { color-scheme: light; --marinho:#000066; --marinho-claro:#444477; --borda:#e3e6ea; --suave:#5b6470; }
  * { box-sizing: border-box; }
  body {
    margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px;
    background: linear-gradient(160deg, var(--marinho-claro) 0%, #262663 38%, var(--marinho) 100%);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color:#16193a;
  }
  .cartao { background:#fff; border-radius:16px; padding:34px 32px 28px; width:100%; max-width:390px; text-align:center; box-shadow:0 18px 50px rgba(0,0,8,.32); }
  img { width:210px; max-width:70%; margin-bottom:22px; }
  h1 { font-size:19px; margin:0 0 6px; color:var(--marinho); }
  p { color:var(--suave); font-size:13.5px; margin:0 0 20px; line-height:1.5; }
  input { width:100%; border:1px solid var(--borda); border-radius:10px; padding:12px 14px; font-size:15px; font-family:inherit; outline:none; }
  input:focus { border-color:var(--marinho-claro); }
  button { width:100%; margin-top:12px; background:var(--marinho); color:#fff; border:0; border-radius:10px; padding:12px; font-size:15px; font-weight:600; cursor:pointer; font-family:inherit; }
  .erro { color:#b4232a; font-size:13.5px; margin-top:12px; }
  .rodape { margin-top:22px; padding-top:14px; border-top:1px solid var(--borda); font-size:11.5px; color:#9aa3ad; }
</style>
</head>
<body>
  <div class="cartao">
    <img src="https://costaemontenegro.com.br/assets/core/publica/imagens/3JUm1qUFbsFswmAT.png" alt="Costa &amp; Montenegro">
    <h1>Atendimento automático</h1>
    <p>Informe a senha para editar as informações e testar a conversa.</p>
    ${
      semSenha
        ? ''
        : `<form method="POST" action="/painel/entrar">
      <input type="password" name="senha" placeholder="Senha" autofocus autocomplete="current-password">
      <button type="submit">Entrar</button>
    </form>`
    }
    ${erro ? `<div class="erro">${erro}</div>` : ''}
    <div class="rodape">Costa &amp; Montenegro · NTF Digital</div>
  </div>
</body>
</html>`;
}
