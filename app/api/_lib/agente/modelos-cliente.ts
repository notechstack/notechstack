// Cliente salvo (`nofiscal.fiscal_models`): a gravação comum do WhatsApp ("salvar como modelo", conversa.ts) e da
// emissão avulsa do painel (painel-emissao.ts, 01/12/2026). Mesmas colunas e mesma regra de nome único por empresa sem
// diferenciar maiúsculas (`fiscal_models_tenant_nome_idx`); o modelo nasce da nota (`origem = 'nota'`).
import type { Queryable } from '../db.js'
import { rotuloMunicipio } from '../local-prestacao.js'
import type { EnderecoNacional } from '../retencao.js'

/** `fiscal_models.nome`: de 1 a 60 caracteres. */
export const MAX_NOME_DO_MODELO = 60

export type DadosDoModelo = {
  tenantId: string
  nome: string
  documento: string
  nomeTomador: string
  email: string | null
  codigo: string
  descricao: string
  invoiceId: string
  agora: Date
  /** Endereço que a pessoa escreveu ou corrigiu (o da Receita não: ele é consultado de novo a cada nota). */
  endereco?: EnderecoNacional | null
}

/**
 * O endereço no formato que `tomador_endereco` já guarda na importação (ia/candidato.ts): `codigo_municipio`, `uf` e
 * `cep` só com dígitos.
 */
export function enderecoDoModelo(e: EnderecoNacional | null | undefined) {
  if (!e) return null
  const rotulo = rotuloMunicipio(e.cMun)
  const uf = /\/([A-Z]{2})$/.exec(rotulo)?.[1] ?? null
  return {
    logradouro: e.logradouro,
    numero: e.numero,
    complemento: e.complemento ?? null,
    bairro: e.bairro,
    codigo_municipio: e.cMun,
    uf,
    cep: e.cep,
    // Escrito ou corrigido por alguém da conta (E0240, 02/12/2026): vale nas próximas notas no lugar da Receita
    // (endereco-tomador.ts, `enderecoSalvoDoCliente`). O importado de notas antigas não tem a marca.
    informado: true,
  }
}

/** Grava o modelo; `null` quando já há outro com o mesmo nome na empresa (nada muda). */
export async function inserirModelo(db: Queryable, d: DadosDoModelo): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `insert into nofiscal.fiscal_models
       (tenant_id, nome, tomador_documento, tomador_nome, tomador_email, codigo_servico_nacional, descricao,
        tomador_endereco, created_from_invoice_id, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $10)
     on conflict (tenant_id, (lower(nome))) do nothing
     returning id`,
    [
      d.tenantId,
      d.nome,
      d.documento,
      d.nomeTomador,
      d.email,
      d.codigo,
      d.descricao,
      d.endereco ? JSON.stringify(enderecoDoModelo(d.endereco)) : null,
      d.invoiceId,
      d.agora,
    ],
  )
  return rows[0]?.id ?? null
}

/** O nome sugerido: o pedido (ou o do tomador), sem espaços sobrando, cortado em 60. */
export function nomeDoModelo(pedido: string | null | undefined, nomeTomador: string): string {
  const limpo = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_NOME_DO_MODELO).trim()
  return limpo(pedido ?? '') || limpo(nomeTomador)
}

/** "Nome (2)", "Nome (3)"…, cortando o nome para caber em 60 com o sufixo. */
export function nomeComSufixo(nome: string, n: number): string {
  const sufixo = ` (${n})`
  return `${nome.slice(0, MAX_NOME_DO_MODELO - sufixo.length).trim()}${sufixo}`
}

export type ModeloExistente = { id: string; nome: string }

/** O modelo mais recente da empresa com este documento (o WhatsApp permite mais de um; o painel usa o último). */
export async function modeloDoDocumento(db: Queryable, tenantId: string, documento: string): Promise<ModeloExistente | null> {
  const { rows } = await db.query<ModeloExistente>(
    `select id, nome from nofiscal.fiscal_models
      where tenant_id = $1 and tomador_documento = $2
      order by updated_at desc, created_at desc limit 1`,
    [tenantId, documento],
  )
  return rows[0] ?? null
}

