// Painel onde a Costa escreve o que o bot pode dizer.
//
// A ideia: o fluxo da conversa e nosso e nao muda - quem conduz, pergunta a
// quantidade, separa grande de pequeno e chama a Eliana continua sendo o
// codigo. O que o cliente controla aqui e a INFORMACAO: preco, prazo, bitola,
// forma de pagamento, o que ele souber e nos nao.
//
// Sem isso, toda pergunta que fuja do roteiro vira "aguarde um atendente".
// Com isso, o bot responde o que ja esta escrito e so entrega o resto.
//
// A trava que torna isso seguro nao esta aqui, esta no ia.js: o bot so pode
// afirmar numero que exista neste texto ou na frase do proprio cliente.

import { lerConhecimento, salvarConhecimento, historicoConhecimento, versaoDoConhecimento } from './db.js';

export function instalarRotasDoPainel(app, exigirAdmin) {
  app.get('/painel/conhecimento', exigirAdmin, async (_req, res) => {
    const atual = await lerConhecimento();
    res.json({ ...atual, historico: await historicoConhecimento() });
  });

  app.post('/painel/conhecimento', exigirAdmin, async (req, res) => {
    const texto = String(req.body?.texto ?? '');
    const autor = String(req.body?.autor ?? '').slice(0, 80) || null;

    if (texto.length > 20000) {
      return res.status(400).json({ erro: 'texto muito longo (máximo 20.000 caracteres)' });
    }

    const salvo = await salvarConhecimento(texto, autor);
    console.log(`[conhecimento] nova versao por ${autor || 'anonimo'}, ${texto.length} caracteres`);
    res.json({ ok: true, ...salvo });
  });

  app.get('/painel/conhecimento/:id', exigirAdmin, async (req, res) => {
    const v = await versaoDoConhecimento(Number(req.params.id));
    if (!v) return res.status(404).json({ erro: 'versão não encontrada' });
    res.json(v);
  });

  app.get('/painel', exigirAdmin, (req, res) => {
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
<title>Informações do atendimento · Costa &amp; Montenegro</title>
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
    margin: 0; min-height: 100vh; padding: 28px 20px;
    background: linear-gradient(160deg, var(--marinho-claro) 0%, #262663 38%, var(--marinho) 100%);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: var(--tinta);
  }
  .folha { max-width: 880px; margin: 0 auto; }
  .marca { text-align: center; margin-bottom: 22px; }
  .marca img { width: 220px; max-width: 60%; filter: brightness(0) invert(1); opacity: .95; }
  .cartao { background: #fff; border-radius: 16px; padding: 26px 26px 22px; box-shadow: 0 18px 50px rgba(0,0,8,.3); margin-bottom: 16px; }
  h1 { font-size: 20px; margin: 0 0 6px; color: var(--marinho); }
  .sub { color: var(--suave); font-size: 14px; margin: 0 0 20px; line-height: 1.55; }

  .aviso { border-radius: 11px; padding: 13px 15px; font-size: 13.5px; line-height: 1.55; margin-bottom: 18px; }
  .aviso.pode { background: #eef7f0; border: 1px solid #cfe6d6; color: #22563a; }
  .aviso.naopode { background: #fdf2f2; border: 1px solid #f3d6d6; color: #8a2f2f; }
  .aviso b { display: block; margin-bottom: 4px; }

  textarea {
    width: 100%; min-height: 330px; border: 1px solid var(--borda); border-radius: 11px;
    padding: 14px 15px; font-size: 14.5px; line-height: 1.6; font-family: inherit; resize: vertical;
    outline: none; color: var(--tinta);
  }
  textarea:focus { border-color: var(--marinho-claro); }
  .barra { display: flex; align-items: center; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
  input[type=text] { border: 1px solid var(--borda); border-radius: 9px; padding: 10px 13px; font-size: 14px; font-family: inherit; width: 200px; }
  button {
    background: var(--marinho); color: #fff; border: 0; border-radius: 9px;
    padding: 11px 22px; font-size: 14.5px; font-weight: 600; cursor: pointer; font-family: inherit;
  }
  button:disabled { opacity: .45; cursor: default; }
  button.secundario { background: #eef0f4; color: var(--marinho); }
  .recado { font-size: 13.5px; margin-left: auto; }
  .recado.ok { color: #1b7f3b; }
  .recado.erro { color: #b4232a; }
  .contador { font-size: 12px; color: var(--suave); }

  .exemplo { background: #f7f8fa; border-radius: 10px; padding: 14px 16px; font-size: 13px; color: #49535e; line-height: 1.65; white-space: pre-wrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  details { margin-top: 16px; }
  summary { cursor: pointer; font-size: 13.5px; color: var(--marinho); font-weight: 600; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
  th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--borda); }
  th { color: var(--suave); font-weight: 600; font-size: 11.5px; text-transform: uppercase; letter-spacing: .05em; }
  .rodape { text-align: center; font-size: 11.5px; color: rgba(255,255,255,.72); margin-top: 6px; }
  .rodape a { color: rgba(255,255,255,.95); }
</style>
</head>
<body>
<div class="folha">
  <div class="marca">
    <img src="https://costaemontenegro.com.br/assets/core/publica/imagens/3JUm1qUFbsFswmAT.png" alt="Costa &amp; Montenegro">
  </div>

  <div class="cartao">
    <h1>O que o atendimento automático pode dizer</h1>
    <p class="sub">
      Escreva abaixo tudo que vocês sabem e que o cliente costuma perguntar: preços, prazos,
      bitolas, forma de pagamento, frete, o que for. O atendimento vai usar <b>exatamente isto</b>
      para responder. O que não estiver escrito aqui, ele não responde — ele passa para a Eliana.
    </p>

    <div class="aviso pode">
      <b>Pode escrever à vontade</b>
      Preço, prazo de entrega, quantidade mínima por produto, bitolas disponíveis, formas de
      pagamento, regiões que vocês atendem, se emite nota, se tem amostra. Quanto mais específico,
      menos conversa chega na Eliana.
    </div>

    <div class="aviso naopode">
      <b>Como funciona a segurança</b>
      O atendimento só pode citar números que estejam escritos aqui. Se alguém perguntar um preço
      que não está nesta página, ele não inventa — avisa que um atendente vai responder. Por isso,
      se um preço mudar, mude aqui também: ele vai continuar falando o preço antigo até alguém
      atualizar.
    </div>

    <textarea id="texto" placeholder="Ex.:&#10;&#10;Cola granulada: R$ 32,00 o kg, a partir de 25 kg.&#10;Bastão 11mm: R$ 38,00 o kg.&#10;Prazo de entrega: 5 a 10 dias úteis para todo o Brasil.&#10;Pagamento: Pix, boleto para CNPJ, cartão em até 3x.&#10;Emitimos nota fiscal para todo pedido."></textarea>

    <div class="barra">
      <input type="text" id="autor" placeholder="Seu nome (opcional)">
      <button id="salvar">Salvar</button>
      <button class="secundario" id="testar">Testar no simulador</button>
      <span class="contador" id="contador"></span>
      <span class="recado" id="recado"></span>
    </div>

    <details>
      <summary>Ver um exemplo pronto</summary>
      <div class="exemplo">PREÇOS
Granulado: R$ 32,00 por kg (mínimo 25 kg)
Bastão 11mm: R$ 38,00 por kg
Bastão 7,4mm: R$ 38,00 por kg

ENTREGA
5 a 10 dias úteis, todo o Brasil
Frete por conta do cliente, cotado na hora do pedido

PAGAMENTO
Pix, boleto para CNPJ, cartão em até 3x
Nota fiscal em todo pedido

OUTROS
Amostra de 1 kg mediante frete
Atendemos indústria e revenda
Horário: segunda a sexta, 8h às 18h</div>
    </details>

    <details id="verHistorico">
      <summary>Versões anteriores</summary>
      <table id="historico"><thead><tr><th>Quando</th><th>Quem</th><th>Tamanho</th><th></th></tr></thead><tbody></tbody></table>
    </details>
  </div>

  <div class="rodape">Costa &amp; Montenegro · atendimento automático por NTF Digital · <a href="/painel/sair">sair</a></div>
</div>

<script>
const TOKEN = "{{TOKEN}}";
const texto = document.getElementById('texto');
const autor = document.getElementById('autor');
const recado = document.getElementById('recado');
const contador = document.getElementById('contador');
let salvoComo = '';

function avisar(msg, classe) {
  recado.textContent = msg;
  recado.className = 'recado ' + (classe || '');
  if (msg) setTimeout(() => { if (recado.textContent === msg) recado.textContent = ''; }, 6000);
}
function contar() {
  contador.textContent = texto.value.length + ' caracteres';
  document.getElementById('salvar').disabled = texto.value === salvoComo;
}
function quando(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

async function carregar() {
  const d = await fetch('/painel/conhecimento?token=' + TOKEN).then(r => r.json());
  texto.value = d.texto || '';
  salvoComo = texto.value;
  if (d.autor || d.criado_em) avisar('Última alteração: ' + quando(d.criado_em) + (d.autor ? ' por ' + d.autor : ''), '');
  contar();
  desenharHistorico(d.historico || []);
}

function desenharHistorico(lista) {
  const corpo = document.querySelector('#historico tbody');
  corpo.innerHTML = '';
  for (const v of lista) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td>' + quando(v.criado_em) + '</td><td>' + (v.autor || '—') +
      '</td><td>' + v.tamanho + ' car.</td><td><a href="#" data-id="' + v.id + '">restaurar</a></td>';
    corpo.appendChild(tr);
  }
  corpo.querySelectorAll('a[data-id]').forEach(a => a.addEventListener('click', async e => {
    e.preventDefault();
    const v = await fetch('/painel/conhecimento/' + a.dataset.id + '?token=' + TOKEN).then(r => r.json());
    texto.value = v.texto || '';
    contar();
    avisar('Versão carregada. Confira e clique em Salvar para valer.', 'ok');
  }));
}

document.getElementById('salvar').addEventListener('click', async () => {
  const botao = document.getElementById('salvar');
  botao.disabled = true;
  try {
    const r = await fetch('/painel/conhecimento?token=' + TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texto: texto.value, autor: autor.value }),
    });
    const d = await r.json();
    if (!r.ok) { avisar(d.erro || 'Não consegui salvar.', 'erro'); return; }
    salvoComo = texto.value;
    avisar('Salvo. Já vale na próxima mensagem que chegar.', 'ok');
    carregar();
  } catch (e) {
    avisar('Falha de conexão ao salvar.', 'erro');
  } finally {
    contar();
  }
});

document.getElementById('testar').addEventListener('click', () => {
  window.open('/simular?token=' + TOKEN, '_blank');
});

texto.addEventListener('input', contar);
carregar();
</script>
</body>
</html>`;
