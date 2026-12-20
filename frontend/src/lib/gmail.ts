import type { RecruiterEmail, ResumeAttachment } from "@/lib/api";

export const GMAIL_CLIENT_ID = process.env.NEXT_PUBLIC_GMAIL_CLIENT_ID || "";
export const GMAIL_DRAFTS_URL = "https://mail.google.com/mail/#drafts";
const COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";
const GMAIL_API = "https://gmail.googleapis.com";
const CRLF = "\r\n";
const encoder = new TextEncoder();

type TokenResponse = { access_token?: string; expires_in?: number; error?: string };
type GmailSession = { token: string; expires: number; owner: number };
type OAuth = {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    callback: (response: TokenResponse) => void;
    error_callback: (error: { type: string }) => void;
  }) => { requestAccessToken: (overrides: { prompt: string }) => void };
  hasGrantedAllScopes: (response: TokenResponse, scope: string) => boolean;
  revoke: (token: string, callback: (response: { successful: boolean }) => void) => void;
};

let session: GmailSession | null = null;
let generation = 0;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function oauth(): OAuth | undefined {
  return window.google?.accounts?.oauth2;
}

function updateSession(next: GmailSession | null) {
  session = next;
  clearTimeout(expiryTimer);
  if (next) {
    expiryTimer = setTimeout(() => updateSession(null), Math.max(0, next.expires - Date.now()));
  }
  listeners.forEach((listener) => listener());
}

export function forgetGmailSession() {
  generation += 1;
  updateSession(null);
}

export function subscribeToGmail(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function gmailConnected(owner: number) {
  return Boolean(session && session.owner === owner && session.expires > Date.now());
}

/** Call directly from the click handler so GIS keeps the browser's user activation. */
export function connectGmail(owner: number): Promise<string> {
  if (session && gmailConnected(owner)) return Promise.resolve(session.token);

  const identity = oauth();
  if (!GMAIL_CLIENT_ID || !identity) {
    return Promise.reject(new Error("Gmail connection is unavailable right now."));
  }

  const authorizationGeneration = generation;
  return new Promise((resolve, reject) => {
    const tokenClient = identity.initTokenClient({
      client_id: GMAIL_CLIENT_ID,
      scope: COMPOSE_SCOPE,
      include_granted_scopes: false,
      callback: (result) => {
        if (authorizationGeneration !== generation) {
          reject(new Error("Your EvaluLabs session changed. Connect Gmail again."));
          return;
        }
        if (result.error === "access_denied" || (!result.error && !identity.hasGrantedAllScopes(result, COMPOSE_SCOPE))) {
          reject(new Error("Gmail permission was declined."));
          return;
        }
        if (result.error || !result.access_token || !result.expires_in) {
          reject(new Error("Gmail could not connect. You can try again or open Gmail instead."));
          return;
        }
        updateSession({ owner, token: result.access_token, expires: Date.now() + result.expires_in * 1000 });
        resolve(result.access_token);
      },
      error_callback: ({ type }) => {
        if (type === "popup_closed") {
          reject(new Error("The Google permission window was closed."));
        } else if (type === "popup_failed_to_open") {
          reject(new Error("The browser blocked the Google permission window. Allow popups and try again."));
        } else {
          reject(new Error("Google could not open the permission window."));
        }
      },
    });
    tokenClient.requestAccessToken({ prompt: "select_account" });
  });
}

export function disconnectGmail(owner: number): Promise<void> {
  const identity = oauth();
  if (!identity || !session || !gmailConnected(owner)) return Promise.resolve();
  const token = session.token;
  return new Promise((resolve, reject) => {
    identity.revoke(token, (result) => {
      if (!result.successful) {
        reject(new Error("Google could not disconnect Gmail. Try again or remove access from your Google Account."));
        return;
      }
      if (session?.token === token) updateSession(null);
      resolve();
    });
  });
}

function base64(bytes: Uint8Array) {
  // Multiples of 57 bytes keep Base64 padding and MIME's 76-column lines correct.
  const chunkSize = 57 * 512;
  const lines: string[] = [];
  for (let start = 0; start < bytes.length; start += chunkSize) {
    const encoded = btoa(String.fromCharCode(...bytes.subarray(start, start + chunkSize)));
    lines.push(...(encoded.match(/.{1,76}/g) ?? []));
  }
  return lines.join(CRLF);
}

function subjectHeader(subject: string) {
  const lines: string[] = [];
  let chunk = "";
  let size = 0;
  for (const char of subject.replace(/[\r\n]+/g, " ")) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 42) {
      lines.push("=?UTF-8?B?" + base64(encoder.encode(chunk)) + "?=");
      chunk = "";
      size = 0;
    }
    chunk += char;
    size += bytes;
  }
  if (chunk) lines.push("=?UTF-8?B?" + base64(encoder.encode(chunk)) + "?=");
  return lines.join(CRLF + " ");
}

