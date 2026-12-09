/**
 * 다른 AI의 정보 옮기기 (the 둘러보기 card with screen `ai_import`): a prompt the person copies into the AI they have been
 * using, which writes back what it knows about their work. The answer they paste goes to Harper as their message, and
 * Harper keeps what it learns in USER.md and the profile with its usual tools.
 *
 * The prompt follows the memory-import prompts Claude and Gemini give their users (one copyable code block, dates,
 * nothing summarized away) and adds what a career agent needs: only work, what was said apart from what was inferred,
 * and a stated list of what to leave out, since the person reads the prompt before handing it over.
 */
import type { ResolvedLocale } from "@/i18n/localeResolution";

const PROMPT = `I use Harper, an AI career agent that looks for work opportunities for me and helps me pursue them. Write a profile of me that I can paste into Harper, so it can start from what you already know instead of asking me everything again.

Draw on what you remember about me and what I've told you in our conversations. Include only what matters for my work and career. Don't fill gaps with guesses: skip anything you don't know, and if you know little about me, just say so.

Start with two or three sentences on who I am professionally and what I'm after now. Then cover whatever applies:
- Work history, most recent first: companies, roles, dates, what I did, and results I mentioned. Include where I am now, even if I'm between jobs.
- Skills, tools and areas of expertise; education and certifications.
- Work outside my main job: side projects, open source, writing, talks.
- What I want next: roles, kinds of companies, industries, location or remote, pay, timing, and what I want to avoid.
- My job search so far: companies I applied to or talked with, interviews, offers and rejections, and how they went.
- Career questions or worries I've worked through with you, and what I decided.
- How I like to work, and how I like advice to be given to me.

For each point:
- Mark anything you inferred rather than heard from me with "(inferred)".
- Add when it was true if you know, like "(as of 2025-03)", so outdated points stand out.
- Keep my own words where they say what I want or worry about.

Leave out health, family and relationships, money matters other than pay expectations, ID numbers, contact details and addresses, passwords and account details, and private details about other people. If one of these shapes my work (say, I can only work remotely), state the constraint without the reason.

Put the whole profile in one Markdown code block so I can read it over and copy it.`;

/** The last line asks for the person's language; names stay as they are usually written. */
const LANGUAGE: Record<ResolvedLocale, string> = {
  ko: "Write it in Korean, keeping names of companies, products, job titles and technologies as they are usually written.",
  en: "Write it in English.",
};

export function aiImportPrompt(locale: ResolvedLocale) {
  return `${PROMPT} ${LANGUAGE[locale]}`;
}

/** Where the person can run the prompt: each opens a new chat on the AI's own site. */
export const AI_IMPORT_DESTINATIONS = [
  { id: "chatgpt", label: "ChatGPT", url: "https://chatgpt.com/" },
  { id: "claude", label: "Claude", url: "https://claude.ai/new" },
  { id: "gemini", label: "Gemini", url: "https://gemini.google.com/app" },
] as const;
