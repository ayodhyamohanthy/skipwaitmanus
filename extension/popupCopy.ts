export type PopupLocale = "en" | "es" | "pt-BR";

export type PopupCopy = {
  documentTitle: string;
  checkingTab: string;
  jobReady: string;
  jobLabel: string;
  jobNote: string;
  primaryLabel: string;
  openingLabel: string;
  openedLabel: string;
  openedAnnouncement: string;
  shortcutHint: string;
  fallbackStatus: string;
  fallbackText: string;
  notAJobStatus: string;
  notAJobText: string;
  rolesStatus: string;
  rolesLabel: string;
  rolesMore: string;
  openAnyway: string;
  searchLink: string;
  privacy: string;
  tabError: string;
  openError: string;
  retry: string;
};

const EN: PopupCopy = {
  documentTitle: "Refer me on SkipWait",
  checkingTab: "Reading this tab…",
  jobReady: "This posting is ready for SkipWait.",
  jobLabel: "Job posting on this tab",
  jobNote: "Review it on SkipWait before anything is sent.",
  primaryLabel: "Request a referral on SkipWait",
  openingLabel: "Opening SkipWait…",
  openedLabel: "Opened on SkipWait",
  openedAnnouncement: "SkipWait opened in a new tab.",
  shortcutHint: "Alt+Shift+R opens Refer me on any job posting.",
  fallbackStatus: "No job link on this tab.",
  fallbackText: "Open any job posting on a company careers site or job board, then click Refer me.",
  notAJobStatus: "This page isn't a job posting.",
  notAJobText: "Open the role you want, then click Refer me.",
  rolesStatus: "roles on this page. Pick the one you mean.",
  rolesLabel: "Roles on this page",
  rolesMore: "more on this page",
  openAnyway: "Open SkipWait with this link anyway",
  searchLink: "Search companies on SkipWait",
  privacy: "Reads this tab's job details when you click. Nothing is stored, and only the link is sent.",
  tabError: "Couldn't read this tab. Close and reopen Refer me, or try again.",
  openError: "Couldn't open SkipWait. Check your connection, then try again.",
  retry: "Try again",
};

const ES: PopupCopy = {
  documentTitle: "Recomiéndame en SkipWait",
  checkingTab: "Leyendo esta pestaña…",
  jobReady: "Esta oferta está lista para SkipWait.",
  jobLabel: "Oferta de empleo en esta pestaña",
  jobNote: "Revísala en SkipWait antes de enviar nada.",
  primaryLabel: "Solicitar una recomendación en SkipWait",
  openingLabel: "Abriendo SkipWait…",
  openedLabel: "Abierto en SkipWait",
  openedAnnouncement: "SkipWait se abrió en una pestaña nueva.",
  shortcutHint: "Alt+Mayús+R abre Recomiéndame en cualquier oferta.",
  fallbackStatus: "No hay un enlace de empleo en esta pestaña.",
  fallbackText: "Abre cualquier oferta en la web de carreras de una empresa o en un portal de empleo y pulsa Recomiéndame.",
  notAJobStatus: "Esta página no es una oferta de empleo.",
  notAJobText: "Abre la oferta que quieres y pulsa Recomiéndame.",
  rolesStatus: "ofertas en esta página. Elige la que quieres.",
  rolesLabel: "Ofertas en esta página",
  rolesMore: "más en esta página",
  openAnyway: "Abrir SkipWait con este enlace igualmente",
  searchLink: "Buscar empresas en SkipWait",
  privacy: "Lee los datos de la oferta de esta pestaña cuando haces clic. No se guarda nada y solo se envía el enlace.",
  tabError: "No se pudo leer esta pestaña. Cierra y vuelve a abrir Recomiéndame, o inténtalo de nuevo.",
  openError: "No se pudo abrir SkipWait. Comprueba tu conexión e inténtalo de nuevo.",
  retry: "Intentar de nuevo",
};

const PT_BR: PopupCopy = {
  documentTitle: "Indique-me no SkipWait",
  checkingTab: "Lendo esta aba…",
  jobReady: "Esta vaga está pronta para o SkipWait.",
  jobLabel: "Vaga de emprego nesta aba",
  jobNote: "Revise no SkipWait antes que algo seja enviado.",
  primaryLabel: "Pedir uma indicação no SkipWait",
  openingLabel: "Abrindo o SkipWait…",
  openedLabel: "Aberto no SkipWait",
  openedAnnouncement: "O SkipWait abriu em uma nova aba.",
  shortcutHint: "Alt+Shift+R abre o Indique-me em qualquer vaga.",
  fallbackStatus: "Nenhum link de vaga nesta aba.",
  fallbackText: "Abra qualquer vaga no site de carreiras de uma empresa ou em um site de empregos e clique em Indique-me.",
  notAJobStatus: "Esta página não é uma vaga.",
  notAJobText: "Abra a vaga que você quer e clique em Indique-me.",
  rolesStatus: "vagas nesta página. Escolha a que você quer.",
  rolesLabel: "Vagas nesta página",
  rolesMore: "mais nesta página",
  openAnyway: "Abrir o SkipWait com este link mesmo assim",
  searchLink: "Buscar empresas no SkipWait",
  privacy: "Lê os dados da vaga desta aba quando você clica. Nada é armazenado e só o link é enviado.",
  tabError: "Não foi possível ler esta aba. Feche e reabra o Indique-me, ou tente novamente.",
  openError: "Não foi possível abrir o SkipWait. Verifique sua conexão e tente novamente.",
  retry: "Tentar novamente",
};

export function localeFor(language: string | null | undefined): PopupLocale {
  const tag = (language ?? "").trim().toLowerCase();
  if (tag === "es" || tag.startsWith("es-") || tag.startsWith("es_")) return "es";
  if (tag === "pt" || tag.startsWith("pt-") || tag.startsWith("pt_")) return "pt-BR";
  return "en";
}

export function popupCopy(language: string | null | undefined): PopupCopy {
  switch (localeFor(language)) {
    case "es": return ES;
    case "pt-BR": return PT_BR;
    default: return EN;
  }
}
