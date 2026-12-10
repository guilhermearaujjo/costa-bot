// Idade da mensagem.
//
// Existe por causa de um incidente real: a Evolution perdeu a conexao estavel
// com o WhatsApp e passou a reconectar de tempos em tempos. A cada reconexao
// ela reprocessa historico, e mensagens de dias atras chegam no webhook sem
// nenhuma marca de que sao antigas. Sem esta trava o bot responde todas elas,
// e o cliente recebe uma saudacao solta semanas depois de ter escrito.

// De proposito sem importar config: assim este arquivo e testavel sozinho,
// sem precisar de nenhuma variavel de ambiente. Quem chama passa o limite.

// Quando a mensagem foi escrita, segundo o proprio WhatsApp. Pode vir como
// numero, string ou objeto Long ({low, high}) dependendo do caminho que o
// evento percorreu dentro da Evolution. Devolve milissegundos ou null.
export function momentoDaMensagem(dados) {
  const bruto = dados?.messageTimestamp;
  let segundos = null;

  if (typeof bruto === 'number') {
    segundos = bruto;
  } else if (typeof bruto === 'string' && /^\d+$/.test(bruto)) {
    segundos = Number(bruto);
  } else if (bruto && typeof bruto === 'object' && typeof bruto.low === 'number') {
    segundos = bruto.high ? bruto.high * 4294967296 + (bruto.low >>> 0) : bruto.low >>> 0;
  }

  if (!segundos || !Number.isFinite(segundos) || segundos <= 0) return null;

  // Alguns eventos trazem milissegundos em vez de segundos.
  if (segundos > 1e11) segundos = Math.floor(segundos / 1000);

  return segundos * 1000;
}

// Sem data confiavel o fluxo segue normal: e melhor responder uma mensagem sem
// carimbo do que calar o bot por causa de um campo ausente.
export function ehMensagemVelha(enviadaEm, agora, limiteMinutos) {
  if (!enviadaEm) return false;
  return agora - enviadaEm > limiteMinutos * 60 * 1000;
}
