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
<title>Conectar WhatsApp</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #f4f5f7; padding: 24px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #1a1d21;
  }
  .cartao {
    background: #fff; border-radius: 16px; padding: 32px; max-width: 460px; width: 100%;
    box-shadow: 0 1px 3px rgba(0,0,0,.08), 0 8px 24px rgba(0,0,0,.06); text-align: center;
  }
  h1 { font-size: 21px; margin: 0 0 6px; }
  .sub { color: #5b6470; font-size: 14px; margin: 0 0 24px; line-height: 1.5; }
  .moldura {
    width: 288px; height: 288px; margin: 0 auto; border: 1px solid #e3e6ea; border-radius: 12px;
    display: flex; align-items: center; justify-content: center; background: #fff; overflow: hidden;
  }
  .moldura img { width: 100%; height: 100%; image-rendering: pixelated; }
  ol { text-align: left; color: #3d4752; font-size: 14px; line-height: 1.7; margin: 24px 0 0; padding-left: 22px; }
  .estado { margin-top: 20px; font-size: 14px; color: #5b6470; min-height: 20px; }
  .ok { text-align: center; }
  .ok .tique { font-size: 52px; line-height: 1; }
  .ok h1 { color: #1b7f3b; margin-top: 12px; }
  .giro {
    width: 26px; height: 26px; border: 3px solid #e3e6ea; border-top-color: #9aa3ad;
    border-radius: 50%; animation: girar .9s linear infinite;
  }
  @keyframes girar { to { transform: rotate(360deg); } }
  .erro { color: #b4232a; font-size: 14px; margin-top: 16px; }
</style>
</head>
<body>
  <div class="cartao" id="cartao">
    <h1>Conectar WhatsApp</h1>
    <p class="sub">Leia o código abaixo com o celular que vai atender.<br>Ele se renova sozinho — não precisa ter pressa.</p>
    <div class="moldura" id="moldura"><div class="giro"></div></div>
    <ol>
      <li>Abra o <b>WhatsApp</b> no celular</li>
      <li>Toque em <b>Aparelhos conectados</b></li>
      <li>Toque em <b>Conectar aparelho</b></li>
      <li>Aponte a câmera para este código</li>
    </ol>
    <div class="estado" id="estado">Buscando código…</div>
  </div>

<script>
const TOKEN = "{{TOKEN}}";
const moldura = document.getElementById('moldura');
const estado = document.getElementById('estado');
let parado = false;

function conectado() {
  parado = true;
  document.getElementById('cartao').innerHTML =
    '<div class="ok"><div class="tique">✅</div>' +
    '<h1>Conectado!</h1>' +
    '<p class="sub">O WhatsApp já está ligado ao atendimento.<br>Pode fechar esta página.</p></div>';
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
