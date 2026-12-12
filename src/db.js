// Camada de banco. Postgres, sem ORM.
// O schema e aplicado na subida (idempotente), entao nao existe passo manual de migracao.

import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 5,
  idleTimeoutMillis: 30000,
});

const SCHEMA = `
create table if not exists contatos (
  telefone              text primary key,
  lid                   text,
  nome                  text,
  pre_existente         boolean     not null default false,
  atendimento_humano    boolean     not null default false,
  estado                text        not null default 'novo',
  tentativas            integer     not null default 0,
  interesse             text,
  primeiro_contato_em   timestamptz not null default now(),
  ultima_interacao_em   timestamptz not null default now(),
  ultima_saudacao_em    timestamptz
);

create table if not exists leads (
  id            bigserial primary key,
  telefone      text not null,
  nome          text,
  interesse     text,
  quantidade_kg numeric,
  desfecho      text not null,
  criado_em     timestamptz not null default now()
);
create index if not exists leads_criado_em_idx on leads (criado_em desc);

alter table contatos add column if not exists lid text;
alter table contatos add column if not exists quantidade_kg numeric;
create index if not exists contatos_lid_idx on contatos (lid);

-- Identificadores congelados na instalacao: tudo que ja era conversa antes do bot.
-- Guarda com prefixo porque o WhatsApp hoje usa dois enderecos para a mesma pessoa:
--   pn:5515999998888   (numero de telefone)
--   lid:116097260990691 (identificador novo, que NAO e o telefone)
-- A lista de chats so devolve lid, e a mensagem que chega traz os dois.
-- Por isso guardamos e conferimos os dois.
create table if not exists contatos_congelados (
  identificador text primary key,
  criado_em     timestamptz not null default now()
);

-- Excecoes ao congelamento, uma a uma.
-- Existe para testar: o numero de quem vai testar quase sempre ja conversou
-- com a empresa, entao esta congelado e o bot fica mudo com ele. Sem isto, a
-- unica forma de testar e arrumar um chip virgem.
-- Vale por telefone e vence o congelamento dos DOIS enderecos da pessoa: o
-- lid dela pode continuar congelado que a liberacao do telefone resolve.
create table if not exists contatos_liberados (
  identificador text primary key,
  criado_em     timestamptz not null default now()
);

-- O que a Costa sabe e o bot pode dizer: preco, prazo, bitola, forma de
-- pagamento, o que for. Escrito por eles no painel, nao por nos no codigo.
-- Guardamos versao por versao, nunca sobrescrevendo: se alguem apagar algo
-- importante sem querer, da para voltar.
create table if not exists conhecimento (
  id         serial primary key,
  texto      text        not null,
  autor      text,
  criado_em  timestamptz not null default now()
);

-- IDs das mensagens que o proprio bot enviou.
-- Serve para distinguir "o bot falou" de "a Eliana falou".
create table if not exists mensagens_bot (
  message_id text primary key,
  telefone   text,
  criado_em  timestamptz not null default now()
);

-- Log cru de tudo que passa pelo webhook. E o que a gente le no modo mudo.
create table if not exists eventos (
  id         bigserial primary key,
  telefone   text,
  from_me    boolean,
  message_id text,
  texto      text,
  decisao    text,
  enviado    boolean not null default false,
  criado_em  timestamptz not null default now()
);
create index if not exists eventos_criado_em_idx on eventos (criado_em desc);
create index if not exists eventos_telefone_idx  on eventos (telefone);
`;

export async function migrar() {
  await pool.query(SCHEMA);
}

// --- contatos ---------------------------------------------------

export async function buscarContato(telefone) {
  const { rows } = await pool.query('select * from contatos where telefone = $1', [telefone]);
  return rows[0] || null;
}

export async function criarContatoSeNovo(telefone, nome, lid = null) {
  const { rows } = await pool.query(
    `insert into contatos (telefone, nome, lid)
     values ($1, $2, $3)
     on conflict (telefone) do update
       set nome = coalesce(excluded.nome, contatos.nome),
           lid  = coalesce(excluded.lid,  contatos.lid),
           ultima_interacao_em = now()
     returning *`,
    [telefone, nome || null, lid],
  );
  return rows[0];
}

