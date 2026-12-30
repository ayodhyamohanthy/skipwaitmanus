/**
 * Portuguese (Brazil) guides under /pt-br. Same verified facts as their English
 * twins in @client/src/content/guides, translated into simple Brazilian
 * Portuguese, with no new claims. Kept out of GUIDES on purpose: GUIDES drives
 * English-only rules and tests. Titles, descriptions and hreflang pairs live in
 * @shared/publicRoutes.
 * Fixed glossary: "referral" is always "indicação"; the brand skipwait.me is never translated.
 */
import type { Guide } from "./guides";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "../../../shared/planFamily";

/** MONEY-free-card-claims (D-150000, D-079): the verified-card condition every free-allowance claim carries while the production mirror requires it. */
const VERIFIED_CARD = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " com um cartão verificado" : "";

export type PtBrGuide = Guide & { readonly lang: "pt-BR"; readonly twin: string };

/** Visible labels on a pt-BR guide page. The page chrome (header, sign in) stays English. */
export const PT_BR_LABELS = {
  faqHeading: "Perguntas frequentes",
  relatedHeading: "Continue lendo",
  relatedLabel: "Outro guia",
} as const;

const PT_BR_HOW_TO_ASK: PtBrGuide = {
  lang: "pt-BR",
  twin: "/how-to-ask-for-a-referral",
  route: "/pt-br/como-pedir-uma-indicacao",
  summary: "Cinco passos para pedir uma indicação de emprego com educação, com o que enviar e quando acompanhar.",
  intro:
    "Pedir uma indicação é pedir um pequeno favor a alguém que não lhe deve nada. Siga estes passos e ficará fácil para a pessoa dizer sim, e tranquilo dizer não.",
  sections: [
    {
      heading: "Como pedir a alguém para indicar você na empresa dela?",
      paragraphs: [
        "Envie uma mensagem curta que nomeie uma única vaga, inclua o link da vaga, dê um motivo pelo qual você se encaixa, anexe seu currículo e deixe claro que a pessoa pode dizer não.",
        "É isso, esse é todo o pedido. Os passos abaixo mostram como fazer cada parte, e [Modelo de mensagem para pedir uma indicação](/referral-request-message-template) tem um texto que você pode copiar.",
      ],
    },
    {
      heading: "Qual vaga pedir primeiro?",
      paragraphs: [
        "Encontre uma vaga aberta que você realmente quer e para a qual se candidataria de qualquer forma. Leia o anúncio e anote duas ou três coisas da sua experiência que combinam com ela. Um pedido para uma vaga específica é muito mais fácil de atender do que um pedido genérico de ajuda para encontrar emprego.",
      ],
    },
    {
      heading: "Quem é a pessoa certa para pedir?",
      paragraphs: ["Você precisa de alguém que trabalhe na empresa, de preferência perto da equipe que está contratando."],
      points: [
        "Amigos, ex-colegas de trabalho, colegas de faculdade e ex-alunos que trabalhem lá.",
        "Pessoas que você já conhece um pouco de comunidades, eventos ou projetos de código aberto.",
        "Um funcionário verificado encontrado por um serviço de indicações, se você não conhece ninguém.",
      ],
    },
    {
      heading: "O que a mensagem deve dizer?",
      paragraphs: [
        "Nomeie a vaga, inclua o link, dê um motivo pelo qual você se encaixa, anexe seu currículo e diga claramente que não há problema em recusar. Há uma versão pronta para editar em [Modelo de mensagem para pedir uma indicação](/referral-request-message-template).",
        "Envie pelo canal que a pessoa já usa com você. Para alguém próximo, pode ser mensagem de texto ou e-mail. Para um contato mais fraco, uma mensagem curta no LinkedIn funciona.",
      ],
    },
    {
      heading: "Como facilitar o sim?",
      paragraphs: ["O funcionário geralmente precisa fazer algumas coisas para indicar você, então remova todos os passos que puder."],
      points: [
        "Dê o link da vaga e o título exato do cargo.",
        "Anexe um currículo atualizado.",
        "Ofereça um resumo de duas linhas que a pessoa possa colar no formulário de indicações da empresa.",
        "Candidate-se também pela via oficial, se a empresa pedir, para que a indicação tenha a quem se vincular.",
      ],
    },
    {
      heading: "Peço a indicação primeiro ou me candidato primeiro?",
      paragraphs: [
        "Veja como a empresa lida com indicações e, na dúvida, candidate-se à vaga oficial e peça a indicação na mesma semana. Uma indicação costuma se associar a uma candidatura para aquela vaga específica.",
        "Pergunte ao funcionário o que ele prefere. Algumas empresas querem a candidatura primeiro, e outras deixam o funcionário enviar a indicação e depois pedem que você se candidate.",
      ],
    },
    {
      heading: "Quando acompanhar, e quantas vezes?",
      paragraphs: [
        "Se não houver resposta, um acompanhamento curto depois de cerca de 3 dias é razoável. Se a pessoa recusar ou ficar em silêncio, agradeça e passe para outra pessoa.",
        "Se ela indicar você, agradeça na hora e a mantenha informada. Uma indicação é uma apresentação, nunca uma promessa de entrevista ou de emprego, então seja gentil com o resultado de qualquer forma.",
      ],
    },
    {
      heading: "Uma forma de pedir sem ter um contato",
      paragraphs: [
        `No skipwait.me você pode enviar uma solicitação de indicação privada para uma vaga específica. Somente funcionários verificados daquela empresa a veem, seu nome fica oculto até que um indicador aceite, os indicadores nunca são pagos e um funcionário verificado sempre pode recusar. Você tem 3 indicações grátis por mês${VERIFIED_CARD}, e o custo aparece antes do envio. Leia o que é o skipwait.me em [O que é o skipwait.me](/what-is-skipwait).`,
      ],
    },
  ],
  faq: [
    { question: "Posso pedir uma indicação a um desconhecido?", answer: "Pode, se a mensagem for curta, específica e fácil de recusar. Uma solicitação privada por um serviço de indicações evita a mensagem fria." },
    { question: "Como pedir uma indicação com educação?", answer: "Nomeie uma única vaga, inclua o link, diga por que você se encaixa, anexe seu currículo e deixe claro que a pessoa pode dizer não. Depois agradeça, decida o que decidir." },
    { question: "Devo me candidatar antes de pedir uma indicação?", answer: "Veja o processo da empresa. Muitas pedem que você se candidate pelo site para que a indicação possa se associar à sua candidatura. Pergunte ao funcionário o que ele prefere e, na dúvida, candidate-se e peça na mesma semana." },
    { question: "E se a resposta for não?", answer: "Agradeça e siga em frente. Um funcionário pode não poder indicar por causa das regras da empresa, e um não diz muito pouco sobre você." },
  ],
};

