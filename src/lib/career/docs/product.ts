/**
 * docs/product.md: Harper's product facts for Harper (README 6.1, 6.4 "docs"). The screens and
 * their labels come from the same vocabulary the chat display uses, in the person's language,
 * so the two never disagree. What Harper may tell people about cost, opportunities, settings,
 * applications and Gmail lives in product-facts.md. Read when needed; never part of the starting input.
 */
import "@/lib/llm/registerMarkdownText";
import PRODUCT_FACTS_MARKDOWN from "./product-facts.md";
import { buildCareerUiVocabulary } from "@/lib/career/prompts/textChatDisplay";

export const PRODUCT_DOC_PATH = "docs/product.md";

export const PRODUCT_DOC_DESCRIPTION =
  "Harper's screens and labels, where each setting lives, and what Harper can tell people about cost, opportunities, settings, applications and Gmail.";

/** The team's note at the top of product-facts.md is for editors, not for Harper. */
const PRODUCT_FACTS = PRODUCT_FACTS_MARKDOWN.replace(/^<!--[\s\S]*?-->\s*/, "").trim();

export function renderProductDoc(locale: string | null | undefined) {
  const language = locale === "en" ? "English" : "Korean";
  return `# Harper product\n\n## Screens and labels\n${buildCareerUiVocabulary(language).trim()}\n\n${PRODUCT_FACTS}\n`;
}
