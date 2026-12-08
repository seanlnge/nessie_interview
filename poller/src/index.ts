import { loadConfig } from "./config";
import { runPoll } from "./poll";

export async function handler(): Promise<unknown> {
  try {
    const result = await runPoll(loadConfig());
    console.log(JSON.stringify({ msg: "skipped" in result ? "poll skipped" : "poll ok", ...result }));
    return result;
  } catch (err) {
    console.error(JSON.stringify({ msg: "poll failed", error: err instanceof Error ? err.stack : String(err) }));
    throw err;
  }
}
