// src/lib/micCheck.ts
// Works out *why* a candidate's microphone isn't working, and whose problem it
// is: our site, their browser, or their computer. Browsers only give us an
// error name, so each case is mapped to plain steps the candidate can follow.

export type MicIssueSource = "site" | "browser" | "system" | "speech";

export interface MicProblem {
  source: MicIssueSource;
  title: string;
  steps: string[];
}

export const MIC_SOURCE_LABEL: Record<MicIssueSource, string> = {
  site: "Problem on our side",
  browser: "Browser setting",
  system: "Problem on your computer",
  speech: "Browser speech service",
};

function speechRecognitionAvailable() {
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
}

function os(): "mac" | "windows" | "other" {
  const ua = navigator.userAgent;
  if (/Mac/i.test(ua) && !/iPhone|iPad/i.test(ua)) return "mac";
  if (/Windows/i.test(ua)) return "windows";
  return "other";
}

function osPrivacySteps(): string[] {
  switch (os()) {
    case "mac":
      return [
        "Open System Settings → Privacy & Security → Microphone.",
        "Turn on your browser (Chrome, Edge…). macOS may ask you to quit and reopen it.",
        "Come back to this page and test again.",
      ];
    case "windows":
      return [
        "Open Settings → Privacy & security → Microphone.",
        "Turn on “Microphone access” and “Let desktop apps access your microphone”.",
        "Come back to this page and test again.",
      ];
    default:
      return [
        "Check your device's privacy settings and allow your browser to use the microphone.",
        "Come back to this page and test again.",
      ];
  }
}

function soundSettingsSteps(): string[] {
  return os() === "mac"
    ? ["Open System Settings → Sound → Input, pick your microphone and raise its input volume."]
    : os() === "windows"
      ? ["Open Settings → System → Sound → Input, pick your microphone and raise its volume."]
      : ["Open your sound settings, pick your microphone as the input device and raise its volume."];
}

async function permissionState(): Promise<PermissionState | "unknown"> {
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return status.state;
  } catch {
    return "unknown"; // Firefox/Safari may not support querying the mic
  }
}

async function audioInputCount(): Promise<number | null> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === "audioinput").length;
  } catch {
    return null;
  }
}

// Problems we can find without opening the mic: wrong page setup or browser.
export function micEnvironmentProblem(): MicProblem | null {
  if (!window.isSecureContext) {
    return {
      source: "site",
      title: "This page isn't loaded securely, so the browser won't allow the microphone.",
      steps: ["This is our problem, not yours. Please type your answers for now and report it to the team."],
    };
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return {
      source: "browser",
      title: "This browser doesn't allow microphone access.",
      steps: ["Open this interview in the latest Google Chrome or Microsoft Edge."],
    };
  }
  if (!speechRecognitionAvailable()) {
    return {
      source: "browser",
      title: "This browser can't turn speech into text, so voice answers won't work.",
      steps: ["Open this interview in Google Chrome or Microsoft Edge, or type your answers."],
    };
  }
  return null;
}

// Maps a getUserMedia failure to its cause. `before` is the site permission
// state from just before the request, which separates "this site is blocked
// in the browser" from "the OS blocked the browser".
async function problemFromError(err: unknown, before: PermissionState | "unknown"): Promise<MicProblem> {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : "";

  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    // Chrome reports an OS-level block as "Permission denied by system".
    if (/system/i.test(message)) {
      return {
        source: "system",
        title: "Your computer is blocking the browser from using the microphone.",
        steps: osPrivacySteps(),
      };
    }
    return {
      source: "browser",
      title:
        before === "denied"
          ? "Microphone access is blocked for this site in your browser."
          : "Microphone permission wasn't granted.",
      steps: [
        "Click the lock / settings icon at the left of the address bar.",
        "Set Microphone to “Allow”, then reload this page.",
        "If it was already allowed, your computer may be blocking the browser: " + osPrivacySteps()[0],
      ],
    };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return {
      source: "system",
      title: "No microphone was found on this computer.",
      steps: [
        "Plug in a headset or microphone, or check that your built-in mic isn't disabled.",
        ...soundSettingsSteps(),
      ],
    };
  }
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return {
      source: "system",
      title: "Your microphone is busy or your computer couldn't start it.",
      steps: [
        "Close other apps that may be using it (Zoom, Teams, Meet, Discord, other browser tabs).",
        "Unplug and replug an external mic, or pick another one in your sound settings.",
        "If it still fails, restart the browser.",
      ],
    };
  }
  if (name === "SecurityError") {
    return {
      source: "site",
      title: "The browser blocked the microphone because of how this page is loaded.",
      steps: ["This is our problem, not yours. Please type your answers for now and report it to the team."],
    };
  }
  const inputs = await audioInputCount();
  if (inputs === 0) {
    return {
      source: "system",
      title: "No microphone was found on this computer.",
      steps: ["Plug in a headset or microphone, then test again.", ...soundSettingsSteps()],
    };
  }
  return {
    source: "browser",
    title: `The microphone couldn't be opened${name ? ` (${name})` : ""}.`,
    steps: ["Reload the page and allow microphone access, or try Google Chrome / Microsoft Edge."],
  };
}

export interface MicStreamResult {
  stream: MediaStream | null;
  problem: MicProblem | null;
}

// Asks for the mic (this is what shows the browser's permission prompt) and
// returns either the stream or the diagnosed problem.
export async function openMicrophone(): Promise<MicStreamResult> {
  const env = micEnvironmentProblem();
  if (env && env.source !== "browser") return { stream: null, problem: env };
  if (!navigator.mediaDevices?.getUserMedia) return { stream: null, problem: env };
  const before = await permissionState();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    return { stream, problem: env };
  } catch (err) {
    return { stream: null, problem: await problemFromError(err, before) };
  }
}

// The mic opened but delivered silence the whole time the candidate was asked
// to speak: muted, zero input volume or the wrong default device.
export function silentMicProblem(deviceLabel: string): MicProblem {
  return {
    source: "system",
    title: `Your microphone${deviceLabel ? ` (“${deviceLabel}”)` : ""} is connected, but we can't hear any sound from it.`,
    steps: [
      "Check it isn't muted (mute key, headset switch, or muted in your sound settings).",
      ...soundSettingsSteps(),
      "If you have several mics, make sure the one you're speaking into is the selected input.",
    ],
  };
}

// Problems reported by the speech recognizer during the interview itself.
// "audio-capture" and "not-allowed" need the mic re-checked to say why.
export function speechServiceProblem(error: string): MicProblem | null {
  if (error === "network") {
    return {
      source: "speech",
      title: "Your browser couldn't reach its speech-to-text service, so we can't hear your answer.",
      steps: [
        "Your microphone itself may be fine: this needs an internet connection to the browser's speech service.",
        "Check your connection, VPN or firewall, or switch to typing your answers.",
      ],
    };
  }
  if (error === "service-not-allowed" || error === "language-not-supported") {
    return {
      source: "browser",
      title: "Your browser has speech-to-text turned off.",
      steps: ["Open this interview in Google Chrome or Microsoft Edge, or type your answers."],
    };
  }
  return null;
}
