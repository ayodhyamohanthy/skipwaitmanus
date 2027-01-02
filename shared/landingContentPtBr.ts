/**
 * Portuguese (Brazil) landing twin (I18N-es-pt-landing wave C): the same
 * verified facts as shared/landingContent.ts, which stays the source of truth.
 * Nothing here may state an outcome, count, or identity that the product does
 * not produce itself.
 *
 * Fixed glossary: "referral" is "indicação", "referral request" is
 * "solicitação de indicação", "verified employee" is "funcionário verificado";
 * the brand skipwait.me is never translated. Money wording mirrors the ENABLED
 * variants in shared/moneyCopy.ts (ASK_NO_EXPIRY_ENABLED,
 * REFERRED_DEADLINE_ENABLED); landingContentPtBr.test.ts fails when either flag
 * flips, so this copy is updated in the same change (D-042). D-063: the full
 * credit rule stays in the FAQ copy. D-365: no owner name.
 */
import { RECONFIRM_AFTER_DAYS } from "./askReconfirm";
import { ASK_NO_EXPIRY_ENABLED } from "./askNoExpiry";
import type { LandingContent } from "./landingContent";
import { CREDIT_PACKS_ON_SALE, firstPackClaim } from "./planCatalog";
import { COOKIE_COPY_PT_BR } from "./cookieCopy";
import { REFER_DOOR_ROUTE } from "./referDoorContent";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "./planFamily";
import { REFERRED_DEADLINE_ENABLED } from "./referral";

/** MONEY-free-card-claims (D-150000, D-079): the verified-card condition the "Quanto custa?" answer carries while the production mirror requires it. */
const VERIFIED_CARD = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " com um cartão verificado" : "";

/** The first-pack claim, from the catalog the server sells; amounts stay data. */
// PERF-landing-perf (D-1233): built on first read, not at import. The landing loads this module on every first
// visit but never prints the cost answer (homeFaq leaves it out), and the two prices cost a phone ~0.1 s.
let firstPacks: { readonly inr: string; readonly usd: string } | undefined;
const firstPack = () => (firstPacks ??= { inr: firstPackClaim("INR") ?? "nosso menor pacote", usd: firstPackClaim("USD") ?? "nosso menor pacote" });

/** The enabled-variant credit rule (D-063): kept whole in the FAQ, mirroring CREDIT_RULE. */
const CREDIT_RULE_PT_BR = `Uma solicitação de indicação em uma empresa onde ainda não há um funcionário verificado disponível espera sem custo e não expira. Se ela tiver esperado mais de ${RECONFIRM_AFTER_DAYS} dias quando um funcionário verificado passar a poder vê-la, pedimos que você a confirme uma vez antes de ela ser enviada ou cobrada. No momento em que um funcionário verificado puder ver sua solicitação de indicação, 1 é descontado do seu saldo; se o seu saldo estiver vazio nesse momento, retemos a solicitação de indicação até você adicionar saldo. Ela fica aberta até alguém responder ou você retirá-la. A cobrança é reembolsada uma vez se você retirar antes de alguém aceitá-la, somente se o seu saldo ou cota original não tiver expirado, terminado ou sido revogado e tiver espaço para o reembolso. Depois que alguém aceita a solicitação de indicação, a cobrança se mantém, mesmo se a pessoa desistir. Se uma solicitação de indicação aceita não for marcada como indicada a tempo, ou quem indica desistir, a solicitação de indicação reabre para outros funcionários com a cobrança mantida, e a cobrança é reembolsada se você então a retirar, somente se o seu saldo ou cota original não tiver expirado, terminado ou sido revogado e tiver espaço para o reembolso.`;

