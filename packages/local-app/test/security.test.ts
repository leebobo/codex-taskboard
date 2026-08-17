import { describe, expect, it } from "vitest";

import {
  SessionBroker,
  serializeSessionCookie,
  type BrowserSession
} from "../src/security.js";

const START = Date.parse("2026-08-15T00:00:00.000Z");

function setup() {
  let timestamp = START;
  const broker = new SessionBroker({
    controlCredential: "control",
    port: 40123,
    now: () => timestamp
  });
  return {
    broker,
    setNow: (value: number) => { timestamp = value; }
  };
}

function browserRequest(csrfToken: string) {
  return {
    host: "localhost:40123",
    origin: "http://localhost:40123",
    csrf: csrfToken
  };
}

function mintSession(broker: SessionBroker): BrowserSession {
  const token = broker.mintBootstrap("control");
  return broker.exchangeBootstrap(token).session;
}

describe("bootstrap security", () => {
  it("exchanges a bootstrap token once and never returns the control credential", () => {
    const { broker } = setup();
    const token = broker.mintBootstrap("control");

    const first = broker.exchangeBootstrap(token);

    expect(first.cookie).toBe(
      `taskboard_session=${first.session.id}; HttpOnly; SameSite=Strict; Path=/`
    );
    expect(JSON.stringify(first)).not.toContain("control");
    expect(() => broker.exchangeBootstrap(token)).toThrow("BOOTSTRAP_INVALID");
  });

  it("rejects wrong control credentials for bootstrap minting and control requests", () => {
    const { broker } = setup();

    expect(() => broker.mintBootstrap("wrong")).toThrow("CONTROL_INVALID");
    expect(() => broker.validateControlRequest(undefined)).toThrow("CONTROL_INVALID");
    expect(() => broker.validateControlRequest("wrong")).toThrow("CONTROL_INVALID");
    expect(() => broker.validateControlRequest("control")).not.toThrow();
  });

  it("does not retain the control credential in serializable broker state", () => {
    const broker = new SessionBroker({
      controlCredential: "highly-sensitive-secret",
      port: 40123
    });

    expect(JSON.stringify(broker)).not.toContain("highly-sensitive-secret");
  });

  it("expires bootstrap tokens after their short lifetime", () => {
    const { broker, setNow } = setup();
    const token = broker.mintBootstrap("control");
    setNow(START + 60_001);

    expect(() => broker.exchangeBootstrap(token)).toThrow("BOOTSTRAP_INVALID");
  });

  it("bounds outstanding bootstrap tokens by evicting the oldest", () => {
    const { broker } = setup();
    const oldest = broker.mintBootstrap("control");
    for (let index = 0; index < 1_024; index += 1) {
      broker.mintBootstrap("control");
    }

    expect(() => broker.exchangeBootstrap(oldest)).toThrow("BOOTSTRAP_INVALID");
  });
});

describe("browser session security", () => {
  it.each([
    ["host", { host: "localhost:9999" }, "HOST_INVALID"],
    ["origin", { origin: "https://evil.example" }, "ORIGIN_INVALID"],
    ["loopback origin alias", { origin: "http://127.0.0.1:40123" }, "ORIGIN_INVALID"],
    ["csrf", { csrf: "wrong" }, "CSRF_INVALID"]
  ])("rejects invalid %s", (_name, override, errorCode) => {
    const { broker } = setup();
    const session = mintSession(broker);

    expect(() => broker.validateBrowserRequest(session, {
      ...browserRequest(session.csrfToken),
      ...override
    })).toThrow(errorCode);
  });

  it("accepts both exact loopback authorities and rejects a missing session", () => {
    const { broker } = setup();
    const session = mintSession(broker);

    expect(() => broker.validateBrowserRequest(session, {
      host: "127.0.0.1:40123",
      origin: "http://127.0.0.1:40123",
      csrf: session.csrfToken
    })).not.toThrow();
    expect(() => broker.validateBrowserRequest(undefined, browserRequest(session.csrfToken)))
      .toThrow("SESSION_INVALID");
  });

  it("validates a parsed session cookie ID and returns the stored session metadata", () => {
    const { broker } = setup();
    const session = mintSession(broker);

    expect(broker.validateBrowserRequest(session.id, {
      host: "localhost:40123",
      mutation: false
    })).toEqual(session);
  });

  it("requires mutation credentials only for mutation requests", () => {
    const { broker } = setup();
    const session = mintSession(broker);

    expect(() => broker.validateBrowserRequest(session, {
      host: "localhost:40123",
      mutation: false
    })).not.toThrow();
    expect(() => broker.validateBrowserRequest(session, {
      host: "localhost:40123"
    })).toThrow("ORIGIN_INVALID");
  });

  it("expires browser sessions", () => {
    const { broker, setNow } = setup();
    const session = mintSession(broker);
    setNow(session.expiresAt + 1);

    expect(() => broker.validateBrowserRequest(session, browserRequest(session.csrfToken)))
      .toThrow("SESSION_INVALID");
  });

  it("bounds browser sessions by evicting the oldest", () => {
    const { broker } = setup();
    const oldest = mintSession(broker);
    for (let index = 0; index < 1_024; index += 1) {
      mintSession(broker);
    }

    expect(() => broker.validateBrowserRequest(oldest, browserRequest(oldest.csrfToken)))
      .toThrow("SESSION_INVALID");
  });

  it("serializes an HTTP loopback cookie without the Secure attribute", () => {
    expect(serializeSessionCookie("session-id")).toBe(
      "taskboard_session=session-id; HttpOnly; SameSite=Strict; Path=/"
    );
    expect(serializeSessionCookie("session-id")).not.toContain("Secure");
  });
});
