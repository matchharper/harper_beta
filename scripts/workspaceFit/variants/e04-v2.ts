import { DATA_V2, JUDGMENT_V2, PROMPT_ANCHOR, ROLE_ANCHOR } from "./shared";
export default (text: string) => (text.startsWith("You are Harper") ? text.replace(PROMPT_ANCHOR, `${JUDGMENT_V2}${PROMPT_ANCHOR}`) : text)
  .replace(ROLE_ANCHOR, DATA_V2);
