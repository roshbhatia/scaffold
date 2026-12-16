import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";
import type { Config } from "./storage.js";
import type { Observation } from "./protocol.js";

export async function openCode(config: Config) {
  const endpoint = config.opencodeUrl ? { url: config.opencodeUrl, auth: undefined } : await Service.discover();
  if (!endpoint) throw Error("Start a target-local OpenCode service or set opencodeUrl");
  return OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
}

export async function observeSession(client: ReturnType<typeof OpenCode.make>, session: string, signal: AbortSignal): Promise<Observation> {
  const info = await client.session.get({ sessionID: session }, { signal });
  if (!info.outcome) return { phase: "running", session };
  const messages = await client.session.context({ sessionID: session }, { signal });
  const replies = messages.filter(m => m.type === "assistant");
  if (info.outcome !== "succeeded") {
    const detail = replies.at(-1)?.error;
    const error = detail ? `${detail.type}: ${detail.message}` : "OpenCode session " + info.outcome;
    return { phase: "failed", session, error: error.slice(0, 2000) };
  }
  // Scaffold sends one prompt per session. OpenCode can append another turn
  // for a synthetic mode update after the model finishes answering that prompt.
  const answer = replies.find(reply => reply.finish === "stop") ?? replies.at(-1);
  const text = answer?.content.filter(p => p.type === "text").map(p => p.text).join("");
  try {
    const wrapped: unknown = JSON.parse(text ?? "");
    if (!wrapped || typeof wrapped !== "object" || !("value" in wrapped)) throw Error("Missing value");
    return { phase: "done", session, result: wrapped.value };
  } catch (error) {
    return { phase: "failed", session, error: "Invalid OpenCode output: " + String(error).slice(0, 1000) };
  }
}
