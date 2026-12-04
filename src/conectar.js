// Tela de conexao do WhatsApp.
//
// Existe porque o QR code da Evolution vale cerca de um minuto: nao da para
// mandar print por mensagem nem combinar horario. Aqui a pessoa abre o link
// quando quiser, a pagina busca um codigo novo sozinha e avisa quando conectou.
//
// E de proposito uma tela de uma coisa so. O painel da Evolution daria o mesmo
// resultado, mas quem entra nele com a chave global le qualquer conversa,
// manda mensagem para qualquer numero e derruba a instancia. Isso nao vai para
// a mao do cliente.

import { config } from './config.js';
import { estadoDaConexao } from './evolution.js';

const BASE = config.evolution.url;
const INSTANCIA = config.evolution.instancia;

async function pedirQrCode() {
  const r = await fetch(`${BASE}/instance/connect/${INSTANCIA}`, {
    headers: { apikey: config.evolution.apikey },
  });
  if (!r.ok) throw new Error(`Evolution respondeu ${r.status}`);
  const j = await r.json();
  return j?.base64 || j?.qrcode?.base64 || null;
}

// Quando alguem remove o aparelho pelo celular ("Sair" em Aparelhos
// conectados), a Evolution continua segurando a sessao morta: o estado cai
// para close e /instance/connect devolve 200 sem QR nenhum. A pagina ficaria
// girando para sempre. Derrubar a sessao resolve - e so e seguro aqui porque
// nunca chamamos isso com a instancia aberta.
let ultimaDerrubada = 0;
const ESPERA_ENTRE_DERRUBADAS = 20000;

async function derrubarSessao() {
  if (Date.now() - ultimaDerrubada < ESPERA_ENTRE_DERRUBADAS) return false;
  ultimaDerrubada = Date.now();
  try {
    await fetch(`${BASE}/instance/logout/${INSTANCIA}`, {
      method: 'DELETE',
      headers: { apikey: config.evolution.apikey },
    });
    return true;
  } catch {
    return false;
  }
}

export function instalarRotasDeConexao(app, exigirAdmin) {
  // Estado + QR, consultado pela pagina de tempos em tempos.
  app.get('/conectar/estado', exigirAdmin, async (_req, res) => {
    try {
      const st = await estadoDaConexao();
      const estado = st?.instance?.state || st?.state || 'desconhecido';

      if (estado === 'open') return res.json({ conectado: true });

      let qr = null;
      try {
        qr = await pedirQrCode();
      } catch (erro) {
        return res.json({ conectado: false, qr: null, erro: erro.message });
      }

      // Sem QR e sem conexao: sessao presa. Derruba e pede de novo.
      if (!qr && (await derrubarSessao())) {
        await new Promise((r) => setTimeout(r, 1500));
        try {
          qr = await pedirQrCode();
        } catch {
          qr = null;
        }
      }

      res.json({ conectado: false, qr });
    } catch (erro) {
      res.status(500).json({ erro: erro.message });
    }
  });

  app.get('/conectar', exigirAdmin, (req, res) => {
    const token = encodeURIComponent(String(req.query.token || ''));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(PAGINA.replaceAll('{{TOKEN}}', token));
  });
}