/** O nome que o modelo novo vai ter: o pedido, se livre; senão o primeiro "Nome (n)" livre. */
export async function nomeLivre(db: Queryable, tenantId: string, nome: string): Promise<string> {
  const { rows } = await db.query<{ nome: string }>('select lower(nome) as nome from nofiscal.fiscal_models where tenant_id = $1', [tenantId])
  const usados = new Set(rows.map((r) => r.nome))
  if (!usados.has(nome.toLowerCase())) return nome
  for (let n = 2; n < 1000; n++) {
    const candidato = nomeComSufixo(nome, n)
    if (!usados.has(candidato.toLowerCase())) return candidato
  }
  return nomeComSufixo(nome, Date.now() % 100000)
}

export type ClienteSalvo = {
  id: string
  /** O nome com que ficou salvo (pode ter sufixo, ou ser o do cliente que já existia). */
  nome: string
  /** `criado`: modelo novo. `atualizado`: já havia um com este documento; os dados dele foram trocados pelos desta nota. */
  acao: 'criado' | 'atualizado'
  /** O nome pedido, quando o salvo é outro (sufixo por nome repetido ou o nome do cliente que já existia). */
  nome_pedido: string | null
}

/**
 * Cliente do painel (Lucca, 01/12/2026). Documento já salvo na empresa: atualiza aquele modelo (nome do tomador,
 * e-mail, código, descrição, endereço escrito e a nota de origem), mantendo o nome dele e o valor padrão; não duplica.
 * Documento novo com nome já usado por outro cliente: salva como "Nome (2)" (o WhatsApp pergunta se substitui; o
 * painel, depois de emitir, não tem a quem perguntar, então nunca sobrescreve outro cliente).
 */
export async function salvarClienteDoPainel(db: Queryable, d: DadosDoModelo): Promise<ClienteSalvo> {
  const existente = await modeloDoDocumento(db, d.tenantId, d.documento)
  if (existente) {
    await db.query(
      `update nofiscal.fiscal_models
          set tomador_nome = $3, tomador_email = $4, codigo_servico_nacional = $5, descricao = $6,
              tomador_endereco = coalesce($7::jsonb, tomador_endereco),
              created_from_invoice_id = case when origem = 'nota' then $8::uuid else created_from_invoice_id end,
              updated_at = $9
        where id = $1 and tenant_id = $2`,
      [
        existente.id,
        d.tenantId,
        d.nomeTomador,
        d.email,
        d.codigo,
        d.descricao,
        d.endereco ? JSON.stringify(enderecoDoModelo(d.endereco)) : null,
        d.invoiceId,
        d.agora,
      ],
    )
    return { id: existente.id, nome: existente.nome, acao: 'atualizado', nome_pedido: existente.nome.toLowerCase() === d.nome.toLowerCase() ? null : d.nome }
  }
  // Duas tentativas: entre achar o nome livre e gravar, outra emissão pode ter usado o mesmo.
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const nome = await nomeLivre(db, d.tenantId, d.nome)
    const id = await inserirModelo(db, { ...d, nome })
    if (id) return { id, nome, acao: 'criado', nome_pedido: nome === d.nome ? null : d.nome }
  }
  throw new Error('não achei nome livre para o modelo')
}

/** O que a conferência diz do cliente que vai ser salvo (sem gravar nada). */
export async function previaDoCliente(db: Queryable, tenantId: string, documento: string, nome: string): Promise<string> {
  const existente = await modeloDoDocumento(db, tenantId, documento)
  if (existente) return `Este cliente já está salvo como ${existente.nome}: os dados dele serão atualizados com os desta nota.`
  const livre = await nomeLivre(db, tenantId, nome)
  if (livre !== nome) return `Já existe outro cliente salvo como ${nome}. Este será salvo como ${livre}.`
  return `O cliente será salvo como ${nome}.`
}
