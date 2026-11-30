import { DATA, ROLE_ANCHOR } from "./shared";
export default (text: string) => text.replace(ROLE_ANCHOR, DATA);
