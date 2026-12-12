// Todas as mensagens que o bot pode enviar ficam neste arquivo.
// E aqui que o Anderson e a Eliana revisam. Nenhum texto fica solto no codigo.
//
// Marcadores: {{minimo}}, {{quantidade}}, {{link11}}, {{link74}}

export const textos = {
  // Primeiro contato quando a pessoa nao disse a quantidade.
  //
  // Pedido do Anderson (12/12): nao anunciar o minimo aqui. A versao antiga
  // abria com "a partir de 25 kg" para a pessoa se auto-selecionar, mas isso
  // espanta quem precisa de pouco - e quem precisa de pouco a gente atende
  // pela loja online. Melhor perguntar a quantidade e, se vier 1, 2, 5 kg,
  // mandar o link. Venda pequena continua sendo venda.
  saudacao:
    'Olá! Aqui é a Costa & Montenegro 👋\n\n' +
    'Trabalhamos com cola hot melt em *bastão* e *granulado*.\n\n' +
    'Qual a quantidade que você precisa, em kg?\n\n' +
    '_Se for sobre outro assunto, responda *9*._',

  // Ja estamos em conversa e falta so o numero.
  perguntaQuantidade:
    'Qual a quantidade aproximada que você precisa, em *kg*?\n\n' +
    'Pode responder só com o número. Ex.: 50',

  naoEntendiQuantidade:
    'Só para eu te direcionar certo: qual a quantidade que você precisa, em *kg*?\n\n' +
    'Pode responder só com o número. Ex.: 50',

  // So perguntamos o produto quando o pedido fica abaixo do minimo,
  // porque e o unico caso em que a resposta muda o que o bot faz.
  perguntaProduto:
    'Entendi! Para {{quantidade}} kg, o caminho mais rápido é a nossa loja.\n\n' +
    'Você precisa em *bastão* ou *granulado*?',

  leadQualificado:
    'Perfeito, já anotei o seu pedido. ✅\n\n' +
    'Um de nossos atendentes vai falar com você aqui mesmo, em instantes.',

  bastaoAbaixoDoMinimo:
    'Para essa quantidade, compra direto pela nossa loja, com envio para todo o Brasil:\n\n' +
    '🔸 Bastão 11mm (mais comum, pistolas industriais):\n{{link11}}\n\n' +
    '🔸 Bastão 7,4mm (pistolas menores):\n{{link74}}\n\n' +
    'A medida certa é a que encaixa na sua pistola. Precisando de volume maior, é só chamar aqui. 😉',

  granuladoAbaixoDoMinimo:
    'O granulado nós fornecemos a partir de {{minimo}} kg. 🙂\n\n' +
    'Vou passar você para um de nossos atendentes para ver a melhor opção no seu caso. ' +
    'É só aguardar um instante.',

  outroAssunto:
    'Certo! Aguarde um instante, por favor. ' +
    'Um de nossos atendentes vai te responder aqui mesmo. 🙂',

  // Saida definitiva. Em vez de ficar repetindo "nao entendi", o bot
  // entrega as duas informacoes que importam e passa para humano.
  // Esta mensagem sempre encerra: nunca entra em loop.
  fallback:
    'Para não te fazer perder tempo: trabalhamos com cola hot melt para indústria ' +
    '*a partir de {{minimo}} kg*, e também vendemos quantidades menores pela nossa loja online.\n\n' +
    'Vou te passar para um de nossos atendentes agora, que ele resolve melhor do que eu. 🙂',
};

export function montar(modelo, variaveis = {}) {
  return Object.entries(variaveis).reduce(
    (texto, [chave, valor]) => texto.replaceAll(`{{${chave}}}`, String(valor)),
    modelo,
  );
}
