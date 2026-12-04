// POST /api/v1/fiscal/emissao: a aba "Emitir" do painel "Minha conta" (conta Escritório), sem passar pelo WhatsApp.
// Mesmo motor do agente: a nota avulsa nasce por `createOrGetInvoice` depois de `nofiscal.emission_block` (como o
// "confirmar" de conversa.ts), e a planilha passa por `lerLoteDaPlanilha` e `confirmarItensDoLote` (lote.ts), com a
// mesma validação por linha, o mesmo aviso de franquia e a mesma recusa de nota igual no mês. Daí para a frente é o
// worker de sempre: a nota assina com o A1 da empresa ou, por procuração, com o A1 do escritório (a nó nunca
// assina), aparece em Relatórios (`fiscal_relatorio` lê toda nota das empresas do dono) e sai por e-mail como a do
// WhatsApp (entregas.ts decide pelos destinatários da nota, não pela origem).
//
// Sessão Supabase do site (Authorization: Bearer). A conta é a do login (`fiscal_accounts` com e-mail confirmado);
// toda empresa pedida tem de ser do dono (`nofiscal.empresas_do_dono`), e todo lote, da conta-mãe. Ações (JSON,
// `acao`): `contexto`, `modelos`, `avulsa_conferir`, `avulsa_emitir`, `lote_confirmar`, `lote_descartar` e
// `empresa_retencao` (o padrão de retenção de ISS/INSS da empresa, marcado ao adicionar a empresa cliente). A planilha
// (`lote_ler`) chega em multipart/form-data com o campo `arquivo`. Aba API (parceiro/painel-integracao.ts):
// `integracao`, `chave_gerar`, `webhook_salvar`, `webhook_remover`, `webhook_testar`, `webhook_reenviar`, `emails_da_no`.
import type { Db, Queryable } from './db.js'
import { errorResponse, json } from './http.js'
import { createOrGetInvoice } from './invoices.js'
import { CODIGOS_COM_EVENTO, issNoLocalDaPrestacao, motivoDoLocal, problemaDoLocal, resolverMunicipio, rotuloMunicipio } from './local-prestacao.js'
import {
  lerExportacao,
  lerTomadorExterior,
  linhasDaExportacao,
  motivoDaExportacao,
  problemaDaExportacao,
  type Exportacao,
  type TomadorExterior,
} from './exportacao-servico.js'
import { DpsInvalidError, parseNbs } from './dps-builder.js'
import { nbsExiste, resolverRtc } from './rtc/resolver.js'
import { exigeObra, lerObra, rotuloDaObra, type Obra } from './obra.js'
import {
  avisosDaLocacao,
  ehLocacao,
  ehLocacaoDeImovel,
  lerLocacao,
  linhasDaLocacao,
  locacaoLigada,
  MENSAGEM_LOCACAO_DESLIGADA,
  motivoSemDados,
  type Locacao,
} from './locacao.js'
import { logEvent } from './log.js'
import type { CatalogoDeServicos } from './agente/catalogo-servicos.js'
import { DESCRICAO_PADRAO } from './agente/conversa.js'
import { cnpjValido, cpfValido, formatarReais, tipoDoDocumento } from './agente/documentos.js'
import {
  centavosDe,
  chaveDoPayload,
  confirmarItensDoLote,
  empresasDoDono,
  expirarLotes,
  lerLoteDaPlanilha,
  lerValor,
  motivoDoProblema,
  notasDoMes,
  notasIguaisDoMes,
  reaisDeCentavos,
  textoDasCompetencias,
  textosDoCep,
  tipoDaPlanilha,
  type Empresa,
  type LoteLido,
} from './agente/lote.js'
import { normalizarEmail } from './agente/normalizacao.js'
import { enderecoDoModelo, MAX_NOME_DO_MODELO, nomeDoModelo, previaDoCliente, salvarClienteDoPainel, type ClienteSalvo } from './agente/modelos-cliente.js'
import { payloadDaNota } from './agente/notas.js'
import { competenciaBr, lerCompetencia } from './competencia.js'
import { lerInfoComplementar } from './info-complementar.js'
import { planoDeEscritorio } from './agente/planos.js'
import type { InvoicePayload } from './validation.js'
import type { SessionVerifier } from './session.js'
import { MOTIVO_CODIGO_EXIGE_TOMADOR, problemaDoCodigoSemTomador, ROTULO_TOMADOR_NAO_INFORMADO } from './tomador-nao-informado.js'
import {
  emailsDaNo,
  estadoDaIntegracao,
  gerarChaveDaConta,
  reenviarDaConta,
  removerWebhook,
  salvarWebhook,
  testarWebhookDaConta,
} from './parceiro/painel-integracao.js'
import type { FetchLike } from './parceiro/webhook.js'
import {
  lerAliquotaIss,
  lerPercentualInss,
  motivoDaRetencao,
  resolverRetencao,
  SEM_RETENCAO_PADRAO,
  visaoDaRetencao,
  type EnderecoDoTomador,
  type EnderecoNacional,
  type Retencao,
  type RetencaoDoPedido,
} from './retencao.js'
import type { ConsultaCep } from './cep-tomador.js'
import {
  AVISO_SEM_ENDERECO,
  enderecoSalvoDoCliente,
  gravarEnderecoNoCliente,
  lerEnderecoEscrito,
  registrarSemEndereco,
  resolverEnderecoDoTomador,
  type EnderecoResolvido,
} from './endereco-tomador.js'

export type PainelEmissaoDeps = {
  /** Conexão como `nofiscal_service`, a mesma do agente. */
  db: Db
  sessions: SessionVerifier
  /** Nome do código de serviço no resumo; sem ele, só o código. */
  catalogo?: CatalogoDeServicos
  /** Endereço do tomador com CNPJ na Receita (toda nota, endereco-tomador.ts); sem ela, nota com ISS retido não sai. */
  enderecos?: EnderecoDoTomador | null
  /** Conferência do CEP do tomador nos Correios (cep-tomador.ts, E0240). Sem ela, só a faixa da UF. */
  cep?: ConsultaCep | null
  now?: () => Date
  /** Teste do webhook da aba API (parceiro/painel-integracao.ts). Padrão: o fetch global. */
  fetch?: FetchLike
}

/**
 * Corpo de uma função da Vercel: até 4,5 MB. A planilha do painel para em 4 MB, com folga para o multipart (a do
 * WhatsApp vai até 5 MB, o limite da mídia da Meta; 1.000 linhas em .csv são ~100 KB).
 */
export const MAX_BYTES_DO_PAINEL = 4 * 1024 * 1024

export const TEXTOS_DO_PAINEL = {
  soEscritorio: 'A emissão pelo painel é do plano Escritório. No seu plano, peça as notas pelo WhatsApp.',
  semEmpresa: 'Não achamos uma empresa nesta conta.',
  empresaDesconhecida: 'Esta empresa não é da sua conta.',
  formato: 'Envie a planilha em .xlsx ou .csv (planilhas com macro, .xls antigo e .ods não).',
  grandeDemais: 'A planilha passou de 4 MB. Divida em duas e envie uma de cada vez.',
  semArquivo: 'Escolha a planilha (.xlsx ou .csv).',
  repetida: 'Esta planilha já foi lida e está esperando confirmação (aqui ou no WhatsApp). Descarte a anterior para ler de novo.',
  loteDesconhecido: 'Não achamos essa planilha na sua conta.',
  loteFechado: 'Esta planilha não está mais esperando confirmação.',
  loteVencido: 'Esta planilha expirou (24 horas sem confirmar) e nenhuma nota foi emitida. Envie de novo.',
} as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Dono = { id: string; plan: string; limite: number }

