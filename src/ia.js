// Leitura da mensagem por modelo de linguagem (Groq).
//
// O que este arquivo faz e o que ele NAO faz importa mais que o codigo:
//
// NAO decide o desfecho da conversa. Nao escolhe se vira lead, se vai para a
// Eliana ou se recebe link do Mercado Livre. Nao escreve nenhuma frase que o
// cliente vai ler. Nada do que o modelo devolve chega ao cliente como texto.
//
// FAZ uma coisa so: ler uma frase em portugues e dizer tres coisas - do que a
// pessoa esta falando, qual produto ela citou e quantos quilos ela quer. E um
// complemento das listas de palavras, para os casos que regra nao pega:
// "preciso de meia tonelada", "umas tres sacas", erro de digitacao, giria.
//
// Quem decide continua sendo o fluxo.js, com as mesmas regras de sempre. Se a
// API cair, demorar ou responder bobagem, esta funcao devolve null e o bot
// segue por regra como se este arquivo nao existisse.

const URL_PADRAO = 'https://api.groq.com/openai/v1/chat/completions';

const INSTRUCAO = `Voce le mensagens de WhatsApp que chegam para uma distribuidora de cola hot melt industrial, vendida por quilo.

Sua unica tarefa e interpretar a mensagem e devolver JSON. Voce NAO conversa, NAO responde ao cliente, NAO da precos, NAO promete prazos.

Devolva exatamente este formato:
{"intencao":"...","produto":...,"quantidade_kg":...,"confianca":...}

intencao, escolha uma:
- "cola": fala de cola, compra, pedido, quantidade, orcamento, produto
- "humano": pede para falar com atendente, vendedor, pessoa, telefone, ligacao
- "outro": assunto que nao e cola (vaga de emprego, cobranca, engano, entrega de outra coisa)
- "desconhecida": nao da para dizer

produto: "granulado", "bastao" ou null
- granulado: granulo, pellet, pastilha, escama, gotinha, cola em grao, granel
- bastao: bastao, refil, varetinha, barra, tubete, stick, 11mm, 7,4mm, cola de pistola
- null se nao citou ou se citou os dois

quantidade_kg: numero em QUILOS, ou null
- converta: 1 tonelada = 1000, 1 saca = 25, meia tonelada = 500
- se for faixa, use o maior: "de 20 a 30 kg" -> 30
- null se nao houver quantidade clara
- NUNCA invente numero. Prazo, preco, CNPJ, numero de nota e endereco nao sao quantidade.

confianca: "alta" ou "baixa". Use "baixa" quando estiver chutando.

Responda so o JSON, nada mais.`;

function normalizarProduto(v) {
  if (v === 'granulado' || v === 'bastao') return v;
  return null;
}

function normalizarIntencao(v) {
  return ['cola', 'humano', 'outro', 'desconhecida'].includes(v) ? v : 'desconhecida';
}

// Quantidade so e aceita se for numero positivo e plausivel. Um modelo que
// alucina costuma devolver ano (2026), CNPJ ou numero de nota: tudo isso cai
// fora aqui, antes de virar um lead errado.
function normalizarQuantidade(v) {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  if (n <= 0 || n > 500000) return null;
  return n;
}

export async function lerMensagem({
  texto,
  chave,
  modelo = 'openai/gpt-oss-20b',
  timeoutMs = 6000,
  url = URL_PADRAO,
  buscar = fetch,
}) {
  if (!chave || !texto || !texto.trim()) return null;

  const corte = new AbortController();
  const relogio = setTimeout(() => corte.abort(), timeoutMs);

  try {
    const r = await buscar(url, {
      method: 'POST',
      signal: corte.signal,
      headers: {
        Authorization: `Bearer ${chave}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: modelo,
        temperature: 0,
        // Os modelos gpt-oss gastam tokens "pensando" antes de responder, e
        // esse gasto sai do mesmo teto da resposta. Com teto apertado o
        // raciocinio come tudo e o JSON chega cortado. Medido aqui: 111 de
        // 127 tokens foram para o raciocinio numa frase curta.
        max_tokens: 900,
        reasoning_effort: 'low',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: INSTRUCAO },
          { role: 'user', content: texto.slice(0, 1000) },
        ],
      }),
    });

    if (!r.ok) return null;

    const corpo = await r.json();
    const bruto = corpo?.choices?.[0]?.message?.content;
    if (!bruto) return null;

    let dados;
    try {
      dados = JSON.parse(bruto);
    } catch {
      return null;
    }

    return {
      intencao: normalizarIntencao(dados.intencao),
      produto: normalizarProduto(dados.produto),
      quantidadeKg: dados.confianca === 'baixa' ? null : normalizarQuantidade(dados.quantidade_kg),
    };
  } catch {
    // Timeout, rede, JSON quebrado, qualquer coisa: o bot segue por regra.
    return null;
  } finally {
    clearTimeout(relogio);
  }
}