const PAGINA = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Conectar WhatsApp · Costa &amp; Montenegro</title>
<style>
  :root {
    color-scheme: light;
    --marinho: #000066;
    --marinho-claro: #444477;
    --tinta: #16193a;
    --suave: #5b6470;
    --borda: #e3e6ea;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    padding: 24px;
    background: linear-gradient(160deg, var(--marinho-claro) 0%, #262663 38%, var(--marinho) 100%);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: var(--tinta);
  }
  .cartao {
    background: #fff; border-radius: 18px; padding: 34px 32px 30px; max-width: 470px; width: 100%;
    box-shadow: 0 18px 50px rgba(0,0,8,.32); text-align: center;
  }
  .marca { margin-bottom: 22px; }
  .marca img { width: 230px; max-width: 72%; height: auto; display: block; margin: 0 auto; }
  .faixa {
    display: inline-block; margin-top: 14px; padding: 5px 13px; border-radius: 999px;
    background: rgba(0,0,102,.07); color: var(--marinho);
    font-size: 11.5px; font-weight: 700; letter-spacing: .09em; text-transform: uppercase;
  }
  h1 { font-size: 21px; margin: 0 0 6px; color: var(--marinho); }
  .sub { color: var(--suave); font-size: 14px; margin: 0 0 22px; line-height: 1.5; }
  .moldura {
    width: 288px; height: 288px; margin: 0 auto; border: 1px solid var(--borda); border-radius: 14px;
    display: flex; align-items: center; justify-content: center; background: #fff; overflow: hidden;
  }
  .moldura img { width: 100%; height: 100%; image-rendering: pixelated; }
  ol {
    text-align: left; color: #3d4752; font-size: 14px; line-height: 1.75;
    margin: 24px auto 0; padding-left: 22px; max-width: 300px;
  }
  ol b { color: var(--marinho); }
  .estado { margin-top: 20px; font-size: 14px; color: var(--suave); min-height: 20px; }
  .rodape {
    margin-top: 26px; padding-top: 16px; border-top: 1px solid var(--borda);
    font-size: 11.5px; color: #9aa3ad; letter-spacing: .02em;
  }
  .ok .tique {
    width: 66px; height: 66px; margin: 6px auto 0; border-radius: 50%;
    background: #e8f5ec; color: #1b7f3b; font-size: 34px; line-height: 66px;
  }
  .ok h1 { color: #1b7f3b; margin-top: 16px; }
  .giro {
    width: 26px; height: 26px; border: 3px solid var(--borda); border-top-color: var(--marinho-claro);
    border-radius: 50%; animation: girar .9s linear infinite;
  }
  @keyframes girar { to { transform: rotate(360deg); } }
  .erro { color: #b4232a; }
  @media (max-width: 420px) {
    .cartao { padding: 26px 20px 24px; }
    .moldura { width: 100%; height: auto; aspect-ratio: 1; }
  }
</style>
</head>
<body>
  <div class="cartao" id="cartao">
    <div class="marca">
      <img src="https://costaemontenegro.com.br/assets/core/publica/imagens/3JUm1qUFbsFswmAT.png"
           alt="Costa &amp; Montenegro International Group">
      <div class="faixa">Atendimento automático</div>
    </div>
    <h1>Conectar WhatsApp</h1>
    <p class="sub">Leia o código abaixo com o celular que vai atender.</p>
    <div class="moldura" id="moldura"><div class="giro"></div></div>
    <ol>
      <li>Abra o <b>WhatsApp</b> no celular</li>
      <li>Toque em <b>Aparelhos conectados</b></li>
      <li>Toque em <b>Conectar aparelho</b></li>
      <li>Aponte a câmera para este código</li>
    </ol>
    <div class="estado" id="estado">Buscando código…</div>
    <div class="rodape">Costa &amp; Montenegro · atendimento automático por NTF Digital</div>
  </div>

<script>
const TOKEN = "{{TOKEN}}";
const moldura = document.getElementById('moldura');
const estado = document.getElementById('estado');
let parado = false;

function conectado() {
  parado = true;
  document.getElementById('cartao').innerHTML =
    '<div class="marca">' +
    '<img src="https://costaemontenegro.com.br/assets/core/publica/imagens/3JUm1qUFbsFswmAT.png" alt="Costa &amp; Montenegro">' +
    '<div class="faixa">Atendimento automático</div></div>' +
    '<div class="ok"><div class="tique">✓</div>' +
    '<h1>Conectado!</h1>' +
    '<p class="sub">O WhatsApp já está ligado ao atendimento.<br>Pode fechar esta página.</p></div>' +
    '<div class="rodape">Costa &amp; Montenegro · atendimento automático por NTF Digital</div>';
}

async function atualizar() {
  if (parado) return;
  try {
    const r = await fetch('/conectar/estado?token=' + TOKEN, { cache: 'no-store' });
    const d = await r.json();

    if (d.conectado) return conectado();

    if (d.qr) {
      moldura.innerHTML = '<img alt="QR code" src="' + d.qr + '">';
      estado.textContent = 'Aguardando leitura…';
      estado.className = 'estado';
    } else {
      moldura.innerHTML = '<div class="giro"></div>';
      estado.textContent = d.erro ? 'Não consegui gerar o código. Tentando de novo…' : 'Buscando código…';
      estado.className = d.erro ? 'erro' : 'estado';
    }
  } catch (e) {
    estado.textContent = 'Sem conexão com o servidor. Tentando de novo…';
    estado.className = 'erro';
  }
}

atualizar();
setInterval(atualizar, 8000);
</script>
</body>
</html>`;
