import { createInviteUnfurlPage, type InviteUnfurlPageEnv } from "../../../shared/inviteUnfurlPage";

export const onRequest: PagesFunction<InviteUnfurlPageEnv> = createInviteUnfurlPage("refer");
