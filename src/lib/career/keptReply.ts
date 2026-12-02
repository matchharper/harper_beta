import { TOOL_RUNTIME_CONTROL } from "@/lib/llm/toolError";

/**
 * A closing step's words were the reply already (CareerCapabilityRuntime.keepsReply) and what follows only repairs
 * files. New input, a deadline or pending work ends the reply there, so the input starts the next reply instead of
 * a repair no one sees.
 */
export class CareerKeptReplyEnd extends Error {
  readonly [TOOL_RUNTIME_CONTROL] = true;
  constructor() { super("Career reply ended with its kept words"); this.name = "CareerKeptReplyEnd"; }
}