export async function atualizarContato(telefone, campos) {
  const permitidos = [
    'nome',
    'lid',
    'pre_existente',
    'atendimento_humano',
    'estado',
    'tentativas',
    'interesse',
    'quantidade_kg',
    'ultima_saudacao_em',
  ];
  const entradas = Object.entries(campos).filter(([k]) => permitidos.includes(k));
  if (entradas.length === 0) return;

  const sets = entradas.map(([k], i) => `${k} = $${i + 2}`);
  sets.push('ultima_interacao_em = now()');

  await pool.query(
    `update contatos set ${sets.join(', ')} where telefone = $1`,
    [telefone, ...entradas.map(([, v]) => v)],
  );
}

// Congela em lote tudo que ja era conversa antes da instalacao.
// Recebe identificadores ja prefixados ("pn:..." ou "lid:...").
export async function congelarIdentificadores(identificadores) {
  if (!identificadores.length) return 0;
  const { rowCount } = await pool.query(
    `insert into contatos_congelados (identificador)
     select unnest($1::text[])
     on conflict (identificador) do nothing`,
    [identificadores],
  );
  return rowCount;
}

// Uma pessoa chega com dois enderecos possiveis. Se QUALQUER um estiver
// congelado, o bot nao fala. Conferir so um deles deixaria passar.
// Uma liberacao explicita em qualquer um dos dois vence o congelamento.
export async function estaCongelado(identificadores) {
  const ids = identificadores.filter(Boolean);
  if (!ids.length) return false;

  if (await estaLiberado(ids)) return false;

  const { rowCount } = await pool.query(
    'select 1 from contatos_congelados where identificador = any($1::text[]) limit 1',
    [ids],
  );
  return rowCount > 0;
}

export async function estaLiberado(identificadores) {
  const ids = identificadores.filter(Boolean);
  if (!ids.length) return false;
  const { rowCount } = await pool.query(
    'select 1 from contatos_liberados where identificador = any($1::text[]) limit 1',
    [ids],
  );
  return rowCount > 0;
}

// Libera identificadores, um a um. Nao apaga nada da lista de congelados:
// a liberacao e uma camada por cima, para poder ser desfeita sem perder o
// congelamento original.
export async function liberarIdentificadores(identificadores) {
  const ids = identificadores.filter(Boolean);
  if (!ids.length) return 0;
  const { rowCount } = await pool.query(
    `insert into contatos_liberados (identificador)
     select unnest($1::text[])
     on conflict (identificador) do nothing`,
    [ids],
  );
  return rowCount;
}

// Desfaz a liberacao. O congelamento original volta a valer sozinho.
export async function removerLiberacao(identificadores) {
  const ids = identificadores.filter(Boolean);
  if (!ids.length) return 0;
  const { rowCount } = await pool.query(
    'delete from contatos_liberados where identificador = any($1::text[])',
    [ids],
  );
  return rowCount;
}

// O conhecimento e lido a cada mensagem, entao fica em memoria. Salvar
// derruba o cache; nao existe outro caminho de escrita.
let cacheConhecimento = null;

export async function lerConhecimento() {
  if (cacheConhecimento !== null) return cacheConhecimento;
  const { rows } = await pool.query(
    'select texto, autor, criado_em from conhecimento order by id desc limit 1',
  );
  cacheConhecimento = rows[0] || { texto: '', autor: null, criado_em: null };
  return cacheConhecimento;
}

export async function salvarConhecimento(texto, autor = null) {
  const { rows } = await pool.query(
    'insert into conhecimento (texto, autor) values ($1, $2) returning texto, autor, criado_em',
    [texto, autor],
  );
  cacheConhecimento = rows[0];
  return rows[0];
}

export async function historicoConhecimento(limite = 20) {
  const { rows } = await pool.query(
    'select id, autor, criado_em, length(texto) as tamanho from conhecimento order by id desc limit $1',
    [limite],
  );
  return rows;
}

export async function versaoDoConhecimento(id) {
  const { rows } = await pool.query('select texto, autor, criado_em from conhecimento where id = $1', [id]);
  return rows[0] || null;
}

