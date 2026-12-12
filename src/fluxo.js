// Maquina de estados do atendimento. Sem LLM, sem chamada externa:
// entra estado + texto, sai a decisao. Isso deixa o fluxo testavel isoladamente.
//
// O filtro principal e a QUANTIDADE, nao o produto. Quem precisa de pouco
// descobre na primeira resposta e vai para a loja; quem precisa de volume
// chega na Eliana ja qualificado. O produto so e perguntado quando o pedido
// fica abaixo do minimo, porque e o unico caso em que muda o que o bot faz.

import { textos, montar } from './textos.js';

export const ESTADOS = {
  NOVO: 'novo',
  AGUARDANDO_QTD: 'aguardando_qtd',
  AGUARDANDO_PRODUTO: 'aguardando_produto',
  ENCERRADO: 'encerrado',
  IGNORADO: 'ignorado',
};

export const INTERESSES = {
  GRANULADO: 'granulado',
  BASTAO: 'bastao',
  OUTRO: 'outro',
};

// ---------------------------------------------------------------
// Vocabulario. Quanto mais variacao aqui, menos o bot cai no fallback.
// Sao trechos, nao palavras inteiras: "granulad" cobre granulado,
// granulada, granulados, granuladas.
// ---------------------------------------------------------------

const PALAVRAS_GRANULADO = [
  'granulad', 'granulo', 'granel', 'pellet', 'pelet', 'pastilha', 'escama',
  'gotinha', 'gota', 'graozinho', 'em grao', 'em graos', 'chip de cola',
];

const PALAVRAS_BASTAO = [
  'bastao', 'bastoes', 'bastonete', 'refil', 'refis', 'varet', 'em barra',
  'barra de cola', 'barras de cola', 'tubete', 'stick', 'bananinha',
  '11mm', '11 mm', '7,4', '7.4', '7,5', 'pistola', 'pistolinha',
];

const PALAVRAS_COLA = [
  'cola', 'colas', 'hot melt', 'hotmelt', 'hot-melt', 'adesivo', 'adesivos',
  'termoplastic', 'lomba', 'encadernac', 'cola quente',
];

const PALAVRAS_OUTRO = [
  'outro assunto', 'importac', 'exportac', 'despacho aduaneiro', 'desembaraco',
  'nota fiscal', 'boleto', 'financeiro', 'cobranca', 'pagamento', 'segunda via',
  'curriculo', 'vaga', 'emprego', 'trabalhar com voces', 'parceria',
  'representante', 'banheiro quimico', 'vinho', 'cosmetico', 'rastreio',
  'rastreamento', 'reclamac', 'devoluc', 'troca de produto',
];

// Quem pede humano direto nao passa pelo funil.
const PALAVRAS_HUMANO = [
  'falar com atendente', 'falar com alguem', 'falar com uma pessoa', 'atendente',
  'humano', 'vendedor', 'vendedora', 'consultor', 'eliana', 'me liga', 'telefone',
];

const NUMEROS_POR_EXTENSO = {
  meia: 0.5, meio: 0.5, uma: 1, um: 1, duas: 2, dois: 2, tres: 3, 'três': 3,
  quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
  quinze: 15, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60,
  setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100, duzentos: 200,
  trezentos: 300, quatrocentos: 400, quinhentos: 500, mil: 1000,
};

const NAO_E_PESO =
  /^(caixas?|maquinas?|anos?|meses|mes|semanas?|dias?|horas?|minutos?|unidades?|pistolas?|pacotes?|sacos?|fardos?|rolos?|metros?|pecas?|vezes|reais|funcionarios?|cm|mm|m|litros?|l)$/;

function normalizar(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

function contem(t, lista) {
  return lista.some((p) => t.includes(normalizar(p)));
}

// "9" sozinho e escolha de menu, nunca quantidade.
export function ehRespostaDeMenu(texto) {
  return /^\s*9\s*[-.)]?\s*$/.test(normalizar(texto));
}

/**
 * Devolve o produto citado: 'granulado' | 'bastao' | null.
 * Citar os dois conta como nenhum: a gente pergunta.
 */
export function detectarProduto(texto) {
  const t = normalizar(texto);
  if (!t) return null;
  const g = contem(t, PALAVRAS_GRANULADO);
  const b = contem(t, PALAVRAS_BASTAO);
  if (g && b) return null;
  if (g) return INTERESSES.GRANULADO;
  if (b) return INTERESSES.BASTAO;
  return null;
}

/**
 * Devolve: 'cola' | 'outro' | 'humano' | 'desconhecida'
 */
export function detectarIntencao(texto) {
  const t = normalizar(texto);
  if (!t) return 'desconhecida';
  if (ehRespostaDeMenu(t)) return INTERESSES.OUTRO;
  if (contem(t, PALAVRAS_HUMANO)) return 'humano';
  if (detectarProduto(t) || contem(t, PALAVRAS_COLA)) return 'cola';
  if (contem(t, PALAVRAS_OUTRO)) return INTERESSES.OUTRO;
  return 'desconhecida';
}

