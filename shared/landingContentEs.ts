/**
 * Spanish landing twin (I18N-es-pt-landing wave B): the same verified facts as
 * shared/landingContent.ts, which stays the source of truth. Nothing here may
 * state an outcome, count, or identity that the product does not produce
 * itself.
 *
 * Fixed glossary: "referral" is "referido", "referral request" is "solicitud
 * de referido", "verified employee" is "empleado verificado"; the brand
 * skipwait.me is never translated. Money wording mirrors the ENABLED variants
 * in shared/moneyCopy.ts (ASK_NO_EXPIRY_ENABLED, REFERRED_DEADLINE_ENABLED);
 * landingContentEs.test.ts fails when either flag flips, so this copy is
 * updated in the same change (D-042). D-063: the full credit rule stays in the
 * FAQ copy. D-365: no owner name.
 */
import { RECONFIRM_AFTER_DAYS } from "./askReconfirm";
import { ASK_NO_EXPIRY_ENABLED } from "./askNoExpiry";
import type { LandingContent } from "./landingContent";
import { CREDIT_PACKS_ON_SALE, firstPackClaim } from "./planCatalog";
import { COOKIE_COPY_ES } from "./cookieCopy";
import { REFER_DOOR_ROUTE } from "./referDoorContent";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "./planFamily";
import { REFERRED_DEADLINE_ENABLED } from "./referral";

/** MONEY-free-card-claims (D-150000, D-079): the verified-card condition the "¿Cuánto cuesta?" answer carries while the production mirror requires it. */
const VERIFIED_CARD = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " con una tarjeta verificada" : "";

/** The first-pack claim, from the catalog the server sells; amounts stay data. */
// PERF-landing-perf (D-1233): built on first read, not at import. The landing loads this module on every first
// visit but never prints the cost answer (homeFaq leaves it out), and the two prices cost a phone ~0.1 s.
let firstPacks: { readonly inr: string; readonly usd: string } | undefined;
const firstPack = () => (firstPacks ??= { inr: firstPackClaim("INR") ?? "nuestro paquete más pequeño", usd: firstPackClaim("USD") ?? "nuestro paquete más pequeño" });

/** The enabled-variant credit rule (D-063): kept whole in the FAQ, mirroring CREDIT_RULE. */
const CREDIT_RULE_ES = `Una solicitud de referido en una empresa donde todavía no hay un empleado verificado disponible espera sin costo y no caduca. Si ha esperado más de ${RECONFIRM_AFTER_DAYS} días cuando un empleado verificado llega a poder verla, te pedimos que la confirmes una vez antes de que se envíe o se cobre. En el momento en que un empleado verificado puede ver tu solicitud de referido, se descuenta 1 crédito de tu saldo; si tu saldo está vacío en ese momento, retenemos la solicitud de referido hasta que añadas saldo. Permanece abierta hasta que alguien la responde o la retiras. El cargo se reembolsa una vez si la retiras antes de que alguien la tome, solo si tu saldo o cuota original no ha caducado, terminado o sido revocado y tiene espacio para el reembolso. Una vez que alguien toma la solicitud de referido, el cargo se mantiene, incluso si esa persona declina. Si una solicitud de referido aceptada no se marca como referida a tiempo, o quien refiere se retira, la solicitud de referido se reabre a otros empleados con su cargo intacto, y el cargo se reembolsa si entonces la retiras, solo si tu saldo o cuota original no ha caducado, terminado o sido revocado y tiene espacio para el reembolso.`;

const FAQ_ES: LandingContent["faq"] = [
    { question: "¿Es skipwait.me un portal de empleo público?", answer: "No. Una solicitud de referido solo la ven los empleados verificados de la empresa del enlace de empleo que pegues, y tu currículum permanece privado." },
    { question: "¿Quién puede revisar mi solicitud?", answer: "Solo empleados que verificaron un correo de empresa de ese empleador. Ven el puesto y tu nota breve. Tu nombre y tu currículum permanecen ocultos hasta que un empleado acepta referirte." },
    { question: "¿Cuánto cuesta?", get answer() { return `3 referidos gratis cada mes${VERIFIED_CARD}; las solicitudes de referido extra usan tu saldo. Quienes refieren nunca reciben dinero ni te piden dinero. Los créditos de referido extra se venden en paquetes únicos (desde ${firstPack().inr} en India, ${firstPack().usd} en otros países) y nunca caducan. ${CREDIT_RULE_ES}`; } },
    { question: "¿Un referido garantiza una entrevista?", answer: "No. Los empleados eligen si ayudar, y un referido nunca garantiza una entrevista, una oferta ni un empleo. Puedes retirar una solicitud no reclamada en cualquier momento." },
];