export async function listarLiberados() {
  const { rows } = await pool.query(
    'select identificador, criado_em from contatos_liberados order by criado_em desc',
  );
  return rows;
}

// Apaga o que o bot sabe sobre um contato: estado da conversa, handoff e lead.
// Serve para repetir teste. A trava "humano assumiu" foi feita para ser
// definitiva, e e assim que ela deve se comportar com cliente - mas quem
// testa precisa conseguir comecar do zero sem trocar de chip.
// O log de eventos NAO e apagado: ele e a auditoria do que aconteceu.
export async function resetarContatos(telefones) {
  const alvos = telefones.filter(Boolean);
  if (!alvos.length) return { contatos: 0, leads: 0 };

  const { rows } = await pool.query(
    `with
       a as (delete from contatos
              where telefone = any($1::text[]) or lid = any($1::text[])
              returning 1),
       b as (delete from leads where telefone = any($1::text[]) returning 1)
     select (select count(*) from a)::int as contatos,
            (select count(*) from b)::int as leads`,
    [alvos],
  );
  return rows[0];
}

// Zera tudo: contatos, leads, log e lista de congelados.
// Usado ao trocar o numero conectado, porque os dados do numero anterior
// nao valem nada para o novo e so atrapalham a leitura dos leads.
export async function zerarTudo() {
  const { rows } = await pool.query(`
    with
      a as (delete from eventos            returning 1),
      b as (delete from leads              returning 1),
      c as (delete from mensagens_bot      returning 1),
      d as (delete from contatos           returning 1),
      e as (delete from contatos_congelados returning 1),
      f as (delete from contatos_liberados  returning 1)
    select
      (select count(*) from a)::int as eventos,
      (select count(*) from b)::int as leads,
      (select count(*) from c)::int as mensagens_bot,
      (select count(*) from d)::int as contatos,
      (select count(*) from e)::int as congelados,
      (select count(*) from f)::int as liberados
  `);
  return rows[0];
}

export async function totalCongelados() {
  const { rows } = await pool.query('select count(*)::int as n from contatos_congelados');
  return rows[0]?.n ?? 0;
}

// --- mensagens enviadas pelo bot --------------------------------

export async function registrarMensagemDoBot(messageId, telefone) {
  if (!messageId) return;
  await pool.query(
    `insert into mensagens_bot (message_id, telefone) values ($1, $2)
     on conflict (message_id) do nothing`,
    [messageId, telefone],
  );
}

export async function foiOBot(messageId) {
  if (!messageId) return false;
  const { rowCount } = await pool.query(
    'select 1 from mensagens_bot where message_id = $1',
    [messageId],
  );
  return rowCount > 0;
}

// --- leads e log ------------------------------------------------

export async function registrarLead({ telefone, nome, interesse, quantidadeKg, desfecho }) {
  await pool.query(
    `insert into leads (telefone, nome, interesse, quantidade_kg, desfecho)
     values ($1, $2, $3, $4, $5)`,
    [telefone, nome || null, interesse || null, quantidadeKg ?? null, desfecho],
  );
}

export async function registrarEvento({ telefone, fromMe, messageId, texto, decisao, enviado }) {
  await pool.query(
    `insert into eventos (telefone, from_me, message_id, texto, decisao, enviado)
     values ($1, $2, $3, $4, $5, $6)`,
    [telefone || null, !!fromMe, messageId || null, texto || null, decisao || null, !!enviado],
  );
}

export async function listarLeads(limite = 1000) {
  const { rows } = await pool.query(
    `select telefone, nome, interesse, quantidade_kg, desfecho, criado_em
       from leads order by criado_em desc limit $1`,
    [limite],
  );
  return rows;
}

export async function resumoEventos(limite = 200) {
  const { rows } = await pool.query(
    `select e.criado_em, e.telefone, e.from_me, e.texto, e.decisao, e.enviado,
            c.pre_existente, c.atendimento_humano, c.estado
       from eventos e
       left join contatos c on c.telefone = e.telefone
      order by e.criado_em desc
      limit $1`,
    [limite],
  );
  return rows;
}