// "2.000" -> 2000 (ponto de milhar) ; "2,5" -> 2.5 (virgula decimal)
function paraNumero(bruto) {
  let s = bruto;
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function validar(kg) {
  if (!Number.isFinite(kg) || kg <= 0) return null;
  // Acima disso quase certamente e telefone, CNPJ ou digitacao errada.
  if (kg > 100000) return null;
  return kg;
}

/**
 * Extrai quantidade em kg de uma frase.
 *
 * Prioriza numero colado numa unidade de peso. Em "trabalho ha 10 anos,
 * quero 500 kg" a quantidade e 500: pegar o primeiro numero da frase
 * mandaria um pedido grande para a loja por causa de uma palavra solta.
 */
export function extrairQuantidadeKg(texto) {
  const t = normalizar(texto);
  if (!t) return null;

  // "uma tonelada", "meia tonelada", "duzentos quilos"
  const extenso = Object.keys(NUMEROS_POR_EXTENSO).join('|');
  const porExtenso = t.match(
    new RegExp(`\\b(${extenso})\\s+(toneladas?|ton|kgs?|quilos?|kilos?|quilogramas?)\\b`),
  );
  if (porExtenso) {
    const valor = NUMEROS_POR_EXTENSO[porExtenso[1]];
    return validar(porExtenso[2].startsWith('ton') ? valor * 1000 : valor);
  }

  // PASSO 1: numero com unidade de peso colada.
  const comUnidade = [
    ...t.matchAll(
      /(\d{1,3}(?:\.\d{3})+|\d+(?:[.,]\d+)?)\s*(toneladas|tonelada|ton|t|kgs|kg|quilogramas|quilograma|quilos|quilo|kilos|kilo)\b/g,
    ),
  ];
  if (comUnidade.length) {
    // Com faixa ("de 20 a 30 kg") fica o maior, que e o que a pessoa pode comprar.
    let melhor = null;
    for (const [, bruto, unidade] of comUnidade) {
      const valor = paraNumero(bruto);
      if (valor === null) continue;
      const kg = unidade === 't' || unidade.startsWith('ton') ? valor * 1000 : valor;
      if (melhor === null || kg > melhor) melhor = kg;
    }
    return validar(melhor);
  }

  // PASSO 2: numero sem unidade. So vale quando a mensagem e basicamente
  // o numero, que e o caso de quem esta respondendo "quantos kg?".
  const numeros = [...t.matchAll(/\d{1,3}(?:\.\d{3})+|\d+(?:[.,]\d+)?/g)];
  if (numeros.length !== 1) return null;
  if (t.split(/\s+/).filter(Boolean).length > 4) return null;

  const depois = t.slice(numeros[0].index + numeros[0][0].length).trim().split(/\s+/)[0] || '';
  if (NAO_E_PESO.test(depois)) return null;

  return validar(paraNumero(numeros[0][0]));
}

// ---------------------------------------------------------------
// Maquina de estados
// ---------------------------------------------------------------

// A IA fala o vocabulario dela ("cola"/"humano"/"outro"); a regra fala o dela.
// Esta funcao e a fronteira entre os dois, para o resto do fluxo nao precisar
// saber que existe IA.
function traduzirIntencao(leitura) {
  if (!leitura) return null;
  if (leitura.intencao === 'humano') return 'humano';
  if (leitura.intencao === 'outro') return INTERESSES.OUTRO;
  if (leitura.intencao === 'cola') return 'cola';
  return null;
}

export function processar({
  estado,
  tentativas = 0,
  interesse = null,
  quantidadeKg = null,
  texto,
  minimoKg,
  linkBastao11,
  linkBastao74,
  leitura = null, // o que a IA entendeu, ou null quando ela nao foi usada
}) {
  if (estado === ESTADOS.ENCERRADO || estado === ESTADOS.IGNORADO) {
    return {
      resposta: null,
      estado,
      interesse,
      quantidadeKg,
      tentativas,
      lead: null,
      entregarAoHumano: false,
      motivo: `estado_${estado}`,
    };
  }

  const base = { interesse, quantidadeKg, tentativas: 0, lead: null, entregarAoHumano: false };

  const encerrar = (resposta, extra) => ({
    ...base,
    ...extra,
    resposta,
    estado: ESTADOS.ENCERRADO,
  });

  // Saida definitiva: nunca repete, sempre entrega. Em vez de insistir num
  // "nao entendi", diz as duas coisas que importam e chama o humano.
  const saidaDefinitiva = (motivo) =>
    encerrar(montar(textos.fallback, { minimo: minimoKg }), {
      lead: { interesse, quantidadeKg, desfecho: 'humano' },
      entregarAoHumano: true,
      motivo,
    });

  const pedirHumano = (motivo) =>
    encerrar(textos.outroAssunto, {
      interesse: INTERESSES.OUTRO,
      lead: { interesse: INTERESSES.OUTRO, quantidadeKg: null, desfecho: 'outro_assunto' },
      entregarAoHumano: true,
      motivo,
    });

  // Pedido acima do minimo: vai direto para a Eliana, sem perguntar produto.
  const qualificar = (kg, produto) =>
    encerrar(textos.leadQualificado, {
      interesse: produto,
      quantidadeKg: kg,
      lead: { interesse: produto, quantidadeKg: kg, desfecho: 'lead' },
      entregarAoHumano: true,
      motivo: 'lead_qualificado',
    });

  const resolverAbaixo = (kg, produto) => {
    if (produto === INTERESSES.BASTAO) {
      return encerrar(
        montar(textos.bastaoAbaixoDoMinimo, { link11: linkBastao11, link74: linkBastao74 }),
        {
          interesse: produto,
          quantidadeKg: kg,
          lead: { interesse: produto, quantidadeKg: kg, desfecho: 'mercado_livre' },
          motivo: 'bastao_abaixo_do_minimo',
        },
      );
    }
    if (produto === INTERESSES.GRANULADO) {
      return encerrar(montar(textos.granuladoAbaixoDoMinimo, { minimo: minimoKg }), {
        interesse: produto,
        quantidadeKg: kg,
        lead: { interesse: produto, quantidadeKg: kg, desfecho: 'granulado_abaixo_minimo' },
        entregarAoHumano: true,
        motivo: 'granulado_abaixo_do_minimo',
      });
    }
    // Nao sabemos o produto: so agora isso importa.
    return {
      ...base,
      quantidadeKg: kg,
      resposta: montar(textos.perguntaProduto, { quantidade: kg }),
      estado: ESTADOS.AGUARDANDO_PRODUTO,
      motivo: 'perguntando_produto',
    };
  };

  const resolver = (kg, produto) =>
    kg >= minimoKg ? qualificar(kg, produto) : resolverAbaixo(kg, produto);

  // A regra fala primeiro. A leitura da IA so entra onde a regra nao soube
  // responder - nunca por cima dela. Se o regex achou 500 kg na frase, e 500,
  // independente do que o modelo tenha achado.
  const intencaoRegra = detectarIntencao(texto);
  const produtoRegra = detectarProduto(texto);
  const kgRegra = ehRespostaDeMenu(texto) ? null : extrairQuantidadeKg(texto);

  const intencao =
    intencaoRegra !== 'desconhecida' ? intencaoRegra : traduzirIntencao(leitura) || intencaoRegra;

  const produtoDito = produtoRegra || leitura?.produto || interesse;

  // Resposta de menu ("9") nunca vira quantidade, nem pela IA.
  const kgDito = ehRespostaDeMenu(texto)
    ? null
    : kgRegra !== null
      ? kgRegra
      : (leitura?.quantidadeKg ?? null);

  if (intencao === 'humano') return pedirHumano('pediu_atendente');

  // --- primeiro contato -----------------------------------------
  if (estado === ESTADOS.NOVO) {
    if (kgDito !== null) return resolver(kgDito, produtoDito);
    if (intencao === INTERESSES.OUTRO) return pedirHumano('outro_assunto');

    return {
      ...base,
      interesse: produtoDito,
      resposta: montar(textos.saudacao, { minimo: minimoKg }),
      estado: ESTADOS.AGUARDANDO_QTD,
      motivo: 'saudacao_pedindo_quantidade',
    };
  }

  // --- esperando a quantidade -----------------------------------
  if (estado === ESTADOS.AGUARDANDO_QTD) {
    if (kgDito !== null) return resolver(kgDito, produtoDito);
    if (intencao === INTERESSES.OUTRO) return pedirHumano('outro_assunto');

    if (tentativas >= 1) return saidaDefinitiva('nao_entendi_quantidade_2x');

    return {
      ...base,
      interesse: produtoDito,
      tentativas: tentativas + 1,
      resposta: textos.naoEntendiQuantidade,
      estado: ESTADOS.AGUARDANDO_QTD,
      motivo: 'nao_entendi_quantidade',
    };
  }

  // --- esperando o produto (so acontece abaixo do minimo) --------
  if (estado === ESTADOS.AGUARDANDO_PRODUTO) {
    const produto = detectarProduto(texto);
    if (produto) return resolverAbaixo(quantidadeKg ?? 0, produto);
    if (intencao === INTERESSES.OUTRO) return pedirHumano('outro_assunto');

    // Nao soube dizer o produto. Nao vale insistir: manda os links do
    // bastao, que e o caso mais comum em quantidade pequena, e entrega.
    if (tentativas >= 1) {
      return encerrar(
        montar(textos.bastaoAbaixoDoMinimo, { link11: linkBastao11, link74: linkBastao74 }),
        {
          quantidadeKg,
          lead: { interesse: null, quantidadeKg, desfecho: 'mercado_livre' },
          entregarAoHumano: true,
          motivo: 'produto_indefinido_mandou_loja',
        },
      );
    }

    return {
      ...base,
      quantidadeKg,
      tentativas: tentativas + 1,
      resposta: montar(textos.perguntaProduto, { quantidade: quantidadeKg ?? 0 }),
      estado: ESTADOS.AGUARDANDO_PRODUTO,
      motivo: 'nao_entendi_produto',
    };
  }

  return { ...base, resposta: null, estado, motivo: 'sem_acao' };
}