/** A conta-mãe de quem está logado (a mesma regra de `public.fiscal_relatorio`). */
export async function donoDoUsuario(db: Queryable, userId: string): Promise<Dono | null> {
  const { rows } = await db.query<Dono>(
    `select d.id, d.plan, d.monthly_note_limit as limite
       from nofiscal.fiscal_accounts a
       join nofiscal.fiscal_tenants t on t.client_id = a.client_id
       join nofiscal.fiscal_tenants d on d.id = coalesce(t.escritorio_tenant_id, t.id)
      where a.user_id = $1 and a.email_verified_at is not null
      order by d.id
      limit 1`,
    [userId],
  )
  return rows[0] ?? null
}

async function bloqueioDe(db: Queryable, tenantId: string): Promise<string | null> {
  const { rows } = await db.query<{ bloqueio: string | null }>('select nofiscal.emission_block($1) as bloqueio', [tenantId])
  return rows[0]?.bloqueio ?? null
}

const visao = (e: Empresa) => ({ tenant_id: e.id, razao_social: e.razao_social, cnpj: e.cnpj })

// ---------------------------------------------------------------------------------------
// Nota avulsa: leitura do formulário (pura).

export type PedidoDoPainel = {
  tenantId: string
  /**
   * Caixa "Tomador não informado (consumidor não identificado)" (27/11/2026; tomador-nao-informado.ts): `documento` e
   * `nome` vazios, sem e-mail, endereço nem retenção.
   */
  tomadorNaoInformado?: boolean
  documento: string
  nome: string
  email: string | null
  valor: string
  codigo: string
  descricao: string
  /** "Informações complementares (opcional)", já normalizada (info-complementar.ts); `null` = sem. */
  informacoes_complementares: string | null
  /** "Competência": mês `AAAA-MM` anterior ao da emissão (competencia.ts); `null` = o mês da emissão. */
  competencia?: string | null
  /** "Local da prestação (opcional)": IBGE; `null` = o município da empresa (também quando é o mesmo). */
  municipio_prestacao_ibge: string | null
  /** "Dados da obra": só nos códigos de construção civil (E0370), onde são obrigatórios; `null` nos demais. */
  obra: Obra | null
  /** "Dados da locação": imóvel (99.03.01) ou bem móvel (99.04.01), obrigatórios nesses códigos; `null` nos demais. */
  locacao?: Locacao | null
  /** As caixas de retenção do formulário (vêm marcadas com o padrão da empresa). Ausente = o padrão da empresa. */
  retencao?: RetencaoDoPedido
  /** "Endereço do cliente (opcional)": prevalece sobre o da Receita; com CPF, só ele. `null` = não informado. */
  endereco?: EnderecoNacional | null
  /**
   * Caixa "Cliente no exterior (exportação de serviço)" (exportacao-servico.ts, 30/11/2026): o tomador com NIF ou motivo
   * sem NIF e o endereço no exterior, e os dados de comércio exterior. `documento` fica vazio; sem retenção.
   */
  exterior?: TomadorExterior | null
  exportacao?: Exportacao | null
  /** NBS da nota (só na exportação, onde é obrigatória, E0318). `null` = a da empresa ou a da tabela. */
  nbs?: string | null
  /**
   * Caixa "Salvar este cliente" (01/12/2026; agente/modelos-cliente.ts): o nome com que o cliente fica salvo, como no
   * WhatsApp. Só com CPF/CNPJ: sem tomador e cliente no exterior nunca viram cliente salvo.
   */
  salvarCliente?: { nome: string } | null
}

export type CampoDoPainel =
  | 'tenant_id'
  | 'documento'
  | 'nome'
  | 'email'
  | 'valor'
  | 'codigo'
  | 'descricao'
  | 'informacoes_complementares'
  | 'competencia'
  | 'municipio_prestacao'
  | 'obra'
  | 'locacao'
  | 'endereco'
  | 'aliquota_iss'
  | 'inss'
  | 'retencao'
  | 'exterior'
  | 'exportacao'
  | 'nbs'
  | 'cliente_nome'

export type LeituraDoPedido = { ok: true; pedido: PedidoDoPainel } | { ok: false; campo: CampoDoPainel; mensagem: string }

const texto = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : typeof v === 'number' ? String(v) : '')

/**
 * O formulário da nota avulsa. Documento com dígito verificador (CPF ou CNPJ), nome até 150, e-mail opcional, valor
 * como na planilha ("1.234,56", "1234.56"), código de 6 dígitos (vazio = o da empresa) e descrição até 2.000 (vazia =
 * a padrão do agente).
 */
