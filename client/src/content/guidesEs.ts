/**
 * Spanish guides under /es. Same verified facts as their English twins in
 * @client/src/content/guides, translated into simple Spanish, with no new claims.
 * Kept out of GUIDES on purpose: GUIDES drives English-only rules and tests.
 * Titles, descriptions and hreflang pairs live in @shared/publicRoutes.
 * Fixed glossary: "referral" is always "referido"; the brand skipwait.me is never translated.
 */
import type { Guide } from "./guides";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "../../../shared/planFamily";

/** MONEY-free-card-claims (D-150000, D-079): the verified-card condition every free-allowance claim carries while the production mirror requires it. */
const VERIFIED_CARD = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " con una tarjeta verificada" : "";

export type SpanishGuide = Guide & { readonly lang: "es"; readonly twin: string };

/** Visible labels on a Spanish guide page. The page chrome (header, sign in) stays English. */
export const ES_LABELS = {
  faqHeading: "Preguntas frecuentes",
  relatedHeading: "Sigue leyendo",
  relatedLabel: "Otra guía",
} as const;

const ES_HOW_TO_ASK: SpanishGuide = {
  lang: "es",
  twin: "/how-to-ask-for-a-referral",
  route: "/es/como-pedir-un-referido",
  summary: "Cinco pasos para pedir un referido de trabajo con educación, con qué enviar y cuándo dar seguimiento.",
  intro:
    "Pedir un referido es pedir un pequeño favor a alguien que no te debe nada. Sigue estos pasos y le resultará fácil decir que sí, y cómodo decir que no.",
  sections: [
    {
      heading: "¿Cómo le pides a alguien que te refiera en su empresa?",
      paragraphs: [
        "Envía un mensaje corto que nombre un solo puesto, incluya el enlace del empleo, dé una razón por la que encajas, adjunte tu currículum y deje claro que puede decir que no.",
        "Eso es todo lo que hay que pedir. Los pasos siguientes muestran cómo hacer cada parte, y [Plantilla de mensaje para pedir un referido](/referral-request-message-template) tiene un texto que puedes copiar.",
      ],
    },
    {
      heading: "¿Qué puesto conviene pedir primero?",
      paragraphs: [
        "Busca una vacante abierta que de verdad quieras y a la que aplicarías de todos modos. Lee la oferta y anota dos o tres cosas de tu experiencia que coincidan. Una petición para un puesto concreto es mucho más fácil de atender que una petición general de ayuda para encontrar trabajo.",
      ],
    },
    {
      heading: "¿A quién conviene pedírselo?",
      paragraphs: ["Necesitas a alguien que trabaje en la empresa, idealmente cerca del equipo que está contratando."],
      points: [
        "Amigos, antiguos compañeros de trabajo o de estudios y exalumnos que trabajen ahí.",
        "Personas que ya conoces un poco de comunidades, eventos o proyectos de código abierto.",
        "Un empleado verificado al que llegues a través de un servicio de referidos, si no conoces a nadie.",
      ],
    },
    {
      heading: "¿Qué debe decir el mensaje?",
      paragraphs: [
        "Nombra el puesto, incluye el enlace del empleo, da una razón por la que encajas, adjunta tu currículum y di con claridad que no pasa nada si dice que no. Hay una versión lista para editar en [Plantilla de mensaje para pedir un referido](/referral-request-message-template).",
        "Envíalo por el canal que esa persona ya usa contigo. Con alguien cercano puede ser un mensaje de texto o un correo. Con un contacto más débil, un mensaje corto por LinkedIn funciona.",
      ],
    },
    {
      heading: "¿Cómo facilitas que diga que sí?",
      paragraphs: ["El empleado suele tener que hacer varias cosas para referirte, así que quita todos los pasos que puedas."],
      points: [
        "Dale el enlace del empleo y el nombre exacto del puesto.",
        "Adjunta un currículum actualizado.",
        "Ofrece un resumen de dos líneas que pueda pegar en el formulario de referidos de la empresa.",
        "Aplica también por la vía oficial, si la empresa lo pide, para que el referido tenga a qué asociarse.",
      ],
    },
    {
      heading: "¿Primero pido el referido o primero aplico?",
      paragraphs: [
        "Revisa cómo maneja la empresa los referidos y, si no estás seguro, aplica a la vacante oficial y pide el referido en la misma semana. Un referido suele asociarse a una solicitud para ese puesto concreto.",
        "Pregunta al empleado qué prefiere. Algunas empresas quieren primero la solicitud, y otras dejan que el empleado envíe el referido y luego te piden aplicar.",
      ],
    },
    {
      heading: "¿Cuándo dar seguimiento y cuántas veces?",
      paragraphs: [
        "Si no recibes respuesta, un seguimiento corto después de unos 3 días es razonable. Si dice que no o guarda silencio, da las gracias y pasa a otra persona.",
        "Si te refiere, agradece de inmediato y manténlo al tanto. Un referido es una presentación, nunca una promesa de entrevista o de empleo, así que agradece el resultado sea cual sea.",
      ],
    },
    {
      heading: "Una forma de pedirlo sin tener un contacto",
      paragraphs: [
        `En skipwait.me puedes enviar una solicitud de referido privada para un puesto concreto. Solo la ven empleados verificados de esa empresa, tu nombre permanece oculto hasta que un empleado acepta referirte, los empleados que refieren nunca reciben dinero y un empleado verificado siempre puede declinar. Tienes 3 referidos gratis cada mes${VERIFIED_CARD}, y el costo se muestra antes de enviar. Lee qué es skipwait.me en [Qué es skipwait.me](/what-is-skipwait).`,
      ],
    },
  ],
  faq: [
    { question: "¿Está bien pedirle un referido a un desconocido?", answer: "Puede estarlo, si el mensaje es corto, concreto y fácil de declinar. Una solicitud privada a través de un servicio de referidos evita el mensaje en frío." },
    { question: "¿Cómo pido un referido con educación?", answer: "Nombra un solo puesto, incluye el enlace, di por qué encajas, adjunta tu currículum y deja claro que puede decir que no. Luego agradece decida lo que decida." },
    { question: "¿Debo aplicar antes de pedir un referido?", answer: "Revisa el proceso de la empresa. Muchas piden que apliques por su sitio para poder asociar el referido a tu solicitud. Pregunta al empleado qué prefiere y, si tienes dudas, aplica y pide en la misma semana." },
    { question: "¿Y si la respuesta es no?", answer: "Da las gracias y sigue adelante. Un empleado puede no poder referir por las reglas de su empresa, y un no dice muy poco sobre ti." },
  ],
};

