import data from "./e01-data";
import prompt from "./e02-prompt";
export default (text: string) => data(prompt(text));