const FAQ_PT_BR: LandingContent["faq"] = [
    { question: "O skipwait.me é um site de emprego público?", answer: "Não. Uma solicitação de indicação só é visível para os funcionários verificados da empresa do link da vaga que você cola, e seu currículo fica privado." },
    { question: "Quem pode avaliar minha solicitação?", answer: "Somente funcionários que verificaram um e-mail de empresa desse empregador. Eles veem a vaga e sua nota curta. Seu nome e seu currículo ficam ocultos até um funcionário aceitar indicar você." },
    { question: "Quanto custa?", get answer() { return `3 indicações grátis por mês${VERIFIED_CARD}; solicitações de indicação extras usam seu saldo. Quem indica nunca recebe dinheiro nem pede dinheiro a você. Créditos de indicação extras são vendidos em pacotes únicos (a partir de ${firstPack().inr} na Índia, ${firstPack().usd} em outros países) e nunca expiram. ${CREDIT_RULE_PT_BR}`; } },
    { question: "Uma indicação garante entrevista?", answer: "Não. Os funcionários escolhem se ajudam, e uma indicação nunca garante entrevista, oferta ou emprego. Você pode retirar uma solicitação não reclamada a qualquer momento." },
];

// 23 Dec 2026 (LANDING-hero-referrer-presence amendment): the English hero now carries the Ashby
// conversion claim with its attribution in h1Sr. These translations keep their existing hero rather
// than ship a translated 40%/3% number without a translated attribution and sample, which would be a
// number without its source. When the copy is translated with the attribution intact, the claim moves
// here too.
//
// 30 Dec 2026 (copy): the hero h1 stopped mid-clause at "trabalham na" and leaned on the logo strip's own
// heading to finish it, with the search bar and the subhead in between - at 390 a sighted reader got a
// clause that simply ended. It is now a complete sentence on its own, keeping the argument it already
// made ("a referral from people already on the inside"): "Consiga uma indicação de quem já está dentro."
// h1Sr carries the strip heading as its own sentence, then the strip's disclaimer, so a screen reader
// still learns what the logos below are.

