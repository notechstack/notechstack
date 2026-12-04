// Gera clickdoutor-crm.json (snapshot do cadastro). Uso: node app/onboarding/clickdoutor-crm/make-json.mjs
// Cliente direto da nó (sem agência). Os links de WhatsApp dos pacotes são montados aqui.
// Fonte do escopo: .design/clickdoutor-crm.md e a decisão click-doutor-crm-tres-pacotes (vault, 04/12/2026).
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const NO_WHATSAPP = '5511939289413'
const wa = (pkg) => `https://wa.me/${NO_WHATSAPP}?text=` + encodeURIComponent(`Olá! Vi a proposta do Click Doutor CRM no painel da nó e quero seguir com o ${pkg}.`)
const t = (source_id, title, phase, status, note, position) => ({ source_id, title, phase, status, note, week: null, position })
const P0 = 'Fase 0 · Proposta'
const P1 = 'Fase 1 · Conta Meta e números'
const P2 = 'Fase 2 · Construção do CRM'
const P3 = 'Fase 3 · Ativação'
const SUPORTE = 'Suporte de 3 meses opcional, por R$ 1.000.'

const spec = {
  client: { name: 'Click Doutor', slug: 'click-doutor', login_email: null },
  project: {
    name: 'Click Doutor CRM',
    niche: 'CRM de disparos e conversão de leads',
    lead_status: 'JANELA_DE_DECISAO',
    project_status: 'EM_REVISAO_CLIENTE',
    access_status: null,
    modules: { como_funciona: 'ativo', prototipo: 'ativo', etapas: 'ativo', editor: 'bloqueado', versoes: 'bloqueado', marca: 'bloqueado' },
  },
  source: {
    estudo: '.design/clickdoutor-crm.md (repo notechstack, 04/12/2026)',
    decisao_pacotes: 'Bot-vault 05-Núcleo/context/decisões/click-doutor-crm-tres-pacotes.md',
    prototipo: 'app/public/prototipos/clickdoutor-crm/',
  },
  roadmap: {
    stack: {
      architecture: {
        title: 'A tecnologia do seu CRM.',
        description: 'Um aplicativo web só seu, ligado à API oficial do WhatsApp. Toda mensagem passa por uma fila com teto diário por número: é ela que protege seus números de bloqueio.',
        inputs: [
          { id: 'contatos', brand: '', title: 'Seus contatos', tool: 'Planilha (Excel ou CSV)', detail: 'Importação sem duplicar: une pelo telefone', href: 'https://support.microsoft.com/pt-br/excel' },
          { id: 'whatsapp', brand: 'whatsapp', title: 'Números de WhatsApp', tool: 'API oficial (Cloud API)', detail: 'Conectados pelo cadastro da Meta; o app no celular continua · previsto', href: 'https://business.whatsapp.com/products/business-platform' },
          { id: 'email', brand: 'resend', title: 'E-mail', tool: 'Resend', detail: 'Disparo junto com o WhatsApp, no seu domínio · Pacotes 2 e 3', href: 'https://resend.com' },
        ],
        core: { id: 'core', brand: 'no', title: 'Seu CRM, feito pela nó', tool: 'Vercel', detail: 'Aplicativo web em React e TypeScript, em conta sua · previsto', href: 'https://vercel.com' },
        services: [
          { id: 'banco', brand: 'supabase', title: 'Banco e fila de envio', tool: 'Supabase', detail: 'Contatos, conversas, Kanban e teto diário por número · em conta sua', href: 'https://supabase.com' },
          { id: 'modelos', brand: 'meta', title: 'Modelos e qualidade', tool: 'Meta Business', detail: 'Modelos aprovados pela Meta e saúde de cada número', href: 'https://business.facebook.com' },
        ],
        caption: 'O protótipo é o Pacote 2 com dados de exemplo: nada é enviado de verdade. Nenhum serviço está ligado ainda.',
      },
    },
    costs: [],
    next_steps: {
      presentation: {
        phase_mode: 'source',
        review_label: 'Proposta em análise',
        review_description: 'Três pacotes propostos; nenhum escolhido ainda.',
        prototype_title: 'Navegue pelo seu CRM de disparos.',
        editor_lock_reason: 'O Editor fica bloqueado até a escolha do pacote. Navegue pelo protótipo e mande suas observações pelo WhatsApp da nó.',
        hero_title: 'Seu CRM de disparos, pronto para aprovação.',
        hero_description: 'Explore o protótipo, veja como o CRM protege seus números e compare os três pacotes.',
        infrastructure_title: 'Três pacotes. Escolha o tamanho do próximo passo.',
        scope_options: [
          {
            label: 'Essencial', badge: 'Pacote 1', price: 'R$ 3.000',
            tagline: 'Para sair do envio à mão com um número.',
            selected: false,
            features: [
              'Um número de WhatsApp, conectado pela nó.',
              'Contatos por planilha e Kanban com o estágio de cada lead.',
              'Disparo por modelo aprovado, com teto diário que protege o número.',
              `Entrega em até 15 dias úteis. ${SUPORTE}`,
            ],
            cta_label: 'Quero o Pacote 1', cta_href: wa('Pacote 1 — Essencial (R$ 3.000)'),
          },
          {
            label: 'Completo', badge: 'Pacote 2', price: 'R$ 5.000', price_note: 'de R$ 6.000 · R$ 1.000 de desconto',
            tagline: 'O que você pediu: é o pacote do protótipo.',
            selected: false,
            features: [
              'Até 5 números, cadastrados por você no painel.',
              'Aquecimento automático e rodízio por dia da semana, com pausa do número em risco.',
              'Todas as conversas numa caixa de entrada; WhatsApp e e-mail no mesmo disparo.',
              `Entrega em até 25 dias úteis. ${SUPORTE}`,
            ],
            cta_label: 'Quero o Pacote 2', cta_href: wa('Pacote 2 — Completo (R$ 5.000)'),
          },
          {
            label: 'Avançado', badge: 'Pacote 3', price: 'R$ 9.000',
            tagline: 'Para quando você tiver equipe e mais volume.',
            selected: false,
            features: [
              'Números sem limite fixo e vários usuários, com permissão.',
              'Sequências automáticas de vários passos e mudança automática de estágio.',
              'Respostas sugeridas por IA, formulário de captação e relatório de conversão.',
              `Entrega em até 30 dias úteis. ${SUPORTE}`,
            ],
            cta_label: 'Quero o Pacote 3', cta_href: wa('Pacote 3 — Avançado (R$ 9.000)'),
          },
        ],
        scope_note: 'Nenhum pacote foi escolhido ainda. Valores da proposta de 04/12/2026. Mensagens da Meta, Supabase, Resend e hospedagem ficam fora do valor e são pagos direto por você.',
        hide_project_navigation: true,
      },
      task_details: {},
    },
    references: [
      'Estudo do problema: disparo manual em três números, bloqueios e leads sem estágio',
      'Limites do WhatsApp oficial: teto por portfólio (250 → 2.000 com a verificação da empresa)',
      'Aquecimento por rampa de teto diário e rodízio por dia da semana, dentro dos termos da Meta',
      'Protótipo navegável do Pacote 2 · Completo',
    ],
    tiers: {},
    preferred_tier: null,
    prototype_url: '/prototipos/clickdoutor-crm/index.html',
  },
  tasks: [
    t('p0-1', 'Entendimento do problema', P0, 'concluido', 'Disparo à mão em três números, bloqueios e leads sem estágio.', 0),
    t('p0-2', 'Estudo dos limites do WhatsApp oficial', P0, 'concluido', 'Teto diário, aquecimento e rodízio dentro das regras da Meta.', 1),
    t('p0-3', 'Proposta com três pacotes', P0, 'concluido', 'Essencial, Completo e Avançado.', 2),
    t('p0-4', 'Protótipo navegável do Pacote 2', P0, 'concluido', 'Disponível na aba Protótipo.', 3),
    t('p0-5', 'Escolha do pacote', P0, 'a_fazer', 'Define o escopo das próximas fases.', 4),
    t('p1-1', 'Números no gerenciador de negócios da Meta', P1, 'a_fazer', 'Feito por você, com orientação da nó.', 5),
    t('p1-2', 'Titular da conta e da base de leads', P1, 'a_fazer', 'Define em nome de quem fica a conta da Meta.', 6),
    t('p1-3', 'Verificação da empresa na Meta', P1, 'a_fazer', 'Libera o limite de 2.000 contatos por dia.', 7),
    t('p1-4', 'Conexão dos números ao CRM', P1, 'a_fazer', 'Pelo cadastro da Meta; o app no celular continua.', 8),
    t('p2-1', 'Contatos e Kanban de estágios', P2, 'a_fazer', 'Importação da planilha sem duplicar contatos.', 9),
    t('p2-2', 'Números, aquecimento e rodízio', P2, 'a_fazer', 'Teto diário por número e pausa automática.', 10),
    t('p2-3', 'Caixa de entrada com todas as conversas', P2, 'a_fazer', 'Inclui a trava da janela de 24 horas.', 11),
    t('p2-4', 'Disparos por WhatsApp e e-mail', P2, 'a_fazer', 'Conforme o pacote escolhido.', 12),
    t('p2-5', 'Testes com os números reais', P2, 'a_fazer', 'Envio, resposta e lista de quem pediu para sair.', 13),
    t('p3-1', 'Primeiro disparo pela fila', P3, 'a_fazer', 'Acompanhado pela nó.', 14),
    t('p3-2', 'Qualidade dos números na primeira semana', P3, 'a_fazer', 'Sinal de que a proteção está funcionando.', 15),
    t('p3-3', 'Revisão do primeiro mês', P3, 'a_fazer', 'Volume, respostas e saúde dos números.', 16),
    t('p3-4', 'Início do suporte opcional', P3, 'a_fazer', '3 meses, se contratado.', 17),
  ],
}

writeFileSync(path.join(here, 'clickdoutor-crm.json'), JSON.stringify(spec, null, 2) + '\n')
console.log('ok clickdoutor-crm.json')