const PT_BR_CHOOSING: PtBrGuide = {
  lang: "pt-BR",
  twin: "/choosing-a-job-referral-platform",
  route: "/pt-br/como-escolher-plataforma-de-indicacoes",
  summary: "Quatro verificações, cinco sinais de alerta e um modelo de comparação para preencher por serviço.",
  intro:
    "As diferenças entre esses serviços quase nunca estão na página de preços. Estão em quatro coisas que você mesmo pode verificar em cerca de dez minutos, sem enviar seu currículo a ninguém.",
  sections: [
    {
      heading: "Verificação 1: o avaliador realmente trabalha na empresa?",
      paragraphs: [
        "Esta é a verificação que decide se o produto funciona. Se as pessoas que avaliam sua solicitação não estão vinculadas ao domínio do empregador, ninguém está atestando você, e você pagou por um portal de vagas com passos extras.",
        "Três abordagens comuns, em ordem decrescente do que provam: um código de uso único enviado a um e-mail da empresa, que vincula uma pessoa a um domínio; uma conexão no LinkedIn, que prova que alguém já teve um emprego em algum lugar e pode ser falsa ou desatualizada; um empregador e um cargo declarados pela própria pessoa, que provam apenas que alguém os digitou.",
      ],
    },
    {
      heading: "Verificação 2: o que fica visível, e para quem?",
      paragraphs: [
        "O mesmo produto pode mostrar ao seu empregador que você se candidatou no momento do envio, ou não mostrar nada até que um avaliador aceite. Descubra qual dos dois você está contratando antes de enviar um currículo.",
        "Três coisas a esclarecer. Seu empregador vê seu nome e currículo no envio, ou somente se um avaliador aceitar? O avaliador vê seu e-mail e telefone, ou apenas o trabalho que você anexou? E outros funcionários daquela empresa podem ver solicitações destinadas a uma equipe específica?",
      ],
    },
    {
      heading: "Verificação 3: quando o dinheiro realmente se move?",
      paragraphs: [
        "A maioria desses serviços não cobra do mesmo jeito, e a diferença está inteiramente no momento da cobrança.",
        "Um crédito reservado no envio e gasto somente quando um funcionário assume sua solicitação se comporta de forma muito diferente de um gasto no envio. Se ninguém nunca assumir suas solicitações, o segundo modelo ficou com seu dinheiro sem lhe dar nada em troca. Descubra em qual você está, confira por escrito o prazo de reembolso e veja se créditos não usados expiram.",
      ],
    },
    {
      heading: "Verificação 4: você pode desistir?",
      paragraphs: [
        "Antes de enviar um currículo, descubra o que acontece com ele. Você pode retirar uma solicitação que ninguém assumiu? Pode apagar o documento depois de enviar? Pode pedir uma cópia do que o serviço guarda sobre você?",
        "Um serviço que não consegue apagar seu currículo quando você pede está dizendo como ele o tratará depois que você sair.",
      ],
    },
    {
      heading: "Sinais de alerta",
      paragraphs: [
        "Estes são os padrões que aparecem em serviços que não fazem de verdade o que descrevem.",
      ],
      points: [
        "Entrevista garantida, ou uma taxa de sucesso declarada para uma candidatura individual. Ninguém pode prometer nenhuma das duas.",
        "\"Nosso funcionário enviará sua candidatura por você\" sem nomear nenhum domínio de empresa.",
        "Um preço difícil de encontrar até você já estar dentro do pagamento.",
        "Sem operador, sem endereço e sem uma pessoa nomeada por trás da página da empresa.",
        "Um modelo em que seu empregador é avisado de que você se candidatou, vendido como recurso de privacidade.",
      ],
    },
    {
      heading: "Uma comparação que você pode preencher",
      paragraphs: [
        "Anote estas cinco respostas para cada serviço que estiver considerando, lado a lado. O serviço com as respostas mais claras é quase sempre o primeiro a experimentar, custe o que custar.",
      ],
      points: [
        "Como um avaliador se vincula ao empregador?",
        "Meu empregador vê minha candidatura antes de alguém aceitá-la?",
        "O que exatamente um avaliador vê?",
        "Quando um crédito é consumido, e qual é o prazo de reembolso?",
        "Posso retirar uma solicitação não assumida e apagar meu currículo?",
      ],
    },
    {
      heading: "Como o skipwait.me lida com essas questões?",
      paragraphs: [
        `No skipwait.me, o e-mail de trabalho do funcionário que indica é verificado. Seu nome e seu currículo ficam ocultos até que um indicador aceite. Os indicadores nunca são pagos. Todos os meses você tem 3 indicações grátis${VERIFIED_CARD}, e o preço aparece antes do envio. Não há garantia de indicação nem de entrevista. Anote as respostas destas quatro verificações para cada serviço, lado a lado, e experimente primeiro o que tiver as respostas mais claras.`,
      ],
    },
  ],
  faq: [
    { question: "O que devo verificar antes de me cadastrar em uma plataforma de indicações?", answer: "Quatro coisas: como um avaliador se vincula ao empregador, se o empregador vê sua candidatura antes de alguém aceitá-la, quando um crédito é consumido e qual é o prazo de reembolso, e se você pode retirar uma solicitação não assumida e apagar seu currículo." },
    { question: "Como saber se um serviço de indicações tem funcionários de verdade na empresa?", answer: "Procure uma verificação vinculada ao domínio de e-mail do empregador, como um código de uso único enviado a um endereço de trabalho. Uma conexão no LinkedIn ou um cargo declarado não provam que a pessoa trabalha lá hoje." },
    { question: "É normal um serviço de indicações cobrar por solicitação?", answer: "Sim. O detalhe que importa é o momento: um crédito que não custa nada até que um funcionário verificado possa ver sua solicitação, que volta se você retirar antes de ser assumida e que só se gasta quando um funcionário a assume é um produto diferente de um gasto no envio. Confira o prazo de reembolso antes de começar a enviar solicitações." },
  ],
};

export const PT_BR_GUIDES: readonly PtBrGuide[] = [PT_BR_HOW_TO_ASK, PT_BR_CHOOSING];

const PT_BR_BY_ROUTE: ReadonlyMap<string, PtBrGuide> = new Map(PT_BR_GUIDES.map(guide => [guide.route, guide]));

export function ptBrGuideFor(path: string): PtBrGuide | undefined {
  return PT_BR_BY_ROUTE.get(path);
}