function validAddress(address: unknown): address is string {
  return typeof address === "string" && /^[^\s,<>"();:\r\n@]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(address);
}

export async function buildGmailMessage(draft: RecruiterEmail, attachment: ResumeAttachment, from: string) {
  if (!validAddress(from) || !validAddress(draft.to)) throw new Error("The draft has an invalid email address.");
  const boundary = "resume-" + crypto.randomUUID();
  const file = attachment.filename.replace(/[\u0000-\u001f\u007f/\\]/g, "_");
  const extension = /\.[a-z0-9]{1,8}$/i.exec(file)?.[0] ?? "";
  const baseName = extension ? file.slice(0, -extension.length) : file;
  const filename = Array.from(baseName).slice(0, 55).join("") + extension;
  const asciiName = filename.replace(/[^a-z0-9._ -]/gi, "_") || "resume";
  const encodedName = encodeURIComponent(filename || "resume").replace(/['()*]/g, (c) =>
    "%" + c.charCodeAt(0).toString(16).toUpperCase()
  );
  const type = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(attachment.blob.type)
    ? attachment.blob.type
    : "application/octet-stream";
  return [
    "From: " + from,
    "To: " + draft.to,
    "Date: " + new Date().toUTCString().replace("GMT", "+0000"),
    "Subject: " + subjectHeader(draft.subject),
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    "",
    "--" + boundary,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64(encoder.encode(draft.body.replace(/\r?\n/g, CRLF))),
    "--" + boundary,
    "Content-Type: " + type,
    "Content-Transfer-Encoding: base64",
    'Content-Disposition: attachment; filename="' + asciiName + '";',
    " filename*=UTF-8''" + encodedName,
    "",
    base64(new Uint8Array(await attachment.blob.arrayBuffer())),
    "--" + boundary + "--",
    "",
  ].join(CRLF);
}

async function gmailRequest(token: string, path: string, init: RequestInit = {}) {
  if (session?.token !== token || session.expires <= Date.now()) {
    throw new Error("Your Gmail connection expired. Click the email button again to reconnect and retry.");
  }
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  let response: Response;
  try {
    response = await fetch(GMAIL_API + path, {
      ...init,
      headers,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch {
    throw new Error("Gmail could not be reached. Check your Gmail Drafts before trying again.");
  }
  if (response.status === 401) {
    if (session?.token === token) updateSession(null);
    throw new Error("Your Gmail connection expired. Click the email button again to reconnect and retry.");
  }
  if (!response.ok) throw new Error("Gmail could not save the draft. Try again or open Gmail instead.");
  return response;
}

export async function saveGmailDraft(token: string, draft: RecruiterEmail, attachment: ResumeAttachment) {
  const profile = await gmailRequest(token, "/gmail/v1/users/me/profile?fields=emailAddress");
  const { emailAddress } = await profile.json();
  if (!validAddress(emailAddress)) throw new Error("Gmail could not identify the connected account.");
  const message = await buildGmailMessage(draft, attachment, emailAddress);
  const boundary = "gmail-" + crypto.randomUUID();
  const upload = [
    "--" + boundary,
    "Content-Type: application/json; charset=UTF-8",
    "",
    "{}",
    "--" + boundary,
    "Content-Type: message/rfc822",
    "",
    message,
    "--" + boundary + "--",
    "",
  ].join(CRLF);
  const response = await gmailRequest(token, "/upload/gmail/v1/users/me/drafts?uploadType=multipart&fields=id,message(id)", {
    method: "POST",
    headers: { "Content-Type": "multipart/related; boundary=" + boundary },
    body: upload,
  });
  const saved = await response.json();
  const drafts = "https://mail.google.com/mail/u/" + encodeURIComponent(emailAddress) + "/#drafts";
  return { drafts, draft: saved.message?.id ? drafts + "?compose=" + encodeURIComponent(saved.message.id) : drafts };
}

export function gmailComposeUrl(draft: RecruiterEmail) {
  const query = new URLSearchParams({ view: "cm", fs: "1", to: draft.to, su: draft.subject, body: draft.body });
  return "https://mail.google.com/mail/?" + query;
}