const ES_CHOOSING: SpanishGuide = {
  lang: "es",
  twin: "/choosing-a-job-referral-platform",
  route: "/es/elegir-plataforma-de-referidos",
  summary: "Cuatro comprobaciones, cinco señales de alerta y una plantilla de comparación para rellenar por cada servicio.",
  intro:
    "Las diferencias entre estos servicios casi nunca están en la página de precios. Están en cuatro cosas que puedes comprobar tú mismo en unos diez minutos, sin enviar tu currículum a nadie.",
  sections: [
    {
      heading: "Comprobación 1: ¿el revisor trabaja de verdad en la empresa?",
      paragraphs: [
        "Esta es la comprobación que decide si el producto funciona. Si las personas que revisan tu solicitud no están vinculadas al dominio del empleador, nadie te está avalando y has pagado por un portal de empleo con pasos extra.",
        "Tres enfoques comunes, en orden descendente de lo que demuestran: un código de un solo uso enviado a un correo de la empresa, que vincula a una persona con un dominio; una conexión de LinkedIn, que prueba que alguien tuvo un empleo en algún momento y puede ser falsa o estar desactualizada; un empleador y un cargo declarados por la propia persona, que solo prueban que alguien los escribió.",
      ],
    },
    {
      heading: "Comprobación 2: ¿qué se ve, y quién lo ve?",
      paragraphs: [
        "El mismo producto puede mostrar a tu empleador que aplicaste en el momento en que lo envías, o no mostrarle nada hasta que un revisor acepta. Averigua cuál de las dos contratas antes de subir un currículum.",
        "Tres cosas por establecer. ¿Ve tu empleador tu nombre y tu currículum al enviar, o solo si un revisor acepta? ¿Ve el revisor tu correo y tu teléfono, o solo el trabajo que adjuntaste? ¿Y pueden otros empleados de esa empresa ver solicitudes destinadas a un equipo concreto?",
      ],
    },
    {
      heading: "Comprobación 3: ¿cuándo se mueve el dinero de verdad?",
      paragraphs: [
        "La mayoría de estos servicios no cobran igual, y la diferencia está por completo en el momento del cobro.",
        "Un crédito reservado al enviar y gastado solo cuando un empleado toma tu solicitud se comporta de forma muy distinta a uno gastado al enviar. Si nadie toma nunca tus solicitudes, el segundo modelo se ha quedado tu dinero sin darte nada a cambio. Averigua en cuál estás, revisa por escrito el plazo de reembolso y comprueba si los créditos sin usar caducan.",
      ],
    },
    {
      heading: "Comprobación 4: ¿puedes echarte atrás?",
      paragraphs: [
        "Antes de subir un currículum, averigua qué pasa con él. ¿Puedes retirar una solicitud que nadie ha tomado? ¿Puedes borrar el documento después de enviarlo? ¿Puedes pedir una copia de lo que el servicio guarda sobre ti?",
        "Un servicio que no puede borrar tu currículum cuando lo pides te está diciendo cómo lo tratará después de que te vayas.",
      ],
    },
    {
      heading: "Señales de alerta",
      paragraphs: [
        "Estos son los patrones que aparecen en servicios que no hacen realmente lo que describen.",
      ],
      points: [
        "Una entrevista garantizada, o una tasa de éxito declarada para una solicitud individual. Nadie puede prometer ninguna de las dos.",
        "\"Nuestro empleado enviará tu solicitud por ti\" sin nombrar ningún dominio de empresa.",
        "Un precio difícil de encontrar hasta que ya estás dentro del pago.",
        "Sin operador, sin dirección y sin una persona con nombre detrás de la página de la empresa.",
        "Un modelo en el que se avisa a tu empleador de que aplicaste, vendido como función de privacidad.",
      ],
    },
    {
      heading: "Una comparación que puedes rellenar",
      paragraphs: [
        "Anota estas cinco respuestas para cada servicio que consideres, una al lado de otra. El servicio con las respuestas más claras es casi siempre el primero que conviene probar, cueste lo que cueste.",
      ],
      points: [
        "¿Cómo se vincula un revisor con el empleador?",
        "¿Ve mi empleador mi solicitud antes de que alguien la acepte?",
        "¿Qué ve exactamente un revisor?",
        "¿Cuándo se consume un crédito y cuál es el plazo de reembolso?",
        "¿Puedo retirar una solicitud no tomada y borrar mi currículum?",
      ],
    },
    {
      heading: "¿Cómo maneja skipwait.me estas cuestiones?",
      paragraphs: [
        `En skipwait.me el correo de trabajo del empleado que refiere se verifica. Tu nombre y tu currículum permanecen ocultos hasta que un empleado acepta referirte. Los empleados que refieren nunca reciben dinero. Cada mes tienes 3 referidos gratis${VERIFIED_CARD}, y el precio se muestra antes de enviar. No hay garantía de referido ni de entrevista. Escribe las respuestas a estas cuatro comprobaciones para cada servicio, una al lado de otra, y prueba primero la que tenga las respuestas más claras.`,
      ],
    },
  ],
  faq: [
    { question: "¿Qué debo revisar antes de registrarme en una plataforma de referidos?", answer: "Cuatro cosas: cómo se vincula un revisor con el empleador, si el empleador ve tu solicitud antes de que alguien la acepte, cuándo se consume un crédito y cuál es el plazo de reembolso, y si puedes retirar una solicitud no tomada y borrar tu currículum." },
    { question: "¿Cómo sé si un servicio de referidos tiene empleados de verdad en la empresa?", answer: "Busca una verificación vinculada al dominio de correo del empleador, como un código de un solo uso enviado a una dirección de trabajo. Una conexión de LinkedIn o un cargo declarado no prueban que la persona trabaje ahí hoy." },
    { question: "¿Es normal que un servicio de referidos cobre por solicitud?", answer: "Sí. El detalle que importa es el momento: un crédito que no cuesta nada hasta que un empleado verificado puede ver tu solicitud, que vuelve si retiras antes de que la tomen y que solo se gasta cuando un empleado la toma es un producto distinto de uno gastado al enviar. Revisa el plazo de reembolso antes de empezar a enviar solicitudes." },
  ],
};

export const ES_GUIDES: readonly SpanishGuide[] = [ES_HOW_TO_ASK, ES_CHOOSING];

const ES_BY_ROUTE: ReadonlyMap<string, SpanishGuide> = new Map(ES_GUIDES.map(guide => [guide.route, guide]));

export function spanishGuideFor(path: string): SpanishGuide | undefined {
  return ES_BY_ROUTE.get(path);
}