// 23 Dec 2026 (LANDING-hero-referrer-presence amendment): the English hero now carries the Ashby
// conversion claim with its attribution in h1Sr. These translations keep their existing hero rather
// than ship a translated 40%/3% number without a translated attribution and sample, which would be a
// number without its source. When the copy is translated with the attribution intact, the claim moves
// here too.
//
// 30 Dec 2026 (copy): the hero h1 stopped mid-clause at "trabajan en" and leaned on the logo strip's own
// heading to finish it, with the search bar and the subhead in between - at 390 a sighted reader got a
// clause that simply ended. It is now a complete sentence on its own, keeping the argument it already
// made ("a referral from people already on the inside"): "Consigue un referido de quien ya está dentro."
// h1Sr carries the strip heading as its own sentence, then the strip's disclaimer, so a screen reader
// still learns what the logos below are.

export const LANDING_ES: LandingContent = {
  title: "Consigue un referido de un empleado verificado",
  summary: "skipwait.me es una plataforma de referidos de empleo donde empleados verificados refieren candidatos.",
  h1Lines: ["Referidos de trabajo privados.", "Una vía más humana"],
  h1: "Referidos de trabajo privados. Una vía más humana.",
  heroLeadParts: ["Conecta con personas dentro de las empresas donde quieres entrar.", "Una presentación real. No otra solicitud al vacío."],
  heroLead: "Conecta con personas dentro de las empresas donde quieres entrar. Una presentación real. No otra solicitud al vacío.",
  seekerSteps: [
    { title: "Empieza con el puesto", body: "Pega el enlace del empleo en la empresa donde quieres entrar." },
    { title: "Añade tu contexto", body: "Tu currículum y una nota breve sobre tu encaje." },
    { title: "Deja que las personas adecuadas revisen", body: "Solo empleados verificados de esa empresa pueden revisar tu solicitud." },
  ],
  employeeSteps: [
    { title: "Verifica tu correo de trabajo", body: "Accede a las solicitudes privadas de tu empresa." },
    { title: "Revisa el panorama completo", body: "El puesto, el currículum y la nota de la persona candidata, juntos." },
    { title: "Elige cómo ayudar", body: "Refiere a alguien cuando te parezca correcto. Siempre puedes declinar." },
  ],
  commitments: [
    { title: "Personas, no un tablón público.", body: "Tu solicitud la revisan en privado empleados verificados de la empresa objetivo." },
    { title: "Una presentación. No una garantía.", body: "Los empleados deciden si ayudar. Un referido nunca garantiza una entrevista ni un empleo." },
  ],
  explore: [
    { href: "/explore", label: "Explora empresas", summary: "Empieza con una empresa. Te ayudamos a hacer una solicitud bien pensada." },
    { href: "/jobs", label: "Explora puestos", summary: "Puestos publicados que merecen un referido." },
    { href: "/wall", label: "Vacantes internas", summary: "Señales de contratación compartidas en privado por empleados verificados." },
    { href: REFER_DOOR_ROUTE, label: "Para empleados", summary: "Verifica tu correo de trabajo para revisar solicitudes privadas en tu empresa." },
    ...(CREDIT_PACKS_ON_SALE
      ? [{ href: "/premium", label: "Comprar créditos", summary: "Los créditos de referido extra se venden en paquetes únicos que nunca caducan." }]
      : [{ href: "/premium", label: "Paquetes de créditos", summary: "Los paquetes de créditos están en pausa mientras actualizamos nuestros planes." }]),
    { href: "/pricing", label: "Precios", summary: "La cuota gratis mensual, los créditos de referido extra y lo que compra un crédito de referido." },
    { href: "/plans", label: "Planes y créditos", summary: "Referidos extra cuando los necesitas; los planes de pago llegan pronto." },
    { href: "/about", label: "Quiénes somos", summary: "Quién opera skipwait.me y qué vende." },
    { href: "/contact", label: "Contacto", summary: "Escribe al equipo sobre tu cuenta, un pago o privacidad." },
    { href: "/support", label: "Soporte", summary: "Responde una persona, normalmente en un día laborable." },
  ],
  employerLink: {
    href: "/employer",
    label: "¿Contratas para tu empresa?",
    summary: "Patrocina un puesto para candidatos que aceptaron participar y descubre talento anonimizado que también lo aceptó.",
  },
  guides: [
    { href: "/for-employees", label: "Refiere a personas en tu empresa", summary: "Verifica tu correo de trabajo y revisa solicitudes de referido privadas, gratis." },
    { href: "/how-to-apply-for-jobs", label: "Cómo aplicar a empleos", summary: "Portales de empleo, páginas de carreras y referidos, y cómo combinarlos." },
    { href: "/job-applying-platforms", label: "Plataformas para aplicar a empleos", summary: "Dónde aplicar a empleos y cómo lograr que lean tu solicitud." },
    { href: "/skipwait-vs-job-boards", label: "Referido frente a portales de empleo", summary: "En qué se diferencia un referido de aplicar en un portal, y por qué usar ambos." },
    { href: "/what-is-skipwait", label: "Qué es skipwait.me", summary: "La respuesta clara: un sitio de referidos de trabajo donde deciden empleados verificados." },
    { href: "/job-referral-platforms", label: "Qué es una plataforma de referidos", summary: "Los tres modelos, cómo cobra cada uno y qué cambia un referido." },
    { href: "/es/elegir-plataforma-de-referidos", label: "Cómo elegir una", summary: "Cuatro comprobaciones, cinco señales de alerta y una plantilla de preselección." },
    { href: "/how-employees-refer-candidates", label: "Cómo ocurren los referidos en realidad", summary: "Qué lee el empleado y qué recibes tú de vuelta." },
    { href: "/referral-request-message-template", label: "Plantilla de mensaje para pedir un referido", summary: "Mensajes para copiar y adaptar, para correo y LinkedIn, y qué poner en cada uno." },
    { href: "/es/como-pedir-un-referido", label: "Cómo pedir un referido", summary: "Cinco pasos para pedir un referido de trabajo con educación, con qué enviar y cuándo dar seguimiento." },
    { href: "/how-to-get-a-referral-without-knowing-anyone", label: "Cómo conseguir un referido sin conocer a nadie", summary: "Vías hacia un referido cuando no conoces a nadie en la empresa, de exalumnos a empleados verificados." },
    { href: "/linkedin-referral-message-examples", label: "Ejemplos de mensajes de referido para LinkedIn", summary: "Cuatro mensajes de solicitud de referido para LinkedIn para distintas situaciones y cómo adaptarlos." },
    { href: "/referral-vs-cold-application", label: "Referido frente a aplicar en frío", summary: "En qué se diferencia un referido de aplicar en frío, con una estadística con fuente y cuándo hacer ambos." },
    { href: "/job-referral-platform-india", label: "Plataforma de referidos en India", summary: "Lo específico de los referidos en India: empleadores listados, precios en rupias antes de pagar y qué permanece privado." },
  ],
  faqKicker: "Preguntas",
  faqHeading: "Preguntas frecuentes, respondidas con claridad.",
  faq: FAQ_ES,
  homeFaq: FAQ_ES.filter(item => item.question !== "¿Cuánto cuesta?"),
  quoteLead: "Un referido es una presentación,",
  quoteRest: "nunca una promesa de entrevista o de empleo.",
  quote: "Un referido es una presentación, nunca una promesa de entrevista o de empleo.",
  employeeH2: "Sé la vía de entrada para alguien que valga.",
  employeeLead: "Revisa solicitudes cuando te parezca bien y refiere solo a personas en las que crees, por el proceso de referidos de tu propia empresa. Quienes refieren nunca reciben dinero, así que cada sí es genuino.",
  exploreNote: "Explora antes de iniciar sesión.",
  bandH2: "Más allá de la pila, hacia una conversación.",
  bandLead: "Un empleado verificado dentro de la empresa elige tu solicitud y abre una conversación privada: así llegas como una persona, no como una solicitud más en la pila.",
  compareH2: "Aplicar en masa frente a un referido.",
  compareRows: [
    ["Dónde terminas", "Una solicitud más en una pila, filtrada por software antes que por cualquier persona.", "Una solicitud, leída por un empleado verificado dentro de la empresa."],
    ["Tu esfuerzo", "El mismo formulario, rellenado para cada vacante, sin recibir respuesta.", "Una solicitud bien pensada con tu currículum y una nota breve, no otro formulario."],
    ["Tu espera", "De media, 39-55 días de contratación para candidatos de portales de empleo y páginas de carreras.", "Unos 29 días de contratación media para candidatos referidos."],
    ["Las cifras", "Uno más entre todos los solicitantes de la pila.", "Los referidos son cerca del 7% de los candidatos y convierten en casi un 40% de los casos."],
  ],
  compareColumn: "Una solicitud en skipwait.me",
  figuresText: "Cifras: Jobvite, “4 Reasons to Invest in Employee Referrals” - jobvite.com - Promedios del lado del empleador, no una promesa para ninguna persona en particular.",
  figuresHref: "https://www.jobvite.com/blog/4-reasons-to-invest-in-employee-referrals/",
  stepsH2: "Tres pasos. Sin ruido.",
  trustH2Parts: ["Personas reales de dentro.", "Reglas reales."],
  trustH2: "Personas reales de dentro. Reglas reales.",
  fairH2: "Lo que nunca cambia",
  fairNoSale: "Nadie puede comprar un referido. Tú envías una solicitud; un empleado verificado decide por su cuenta y siempre puede declinar.",
  fairEmployerProcess: "El proceso del empleador, siempre. Antes de aceptar, quien refiere confirma que referirá solo por el proceso oficial de su empresa y que no aceptará nada a cambio.",
  footerBlurb: "Una vía más humana. Empleados verificados, solicitudes privadas, su decisión. skipwait.me está en beta.",
  footerCols: [
    { title: "Producto", links: [["/explore", "Explora empresas"], ["/jobs", "Explora puestos"], ["/pricing", "Precios"], ["/plans", "Planes"]] },
    { title: "Personas", links: [[REFER_DOOR_ROUTE, "Únete para referir"], ["/help", "Ayuda"], ["/contact", "Contacto"]] },
    { title: "Guías", links: [["/what-is-skipwait", "Qué es skipwait.me"], ["/how-to-apply-for-jobs", "Cómo aplicar a empleos"], ["/job-applying-platforms", "Plataformas para aplicar a empleos"], ["/skipwait-vs-job-boards", "Referido frente a portales"], ["/job-referral-platforms", "Plataformas de referidos"]] },
    { title: "Legal", links: [["/terms", "Términos"], ["/privacy", "Privacidad"], ["/refunds", "Reembolsos"], ["/cancellations", "Cancelación"]] },
  ],
  global: {
    h1Lines: ["Consigue un referido de", "quien ya está dentro."],
    h1Sr: "Empresas donde ya trabaja gente que puede referirte. Los logotipos de empresas de abajo son ilustrativos.",
    wordmarks: ["stripe", "openai", "coinbase", "pinterest"],
    wordmarkLead: "Busca puestos abiertos en estas empresas y pide un referido; tu solicitud espera gratis hasta que se una un empleado.",
    slotUnknownCompany: "esa empresa",
    slotNeutralCompany: "la empresa donde quieres entrar",
    barLead: "Encuentra un empleo y pide a un empleado verificado que te refiera",
    barPlaceholder: "Puesto o enlace",
    barCommitLink: "Pedir un referido",
    seekerSubmit: "Buscar",
    barPasteLabel: "Pegar del portapapeles",
    barClearLabel: "Borrar",
    barLinkReady: "Enlace listo",
    barLinkReadyFor: "Enlace listo: {company}",
    barCareersHint: "Parece una página de empleos. El enlace de un solo puesto funciona mejor.",
    barNothingToPaste: "Todavía no hay nada que pegar.",
    barErrorEmpty: "Escribe un puesto o pega el enlace de una oferta.",
    barErrorIncomplete: "Ese enlace parece incompleto.",
    barErrorShortLink: "Los enlaces cortos ocultan el empleo. Pega el enlace completo.",
    barErrorOwnSite: "Pega el enlace de la oferta de empleo.",
    barErrorUnusable: "No podemos usar ese enlace.",
    barErrorSearchTooLong: "Demasiado largo para buscar.",
    navHowItGoes: "Cómo funciona",
    navFairRules: "Reglas justas",
    navPricing: "Precios",
    navPlans: "Planes",
    navGiveReferral: "Da un referido",
    menuLabel: "Menú",
    signIn: "Iniciar sesión",
    ...COOKIE_COPY_ES,
    featuredOnLabel: "Destacado en",
    madeWithCare: "Hecho con cuidado, en beta.",
    referrerLink: "Puedo referir en mi empresa",
    createAccountLink: "¿Primera vez aquí? Crea una cuenta gratis.",
    createAccountNote: "Buscar no necesita cuenta. Inicias sesión para enviar: la solicitud se abre con tu enlace de empleo, añades tu currículum y una nota breve, y puedes seguirla desde tu cuenta.",
    globeCompaniesLabel: "Empresas",
    globeJobsAt: "Empleos en {company}",
    globeJobOn: "Empleo en {platform}",
    qualifier: ["Logotipos de empresas ilustrativos", "La disponibilidad de quienes refieren varía", "Sin respaldo de los empleadores."],
    pauseLabel: "Pausar el movimiento",
    resumeLabel: "Reanudar el movimiento",
    reducedLabel: "Movimiento reducido",
    saveDataLabel: "Ahorro de datos: estático",
    staticLabel: "El movimiento está detenido",
    storyH2: ["Una persona real.", "Dentro de la empresa."],
    storySteps: ["Pega el enlace", "Di por qué encajas", "Ellos deciden"],
    storyAccept: "Aceptar",
    storyPass: "Declinar",
    afterH2: "Qué pasa después de tu solicitud.",
    afterSteps: [
      "Tu solicitud llega a empleados verificados de esa empresa. Nadie más puede abrirla.",
      "Leen el puesto y tu nota. Tu nombre y tu currículum siguen ocultos hasta que uno acepta.",
      "Un empleado acepta o declina. Si declina, la solicitud sigue abierta para los demás empleados verificados de esa empresa.",
      "Si acepta, se abre una conversación privada y te refiere por el proceso interno de su empresa.",
    ],
    afterWaiting: "Si todavía nadie de esa empresa se ha verificado, la solicitud espera sin gastar nada y llega a uno cuando se une. Puedes retirarla cuando quieras.",
    afterBrowse: "Mira antes de decidir: las páginas de las empresas y sus puestos abiertos están abiertas para cualquiera, sin cuenta.",
    afterVerifyLabel: "Cómo verificamos a quien refiere",
    afterVerify: "Quien refiere inicia sesión con un código de seis dígitos enviado a un correo de trabajo del dominio de esa empresa; los correos personales se rechazan. Eso prueba la dirección de trabajo, no un puesto, un equipo ni la antigüedad.",
    afterTimingLabel: "Cuánto tarda",
    afterTiming: "No hay una cola de emparejamiento: tú eliges la empresa y el puesto. La solicitud llega a un empleado verificado de allí cuando existe, y no todas las empresas tienen uno.",
    afterWhereLabel: "Dónde funciona",
    afterWhere: "Los puestos vienen de los sistemas de selección de las propias empresas, así que la cobertura es desigual: hoy pocas empresas tienen un empleado verificado y la mayoría no. En las demás, la solicitud espera y llega cuando uno se une.",
    afterCostLabel: "Cuánto cuesta",
    afterCost: "3 referidos gratis cada mes con una tarjeta verificada; las solicitudes extra usan tu saldo.",
    afterLinks: [
      { href: "/pricing", label: "Planes y precios" },
      { href: "/privacy", label: "Privacidad" },
      { href: "/suggest-company", label: "Sugerir una empresa" },
    ],
    rulesLabel: "Reglas justas",
    rules: [
      { id: "verified", label: "Empleados verificados", line: "Solo empleados que verificaron un correo de empresa de ese empleador pueden ver tu solicitud." },
      { id: "private", label: "Privado hasta que aceptan", line: "Tu nombre y tu currículum permanecen privados hasta que un empleado acepta." },
      { id: "unpaid", label: "Quienes refieren no cobran", line: "Quienes refieren nunca reciben dinero ni te piden dinero." },
      { id: "wait", label: "Las solicitudes pueden esperar", line: "Si todavía ningún empleado elegible puede revisar tu solicitud, espera." },
      { id: "noPromise", label: "No garantizado", line: "Los empleados deciden si te refieren. Una solicitud no es un referido garantizado." },
    ],
  },
  goalH1: "Consigue un referido de quien ya está dentro. Empresas donde ya trabaja gente que puede referirte. Los logotipos de empresas de abajo son ilustrativos.",
  costCopy: {
    // D-960000 (MONEY-free-card-claims-landing-locales, D-720000, D-079, D-1259): the locale twin of the English
    // landing cost pair carries the verified-card condition while the production mirror requires it; mirror off is
    // byte-identical to the earlier sentences.
    stepBody: `Mira el costo antes de enviar. Tu solicitud usa un referido del nivel del puesto: primero incluido en tu plan, luego tu cuota gratis mensual${VERIFIED_CARD} y luego uno que hayas comprado.`,
    waitBody: "Un referido solo se usa cuando un empleado verificado puede ver tu solicitud. El cargo se reembolsa si la retiras antes de que alguien la tome, solo si tu saldo o cuota original no ha caducado, terminado o sido revocado y tiene espacio para el reembolso.",
    fairRule: `Un referido solo se usa cuando un empleado verificado puede ver tu solicitud; nada mientras espera. Fuera de la banda de tu plan, solo se aplica tu cuota gratis${FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? ", con una tarjeta verificada" : ""}.`,
  },
  steps: costCopy => [
    { title: "Elige dónde quieres entrar", body: "Mira las empresas con empleados verificados dentro y los puestos para los que puedes pedir un referido." },
    { title: "Solicita con el costo por delante", body: costCopy.stepBody },
    { title: "Un sí abre una conversación", body: "Una solicitud aceptada abre una conversación privada. Un referido es una presentación, nunca una promesa de entrevista o de empleo." },
  ],
  trust: costCopy => [
    { title: "Te lee una persona real de dentro", body: "Cada persona que refiere demuestra su correo de empresa antes de poder ver una sola solicitud.", blue: true },
    { title: "Privado hasta que importa", body: "Tu nombre permanece privado hasta que quien refiere decide abrir la conversación.", blue: false },
    { title: "Nada se gasta mientras espera", body: costCopy.waitBody, blue: false },
  ],
  fairRules: costCopy => [
    "Referir es siempre gratis. Quienes refieren nunca reciben dinero: su ayuda sigue siendo genuina.",
    "Nadie puede comprar un referido. Tú envías una solicitud; un empleado verificado decide por su cuenta y siempre puede declinar.",
    "El proceso del empleador, siempre. Antes de aceptar, quien refiere confirma que referirá solo por el proceso oficial de su empresa y que no aceptará nada a cambio.",
    costCopy.fairRule,
    "Sin promesas de resultado: un referido es una presentación, no una entrevista ni un empleo.",
    "Privado por defecto: tu nombre permanece oculto hasta que alguien acepta referirte.",
  ],
};

/** Guard: the money wording above mirrors the enabled variants in shared/moneyCopy.ts. */
export const LANDING_ES_MONEY_FLAGS = { askNoExpiry: ASK_NO_EXPIRY_ENABLED, referredDeadline: REFERRED_DEADLINE_ENABLED } as const;
