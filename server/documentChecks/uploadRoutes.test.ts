import { createCipheriv, randomBytes } from "node:crypto";
import express from "express";
import sharp from "sharp";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { dataUrlToBuffer, sanitizeDocumentName } from "../documentUpload";
import { pdfFixture } from "../fixtures/documents/pdf";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps as Deps } from "../privateReferralRoutes";

type Session = NonNullable<Awaited<ReturnType<NonNullable<Deps["getResumeUploadSession"]>>>>;
type Attachment = Awaited<ReturnType<Deps["getAccessibleReferralAttachment"]>>;
const routes = ["json", "raw", "opaque", "chunks"] as const;
const account = { id: 12, openId: "test-seeker" };
const sessionPath = "/api/documents/uploads/test-upload";
const marker = pdfFixture({ dictionary: "/JavaScript null" });
const protectedPdf = pdfFixture({ protectedFile: true });

function transport(bytes: Buffer) {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  return {
    encryptedContent: Buffer.concat([cipher.update(bytes), cipher.final(), cipher.getAuthTag()]).toString("base64"),
    encryptionKey: key.toString("base64"), initializationVector: iv.toString("base64"),
  };
}

function photo() {
  return sharp({ create: { width: 8, height: 6, channels: 3, background: "white" } })
    .withExif({ IFD0: { ImageDescription: "synthetic metadata" } }).jpeg().toBuffer();
}

function harness(uploadActiveContentCheck?: boolean) {
  const app = express();
  app.use(express.json());
  const fragments = new Map<string, Buffer>();
  let session: Session | undefined;
  let attachment: Attachment;
  const unused = (): never => { throw new Error("Unexpected upload dependency"); };
  const put = vi.fn<Deps["storagePut"]>(async key => ({ key }));
  const create = vi.fn<Deps["createReferralAttachment"]>(async (_owner, input) => ({ id: 44, ...input }));
  const read = vi.fn<Deps["getAccessibleReferralAttachment"]>(async () => attachment);
  const claim = vi.fn<NonNullable<Deps["claimResumeUploadFinalization"]>>().mockResolvedValue({ outcome: "claimed" });
  const complete = vi.fn<NonNullable<Deps["completeResumeUploadSession"]>>(async (ownerId, id, _lease, input) => {
    if (!session || session.id !== id) throw new Error("Missing session");
    attachment = { id: 44, ownerId, ...input };
    session = { ...session, status: "completed", attachmentId: attachment.id, chunks: [] };
    return { id: attachment.id, ...input };
  });
  const deps: Deps = {
    ...(uploadActiveContentCheck === undefined ? {} : { uploadActiveContentCheck }),
    resolveIdentity: async req => req.header("x-test-user") === "seeker" ? { account } : undefined,
    dataUrlToBuffer, sanitizeDocumentName, storageGetSignedUrl: unused,
    storagePut: async (key, data, mime) => {
      if (!key.includes("/staging/")) return put(key, data, mime);
      fragments.set(key, data);
      return { key };
    },
    storageGetBytes: async key => fragments.get(key),
    createReferralAttachment: create, getAccessibleReferralAttachment: read,
    createResumeUploadSession: async (_owner, input) => {
      session = { ...input, id: "test-upload", status: "active", attachmentId: null, receivedSize: 0, nextChunkIndex: 0, chunks: [] };
      return { id: session.id };
    },
    getResumeUploadSession: async (owner, id) => owner === account.id && session?.id === id ? session : undefined,
    appendResumeUploadChunk: async (_owner, input) => {
      if (!session) throw new Error("Missing session");
      session.chunks.push(input);
      session.receivedSize += input.byteSize;
      return { nextChunkIndex: ++session.nextChunkIndex, receivedSize: session.receivedSize, alreadyStored: false };
    },
    claimResumeUploadFinalization: claim, completeResumeUploadSession: complete,
    saveVerifiedWorkEmail: unused, createCompanyReferralRequest: unused, listCompanyReferralInbox: unused,
    claimCompanyReferralRequest: unused, getClaimedCompanyReferralDetail: unused,
    extendReferredDeadlineTx: unused, stepBackFromReferral: unused, confirmReferredBySeeker: unused,
    lapseReferredTx: unused, listPublicCompanyOpportunities: unused, publishCompanyOpportunity: unused,
  };
  registerPrivateReferralRoutes(app, deps);
  const post = (path: string) => request(app).post(path).set("x-test-user", "seeker");
  const finish = () => post(`${sessionPath}/complete`).send({});
  async function send(route: typeof routes[number], bytes: Buffer, mimeType = "application/pdf") {
    const fileName = mimeType === "application/pdf" ? "resume.pdf" : "resume.jpg";
    const file = { fileName, mimeType };
    if (route === "raw") return post("/api/documents/raw").set("Content-Type", mimeType).set("X-Resume-Filename", fileName).send(bytes);
    if (route === "json") return post("/api/documents").send({ ...file, dataUrl: `data:${mimeType};base64,${bytes.toString("base64")}` });
    if (route === "opaque") return post("/api/documents/opaque").send({ ...file, ...transport(bytes) });
    await post("/api/documents/uploads").send({ ...file, fileSize: bytes.length }).expect(201);
    const split = Math.floor(bytes.length / 2);
    for (const [chunkIndex, chunk] of [bytes.subarray(0, split), bytes.subarray(split)].entries()) {
      await post(`${sessionPath}/chunks`).send({ chunkIndex, ...transport(chunk) }).expect(200);
    }
    return finish();
  }
  return { send, finish, put, create, complete, read };
}