export function lerPedido(
  corpo: Record<string, unknown>,
  empresa: (Pick<Empresa, 'codigo_servico_nacional'> & Partial<Pick<Empresa, 'codigo_municipio_ibge' | 'cnpj'>>) | null,
  agora: Date = new Date(),
): LeituraDoPedido {
  const falha = (campo: CampoDoPainel, mensagem: string): LeituraDoPedido => ({ ok: false, campo, mensagem })
  const tenantId = texto(corpo.tenant_id)
  if (!UUID.test(tenantId) || !empresa) return falha('tenant_id', 'Escolha a empresa que emite a nota.')

  // Tomador não informado: só com a caixa marcada (nunca por documento em branco).
  const semTomador = corpo.tomador_nao_informado === true
  // Cliente no exterior (exportação de serviço): só com a caixa marcada.
  const noExterior = corpo.tomador_exterior === true
  if (semTomador && noExterior) return falha('exterior', 'Marque "Tomador não informado" ou "Cliente no exterior", não os dois.')
  let documento = ''
  let nome = ''
  let email: string | null = null
  let exterior: TomadorExterior | null = null
  if (noExterior) {
    const nif = texto(corpo.ext_nif)
    const lido = lerTomadorExterior({
      nif: nif || undefined,
      motivo_sem_nif: nif ? undefined : texto(corpo.ext_motivo_sem_nif) || undefined,
      nome: corpo.nome,
      endereco_exterior: {
        pais: corpo.ext_pais,
        codigo_postal: corpo.ext_codigo_postal,
        cidade: corpo.ext_cidade,
        estado: corpo.ext_estado,
        logradouro: corpo.ext_logradouro,
        numero: corpo.ext_numero,
        complemento: corpo.ext_complemento,
        bairro: corpo.ext_bairro,
      },
    })
    if (!lido.ok) {
      if (/nome do tomador/.test(lido.erro)) return falha('nome', 'Informe o nome do cliente (até 150 caracteres).')
      if (/exatamente um|motivo_sem_nif|nif do tomador/.test(lido.erro)) {
        return falha('exterior', 'Cliente no exterior: informe o NIF (número fiscal do cliente no país dele) ou escolha o motivo de não ter NIF.')
      }
      return falha('exterior', `Cliente no exterior: ${lido.erro}.`)
    }
    exterior = lido.valor
    nome = exterior.nome
    const emailEscrito = texto(corpo.email)
    email = emailEscrito ? normalizarEmail(emailEscrito) : null
    if (emailEscrito && !email) return falha('email', 'E-mail inválido. Confira ou deixe em branco.')
  } else if (semTomador) {
    if (texto(corpo.email)) return falha('email', 'Nota sem tomador não tem e-mail do cliente. Apague o e-mail ou desmarque "Tomador não informado".')
  } else {
    documento = texto(corpo.documento).replace(/\D/g, '')
    if (!(documento.length === 11 ? cpfValido(documento) : documento.length === 14 ? cnpjValido(documento) : false)) {
      return falha('documento', 'CPF ou CNPJ inválido. Confira os números. Para consumidor que não se identifica, marque "Tomador não informado".')
    }
    // E0202: a própria empresa não é tomadora da nota dela.
    if (empresa.cnpj && documento === empresa.cnpj) {
      return falha('documento', 'Este é o CNPJ da própria empresa que emite, e a Sefin não aceita. Para consumidor que não se identifica, marque "Tomador não informado".')
    }
    nome = texto(corpo.nome)
    if (!nome) return falha('nome', 'Informe o nome do cliente.')
    if (nome.length > 150) return falha('nome', 'O nome passa de 150 caracteres.')
    const emailEscrito = texto(corpo.email)
    email = emailEscrito ? normalizarEmail(emailEscrito) : null
    if (emailEscrito && !email) return falha('email', 'E-mail inválido. Confira ou deixe em branco.')
  }
  const valor = lerValor(typeof corpo.valor === 'number' ? corpo.valor : texto(corpo.valor), { pontoEhMilhar: true })
  if (!valor) return falha('valor', 'Valor inválido. Escreva, por exemplo, 1.234,56.')
  const codigo = texto(corpo.codigo).replace(/\D/g, '') || empresa.codigo_servico_nacional || ''
  if (!/^\d{6}$/.test(codigo)) return falha('codigo', 'Escolha o código de serviço (6 dígitos da lista nacional).')
  if (semTomador && problemaDoCodigoSemTomador(codigo)) return falha('codigo', `Sem tomador não dá: ${MOTIVO_CODIGO_EXIGE_TOMADOR}.`)
  if (semTomador && ehLocacao(codigo)) return falha('codigo', 'Nota de locação exige o tomador (o inquilino) identificado.')
  const descricao = typeof corpo.descricao === 'string' ? corpo.descricao.trim() : ''
  if (descricao.length > 2000) return falha('descricao', 'A descrição passa de 2.000 caracteres.')
  const info = lerInfoComplementar(corpo.informacoes_complementares)
  if (!info.ok) return falha('informacoes_complementares', 'As informações complementares passam de 2.000 caracteres.')
  // Competência: o seletor de mês manda `AAAA-MM`; vazio = o mês da emissão.
  const competencia = lerCompetencia(typeof corpo.competencia === 'string' ? corpo.competencia : null, agora)
  if (!competencia.ok) return falha('competencia', `Competência: ${competencia.erro}.`)
  // Local da prestação: "Campinas/SP" (da lista do campo) ou o código IBGE; o mesmo da empresa fica de fora.
  const localEscrito = texto(corpo.municipio_prestacao)
  let municipio_prestacao_ibge: string | null = null
  if (localEscrito) {
    const r = resolverMunicipio(localEscrito)
    if (!r.ok) {
      return falha(
        'municipio_prestacao',
        r.motivo === 'ambiguo'
          ? `Há ${r.opcoes.length} cidades chamadas ${r.nome}. Escolha da lista, com a UF (por exemplo ${r.nome}/${r.opcoes[0].uf}).`
          : 'Cidade não encontrada. Escolha da lista, com a UF (por exemplo Campinas/SP), ou deixe em branco.',
      )
    }
    municipio_prestacao_ibge = r.municipio.ibge === empresa.codigo_municipio_ibge ? null : r.municipio.ibge
  }
  const barrado = problemaDoLocal({ codigo, municipioPrestacao: municipio_prestacao_ibge })
  if (barrado) return falha('municipio_prestacao', `Não dá para emitir com outro local da prestação: ${motivoDoLocal(barrado)}.`)
  // Dados da obra (campos obra_*): obrigatórios nos códigos de construção civil (E0370); nos demais, ignorados.
  let obra: Obra | null = null
  if (exigeObra(codigo)) {
    const lida = lerObra({
      cno: corpo.obra_cno,
      cep: corpo.obra_cep,
      logradouro: corpo.obra_logradouro,
      numero: corpo.obra_numero,
      complemento: corpo.obra_complemento,
      bairro: corpo.obra_bairro,
    })
    if (!lida.ok) return falha('obra', `Dados da obra: ${lida.erro}.`)
    if (!lida.obra) return falha('obra', 'Este código é de construção civil: a Sefin exige o endereço da obra (CEP, rua, número e bairro) ou o CNO.')
    obra = lida.obra
  }
  // Dados da locação (campos locacao_* e bem_*): obrigatórios nos códigos 99.03.01 e 99.04.01; fora da flag, a nota
  // ainda não sai (a Receita não liberou os códigos em produção).
  let locacao: Locacao | null = null
  if (ehLocacao(codigo)) {
    if (!locacaoLigada()) return falha('codigo', MENSAGEM_LOCACAO_DESLIGADA)
    if (corpo.retem_iss === true) return falha('retencao', 'Locação não tem ISS (não incidência): desmarque o ISS retido.')
    let municipio = empresa?.codigo_municipio_ibge ?? null
    const cidade = texto(corpo.locacao_cidade)
    if (cidade) {
      const r = resolverMunicipio(cidade)
      if (!r.ok) return falha('locacao', 'Cidade do imóvel não encontrada: escreva com a UF, por exemplo Campinas/SP.')
      municipio = r.municipio.ibge
    }
    const bruto = ehLocacaoDeImovel(codigo)
      ? {
          imovel: {
            municipio_ibge: municipio,
            cep: corpo.locacao_cep,
            logradouro: corpo.locacao_logradouro,
            numero: corpo.locacao_numero,
            complemento: corpo.locacao_complemento,
            bairro: corpo.locacao_bairro,
            inscricao_imobiliaria: corpo.locacao_inscricao,
            cib: corpo.locacao_cib,
            residencial: corpo.locacao_residencial,
            copropriedade: corpo.locacao_copropriedade,
            valor_total: corpo.locacao_valor_total,
            vencimento: corpo.locacao_vencimento,
          },
        }
      : texto(corpo.bem_ncm) || texto(corpo.bem_descricao)
        ? { bens: [{ ncm: corpo.bem_ncm, descricao: corpo.bem_descricao, quantidade: texto(corpo.bem_quantidade) || 1 }] }
        : {}
    const lida = lerLocacao(bruto, codigo, valor)
    if (!lida.ok) return falha('locacao', lida.faltando.length ? `${motivoSemDados(codigo)[0].toUpperCase()}${motivoSemDados(codigo).slice(1)}.` : `Dados da locação: ${lida.erro}.`)
    locacao = lida.locacao
  }

  // Exportação de serviço: dados de comércio exterior (campos exp_*), a NBS e as combinações que a Sefin recusa.
  let exportacao: Exportacao | null = null
  let nbs: string | null = null
  if (exterior) {
    const valorMoeda = texto(corpo.exp_valor_moeda)
    const lida = lerExportacao({
      modo_prestacao: texto(corpo.exp_modo_prestacao) || undefined,
      vinculo: texto(corpo.exp_vinculo) || undefined,
      moeda: texto(corpo.exp_moeda) || undefined,
      valor_moeda: valorMoeda ? (lerValor(valorMoeda, { pontoEhMilhar: true }) ?? 'invalido') : undefined,
      numero_fatura: texto(corpo.exp_numero_fatura) || undefined,
      contrato_cambio: texto(corpo.exp_contrato_cambio) || undefined,
      movimentacao_bens: texto(corpo.exp_movimentacao_bens) || undefined,
      declaracao: texto(corpo.exp_declaracao) || undefined,
      enviar_mdic: corpo.exp_enviar_mdic === true,
      pais_prestacao: texto(corpo.exp_pais_prestacao) || undefined,
    })
    if (!lida.ok) return falha('exportacao', `Exportação: ${lida.erro}.`)
    exportacao = lida.valor
    const problema = problemaDaExportacao({
      issNoLocal: issNoLocalDaPrestacao(codigo),
      exigeObra: exigeObra(codigo),
      exigeEvento: CODIGOS_COM_EVENTO.has(codigo),
      locacao: ehLocacao(codigo),
      municipioPrestacao: municipio_prestacao_ibge,
      paisPrestacao: exportacao?.pais_prestacao ?? null,
    })
    if (problema) return falha(problema === 'LOCAL_E_PAIS' ? 'municipio_prestacao' : 'codigo', `Exportação: ${motivoDaExportacao(problema)}.`)
    try {
      nbs = parseNbs(texto(corpo.nbs) || null)
    } catch (error) {
      if (error instanceof DpsInvalidError) return falha('nbs', `${error.message}.`)
      throw error
    }
    if (corpo.retem_iss === true || corpo.retem_inss === true) return falha('retencao', 'Nota de exportação não tem retenção: desmarque ISS e INSS retidos.')
  } else if (texto(corpo.ext_nif) || texto(corpo.exp_modo_prestacao)) {
    return falha('exterior', 'Para cliente no exterior, marque "Cliente no exterior (exportação de serviço)".')
  }

  // Endereço do cliente (campos tomador_*): todos vazios = o da Receita (CNPJ) ou nenhum (CPF).
  const enderecoLido = lerEnderecoEscrito({
    cep: corpo.tomador_cep,
    logradouro: corpo.tomador_logradouro,
    numero: corpo.tomador_numero,
    complemento: corpo.tomador_complemento,
    bairro: corpo.tomador_bairro,
    municipio: corpo.tomador_municipio,
  })
  if (semTomador && (!enderecoLido.ok || enderecoLido.endereco)) {
    return falha('endereco', 'Nota sem tomador não tem endereço do cliente. Deixe o endereço em branco.')
  }
  if (exterior && (!enderecoLido.ok || enderecoLido.endereco)) {
    return falha('endereco', 'Cliente no exterior: o endereço vai nos campos do exterior. Deixe o endereço no Brasil em branco.')
  }
  if (!enderecoLido.ok) return falha('endereco', `Endereço do cliente: ${enderecoLido.erro}. Preencha CEP, rua, bairro e cidade, ou deixe tudo em branco.`)

  // Salvar este cliente: só com CPF/CNPJ (a caixa nem aparece sem tomador ou no exterior; se vier, é ignorada).
  let salvarCliente: { nome: string } | null = null
  if (corpo.salvar_cliente === true && !semTomador && !exterior) {
    const escrito = texto(corpo.cliente_nome)
    if (escrito.length > MAX_NOME_DO_MODELO) return falha('cliente_nome', `O nome do cliente salvo vai até ${MAX_NOME_DO_MODELO} caracteres.`)
    salvarCliente = { nome: nomeDoModelo(escrito, nome) }
  }

  let retencao: RetencaoDoPedido | undefined
  if (!exterior && (typeof corpo.retem_iss === 'boolean' || typeof corpo.retem_inss === 'boolean')) {
    retencao = { iss: corpo.retem_iss === true, inss: corpo.retem_inss === true }
    if (retencao.iss) {
      const aliquota = texto(corpo.aliquota_iss)
      if (!lerAliquotaIss(aliquota)) return falha('aliquota_iss', 'Informe a alíquota do ISS retido, de 2% a 5% (por exemplo 2,5).')
      retencao.aliquotaIss = aliquota
    }
    if (retencao.inss) {
      const inss = texto(corpo.inss)
      if (!inss) return falha('inss', 'Informe o INSS retido: o percentual (11%) ou o valor (165,00).')
      retencao.inssTexto = inss
    }
  }

  return {
    ok: true,
    pedido: {
      tenantId,
      ...(semTomador ? { tomadorNaoInformado: true } : {}),
      documento,
      nome,
      email,
      valor,
      codigo,
      descricao: descricao || DESCRICAO_PADRAO,
      informacoes_complementares: info.texto,
      competencia: competencia.competencia,
      municipio_prestacao_ibge,
      obra,
      locacao,
      retencao,
      endereco: enderecoLido.endereco,
      ...(exterior ? { exterior, exportacao, nbs } : {}),
      ...(salvarCliente ? { salvarCliente } : {}),
    },
  }
}

