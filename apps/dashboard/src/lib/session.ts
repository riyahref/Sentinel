/**
 * The access token lives in this tab's memory only. The refresh token is an HttpOnly cookie that
 * scripts can't read, so a reload gets a new access token with it.
 */
export type SessionUser = { id: string; email: string; role: "admin" | "viewer" };

/** The server said the session is over. Any other failure, such as an outage, leaves it alone. */
export class SessionEndedError extends Error {
  constructor() {
    super("The session has ended. Sign in again");
    this.name = "SessionEndedError";
  }
}

const EXPIRY_MARGIN_MS = 30_000;

let accessToken: string | null = null;
let refreshing: Promise<string> | null = null;
let onEnded: () => void = () => {};
/** Goes up with every sign-in and sign-out. A refresh that started before the latest one says nothing about it. */
let generation = 0;

export function onSessionEnded(callback: () => void): void {
  onEnded = callback;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** After signing in, with the new token, or after signing out, with null. */
export function replaceSession(token: string | null): void {
  generation++;
  accessToken = token;
  // The next refresh is for the new session and must not share the answer to an older one.
  refreshing = null;
}

/** For a refresh that was overtaken by a sign-in or sign-out. */
function currentToken(): string {
  if (!accessToken) {
    throw new SessionEndedError();
  }
  return accessToken;
}

async function requestNewToken(startedIn: number): Promise<string> {
  const response = await fetch("/v1/auth/refresh", { method: "POST" });
  if (startedIn !== generation) {
    return currentToken();
  }
  if (response.status === 401) {
    accessToken = null;
    onEnded();
    throw new SessionEndedError();
  }
  if (!response.ok) {
    throw new Error(`Refreshing the session failed (${response.status})`);
  }
  const body: { accessToken: string } = await response.json();
  if (startedIn !== generation) {
    return currentToken();
  }
  accessToken = body.accessToken;
  return body.accessToken;
}

async function takeTurns(): Promise<string> {
  const startedIn = generation;
  const request = () => requestNewToken(startedIn);
  return navigator.locks ? await navigator.locks.request("sentinel-refresh", request) : request();
}

/** Any number of callers share one request. Tabs take turns, so each sends the cookie the previous one got. */
export function refreshSession(): Promise<string> {
  if (!refreshing) {
    const refresh = takeTurns().finally(() => {
      if (refreshing === refresh) refreshing = null;
    });
    refreshing = refresh;
  }
  return refreshing;
}

function expiresAt(token: string): number {
  const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(atob(payload)).exp * 1000;
}

/** For connections that can't answer a 401 by refreshing, such as sockets. */
export async function getFreshAccessToken(): Promise<string> {
  return accessToken && expiresAt(accessToken) - Date.now() > EXPIRY_MARGIN_MS ? accessToken : refreshSession();
}

/** Adds the access token. After a 401 it refreshes the session and tries once more. */
export async function authenticatedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const send = (token: string | null) => {
    const headers = new Headers(init.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
  const sentWith = accessToken;
  const response = await send(sentWith);
  if (response.status !== 401) {
    return response;
  }
  // Another request may have refreshed the session while this one was on its way.
  return send(accessToken && accessToken !== sentWith ? accessToken : await refreshSession());
}