describe.each(routes)("%s private upload", route => {
  it.each([
    { kind: "dictionary marker", bytes: marker, error: "This file has macros or scripts. Save it as a plain PDF and upload again." },
    { kind: "password", bytes: protectedPdf, error: /^Remove the password and upload again\.?$/ },
  ])("returns the $kind fix before permanent storage", async ({ bytes, error }) => {
    const { send, put, create, complete } = harness(true);
    const response = await send(route, bytes);
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(error);
    expect(put).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it("stores a readable metadata-free image and reports the stored byte count", async () => {
    const { send, put, create, complete } = harness(true);
    const original = await photo();
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const response = await send(route, original, "image/jpeg");
    expect(response.status).toBe(201);
    expect(put).toHaveBeenCalledTimes(1);
    const [fileKey, stored, mimeType] = put.mock.calls[0];
    expect(mimeType).toBe("image/jpeg");
    expect(stored.length).toBeLessThan(original.length);
    const metadata = await sharp(stored).metadata();
    expect(metadata).toMatchObject({ format: "jpeg", width: 8, height: 6 });
    expect(metadata.exif).toBeUndefined();
    const file = { fileName: "resume.jpg", mimeType, fileSize: stored.length };
    if (route === "chunks") {
      expect(complete).toHaveBeenCalledWith(account.id, "test-upload", expect.any(String), { ...file, fileKey });
    } else {
      expect(create).toHaveBeenCalledWith(account.id, { ...file, fileKey });
    }
    expect(response.body).toEqual({ id: 44, ...file, url: "/api/documents/44" });
  });

  it("checks the file by default when the switch is omitted", async () => {
    const { send, put } = harness();
    const response = await send(route, marker);
    expect(response.status).toBe(400);
    expect(put).not.toHaveBeenCalled();
  });

  it("keeps the original bytes when the switch is explicitly off", async () => {
    const { send, put } = harness(false);
    const response = await send(route, marker);
    expect(response.status).toBe(201);
    expect(put).toHaveBeenCalledWith(expect.any(String), marker, "application/pdf");
  });
});

describe("chunk completion replay", () => {
  it("returns the same owner attachment and normalized size without another write", async () => {
    const { send, finish, read, put, complete } = harness(true);
    const first = await send("chunks", await photo(), "image/jpeg");
    expect(first.status).toBe(201);
    const replay = await finish().expect(201);
    expect(read).toHaveBeenCalledWith(account.id, 44);
    expect(replay.body).toEqual(first.body);
    expect(replay.body.fileSize).toBe(put.mock.calls[0][1].length);
    expect(put).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it.each(["missing", "different owner"])("refuses an attachment with %s on replay", async kind => {
    const { send, finish, read, put, complete } = harness(true);
    expect((await send("chunks", await photo(), "image/jpeg")).status).toBe(201);
    read.mockResolvedValueOnce(kind === "missing" ? undefined : {
      id: 44, ownerId: account.id + 1, fileName: "other.jpg", mimeType: "image/jpeg", fileSize: 100,
    });
    await finish().expect(404);
    expect(read).toHaveBeenCalledWith(account.id, 44);
    expect(put).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
