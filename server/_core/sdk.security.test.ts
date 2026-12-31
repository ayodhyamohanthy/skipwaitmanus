import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const revocations = vi.hoisted(() => ({
 chains: new Set<string>(),
 isSessionChainRevoked: vi.fn<(chain: string) => Promise<boolean>>(),
 revokeSessionChain: vi.fn<(input: { sessionChainId: string; userId: number; revokedAt: Date }) => Promise<void>>(),
}));
vi.mock('./sessionRevocations', () => revocations);
const mocks=vi.hoisted(()=>({getUserByOpenId:vi.fn(),revokeUserSessions:vi.fn()}));
const {getUserByOpenId,revokeUserSessions}=mocks;
vi.mock('../db',()=>mocks);
vi.mock('./env',()=>({ENV:{cookieSecret:'test-secret-at-least-32-characters-long',appId:'skipwait-app'}}));
import {sdk, SessionStoreUnavailableError} from './sdk';
import {SignJWT} from 'jose';
const key=new TextEncoder().encode('test-secret-at-least-32-characters-long');
beforeEach(() => {
 getUserByOpenId.mockReset(); revokeUserSessions.mockReset();
 getUserByOpenId.mockResolvedValue({ id: 7, sessionsValidAfter: new Date(0) });
 revocations.chains.clear();
 revocations.isSessionChainRevoked.mockReset().mockImplementation(async chain => revocations.chains.has(chain));
 revocations.revokeSessionChain.mockReset().mockImplementation(async input => { revocations.chains.add(input.sessionChainId); });
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
describe('session claims and revocation',()=>{
 it('accepts configured claims and limits access TTL to 365 days',async()=>{const token=await sdk.createSessionToken('user-1',{name:'User',expiresInMs:730*86400_000});expect(await sdk.verifySession(token)).toMatchObject({openId:'user-1',appId:'skipwait-app'});const [,p]=token.split('.');const body=JSON.parse(Buffer.from(p,'base64url').toString());expect(body.exp-body.iat).toBe(365*86400)});
 it.each([['wrong issuer',{iss:'wrong',aud:'skipwait-web',appId:'skipwait-app'}],['wrong audience',{iss:'https://skipwait.me',aud:'wrong',appId:'skipwait-app'}],['wrong app',{iss:'https://skipwait.me',aud:'skipwait-web',appId:'wrong'}]])('rejects %s',async(_,c)=>{const now=Math.floor(Date.now()/1000);const t=await new SignJWT({openId:'user-1',appId:c.appId}).setProtectedHeader({alg:'HS256'}).setIssuer(c.iss).setAudience(c.aud).setSubject('user-1').setIssuedAt(now).setJti('x').setExpirationTime(now+60).sign(key);expect(await sdk.verifySession(t)).toBeNull()});
 it('refuses to mint a session for a suspended account',async()=>{getUserByOpenId.mockResolvedValue({suspended:true,sessionsValidAfter:new Date(0)});await expect(sdk.createSessionToken('user-1')).rejects.toThrow('ACCOUNT_NOT_ACTIVE')});
 it('fails issuance when suspension races token signing',async()=>{getUserByOpenId.mockResolvedValueOnce({suspended:false,sessionsValidAfter:new Date(0)}).mockResolvedValueOnce({suspended:true,sessionsValidAfter:new Date(1)});await expect(sdk.createSessionToken('user-1')).rejects.toThrow('ACCOUNT_NOT_ACTIVE')});
 it('rejects tokens issued before sessionsValidAfter',async()=>{const token=await sdk.createSessionToken('user-1');getUserByOpenId.mockResolvedValue({sessionsValidAfter:new Date(Date.now()+1000)});expect(await sdk.verifySession(token)).toBeNull()});
 it('accepts a token issued in the same database timestamp second',async()=>{vi.useFakeTimers();try{vi.setSystemTime(new Date('2026-09-19T00:00:00.900Z'));const token=await sdk.createSessionToken('user-1');getUserByOpenId.mockResolvedValue({sessionsValidAfter:new Date('2026-09-19T00:00:00.999Z')});expect(await sdk.verifySession(token)).toMatchObject({openId:'user-1'});}finally{vi.useRealTimers();}});
 it('does not revoke sessions using a forged logout cookie',async()=>{
  const token=await new SignJWT({openId:'victim',appId:'skipwait-app'}).setProtectedHeader({alg:'HS256'}).setIssuer('https://skipwait.me').setAudience('skipwait-web').setSubject('victim').setIssuedAt().setJti('forged').setExpirationTime('30m').sign(new TextEncoder().encode('attacker-controlled-key'));
  await sdk.revokeSession(token);
  expect(revokeUserSessions).not.toHaveBeenCalled();
 });
 it('revokes only the verified chain on logout', async () => {
  const token = await sdk.createSessionToken('user-1');
  const session = await sdk.verifySession(token);
  await expect(sdk.revokeSession(token)).resolves.toEqual(session);
  expect(revokeUserSessions).not.toHaveBeenCalled();
  expect(revocations.revokeSessionChain).toHaveBeenCalledWith({ sessionChainId: session?.ssid, userId: 7, revokedAt: expect.any(Date) });
 });
 it('carries a hosted session id round trip and ignores anything that is not one',async()=>{
  expect((await sdk.verifySession(await sdk.createSessionToken('user-1',{sid:'session_ABC123'})))?.sid).toBe('session_ABC123');
  expect((await sdk.verifySession(await sdk.createSessionToken('user-1',{sid:'not-a-session'})))?.sid).toBeUndefined();
  expect((await sdk.verifySession(await sdk.createSessionToken('user-1')))?.sid).toBeUndefined();
 });
});
describe('sliding renewal (365-day idle, renewed daily; D-437)',()=>{
 const old=(ageSec:number)=>{const iat=Math.floor(Date.now()/1000)-ageSec;return new SignJWT({openId:'user-1',appId:'skipwait-app',name:'User'}).setProtectedHeader({alg:'HS256',typ:'JWT'}).setIssuer('https://skipwait.me').setAudience('skipwait-web').setSubject('user-1').setIssuedAt(iat).setJti('j'+ageSec).setExpirationTime(iat+30*86400).sign(key)};
 it('does not renew a fresh session and does no DB read',async()=>{const t=await old(60);expect(await sdk.renewSessionIfDue(t)).toBeNull();expect(getUserByOpenId).not.toHaveBeenCalled()});
 it('renews a legacy session older than a day into a new 365-day token',async()=>{const t=await old(2*86400);const n=await sdk.renewSessionIfDue(t);expect(n).toBeTruthy();expect(n).not.toBe(t);if(!n)throw new Error('Expected renewed legacy session');const body=JSON.parse(Buffer.from(n.split('.')[1],'base64url').toString());expect(body.exp-body.iat).toBe(365*86400);expect(await sdk.verifySession(n)).toMatchObject({openId:'user-1'})});
 it('never renews a revoked, suspended or expired session',async()=>{getUserByOpenId.mockResolvedValue({sessionsValidAfter:new Date()});expect(await sdk.renewSessionIfDue(await old(2*86400))).toBeNull();getUserByOpenId.mockResolvedValue({sessionsValidAfter:new Date(0),suspended:true});expect(await sdk.renewSessionIfDue(await old(2*86400))).toBeNull();expect(await sdk.renewSessionIfDue(await old(31*86400))).toBeNull();expect(await sdk.renewSessionIfDue('garbage')).toBeNull()});
});

const legacyCookie = (openId = 'user-1', jti = 'legacy-cookie', ssid?: string | null) => {
 const iat = Math.floor(Date.now() / 1000) - 2 * 86400;
 return new SignJWT({ openId, appId: 'skipwait-app', sid: 'session_LEGACY', amr: 'work_email_otp', auth_time: 1700000000, ...(ssid === undefined ? {} : { ssid }) })
  .setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setIssuer('https://skipwait.me').setAudience('skipwait-web')
  .setSubject(openId).setIssuedAt(iat).setJti(jti).setExpirationTime(iat + 30 * 86400).sign(key);
};

describe('legacy chains and recoverable logout', () => {
 it('derives one frozen-schema UUID per verified legacy subject/jti and carries it through renewal', async () => {
  const token = await legacyCookie();
  const first = await sdk.verifySession(token);
  const repeated = await sdk.verifySession(token);
  expect(first?.ssid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(repeated?.ssid).toBe(first?.ssid);
  expect((await sdk.verifySession(await legacyCookie('user-2')))?.ssid).not.toBe(first?.ssid);
  expect((await sdk.verifySession(await legacyCookie('user-1', 'other-cookie')))?.ssid).not.toBe(first?.ssid);
  const renewed = await sdk.renewSessionIfDue(token);
  expect(await sdk.verifySession(renewed)).toMatchObject({ ssid: first?.ssid, sid: 'session_LEGACY', amr: 'work_email_otp', authTime: 1700000000 });
  await sdk.revokeSession(token);
  expect(await sdk.verifySession(renewed)).toBeNull();
  expect(await sdk.verifySession(token)).toBeNull();
 });

 it('a renewed legacy cookie signs out its original cookie too', async () => {
  const token = await legacyCookie();
  const renewed = await sdk.renewSessionIfDue(token);
  await sdk.revokeSession(renewed);
  expect(await sdk.verifySession(token)).toBeNull();
  expect(await sdk.renewSessionIfDue(token)).toBeNull();
 });

 it.each(['not-a-uuid', '7C9E6679-7425-40DE-944B-E07FC1F90AE7', null])('rejects explicit malformed chain %j instead of treating it as legacy', async ssid => {
  const token = await legacyCookie('user-1', 'legacy-cookie', ssid);
  expect(await sdk.verifySession(token)).toBeNull();
  expect(await sdk.renewSessionIfDue(token)).toBeNull();
  await expect(sdk.revokeSession(token)).resolves.toBeNull();
  expect(revocations.revokeSessionChain).not.toHaveBeenCalled();
 });

 it('returns the same trusted hosted claims on repeated logout without authorizing the revoked chain', async () => {
  const token = await legacyCookie();
  const first = await sdk.revokeSession(token);
  expect(first).toMatchObject({ openId: 'user-1', sid: 'session_LEGACY' });
  expect(await sdk.verifySession(token)).toBeNull();
  await expect(sdk.revokeSession(token)).resolves.toEqual(first);
  expect(revocations.revokeSessionChain).toHaveBeenCalledTimes(2);
  expect(revokeUserSessions).not.toHaveBeenCalled();
 });

 it.each([undefined, null, '', 'garbage'])('returns null for invalid or missing logout token %j without a database read', async token => {
  await expect(sdk.revokeSession(token)).resolves.toBeNull();
  expect(getUserByOpenId).not.toHaveBeenCalled();
  expect(revocations.revokeSessionChain).not.toHaveBeenCalled();
 });

 it('does not report logout complete when its signed subject has no account', async () => {
  const token = await legacyCookie();
  getUserByOpenId.mockResolvedValue(undefined);
  await expect(sdk.revokeSession(token)).rejects.toThrow(/^SESSION_ACCOUNT_UNAVAILABLE$/);
  expect(revocations.revokeSessionChain).not.toHaveBeenCalled();
 });

 it('classifies an account read failure as an unavailable session store, never as signed out or a completed logout, and exposes no provider details', async () => {
  const token = await legacyCookie();
  getUserByOpenId.mockRejectedValue(new Error('query secret-token person@example.test'));
  const rejected = await sdk.verifySession(token).catch(error => error);
  expect(rejected).toBeInstanceOf(SessionStoreUnavailableError);
  expect(rejected).toMatchObject({ name: 'SessionStoreUnavailableError', message: 'SESSION_STORE_UNAVAILABLE', storeCode: 'SESSION_ACCOUNT_UNAVAILABLE' });
  expect(JSON.stringify({ message: rejected.message, storeCode: rejected.storeCode })).not.toMatch(/secret-token|example\.test/);
  await expect(sdk.revokeSession(token)).rejects.toThrow(/^SESSION_ACCOUNT_UNAVAILABLE$/);
 });

 it('fails renewal closed during a durable read failure without classifying it as signed out', async () => {
  const token = await legacyCookie();
  revocations.isSessionChainRevoked.mockRejectedValue(new Error('SESSION_REVOCATION_READ_FAILED'));
  await expect(sdk.verifySession(token)).rejects.toMatchObject({ name: 'SessionStoreUnavailableError', message: 'SESSION_STORE_UNAVAILABLE', storeCode: 'SESSION_REVOCATION_READ_FAILED' });
  expect(await sdk.renewSessionIfDue(token)).toBeNull();
 });

 it('classifies an unavailable revocation store separately while revoked and malformed sessions still return null', async () => {
  const chain = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const token = await legacyCookie('user-1', 'legacy-cookie', chain);
  revocations.isSessionChainRevoked.mockRejectedValueOnce(new Error('SESSION_REVOCATION_UNAVAILABLE'));
  await expect(sdk.verifySession(token)).rejects.toMatchObject({ name: 'SessionStoreUnavailableError', message: 'SESSION_STORE_UNAVAILABLE', storeCode: 'SESSION_REVOCATION_UNAVAILABLE' });
  revocations.chains.add(chain);
  expect(await sdk.verifySession(token)).toBeNull();
  expect(await sdk.verifySession('not-a-session')).toBeNull();
  expect(await sdk.verifySession(undefined)).toBeNull();
 });

 it('refuses a failed durable logout write, then permits retry with the retained cookie', async () => {
  const token = await legacyCookie();
  revocations.revokeSessionChain.mockRejectedValueOnce(new Error('database query secret-token person@example.test'));
  await expect(sdk.revokeSession(token)).rejects.toThrow(/^SESSION_REVOCATION_WRITE_FAILED$/);
  expect(await sdk.verifySession(token)).toMatchObject({ openId: 'user-1' });
  await expect(sdk.revokeSession(token)).resolves.toMatchObject({ openId: 'user-1', sid: 'session_LEGACY' });
  expect(await sdk.verifySession(token)).toBeNull();
 });

 it('cannot mint a fresh cookie into an already revoked explicit chain', async () => {
  const chain = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  revocations.chains.add(chain);
  await expect(sdk.createSessionToken('user-1', { ssid: chain })).rejects.toThrow(/^SESSION_CHAIN_REVOKED$/);
 });

 it('does not resurrect a globally revoked source when reset occurs between verification and issuance', async () => {
  const token = await legacyCookie();
  const create = sdk.createSessionToken.bind(sdk);
  vi.spyOn(sdk, 'createSessionToken').mockImplementationOnce(async (...args) => {
   getUserByOpenId.mockResolvedValue({ id: 7, sessionsValidAfter: new Date(Date.now() - 1000) });
   return create(...args);
  });
  expect(await sdk.renewSessionIfDue(token)).toBeNull();
 });
});