export const LANDING_PT_BR: LandingContent = {
  title: "Consiga uma indicação de um funcionário verificado",
  summary: "Uma indicação pode aumentar suas chances de conseguir uma entrevista. skipwait.me é uma plataforma onde funcionários verificados indicam candidatos.",
  h1Lines: ["Indicações de emprego privadas.", "Um caminho mais humano"],
  h1: "Indicações de emprego privadas. Um caminho mais humano.",
  heroLeadParts: ["Conecte-se com pessoas dentro das empresas onde você quer entrar.", "Uma apresentação real. Não mais uma candidatura no vazio."],
  heroLead: "Conecte-se com pessoas dentro das empresas onde você quer entrar. Uma apresentação real. Não mais uma candidatura no vazio.",
  seekerSteps: [
    { title: "Comece pela vaga", body: "Cole o link da vaga na empresa onde você quer entrar." },
    { title: "Adicione seu contexto", body: "Seu currículo e uma nota curta sobre seu encaixe." },
    { title: "Deixe as pessoas certas avaliarem", body: "Somente funcionários verificados dessa empresa podem avaliar sua solicitação." },
  ],
  employeeSteps: [
    { title: "Verifique seu e-mail de trabalho", body: "Tenha acesso às solicitações privadas da sua empresa." },
    { title: "Veja o panorama completo", body: "A vaga, o currículo e a nota da pessoa candidata, juntos." },
    { title: "Escolha como ajudar", body: "Indique alguém quando parecer certo. Você sempre pode recusar." },
  ],
  commitments: [
    { title: "Pessoas, não um mural público.", body: "Sua solicitação é avaliada em particular por funcionários verificados da empresa-alvo." },
    { title: "Uma apresentação. Não uma garantia.", body: "Os funcionários decidem se ajudam. Uma indicação nunca garante entrevista nem emprego." },
  ],
  explore: [
    { href: "/explore", label: "Explorar empresas", summary: "Comece por uma empresa. Ajudamos você a fazer uma solicitação bem pensada." },
    { href: "/jobs", label: "Explorar vagas", summary: "Vagas publicadas que merecem uma indicação." },
    { href: "/wall", label: "Vagas internas", summary: "Sinais de contratação compartilhados em particular por funcionários verificados." },
    { href: REFER_DOOR_ROUTE, label: "Para funcionários", summary: "Verifique seu e-mail de trabalho para avaliar solicitações privadas na sua empresa." },
    ...(CREDIT_PACKS_ON_SALE
      ? [{ href: "/premium", label: "Comprar créditos", summary: "Créditos de indicação extras são vendidos em pacotes únicos que nunca expiram." }]
      : [{ href: "/premium", label: "Pacotes de créditos", summary: "Os pacotes de créditos estão pausados enquanto atualizamos nossos planos." }]),
    { href: "/pricing", label: "Preços", summary: "A cota grátis mensal, os créditos de indicação extras e o que um crédito de indicação compra." },
    { href: "/plans", label: "Planos e créditos", summary: "Indicações extras quando você precisar; os planos pagos chegam em breve." },
    { href: "/about", label: "Quem somos", summary: "Quem opera o skipwait.me e o que ele vende." },
    { href: "/contact", label: "Contato", summary: "Fale com a equipe sobre sua conta, um pagamento ou privacidade." },
    { href: "/support", label: "Suporte", summary: "Uma pessoa responde, normalmente em um dia útil." },
  ],
  employerLink: {
    href: "/employer",
    label: "Contratando para sua empresa?",
    summary: "Patrocine uma vaga para candidatos que aceitaram participar e descubra talentos anonimizados que também aceitaram.",
  },
  guides: [
    { href: "/for-employees", label: "Indique pessoas na sua empresa", summary: "Verifique seu e-mail de trabalho e avalie solicitações de indicação privadas, de graça." },
    { href: "/how-to-apply-for-jobs", label: "Como se candidatar a vagas", summary: "Sites de emprego, páginas de carreiras e indicações, e como combinar os três." },
    { href: "/job-applying-platforms", label: "Plataformas de candidatura", summary: "Onde se candidatar a vagas e como fazer sua candidatura ser lida." },
    { href: "/skipwait-vs-job-boards", label: "Indicação versus sites de emprego", summary: "Como uma indicação difere de se candidatar em um site de emprego, e por que usar os dois." },
    { href: "/what-is-skipwait", label: "O que é o skipwait.me", summary: "A resposta clara: um site de indicações de emprego onde funcionários verificados decidem." },
    { href: "/job-referral-platforms", label: "O que é uma plataforma de indicações", summary: "Os três modelos, como cada um cobra e o que uma indicação muda." },
    { href: "/pt-br/como-escolher-plataforma-de-indicacoes", label: "Como escolher uma", summary: "Quatro verificações, cinco sinais de alerta e um modelo de pré-seleção." },
    { href: "/how-employees-refer-candidates", label: "Como as indicações acontecem de verdade", summary: "O que o funcionário lê e o que volta para você." },
    { href: "/referral-request-message-template", label: "Modelo de mensagem para pedir indicação", summary: "Mensagens para copiar e adaptar, para e-mail e LinkedIn, e o que colocar em cada uma." },
    { href: "/pt-br/como-pedir-uma-indicacao", label: "Como pedir uma indicação", summary: "Cinco passos para pedir uma indicação de emprego com educação, com o que enviar e quando acompanhar." },
    { href: "/how-to-get-a-referral-without-knowing-anyone", label: "Como conseguir uma indicação sem conhecer ninguém", summary: "Caminhos para uma indicação quando você não conhece ninguém na empresa, de ex-alunos a funcionários verificados." },
    { href: "/linkedin-referral-message-examples", label: "Exemplos de mensagens de indicação no LinkedIn", summary: "Quatro mensagens de solicitação de indicação no LinkedIn para diferentes situações e como adaptá-las." },
    { href: "/referral-vs-cold-application", label: "Indicação versus candidatura fria", summary: "Como uma indicação difere de se candidatar a frio, com uma estatística com fonte e quando fazer os dois." },
    { href: "/job-referral-platform-india", label: "Plataforma de indicações na Índia", summary: "O que é específico das indicações na Índia: empregadores listados, preços em rúpias antes de pagar e o que fica privado." },
  ],
  faqKicker: "Perguntas",
  faqHeading: "Perguntas frequentes, respondidas com clareza.",
  faq: FAQ_PT_BR,
  homeFaq: FAQ_PT_BR.filter(item => item.question !== "Quanto custa?"),
  quoteLead: "Uma indicação é uma apresentação,",
  quoteRest: "nunca uma promessa de entrevista ou de emprego.",
  quote: "Uma indicação é uma apresentação, nunca uma promessa de entrevista ou de emprego.",
  employeeH2: "Seja a porta de entrada para alguém que vale a pena.",
  employeeLead: "Avalie solicitações quando parecer certo e indique apenas pessoas em quem você acredita, pelo processo de indicações da sua própria empresa. Quem indica nunca recebe dinheiro, então cada sim continua genuíno.",
  exploreNote: "Explore antes de entrar.",
  bandH2: "Para além da pilha, rumo a uma conversa.",
  bandLead: "Um funcionário verificado dentro da empresa escolhe sua solicitação e abre uma conversa privada: assim você chega como uma pessoa, não como mais uma candidatura na pilha.",
  compareH2: "Candidatura em massa versus uma indicação.",
  compareRows: [
    ["Onde você chega", "Mais uma candidatura em uma pilha, filtrada por software antes de qualquer pessoa.", "Uma solicitação, lida por um funcionário verificado dentro da empresa."],
    ["Seu esforço", "O mesmo formulário, preenchido de novo para cada vaga, sem resposta alguma.", "Uma solicitação bem pensada com seu currículo e uma nota curta, não outro formulário."],
    ["Sua espera", "39-55 dias de tempo médio de contratação para candidatos de sites de emprego e páginas de carreiras.", "Cerca de 29 dias de tempo médio de contratação para candidatos indicados."],
    ["Os números", "Um entre todos os candidatos da pilha.", "Indicações são cerca de 7% dos candidatos e convertem em quase 40%."],
  ],
  compareColumn: "Uma solicitação no skipwait.me",
  figuresText: "Números: Jobvite, “4 Reasons to Invest in Employee Referrals” - jobvite.com - Médias do lado do empregador, não uma promessa para nenhuma pessoa em particular.",
  figuresHref: "https://www.jobvite.com/blog/4-reasons-to-invest-in-employee-referrals/",
  stepsH2: "Três passos. Sem ruído.",
  trustH2Parts: ["Pessoas reais de dentro.", "Regras reais."],
  trustH2: "Pessoas reais de dentro. Regras reais.",
  fairH2: "O que nunca muda",
  fairNoSale: "Ninguém pode comprar uma indicação. Você envia uma solicitação; um funcionário verificado decide por conta própria e sempre pode recusar.",
  fairEmployerProcess: "O processo do empregador, sempre. Antes de aceitar, quem indica confirma que indicará apenas pelo processo oficial da sua empresa e que não aceitará nada em troca.",
  footerBlurb: "Um caminho mais humano. Funcionários verificados, solicitações privadas, a decisão deles. skipwait.me está em beta.",
  footerCols: [
    { title: "Produto", links: [["/explore", "Explorar empresas"], ["/jobs", "Explorar vagas"], ["/pricing", "Preços"], ["/plans", "Planos"]] },
    { title: "Pessoas", links: [[REFER_DOOR_ROUTE, "Junte-se para indicar"], ["/help", "Ajuda"], ["/contact", "Contato"]] },
    { title: "Guias", links: [["/what-is-skipwait", "O que é o skipwait.me"], ["/how-to-apply-for-jobs", "Como se candidatar a vagas"], ["/job-applying-platforms", "Plataformas de candidatura"], ["/skipwait-vs-job-boards", "Indicação versus sites de emprego"], ["/job-referral-platforms", "Plataformas de indicações"]] },
    { title: "Legal", links: [["/terms", "Termos"], ["/privacy", "Privacidade"], ["/refunds", "Reembolsos"], ["/cancellations", "Cancelamento"]] },
  ],
  global: {
    h1Lines: ["Consiga uma indicação de", "quem já está dentro."],
    h1Sr: "Empresas onde já trabalha gente que pode te indicar. Os logotipos de empresas abaixo são ilustrativos.",
    wordmarks: ["stripe", "openai", "coinbase", "pinterest"],
    wordmarkLead: "Busque vagas abertas nessas empresas e peça uma indicação; seu pedido fica esperando de graça até que um funcionário entre.",
    slotUnknownCompany: "essa empresa",
    slotNeutralCompany: "empresa onde você quer entrar",
    barLead: "Encontre uma vaga e peça a um funcionário verificado que indique você",
    barPlaceholder: "Cargo ou link da vaga",
    barCommitLink: "Pedir uma indicação",
    seekerSubmit: "Buscar",
    barPasteLabel: "Colar da área de transferência",
    barClearLabel: "Limpar",
    barLinkReady: "Link pronto",
    barLinkReadyFor: "Link pronto: {company}",
    barCareersHint: "Parece uma página de carreiras. O link de uma única vaga funciona melhor.",
    barNothingToPaste: "Ainda não há nada para colar.",
    barErrorEmpty: "Digite um cargo ou cole o link de uma vaga.",
    barErrorIncomplete: "Esse link parece incompleto.",
    barErrorShortLink: "Links curtos escondem a vaga. Cole o link completo.",
    barErrorOwnSite: "Cole o link do anúncio da vaga.",
    barErrorUnusable: "Não dá para usar esse link.",
    barErrorSearchTooLong: "Longo demais para buscar.",
    navHowItGoes: "Como funciona",
    navFairRules: "Regras justas",
    navPricing: "Preços",
    navPlans: "Planos",
    navGiveReferral: "Indique alguém",
    menuLabel: "Menu",
    signIn: "Entrar",
    ...COOKIE_COPY_PT_BR,
    featuredOnLabel: "Destaque em",
    madeWithCare: "Feito com cuidado, em beta.",
    referrerLink: "Posso indicar na minha empresa",
    createAccountLink: "Primeira vez aqui? Crie uma conta grátis.",
    createAccountNote: "Pesquisar não precisa de conta. Você entra para enviar: a solicitação abre com o link da vaga, você adiciona seu currículo e uma nota curta, e pode acompanhá-la na sua conta.",
    globeCompaniesLabel: "Empresas",
    globeJobsAt: "Vagas na {company}",
    globeJobOn: "Vaga no {platform}",
    qualifier: ["Logotipos de empresas ilustrativos", "A disponibilidade de quem indica varia", "Sem endosso dos empregadores."],
    pauseLabel: "Pausar o movimento",
    resumeLabel: "Retomar o movimento",
    reducedLabel: "Movimento reduzido",
    saveDataLabel: "Economia de dados: estático",
    staticLabel: "O movimento está parado",
    storyH2: ["Uma pessoa real.", "De dentro da empresa."],
    storySteps: ["Cole o link", "Diga por que você se encaixa", "Eles decidem"],
    storyAccept: "Aceitar",
    storyPass: "Recusar",
    afterH2: "O que acontece depois que você pede.",
    afterSteps: [
      "Seu pedido chega aos funcionários verificados daquela empresa. Ninguém mais pode abri-lo.",
      "Eles leem a vaga e sua nota. Seu nome e currículo ficam ocultos até um deles aceitar.",
      "Um funcionário aceita ou recusa. Se recusar, o pedido continua aberto para os outros funcionários verificados da empresa.",
      "Se aceitar, abre-se uma conversa privada e ele indica você pelo processo da própria empresa.",
    ],
    afterWaiting: "Se ninguém daquela empresa se verificou ainda, o pedido espera sem gastar nada e chega a um quando ele entrar. Você pode retirá-lo quando quiser.",
    afterBrowse: "Olhe antes de decidir: as páginas das empresas e as vagas abertas estão abertas para qualquer pessoa, sem conta.",
    afterVerifyLabel: "Como verificamos quem indica",
    afterVerify: "Quem indica entra com um código de seis dígitos enviado a um e-mail de trabalho do domínio daquela empresa; e-mails pessoais são recusados. Isso prova o endereço de trabalho, não um cargo, um time ou a senioridade.",
    afterTimingLabel: "Quanto tempo leva",
    afterTiming: "Não existe fila de correspondência: você escolhe a empresa e a vaga. O pedido chega a um funcionário verificado de lá quando existe, e nem toda empresa tem um.",
    afterWhereLabel: "Onde funciona",
    afterWhere: "As vagas vêm dos sistemas de recrutamento das próprias empresas, então a cobertura é desigual: hoje poucas empresas têm um funcionário verificado e a maioria não tem. Nas outras, o pedido espera e chega quando alguém entrar.",
    afterCostLabel: "Quanto custa",
    afterCost: "3 indicações grátis por mês com um cartão verificado; pedidos extras usam seu saldo.",
    afterLinks: [
      { href: "/pricing", label: "Planos e preços" },
      { href: "/privacy", label: "Privacidade" },
      { href: "/suggest-company", label: "Sugerir uma empresa" },
    ],
    rulesLabel: "Regras justas",
    rules: [
      { id: "verified", label: "Funcionários verificados", line: "Somente funcionários que verificaram um e-mail de empresa desse empregador podem ver sua solicitação." },
      { id: "private", label: "Privado até aceitarem", line: "Seu nome e seu currículo ficam privados até um funcionário aceitar." },
      { id: "unpaid", label: "Quem indica não recebe", line: "Quem indica nunca recebe dinheiro nem pede dinheiro a você." },
      { id: "wait", label: "As solicitações podem esperar", line: "Se ainda nenhum funcionário elegível puder avaliar sua solicitação, ela espera." },
      { id: "noPromise", label: "Não garantido", line: "Os funcionários decidem se indicam. Uma solicitação não é uma indicação garantida." },
    ],
  },
  goalH1: "Consiga uma indicação de quem já está dentro. Empresas onde já trabalha gente que pode te indicar. Os logotipos de empresas abaixo são ilustrativos.",
  costCopy: {
    // D-960000 (MONEY-free-card-claims-landing-locales, D-720000, D-079, D-1259): the locale twin of the English
    // landing cost pair carries the verified-card condition while the production mirror requires it; mirror off is
    // byte-identical to the earlier sentences.
    stepBody: `Veja o custo antes de enviar. Sua solicitação usa uma indicação do nível da vaga: primeiro incluída no seu plano, depois sua cota grátis mensal${VERIFIED_CARD} e depois uma que você comprou.`,
    waitBody: "Uma indicação só é usada quando um funcionário verificado pode ver sua solicitação. A cobrança é reembolsada se você retirar antes de alguém aceitar, somente se o seu saldo ou cota original não tiver expirado, terminado ou sido revogado e tiver espaço para o reembolso.",
    fairRule: `Uma indicação só é usada quando um funcionário verificado pode ver sua solicitação; nada enquanto ela espera. Fora da faixa do seu plano, só vale sua cota grátis${FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? ", com um cartão verificado" : ""}.`,
  },
  steps: costCopy => [
    { title: "Escolha onde você quer entrar", body: "Veja as empresas com funcionários verificados dentro e as vagas para as quais você pode pedir uma indicação." },
    { title: "Solicite com o custo à frente", body: costCopy.stepBody },
    { title: "Um sim abre uma conversa", body: "Uma solicitação aceita abre uma conversa privada. Uma indicação é uma apresentação, nunca uma promessa de entrevista ou de emprego." },
  ],
  trust: costCopy => [
    { title: "Uma pessoa real de dentro lê você", body: "Cada pessoa que indica comprova seu e-mail de empresa antes de poder ver uma única solicitação.", blue: true },
    { title: "Privado até a hora certa", body: "Seu nome fica privado até quem indica decidir abrir a conversa.", blue: false },
    { title: "Nada é gasto enquanto espera", body: costCopy.waitBody, blue: false },
  ],
  fairRules: costCopy => [
    "Indicar é sempre grátis. Quem indica nunca recebe dinheiro: a ajuda continua genuína.",
    "Ninguém pode comprar uma indicação. Você envia uma solicitação; um funcionário verificado decide por conta própria e sempre pode recusar.",
    "O processo do empregador, sempre. Antes de aceitar, quem indica confirma que indicará apenas pelo processo oficial da sua empresa e que não aceitará nada em troca.",
    costCopy.fairRule,
    "Sem promessas de resultado: uma indicação é uma apresentação, não uma entrevista nem um emprego.",
    "Privado por padrão: seu nome fica oculto até alguém aceitar indicar você.",
  ],
};

/** Guard: the money wording above mirrors the enabled variants in shared/moneyCopy.ts. */
export const LANDING_PT_BR_MONEY_FLAGS = { askNoExpiry: ASK_NO_EXPIRY_ENABLED, referredDeadline: REFERRED_DEADLINE_ENABLED } as const;