function payloadDoPedido(p: PedidoDoPainel, retencao: Retencao | null = null, endereco: EnderecoNacional | null = null) {
  const base = payloadDaNota(
    p.tomadorNaoInformado ? null : { documento: p.documento, nome: p.nome, email: p.email, exterior: p.exterior ?? null },
    { codigo: p.codigo, descricao: p.descricao, municipio_prestacao_ibge: p.municipio_prestacao_ibge, obra: p.obra, locacao: p.locacao ?? null, exportacao: p.exportacao ?? null },
    p.valor,
    { retencao, endereco, informacoes_complementares: p.informacoes_complementares, competencia: p.competencia ?? null },
  )
  // A NBS só entra na exportação (E0318); nas outras notas o payload fica como antes.
  return p.nbs ? { ...base, servico: { ...base.servico, nbs: p.nbs } } : base
}

/** Campo do formulário que mostra cada problema de retenção. */
const CAMPO_DA_RETENCAO: Record<string, CampoDoPainel> = {
  ALIQUOTA_ISS_FALTANDO: 'aliquota_iss',
  ALIQUOTA_ISS_INVALIDA: 'aliquota_iss',
  INSS_FALTANDO: 'inss',
  INSS_INVALIDO: 'inss',
  RETENCOES_ACIMA_DO_VALOR: 'inss',
  ISS_RETIDO_CPF: 'documento',
  RETENCAO_SEM_TOMADOR: 'retencao',
}

// ---------------------------------------------------------------------------------------
// Entrada.

type Contexto = { deps: PainelEmissaoDeps; db: Db; agora: Date; dono: Dono; empresas: Empresa[] }

