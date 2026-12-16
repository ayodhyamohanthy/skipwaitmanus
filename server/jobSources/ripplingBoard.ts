import type { BoardIo, BoardProbe } from "../discoveredJobBoards";
import { z } from "zod";
import { parseRipplingJobs, type CareerBoard } from "./careerJson";
import { permittedCareerRead } from "./careerRead";

const detailSchema = z.object({
  uuid: z.string().min(1), companyName: z.string().min(1).max(300), unlistedFromSearch: z.boolean(),
  board: z.object({ slug: z.string().min(1), companyName: z.string().optional(), boardURL: z.string().url().nullable().optional(), isTest: z.boolean().optional() }),
});
export async function ripplingBoard(io: BoardIo, payload: unknown, token: string): Promise<CareerBoard | BoardProbe> {
  const jobs = parseRipplingJobs(payload);
  const first = jobs[0];
  // No name is asserted from an empty list; an official inbound link can still prove that empty board.
  if (!first) return { jobs };
  const id = z.string().uuid().parse(first.externalId);
  const url = `https://ats.rippling.com/api/v1/board/${token}/jobs/${id}`;
  const response = await permittedCareerRead(io, url, "json");
  if (!response.ok || !("payload" in response)) return { status: "failed", reason: "evidence_unavailable" };
  const detail = detailSchema.parse(response.payload);
  if (detail.uuid !== id || detail.board.slug !== token || detail.unlistedFromSearch || detail.board.isTest) return { status: "failed", reason: "invalid_board_evidence" };
  return { name: detail.companyName, website: detail.board.boardURL ?? undefined, jobs };
}
