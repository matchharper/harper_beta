import { JUDGMENT, PROMPT_ANCHOR } from "./shared";
export default (text: string) => text.startsWith("You are Harper") ? text.replace(PROMPT_ANCHOR, `${JUDGMENT}${PROMPT_ANCHOR}`) : text;