export async function handlePainelEmissao(request: Request, deps: PainelEmissaoDeps): Promise<Response> {
  try {
    if (request.method !== 'POST') return errorResponse('METHOD_NOT_ALLOWED', 'use POST')
    const userId = await deps.sessions.userIdFrom(request)
    if (!userId) return errorResponse('UNAUTHORIZED', 'faça login para emitir')
    const dono = await donoDoUsuario(deps.db, userId)
    if (!dono) return errorResponse('CONTA_SEM_EMPRESA', TEXTOS_DO_PAINEL.semEmpresa)
    if (!planoDeEscritorio(dono.plan)) return errorResponse('SO_ESCRITORIO', TEXTOS_DO_PAINEL.soEscritorio)
    const ctx: Contexto = { deps, db: deps.db, agora: (deps.now ?? (() => new Date()))(), dono, empresas: await empresasDoDono(deps.db, dono.id) }

    if ((request.headers.get('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) return await loteLer(ctx, request)

    let corpo: unknown
    try {
      corpo = await request.json()
    } catch {
      return errorResponse('INVALID_JSON', 'corpo JSON inválido')
    }
    if (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo)) return errorResponse('INVALID_JSON', 'corpo JSON inválido')
    const b = corpo as Record<string, unknown>
    switch (b.acao) {
      case 'contexto':
        return await contexto(ctx)
      case 'modelos':
        return await modelos(ctx, b)
      case 'avulsa_conferir':
        return await avulsa(ctx, b, false)
      case 'avulsa_emitir':
        return await avulsa(ctx, b, true)
      case 'nota_corrigir_endereco':
        return await corrigirEnderecoDaNota(ctx, b)
      case 'lote_confirmar':
        return await loteConfirmar(ctx, b)
      case 'lote_descartar':
        return await loteDescartar(ctx, b)
      case 'empresa_retencao':
        return await empresaRetencao(ctx, b)
      case 'integracao':
      case 'chave_gerar':
      case 'webhook_salvar':
      case 'webhook_remover':
      case 'webhook_testar':
      case 'webhook_reenviar':
      case 'emails_da_no':
        return await integracao(ctx, b.acao, b)
      default:
        return errorResponse('VALIDATION_FAILED', 'ação desconhecida')
    }
  } catch (error) {
    // Só o nome do erro: a mensagem de um driver pode ecoar dados da nota.
    logEvent('nofiscal.painel_emissao_error', { error_name: error instanceof Error ? error.name : 'unknown' })
    return errorResponse('INTERNAL', 'erro interno')
  }
}

// ---------------------------------------------------------------------------------------
// Ações.

/** Empresas ativas com o bloqueio de cada uma (o mesmo `emission_block` do agente) e a franquia do mês. */
async function contexto(ctx: Contexto): Promise<Response> {
  const empresas = []
  for (const e of ctx.empresas) {
    if (!e.active) continue
    const bloqueio = await bloqueioDe(ctx.db, e.id)
    empresas.push({
      ...visao(e),
      principal: e.id === ctx.dono.id,
      codigo_servico_nacional: e.codigo_servico_nacional,
      regime: e.regime ?? null,
      retencao: e.retencao ?? SEM_RETENCAO_PADRAO,
      bloqueio: bloqueio ? { codigo: bloqueio, motivo: motivoDoProblema(bloqueio, { empresa: e.razao_social }) } : null,
    })
  }
  return json(200, { empresas, franquia: { limite: ctx.dono.limite, no_mes: await notasDoMes(ctx.db, ctx.dono.id, ctx.agora) } })
}

/** Modelos de cliente salvos da empresa (os mesmos que o agente usa no WhatsApp). */
async function modelos(ctx: Contexto, b: Record<string, unknown>): Promise<Response> {
  const empresa = ctx.empresas.find((e) => e.id === b.tenant_id)
  if (!empresa) return errorResponse('NOT_FOUND', TEXTOS_DO_PAINEL.empresaDesconhecida)
  const { rows } = await ctx.db.query<{
    id: string
    nome: string
    documento: string
    nome_tomador: string
    email: string | null
    codigo: string
    descricao: string
    valor_padrao: string | null
    tomador_endereco: Record<string, string | null> | null
  }>(
    `select id, nome, tomador_documento as documento, tomador_nome as nome_tomador, tomador_email as email,
            codigo_servico_nacional as codigo, descricao, valor_padrao::text as valor_padrao, tomador_endereco
       from nofiscal.fiscal_models where tenant_id = $1
      order by lower(nome)`,
    [empresa.id],
  )
  return json(200, { modelos: rows.map(({ tomador_endereco, ...m }) => ({ ...m, endereco: enderecoDoFormulario(tomador_endereco) })) })
}

/**
 * O endereço salvo no modelo (`tomador_endereco`, o formato da importação) nos campos do formulário, com a cidade como
 * "Campinas/SP"; incompleto (sem CEP, rua, bairro ou município) = `null`, e o formulário fica em branco.
 */
export function enderecoDoFormulario(e: Record<string, unknown> | null) {
  const t = (v: unknown) => (typeof v === 'string' ? v : '')
  if (!e || !t(e.cep) || !t(e.logradouro) || !t(e.bairro) || !t(e.codigo_municipio)) return null
  return {
    cep: t(e.cep),
    logradouro: t(e.logradouro),
    numero: t(e.numero),
    complemento: t(e.complemento),
    bairro: t(e.bairro),
    municipio: rotuloMunicipio(t(e.codigo_municipio)),
  }
}

/** Conferir devolve o resumo; emitir confere de novo, barra pelo bloqueio e cria a nota (idempotente pela `chave`). */
async function avulsa(ctx: Contexto, b: Record<string, unknown>, emitir: boolean): Promise<Response> {
  const empresa = ctx.empresas.find((e) => e.id === b.tenant_id) ?? null
  if (empresa && !empresa.active) return errorResponse('VALIDATION_FAILED', `${empresa.razao_social} está desativada.`, { campo: 'tenant_id' })
  const lido = lerPedido(b, empresa, ctx.agora)
  if (!lido.ok) return errorResponse('VALIDATION_FAILED', lido.mensagem, { campo: lido.campo })
  const pedido = lido.pedido
  const emp = empresa as Empresa

  const chave = texto(b.chave)
  if (emitir && !UUID.test(chave)) return errorResponse('VALIDATION_FAILED', 'chave da emissão inválida', { campo: 'chave' })

  const bloqueio = await bloqueioDe(ctx.db, emp.id)
  const motivo = bloqueio ? motivoDoProblema(bloqueio, { empresa: emp.razao_social }) : null
  if (emitir && bloqueio) {
    logEvent('nofiscal.painel_avulsa_bloqueada', { tenant_id: emp.id, bloqueio })
    return errorResponse('EMISSAO_BLOQUEADA', `Não dá para emitir: ${motivo}.`, { bloqueio })
  }

  // Exportação: a NBS é obrigatória (E0318): a da nota, a padrão da empresa ou a da tabela pelo código.
  if (pedido.exportacao && !pedido.nbs && !resolverRtc(pedido.codigo, { nbs: null, cIndOp: null, cClassTrib: null }).nbs) {
    const { rows } = await ctx.db.query<{ nbs: string | null }>('select nbs_padrao as nbs from nofiscal.fiscal_tenants where id = $1', [emp.id])
    if (!rows[0]?.nbs || !nbsExiste(rows[0].nbs)) {
      return errorResponse('VALIDATION_FAILED', 'Nota de exportação exige a NBS do serviço (por exemplo 1.1502.10.00).', { campo: 'nbs' })
    }
  }

  // Retenção: as caixas do formulário (ou o padrão da empresa) e, com ISS retido, o endereço do tomador na Receita.
  // Na locação o ISS não incide: o ISS retido do padrão da empresa não vale. Na exportação, nenhuma retenção (E0580).
  const padrao = emp.retencao ?? SEM_RETENCAO_PADRAO
  const resolvida = resolverRetencao({
    padrao: pedido.exportacao ? SEM_RETENCAO_PADRAO : pedido.locacao ? { ...padrao, retem_iss: false, aliquota_iss: null } : padrao,
    pedido: pedido.exportacao ? undefined : pedido.retencao,
    valor: pedido.valor,
    regime: emp.regime ?? null,
    tomadorTipo: pedido.tomadorNaoInformado || pedido.exterior ? null : tipoDoDocumento(pedido.documento),
  })
  if (!resolvida.ok) {
    return errorResponse('VALIDATION_FAILED', `${motivoDaRetencao(resolvida.problema)}.`, { campo: CAMPO_DA_RETENCAO[resolvida.problema] ?? 'retencao' })
  }
  // Endereço do tomador: o informado, senão o corrigido e guardado no cliente salvo, senão o da Receita (CNPJ); o CEP
  // é conferido nos Correios (E0240). Sem endereço, só o ISS retido trava (E0237).
  const achado: EnderecoResolvido = pedido.tomadorNaoInformado || pedido.exterior
    ? { endereco: null, consultaFalhou: false, origem: null }
    : await resolverEnderecoDoTomador({
        documento: pedido.documento,
        informado: pedido.endereco ?? null,
        salvo: pedido.endereco ? null : await enderecoSalvoDoCliente(ctx.db, emp.id, pedido.documento),
        consulta: ctx.deps.enderecos,
        cep: ctx.deps.cep,
      })
  const endereco = achado.endereco
  if (resolvida.retencao?.iss && !endereco) return errorResponse('VALIDATION_FAILED', `${motivoDaRetencao('ENDERECO_TOMADOR')}.`, { campo: 'retencao' })
  if (emitir && achado.consultaFalhou) registrarSemEndereco('painel', { tenant_id: emp.id })

  const payload = payloadDoPedido(pedido, resolvida.retencao, endereco)
  if (emitir) {
    const nota = await ctx.db.transaction((tx) =>
      createOrGetInvoice(tx, emp.id, { external_id: `painel:${chave}`, payload: payload as unknown as InvoicePayload }),
    )
    logEvent('nofiscal.painel_avulsa_emitida', { tenant_id: emp.id, invoice_id: nota.id, status: nota.status })
    // Salvar este cliente: depois da nota, fora da transação dela (um erro aqui não desfaz a nota já na fila).
    let cliente: ClienteSalvo | null = null
    if (pedido.salvarCliente) {
      try {
        cliente = await salvarClienteDoPainel(ctx.db, {
          tenantId: emp.id,
          nome: pedido.salvarCliente.nome,
          documento: pedido.documento,
          nomeTomador: pedido.nome,
          email: pedido.email,
          codigo: pedido.codigo,
          descricao: pedido.descricao,
          invoiceId: nota.id,
          agora: ctx.agora,
          endereco: pedido.endereco ?? null,
        })
        logEvent('nofiscal.painel_cliente_salvo', { tenant_id: emp.id, model_id: cliente.id, acao: cliente.acao })
      } catch (error) {
        logEvent('nofiscal.painel_cliente_nao_salvo', { tenant_id: emp.id, error_name: error instanceof Error ? error.name : 'unknown' })
      }
    } else if (pedido.endereco && !pedido.tomadorNaoInformado && !pedido.exterior) {
      // Endereço escrito ou corrigido no painel (E0240): fica no cliente salvo com este documento, se houver, para as
      // próximas notas (painel, WhatsApp e planilha). Sem cliente salvo, nada é criado.
      await gravarEnderecoNoCliente(ctx.db, { tenantId: emp.id, documento: pedido.documento, endereco: pedido.endereco, agora: ctx.agora }).catch(
        (error: unknown) => logEvent('nofiscal.painel_endereco_nao_salvo', { tenant_id: emp.id, error_name: error instanceof Error ? error.name : 'unknown' }),
      )
    }
    return json(200, {
      invoice_id: nota.id,
      status: nota.status,
      ...(pedido.salvarCliente ? { cliente_salvo: cliente } : {}),
    })
  }

  const avisos: string[] = []
  const chaveDaNota = chaveDoPayload(emp.id, payload)
  if (chaveDaNota && (await notasIguaisDoMes(ctx.db, [emp.id], ctx.agora)).has(chaveDaNota)) {
    avisos.push('Já há uma nota igual neste mês (mesma empresa, cliente e valor). Confira antes de emitir de novo.')
  }
  const noMes = await notasDoMes(ctx.db, ctx.dono.id, ctx.agora)
  if (noMes + 1 > ctx.dono.limite) {
    avisos.push(
      `Franquia: com esta nota, o mês chega a ${(noMes + 1).toLocaleString('pt-BR')} notas, acima das ${ctx.dono.limite.toLocaleString('pt-BR')} do seu plano. A nota sai normalmente.`,
    )
  }
  if (pedido.tomadorNaoInformado) {
    avisos.push('Nota sem tomador (Tomador/Adquirente não informado): sai sem CPF/CNPJ do cliente, sem retenção e não vira cliente salvo.')
  } else if (!pedido.email) avisos.push('Sem e-mail, o cliente não recebe a nota por e-mail. Ela fica em Relatórios.')
  if (pedido.salvarCliente) avisos.push(await previaDoCliente(ctx.db, emp.id, pedido.documento, pedido.salvarCliente.nome))
  if (achado.consultaFalhou) avisos.push(AVISO_SEM_ENDERECO)
  if (achado.avisoCep) avisos.push(achado.avisoCep)
  if (pedido.locacao) avisos.push(...avisosDaLocacao(pedido.codigo, emp.regime ?? null))

  const nomeDoServico = ctx.deps.catalogo ? await ctx.deps.catalogo.descricao(pedido.codigo).catch(() => null) : null
  return json(200, {
    resumo: {
      empresa: visao(emp),
      // Sem tomador: `tomador` null e o rótulo para o resumo.
      tomador: pedido.tomadorNaoInformado
        ? null
        : pedido.exterior
          ? { documento: pedido.exterior.nif ?? '', tipo: 'exterior', nome: pedido.nome, email: pedido.email }
          : { documento: pedido.documento, tipo: tipoDoDocumento(pedido.documento), nome: pedido.nome, email: pedido.email },
      // Exportação: linhas prontas para o resumo (país, NIF, modo, moeda, resultado).
      exportacao: pedido.exportacao ? linhasDaExportacao(pedido.exportacao, pedido.exterior ?? null) : null,
      endereco_exterior: pedido.exterior ? pedido.exterior.endereco : null,
      tomador_nao_informado: pedido.tomadorNaoInformado === true,
      tomador_rotulo: pedido.tomadorNaoInformado ? ROTULO_TOMADOR_NAO_INFORMADO : null,
      servico: { codigo: pedido.codigo, nome: nomeDoServico, descricao: pedido.descricao },
      informacoes_complementares: pedido.informacoes_complementares,
      // Só quando difere do mês da emissão: `{ mes: 'AAAA-MM', texto: '11/2026' }`.
      competencia: pedido.competencia ? { mes: pedido.competencia, texto: competenciaBr(pedido.competencia) } : null,
      local_prestacao: pedido.municipio_prestacao_ibge
        ? { ibge: pedido.municipio_prestacao_ibge, nome: rotuloMunicipio(pedido.municipio_prestacao_ibge), iss_no_local: issNoLocalDaPrestacao(pedido.codigo) }
        : null,
      obra: pedido.obra ? rotuloDaObra(pedido.obra) : null,
      // Linhas do resumo que dizem que é locação (tipo, imóvel ou bem), sem os asteriscos do WhatsApp.
      locacao: pedido.locacao ? linhasDaLocacao(pedido.locacao).map((l) => l.replace(/\*/g, '')) : null,
      valor: pedido.valor,
      valor_texto: formatarReais(pedido.valor),
      retencao: visaoDaRetencao(pedido.valor, resolvida.retencao),
      endereco_tomador: endereco,
      endereco_origem: achado.origem,
      // Os campos do formulário com este endereço, para o botão *Corrigir endereço* do resumo.
      endereco_formulario: endereco ? enderecoDoFormulario(enderecoDoModelo(endereco)) : null,
      // CEP conferido nos Correios: o da Receita trocado pelo da rua, ou o aviso de que a Sefin deve recusar.
      cep_ajustado: achado.ajusteCep ?? null,
      cep_suspeito: Boolean(achado.avisoCep && !achado.ajusteCep),
    },
    bloqueio: bloqueio ? { codigo: bloqueio, motivo } : null,
    avisos,
  })
}

/** `external_id` da nota reenviada depois de recusa E0240: `reemissao:<id da recusada>` (uma por recusada). */
export const REEMISSAO = 'reemissao:'

/**
 * Relatórios → nota recusada com E0240 → *Corrigir endereço* (02/12/2026): a mesma nota, com o endereço do tomador
 * escrito no painel, vai de novo para a Sefin como nota nova (`reemissao:<id>`, idempotente). O endereço fica no
 * cliente salvo com este documento. CEP que os Correios dizem não ser da cidade: devolve o aviso sem emitir; com
 * `confirmar_cep: true`, emite assim mesmo.
 */
async function corrigirEnderecoDaNota(ctx: Contexto, b: Record<string, unknown>): Promise<Response> {
  const id = texto(b.invoice_id)
  if (!UUID.test(id)) return errorResponse('VALIDATION_FAILED', 'nota inválida', { campo: 'invoice_id' })
  const ids = ctx.empresas.map((e) => e.id)
  const { rows } = await ctx.db.query<{ tenant_id: string; status: string; last_error_code: string | null; payload: Record<string, unknown> }>(
    `select tenant_id, status, last_error_code, payload from nofiscal.fiscal_invoices where id = $1 and tenant_id = any($2::uuid[])`,
    [id, ids],
  )
  const recusada = rows[0]
  if (!recusada) return errorResponse('NOT_FOUND', 'Nota não encontrada.')
  const tomador = (recusada.payload.tomador ?? null) as Record<string, unknown> | null
  const documento = typeof tomador?.cnpj === 'string' ? tomador.cnpj : typeof tomador?.cpf === 'string' ? tomador.cpf : null
  if (recusada.status !== 'rejected' || !tomador || !documento) {
    return errorResponse('VALIDATION_FAILED', 'Só a nota recusada, com cliente com CPF ou CNPJ, pode ser reemitida com outro endereço.')
  }
  const empresa = ctx.empresas.find((e) => e.id === recusada.tenant_id) as Empresa
  if (!empresa.active) return errorResponse('VALIDATION_FAILED', `${empresa.razao_social} está desativada.`, { campo: 'tenant_id' })
  const lido = lerEnderecoEscrito({
    cep: b.tomador_cep,
    logradouro: b.tomador_logradouro,
    numero: b.tomador_numero,
    complemento: b.tomador_complemento,
    bairro: b.tomador_bairro,
    municipio: b.tomador_municipio,
  })
  if (!lido.ok || !lido.endereco) {
    return errorResponse('VALIDATION_FAILED', `Endereço do cliente: ${lido.ok ? 'preencha CEP, rua, bairro e cidade' : lido.erro}.`, { campo: 'endereco' })
  }
  const endereco = lido.endereco
  const bloqueio = await bloqueioDe(ctx.db, empresa.id)
  if (bloqueio) return errorResponse('EMISSAO_BLOQUEADA', `Não dá para emitir: ${motivoDoProblema(bloqueio, { empresa: empresa.razao_social })}.`, { bloqueio })
  if (b.confirmar_cep !== true) {
    const conferido = await resolverEnderecoDoTomador({ documento, informado: endereco, cep: ctx.deps.cep })
    if (conferido.avisoCep) return json(200, { conferir_cep: conferido.avisoCep })
  }
  const payload = { ...recusada.payload, tomador: { ...tomador, endereco } }
  const nota = await ctx.db.transaction(async (tx) => {
    const criada = await createOrGetInvoice(tx, empresa.id, { external_id: `${REEMISSAO}${id}`, payload: payload as unknown as InvoicePayload })
    // O pedido do WhatsApp reaberto para o CEP desta nota (entregas.ts) fecha: a nota já foi reenviada por aqui.
    await tx.query(
      `update nofiscal.fiscal_requests set status = 'rejected_by_user', etapa = null, updated_at = $2
        where invoice_id = $1 and status = 'awaiting_confirmation'`,
      [id, ctx.agora],
    )
    return criada
  })
  logEvent('nofiscal.painel_reemissao_endereco', { tenant_id: empresa.id, invoice_id: nota.id, recusada_id: id })
  let clientes: string[] = []
  try {
    clientes = await gravarEnderecoNoCliente(ctx.db, { tenantId: empresa.id, documento, endereco, agora: ctx.agora })
  } catch (error) {
    logEvent('nofiscal.painel_endereco_nao_salvo', { tenant_id: empresa.id, error_name: error instanceof Error ? error.name : 'unknown' })
  }
  return json(200, { invoice_id: nota.id, status: nota.status, clientes_atualizados: clientes })
}

/** Planilha do painel: a mesma leitura e validação do WhatsApp (`lerLoteDaPlanilha`), sem telefone. */
async function loteLer(ctx: Contexto, request: Request): Promise<Response> {
  const tamanho = Number(request.headers.get('content-length') ?? 0)
  if (tamanho > MAX_BYTES_DO_PAINEL + 64 * 1024) return errorResponse('PLANILHA_RECUSADA', TEXTOS_DO_PAINEL.grandeDemais, { motivo: 'grande_demais' })
  let arquivo: FormDataEntryValue | null
  try {
    arquivo = (await request.formData()).get('arquivo')
  } catch {
    return errorResponse('PLANILHA_RECUSADA', TEXTOS_DO_PAINEL.semArquivo, { motivo: 'sem_arquivo' })
  }
  if (!arquivo || typeof arquivo === 'string') return errorResponse('PLANILHA_RECUSADA', TEXTOS_DO_PAINEL.semArquivo, { motivo: 'sem_arquivo' })
  const tipo = tipoDaPlanilha({ nome: arquivo.name || null, mime: arquivo.type || null })
  if (tipo !== 'xlsx' && tipo !== 'csv') return errorResponse('PLANILHA_RECUSADA', TEXTOS_DO_PAINEL.formato, { motivo: 'formato' })
  if (arquivo.size > MAX_BYTES_DO_PAINEL) return errorResponse('PLANILHA_RECUSADA', TEXTOS_DO_PAINEL.grandeDemais, { motivo: 'grande_demais' })

  const lido = await lerLoteDaPlanilha(ctx.db, {
    donoId: ctx.dono.id,
    limite: ctx.dono.limite,
    phoneId: null,
    arquivo: arquivo.name || null,
    conteudo: new Uint8Array(await arquivo.arrayBuffer()),
    tipo,
    agora: ctx.agora,
    consulta: ctx.deps.enderecos ?? null,
    cep: ctx.deps.cep ?? null,
    catalogo: ctx.deps.catalogo ?? null,
  })
  if (!lido.ok) {
    // A resposta do WhatsApp para a planilha repetida manda responder *cancelar*; no painel, o botão descarta.
    const mensagem = lido.motivo === 'repetida' ? TEXTOS_DO_PAINEL.repetida : lido.texto
    return errorResponse('PLANILHA_RECUSADA', mensagem, { motivo: lido.motivo, ...(lido.loteId ? { lote_id: lido.loteId } : {}) })
  }
  return json(200, resumoDoLote(lido))
}

/** O resumo estruturado do lote para a tela: totais, notas por empresa, todos os problemas e a franquia. */
export function resumoDoLote(lido: LoteLido) {
  const nomeDe = new Map(lido.empresas.map((e) => [e.id, e.razao_social]))
  const prontas = lido.itens.filter((i) => !i.problema)
  const porEmpresa = new Map<string, { notas: number; centavos: bigint }>()
  for (const i of prontas) {
    const atual = porEmpresa.get(i.tenantId as string) ?? { notas: 0, centavos: 0n }
    atual.notas++
    atual.centavos += centavosDe(i.valor as string)
    porEmpresa.set(i.tenantId as string, atual)
  }
  const total = prontas.reduce((soma, i) => soma + centavosDe(i.valor as string), 0n)
  const acima = Math.max(0, lido.franquia.noMes + prontas.length - lido.franquia.limite)
  return {
    lote_id: lido.loteId,
    status: lido.status,
    arquivo: lido.arquivo,
    expira_em: lido.expiraEm.toISOString(),
    linhas: lido.itens.length,
    prontas: prontas.length,
    total: reaisDeCentavos(total),
    por_empresa: [...porEmpresa].map(([id, p]) => ({ tenant_id: id, razao_social: nomeDe.get(id) ?? id, notas: p.notas, total: reaisDeCentavos(p.centavos) })),
    problemas: lido.itens
      .filter((i) => i.problema)
      .map((i) => {
        const semPrestador = !String((i.payload.lido as Record<string, string> | undefined)?.cnpj_prestador ?? '').trim()
        return {
          linha: i.linha,
          codigo: i.problema as string,
          motivo: motivoDoProblema(i.problema as string, { empresa: i.tenantId ? nomeDe.get(i.tenantId) : null, igualA: i.igualA, semPrestador }),
        }
      }),
    franquia: { limite: lido.franquia.limite, no_mes: lido.franquia.noMes, acima },
    /** Linhas prontas de CNPJ que saem sem endereço (a Receita não achou agora). */
    sem_endereco: prontas.filter((i) => i.semEndereco).map((i) => i.linha),
    /** "Competência: 11/2026 (69 notas)." quando alguma nota sai com competência diferente do mês da emissão. */
    competencias: textoDasCompetencias(prontas),
    /** CEP do cliente conferido nos Correios (E0240): linhas com o CEP da Receita ajustado e linhas a conferir. */
    avisos_cep: textosDoCep(prontas),
    resumo_texto: lido.resumo,
  }
}

type LoteDaConta = { id: string; status: string; expires_at: Date }

async function loteDaConta(ctx: Contexto, b: Record<string, unknown>): Promise<LoteDaConta | null> {
  const id = texto(b.lote_id)
  if (!UUID.test(id)) return null
  const { rows } = await ctx.db.query<LoteDaConta>(
    'select id, status, expires_at from nofiscal.fiscal_lotes where id = $1 and escritorio_tenant_id = $2',
    [id, ctx.dono.id],
  )
  return rows[0] ?? null
}

async function loteConfirmar(ctx: Contexto, b: Record<string, unknown>): Promise<Response> {
  const lote = await loteDaConta(ctx, b)
  if (!lote) return errorResponse('NOT_FOUND', TEXTOS_DO_PAINEL.loteDesconhecido)
  const resultado = await confirmarItensDoLote(ctx.db, lote.id, ctx.agora)
  if (!resultado) {
    // Outra confirmação chegou antes (no WhatsApp ou em outra aba) ou o lote venceu.
    await expirarLotes(ctx.db, ctx.agora, { tenantIds: [ctx.dono.id] })
    const vencido = lote.status === 'expirado' || (lote.status === 'aguardando_confirmacao' && lote.expires_at.getTime() <= ctx.agora.getTime())
    return errorResponse('LOTE_FECHADO', vencido ? TEXTOS_DO_PAINEL.loteVencido : TEXTOS_DO_PAINEL.loteFechado)
  }
  logEvent('nofiscal.painel_lote_confirmado', { tenant_id: ctx.dono.id, lote_id: lote.id, notas: resultado.emitindo, barradas: resultado.barradas.length })
  return json(200, {
    emitindo: resultado.emitindo,
    barradas: resultado.barradas.map((x) => ({ linha: x.linha, codigo: x.problema, motivo: motivoDoProblema(x.problema, { empresa: x.empresa }) })),
  })
}

async function loteDescartar(ctx: Contexto, b: Record<string, unknown>): Promise<Response> {
  const lote = await loteDaConta(ctx, b)
  if (!lote) return errorResponse('NOT_FOUND', TEXTOS_DO_PAINEL.loteDesconhecido)
  const { rowCount } = await ctx.db.query(
    `update nofiscal.fiscal_lotes set status = 'descartado', updated_at = $2 where id = $1 and status = 'aguardando_confirmacao'`,
    [lote.id, ctx.agora],
  )
  if (rowCount !== 1) return errorResponse('LOTE_FECHADO', TEXTOS_DO_PAINEL.loteFechado)
  logEvent('nofiscal.painel_lote_descartado', { tenant_id: ctx.dono.id, lote_id: lote.id })
  return json(200, { descartado: true })
}

// ---------------------------------------------------------------------------------------
// Padrão de retenção da empresa (Lucca, 16/11/2026): as caixas "tem retenção de ISS?" e "tem retenção de INSS?" ao
// adicionar a empresa cliente (e depois, em Minhas empresas). Vale para as notas dela; cada pedido pode mudar.

export type LeituraDaRetencao =
  | { ok: true; valores: { retem_iss: boolean; aliquota_iss: string | null; retem_inss: boolean; inss_percentual: string | null } }
  | { ok: false; campo: 'aliquota_iss' | 'inss_percentual' | 'retencao'; mensagem: string }

/** O formulário do padrão: alíquota de 2% a 5% com ISS retido, percentual de 0 a 100 com INSS retido; MEI não retém. */
export function lerRetencaoDaEmpresa(corpo: Record<string, unknown>, regime: string | null | undefined): LeituraDaRetencao {
  const retemIss = corpo.retem_iss === true
  const retemInss = corpo.retem_inss === true
  if ((retemIss || retemInss) && regime === 'mei') {
    return { ok: false, campo: 'retencao', mensagem: 'MEI não tem retenção de ISS nem de INSS na nota (a Sefin recusa).' }
  }
  const aliquota = retemIss ? lerAliquotaIss(texto(corpo.aliquota_iss)) : null
  if (retemIss && !aliquota) return { ok: false, campo: 'aliquota_iss', mensagem: 'Informe a alíquota do ISS retido, de 2% a 5% (por exemplo 2,5).' }
  const percentual = retemInss ? lerPercentualInss(texto(corpo.inss_percentual)) : null
  if (retemInss && !percentual) return { ok: false, campo: 'inss_percentual', mensagem: 'Informe o percentual do INSS retido (por exemplo 11).' }
  return { ok: true, valores: { retem_iss: retemIss, aliquota_iss: aliquota, retem_inss: retemInss, inss_percentual: percentual } }
}

async function empresaRetencao(ctx: Contexto, b: Record<string, unknown>): Promise<Response> {
  const empresa = ctx.empresas.find((e) => e.id === b.tenant_id)
  if (!empresa) return errorResponse('NOT_FOUND', TEXTOS_DO_PAINEL.empresaDesconhecida)
  const lido = lerRetencaoDaEmpresa(b, empresa.regime)
  if (!lido.ok) return errorResponse('VALIDATION_FAILED', lido.mensagem, { campo: lido.campo })
  const v = lido.valores
  await ctx.db.query(
    `update nofiscal.fiscal_tenants
        set retem_iss = $2, aliquota_iss = $3, retem_inss = $4, inss_percentual = $5, updated_at = $6
      where id = $1`,
    [empresa.id, v.retem_iss, v.aliquota_iss, v.retem_inss, v.inss_percentual, ctx.agora],
  )
  logEvent('nofiscal.painel_retencao_salva', { tenant_id: empresa.id, retem_iss: v.retem_iss, retem_inss: v.retem_inss })
  return json(200, { tenant_id: empresa.id, retencao: v })
}

// ---------------------------------------------------------------------------------------
// Aba API (chave do parceiro, webhook e e-mails da nó).

async function integracao(ctx: Contexto, acao: string, b: Record<string, unknown>): Promise<Response> {
  const fetchPadrao: FetchLike = (url, init) => fetch(url, init)
  const ic = { db: ctx.db, donoId: ctx.dono.id, agora: ctx.agora, fetch: ctx.deps.fetch ?? fetchPadrao }
  switch (acao) {
    case 'chave_gerar':
      return gerarChaveDaConta(ic)
    case 'webhook_salvar':
      return salvarWebhook(ic, b)
    case 'webhook_remover':
      return removerWebhook(ic)
    case 'webhook_testar':
      return testarWebhookDaConta(ic)
    case 'webhook_reenviar':
      return reenviarDaConta(ic, b)
    case 'emails_da_no':
      return emailsDaNo(ic, b)
    default:
      return estadoDaIntegracao(ic)
  }
}
