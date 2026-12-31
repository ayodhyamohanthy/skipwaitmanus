// I18N-install-locale: the home-screen offer is chrome on every phone page - it appears on /es and
// /pt-br as well as on English pages - and every one of its words was an English module constant.
// The copy lives here, keyed by the route's locale through the same hook the consent banner reads
// (which falls back to the pathname because both mount outside the route's providers).
import { useLandingLocaleCode } from "@/lib/landingLocaleCode";
import type { CookieLocale } from "@shared/cookieCopy";

export type InstallCopy = {
  /** The bar's accessible name: the full sentence, so nothing is lost to a screen reader. */
  barLabel: string;
  /** The bar's visible label, short enough not to truncate beside Add and Close at 360. */
  barText: string;
  addLabel: string;
  addButton: string;
  closeLabel: string;
  sheetTitle: string;
  sheetBody: string;
  iosShareStep: string;
  iosAddStep: string;
  androidConfirm: string;
  opening: string;
  useMenu: string;
  failed: string;
  done: string;
  notNow: string;
};

const EN: InstallCopy = {
  barLabel: "Save SkipWait to your home screen",
  barText: "Save to home screen",
  addLabel: "Add to home screen",
  addButton: "Add",
  closeLabel: "Close",
  sheetTitle: "Keep SkipWait one tap away",
  sheetBody: "Add SkipWait to your home screen to return to your referrals.",
  iosShareStep: "Tap Share in Safari’s toolbar.",
  iosAddStep: "Choose Add to Home Screen, then Add.",
  androidConfirm: "Your browser will ask you to confirm.",
  opening: "Opening installation…",
  useMenu: "Use your browser’s menu to install later.",
  failed: "Installation didn’t open. You can add SkipWait later from your browser’s menu.",
  done: "Done",
  notNow: "Not now",
};

const ES: InstallCopy = {
  barLabel: "Guarda SkipWait en tu pantalla de inicio",
  barText: "Guardar en inicio",
  addLabel: "Añadir a pantalla de inicio",
  addButton: "Añadir",
  closeLabel: "Cerrar",
  sheetTitle: "Ten SkipWait a un toque",
  sheetBody: "Añade SkipWait a tu pantalla de inicio para volver a tus solicitudes.",
  iosShareStep: "Toca Compartir en la barra de Safari.",
  iosAddStep: "Elige Añadir a pantalla de inicio y luego Añadir.",
  androidConfirm: "Tu navegador te pedirá que confirmes.",
  opening: "Abriendo la instalación…",
  useMenu: "Usa el menú de tu navegador para instalarlo más tarde.",
  failed: "La instalación no se abrió. Puedes añadir SkipWait más tarde desde el menú de tu navegador.",
  done: "Listo",
  notNow: "Ahora no",
};

const PT_BR: InstallCopy = {
  barLabel: "Salve o SkipWait na tela inicial",
  barText: "Salvar na tela inicial",
  addLabel: "Adicionar à tela inicial",
  addButton: "Adicionar",
  closeLabel: "Fechar",
  sheetTitle: "Deixe o SkipWait a um toque",
  sheetBody: "Adicione o SkipWait à tela inicial para voltar às suas solicitações.",
  iosShareStep: "Toque em Compartilhar na barra do Safari.",
  iosAddStep: "Escolha Adicionar à Tela Inicial e depois Adicionar.",
  androidConfirm: "Seu navegador vai pedir que você confirme.",
  opening: "Abrindo a instalação…",
  useMenu: "Use o menu do navegador para instalar depois.",
  failed: "A instalação não abriu. Você pode adicionar o SkipWait depois pelo menu do navegador.",
  done: "Concluído",
  notNow: "Agora não",
};

export const INSTALL_COPY: Record<CookieLocale, InstallCopy> = { en: EN, es: ES, "pt-BR": PT_BR };

export function useInstallCopy(): InstallCopy {
  return INSTALL_COPY[useLandingLocaleCode()];
}
