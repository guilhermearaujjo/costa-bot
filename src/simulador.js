// Chat de teste do bot, no navegador.
//
// Existe porque testar pelo WhatsApp e caro e lento: precisa de um numero que
// nunca falou com a empresa, de QR lido, de sessao viva, e qualquer tropeco no
// transporte vira "o bot nao respondeu" sem ninguem saber por que.
//
// Aqui roda o fluxo DE VERDADE - o mesmo processar() e a mesma leitura por IA
// que atendem o cliente final. O que muda e so a borda: o estado da conversa
// fica em memoria, nao no banco, e a resposta volta para a tela em vez de ir
// para o WhatsApp. Nenhuma linha do bot de producao e tocada.
//
// Como consequencia: nao existe congelamento nem handoff aqui. Cada conversa
// comeca limpa, com um numero inventado, e pode ser reiniciada a vontade.

import { processar, ESTADOS } from './fluxo.js';
import { lerMensagem } from './ia.js';
import { config } from './config.js';
import { lerConhecimento } from './db.js';

const SESSOES = new Map();
const VALIDADE_MS = 2 * 60 * 60 * 1000;

function limparVelhas() {
  const limite = Date.now() - VALIDADE_MS;
  for (const [id, s] of SESSOES) if (s.tocadaEm < limite) SESSOES.delete(id);
}

function numeroInventado() {
  const ddd = [11, 15, 19, 21, 31, 41, 47, 51, 62, 71, 85][Math.floor(Math.random() * 11)];
  const resto = String(Math.floor(Math.random() * 100000000)).padStart(8, '0');
  return `55${ddd}9${resto}`;
}

function novaSessao() {
  limparVelhas();
  const id = Math.random().toString(36).slice(2, 12);
  const sessao = {
    id,
    numero: numeroInventado(),
    estado: ESTADOS.NOVO,
    tentativas: 0,
    interesse: null,
    quantidadeKg: null,
    tocadaEm: Date.now(),
  };
  SESSOES.set(id, sessao);
  return sessao;
}

