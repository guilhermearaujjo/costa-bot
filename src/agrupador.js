// Junta mensagens que chegam em sequencia antes de responder.
//
// Motivo, de um caso real (11/12): a pessoa escreveu "Boa tarde" e logo em
// seguida "Tudo bem". O bot tratou cada uma por si: a primeira virou saudacao
// e a segunda caiu em "nao consegui entender a quantidade" - duas respostas no
// mesmo minuto, a segunda repreendendo quem so estava cumprimentando.
//
// Ninguem conversa assim. Quem escreve no WhatsApp manda a ideia em pedacos e
// espera a pessoa do outro lado ler tudo antes de responder.
//
// Aqui o bot faz isso: guarda o que chega e so processa depois de alguns
// segundos de silencio. Cada mensagem nova reinicia a contagem. No fim, os
// pedacos viram uma frase so.
//
// Efeito colateral bom: se a Eliana responder durante a espera, o handoff ja
// esta marcado quando o balde fecha, e o bot fica quieto - exatamente o que
// deve acontecer.

export function criarAgrupador({ esperaMs = 7000, aoFechar, agendar = setTimeout, cancelar = clearTimeout }) {
  const baldes = new Map();

  function adicionar(chave, texto, contexto) {
    const existente = baldes.get(chave);

    if (existente) {
      cancelar(existente.relogio);
      existente.textos.push(texto);
      existente.contexto = contexto; // vale sempre o da ultima mensagem
      existente.relogio = agendar(() => fechar(chave), esperaMs);
      return existente.textos.length;
    }

    baldes.set(chave, {
      textos: [texto],
      contexto,
      relogio: agendar(() => fechar(chave), esperaMs),
    });
    return 1;
  }

  async function fechar(chave) {
    const balde = baldes.get(chave);
    if (!balde) return;
    baldes.delete(chave);

    // Pedacos de uma mesma ideia viram uma frase. O ponto final evita que
    // "quero cola" + "500 kg" vire "quero cola 500 kg" com sentido trocado.
    const texto = balde.textos.map((t) => t.trim()).filter(Boolean).join('. ');

    try {
      await aoFechar({ chave, texto, partes: balde.textos.length, contexto: balde.contexto });
    } catch (erro) {
      console.error('[agrupador] falha ao processar balde:', erro);
    }
  }

  // Para teste e para desligar o processo com elegancia.
  function pendentes() {
    return baldes.size;
  }

  async function fecharTudoAgora() {
    for (const [chave, balde] of [...baldes]) {
      cancelar(balde.relogio);
      await fechar(chave);
    }
  }

  return { adicionar, pendentes, fecharTudoAgora };
}
