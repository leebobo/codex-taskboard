import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export interface BrowserSession {
  readonly id: string;
  readonly csrfToken: string;
  readonly expiresAt: number;
}

export interface BrowserRequestSecurity {
  host?: string;
  origin?: string;
  csrf?: string;
  mutation?: boolean;
}

export interface SessionBrokerOptions {
  controlCredential: string;
  port: number;
  now?: () => number;
}

export interface BootstrapExchange {
  cookie: string;
  session: BrowserSession;
}

const BOOTSTRAP_TTL_MS = 60_000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1_000;
const MAX_BOOTSTRAPS = 1_024;
const MAX_SESSIONS = 1_024;

function hash(value: string): string {
  return digest(value).toString("base64url");
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function secretsEqual(left: string, right: string): boolean {
  return timingSafeEqual(digest(left), digest(right));
}

function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

function removeOldest<T>(entries: Map<string, T>): void {
  const oldest = entries.keys().next().value;
  if (oldest !== undefined) entries.delete(oldest);
}

export function serializeSessionCookie(sessionId: string): string {
  return `taskboard_session=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Strict; Path=/`;
}

export class SessionBroker {
  private readonly controlDigest: Buffer;
  private readonly port: number;
  private readonly now: () => number;
  private readonly bootstraps = new Map<string, number>();
  private readonly sessions = new Map<string, BrowserSession>();

  constructor(options: SessionBrokerOptions) {
    this.controlDigest = digest(options.controlCredential);
    this.port = options.port;
    this.now = options.now ?? Date.now;
  }

  mintBootstrap(controlCredential: string): string {
    this.requireControl(controlCredential);
    this.removeExpired();
    while (this.bootstraps.size >= MAX_BOOTSTRAPS) removeOldest(this.bootstraps);

    const token = randomToken();
    this.bootstraps.set(hash(token), this.now() + BOOTSTRAP_TTL_MS);
    return token;
  }

  exchangeBootstrap(token: string): BootstrapExchange {
    this.removeExpired();
    const tokenHash = hash(token);
    const expiresAt = this.bootstraps.get(tokenHash);
    if (expiresAt === undefined || expiresAt <= this.now()) {
      this.bootstraps.delete(tokenHash);
      throw new Error("BOOTSTRAP_INVALID");
    }

    this.bootstraps.delete(tokenHash);
    while (this.sessions.size >= MAX_SESSIONS) removeOldest(this.sessions);
    const session: BrowserSession = {
      id: randomToken(),
      csrfToken: randomToken(),
      expiresAt: this.now() + SESSION_TTL_MS
    };
    this.sessions.set(session.id, session);

    return {
      cookie: serializeSessionCookie(session.id),
      session: { ...session }
    };
  }

  validateBrowserRequest(
    session: BrowserSession | string | null | undefined,
    request: BrowserRequestSecurity
  ): BrowserSession {
    this.removeExpired();
    const sessionId = typeof session === "string" ? session : session?.id;
    const stored = sessionId ? this.sessions.get(sessionId) : undefined;
    if (!stored) throw new Error("SESSION_INVALID");

    const expectedOrigins = new Map([
      [`localhost:${this.port}`, `http://localhost:${this.port}`],
      [`127.0.0.1:${this.port}`, `http://127.0.0.1:${this.port}`]
    ]);
    const expectedOrigin = request.host ? expectedOrigins.get(request.host) : undefined;
    if (!expectedOrigin) throw new Error("HOST_INVALID");

    if (request.mutation !== false) {
      if (request.origin !== expectedOrigin) throw new Error("ORIGIN_INVALID");
      if (typeof request.csrf !== "string" || !secretsEqual(request.csrf, stored.csrfToken)) {
        throw new Error("CSRF_INVALID");
      }
    }

    return { ...stored };
  }

  validateControlRequest(controlCredential: string | undefined): void {
    this.requireControl(controlCredential);
  }

  private requireControl(controlCredential: string | undefined): void {
    if (typeof controlCredential !== "string"
      || !timingSafeEqual(digest(controlCredential), this.controlDigest)) {
      throw new Error("CONTROL_INVALID");
    }
  }

  private removeExpired(): void {
    const timestamp = this.now();
    for (const [tokenHash, expiresAt] of this.bootstraps) {
      if (expiresAt <= timestamp) this.bootstraps.delete(tokenHash);
    }
    for (const [sessionId, session] of this.sessions) {
      if (session.expiresAt <= timestamp) this.sessions.delete(sessionId);
    }
  }
}