export function instalarRotasDeSimulacao(app, exigirAdmin) {
  app.post('/simular/nova', exigirAdmin, (_req, res) => {
    const s = novaSessao();
    res.json({ sessao: s.id, numero: s.numero, minimoKg: config.minimoKg });
  });

  app.post('/simular/mensagem', exigirAdmin, async (req, res) => {
    const { sessao: id, texto } = req.body || {};
    const s = SESSOES.get(id);
    if (!s) return res.status(410).json({ erro: 'sessao expirada' });
    if (typeof texto !== 'string' || !texto.trim()) {
      return res.status(400).json({ erro: 'texto vazio' });
    }

    s.tocadaEm = Date.now();

    let leitura = null;
    let msIA = null;
    if (config.ia.ligada && config.ia.chave) {
      const t = Date.now();
      const { texto: conhecimento } = await lerConhecimento();
      leitura = await lerMensagem({
        texto,
        chave: config.ia.chave,
        conhecimento,
        modelo: config.ia.modelo,
        timeoutMs: config.ia.timeoutMs,
      });
      msIA = Date.now() - t;
    }

    const d = processar({
      estado: s.estado,
      tentativas: s.tentativas,
      interesse: s.interesse,
      quantidadeKg: s.quantidadeKg,
      texto,
      minimoKg: config.minimoKg,
      linkBastao11: config.linkBastao11,
      linkBastao74: config.linkBastao74,
      leitura,
    });

    s.estado = d.estado;
    s.tentativas = d.tentativas;
    s.interesse = d.interesse;
    s.quantidadeKg = d.quantidadeKg;

    // Mesma emenda que o WhatsApp faz: a resposta da duvida vem antes do que
    // o fluxo decidiu, nunca no lugar.
    if (leitura?.resposta && d.resposta) {
      d.resposta = `${leitura.resposta}\n\n${d.resposta}`;
      d.motivo = `${d.motivo}+resposta_ia`;
    }

    res.json({
      resposta: d.resposta,
      motivo: d.motivo,
      estado: d.estado,
      entregarAoHumano: d.entregarAoHumano,
      lead: d.lead,
      leitura,
      msIA,
      iaLigada: config.ia.ligada && !!config.ia.chave,
    });
  });

  app.get('/simular', exigirAdmin, (req, res) => {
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
<title>Testar atendimento · Costa &amp; Montenegro</title>
<style>
  :root {
    color-scheme: light;
    --marinho: #000066;
    --marinho-claro: #444477;
    --tinta: #16193a;
    --suave: #5b6470;
    --borda: #e3e6ea;
    --fundo-chat: #efe7dd;
    --balao-bot: #ffffff;
    --balao-eu: #d9fdd3;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    padding: 20px;
    background: linear-gradient(160deg, var(--marinho-claro) 0%, #262663 38%, var(--marinho) 100%);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: var(--tinta);
  }
  .tela {
    width: 100%; max-width: 940px; display: grid; gap: 18px;
    grid-template-columns: minmax(0, 1fr) 300px;
  }
  @media (max-width: 820px) { .tela { grid-template-columns: minmax(0, 1fr); } }

  .cartao {
    background: #fff; border-radius: 16px; overflow: hidden;
    box-shadow: 0 18px 50px rgba(0,0,8,.3); display: flex; flex-direction: column;
    height: min(78vh, 680px);
  }
  .topo {
    background: var(--marinho); color: #fff; padding: 12px 16px;
    display: flex; align-items: center; gap: 12px;
  }
  .topo img { height: 30px; width: auto; filter: brightness(0) invert(1); opacity: .95; }
  .topo .quem { font-size: 14px; font-weight: 600; line-height: 1.2; }
  .topo .num { font-size: 11.5px; opacity: .75; font-variant-numeric: tabular-nums; }
  .topo button {
    margin-left: auto; background: rgba(255,255,255,.14); color: #fff; border: 0;
    padding: 7px 13px; border-radius: 8px; font-size: 12.5px; cursor: pointer; font-weight: 600;
  }
  .topo button:hover { background: rgba(255,255,255,.24); }

  .conversa {
    flex: 1; overflow-y: auto; padding: 18px 16px; background: var(--fundo-chat);
    display: flex; flex-direction: column; gap: 10px;
  }
  .linha { display: flex; }
  .linha.eu { justify-content: flex-end; }
  .balao {
    max-width: 78%; padding: 8px 11px; border-radius: 9px; font-size: 14.5px; line-height: 1.45;
    background: var(--balao-bot); box-shadow: 0 1px 1px rgba(0,0,0,.09); white-space: pre-wrap;
    word-break: break-word;
  }
  .linha.eu .balao { background: var(--balao-eu); }
  .balao a { color: var(--marinho); }
  .sistema {
    align-self: center; background: rgba(0,0,0,.06); color: #4a545e; font-size: 11.5px;
    padding: 5px 11px; border-radius: 999px; text-align: center; max-width: 85%;
  }
  .porque {
    align-self: flex-start; font-size: 11px; color: #6b7681; margin: -4px 0 2px 3px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .digitando { font-size: 13px; color: var(--suave); font-style: italic; padding-left: 4px; }

  .escrever { display: flex; gap: 8px; padding: 12px; border-top: 1px solid var(--borda); background: #fff; }
  .escrever input {
    flex: 1; border: 1px solid var(--borda); border-radius: 999px; padding: 11px 16px;
    font-size: 14.5px; outline: none; font-family: inherit;
  }
  .escrever input:focus { border-color: var(--marinho-claro); }
  .escrever button {
    background: var(--marinho); color: #fff; border: 0; border-radius: 999px;
    padding: 0 20px; font-size: 14px; font-weight: 600; cursor: pointer;
  }
  .escrever button:disabled { opacity: .45; cursor: default; }

  .lado { display: flex; flex-direction: column; gap: 14px; }
  .painel { background: #fff; border-radius: 14px; padding: 16px 16px 14px; box-shadow: 0 10px 30px rgba(0,0,8,.2); }
  .painel h2 { margin: 0 0 10px; font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: var(--marinho); }
  .painel p { margin: 0 0 10px; font-size: 13px; color: #49535e; line-height: 1.5; }
  .sugestao {
    display: block; width: 100%; text-align: left; background: #f5f6f8; border: 1px solid var(--borda);
    border-radius: 9px; padding: 8px 10px; font-size: 13px; margin-bottom: 6px; cursor: pointer;
    font-family: inherit; color: var(--tinta); line-height: 1.35;
  }
  .sugestao:hover { background: #ecefF3; border-color: var(--marinho-claro); }
  .alterna { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #49535e; }
  .estado-ia { font-size: 11.5px; color: var(--suave); margin-top: 8px; }
  .ponto { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #1b7f3b; margin-right: 5px; }
  .ponto.off { background: #9aa3ad; }
  .rodape { font-size: 11px; color: rgba(255,255,255,.75); text-align: center; grid-column: 1 / -1; }
</style>
</head>
<body>
  <div class="tela">
    <div class="cartao">
      <div class="topo">
        <img src="https://costaemontenegro.com.br/assets/core/publica/imagens/3JUm1qUFbsFswmAT.png" alt="Costa &amp; Montenegro">
        <div>
          <div class="quem">Simulação de atendimento</div>
          <div class="num" id="numero">—</div>
        </div>
        <button id="nova">Nova conversa</button>
      </div>
      <div class="conversa" id="conversa"></div>
      <form class="escrever" id="form">
        <input id="campo" placeholder="Escreva como se fosse o cliente…" autocomplete="off">
        <button id="enviar">Enviar</button>
      </form>
    </div>

    <div class="lado">
      <div class="painel">
        <h2>Como usar</h2>
        <p>Este é o atendimento de verdade, com as mesmas regras do WhatsApp — só que aqui nada é enviado a ninguém. Escreva como um cliente escreveria.</p>
        <label class="alterna">
          <input type="checkbox" id="debug" checked>
          Mostrar o que o bot entendeu
        </label>
        <div class="estado-ia" id="estadoIA"></div>
      </div>

      <div class="painel">
        <h2>Experimente</h2>
        <button class="sugestao" data-t="bom dia, preciso de 500 kg de cola">Pedido grande, direto</button>
        <button class="sugestao" data-t="preciso de meia tonelada de cola em pellet">“Meia tonelada”, em granulado</button>
        <button class="sugestao" data-t="voces vendem umas 3 sacas de cola de pistola?">“3 sacas” de bastão</button>
        <button class="sugestao" data-t="qria 20kl de bastaozinho">Pouca quantidade, com erro de digitação</button>
        <button class="sugestao" data-t="quero falar com um vendedor">Pedir atendente</button>
        <button class="sugestao" data-t="voces tem vaga de motorista?">Assunto que não é cola</button>
        <button class="sugestao" data-t="asdfgh">Mensagem sem sentido</button>
      </div>
    </div>

    <div class="rodape">Costa &amp; Montenegro · ambiente de teste · NTF Digital</div>
  </div>

<script>
const TOKEN = "{{TOKEN}}";
const conversa = document.getElementById('conversa');
const campo = document.getElementById('campo');
const form = document.getElementById('form');
const enviar = document.getElementById('enviar');
const debug = document.getElementById('debug');
let sessao = null;
let ocupado = false;

function escapar(s) {
  return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}
function comLinks(s) {
  return escapar(s)
    .replace(/(https?:\\/\\/[^\\s]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
    .replace(/\\*([^*\\n]+)\\*/g, '<b>$1</b>')
    .replace(/_([^_\\n]+)_/g, '<i>$1</i>');
}
function baixo() { conversa.scrollTop = conversa.scrollHeight; }

function balao(texto, meu) {
  const l = document.createElement('div');
  l.className = 'linha' + (meu ? ' eu' : '');
  l.innerHTML = '<div class="balao">' + comLinks(texto) + '</div>';
  conversa.appendChild(l);
  baixo();
}
function sistema(texto) {
  const d = document.createElement('div');
  d.className = 'sistema';
  d.textContent = texto;
  conversa.appendChild(d);
  baixo();
}
function porque(d) {
  if (!debug.checked) return;
  const p = document.createElement('div');
  p.className = 'porque';
  const partes = ['decisão: ' + d.motivo];
  if (d.leitura) {
    partes.push('IA: ' + d.leitura.intencao + '/' + (d.leitura.produto || '-') + '/' + (d.leitura.quantidadeKg ?? '-') + ' (' + d.msIA + 'ms)');
  } else if (d.iaLigada) {
    partes.push('IA: sem leitura, seguiu por regra');
  }
  if (d.entregarAoHumano) partes.push('→ vai para a Eliana');
  p.textContent = partes.join('  ·  ');
  conversa.appendChild(p);
  baixo();
}

async function nova() {
  const r = await fetch('/simular/nova?token=' + TOKEN, { method: 'POST' });
  const d = await r.json();
  sessao = d.sessao;
  conversa.innerHTML = '';
  document.getElementById('numero').textContent = 'cliente fictício +' + d.numero;
  sistema('Conversa nova, de um número que nunca falou com a Costa. Mínimo atual: ' + d.minimoKg + ' kg.');
  campo.focus();
}

async function mandar(texto) {
  if (ocupado || !sessao) return;
  ocupado = true; enviar.disabled = true;
  balao(texto, true);
  campo.value = '';

  const esperando = document.createElement('div');
  esperando.className = 'digitando';
  esperando.textContent = 'digitando…';
  conversa.appendChild(esperando);
  baixo();

  try {
    const r = await fetch('/simular/mensagem?token=' + TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessao, texto }),
    });
    esperando.remove();
    if (r.status === 410) { sistema('A sessão expirou. Comece uma conversa nova.'); return; }
    const d = await r.json();
    if (d.resposta) balao(d.resposta, false);
    else sistema('O bot não responde mais nesta conversa (' + d.motivo + ').');
    porque(d);
    if (d.lead) sistema('Lead registrado: ' + (d.lead.quantidadeKg ?? '—') + ' kg, ' + (d.lead.interesse || 'produto não informado') + ', desfecho "' + d.lead.desfecho + '".');
  } catch (e) {
    esperando.remove();
    sistema('Falha ao falar com o servidor.');
  } finally {
    ocupado = false; enviar.disabled = false; campo.focus();
  }
}

form.addEventListener('submit', e => { e.preventDefault(); const t = campo.value.trim(); if (t) mandar(t); });
document.getElementById('nova').addEventListener('click', nova);
document.querySelectorAll('.sugestao').forEach(b => b.addEventListener('click', () => mandar(b.dataset.t)));

fetch('/saude').then(r => r.json()).then(s => {
  const e = document.getElementById('estadoIA');
  const ligada = s.ia && s.ia !== 'desligada';
  e.innerHTML = '<span class="ponto' + (ligada ? '' : ' off') + '"></span>' +
    (ligada ? 'Leitura por IA ligada (' + s.ia + ')' : 'Leitura por IA desligada — só regras');
});

nova();
</script>
</body>
</html>`;
