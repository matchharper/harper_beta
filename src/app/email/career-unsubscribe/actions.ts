"use server";

import { unsubscribeCareerEmailByLink } from "@/lib/career/careerEmailSubscription.server";

export type CareerUnsubscribeResult = "done" | "invalid" | "error" | null;

/** The confirmation button. The signed token in the link is the only authorization, as in the API route. */
export async function unsubscribeCareerEmail(
  _previous: CareerUnsubscribeResult,
  form: FormData
): Promise<CareerUnsubscribeResult> {
  try {
    const result = await unsubscribeCareerEmailByLink({
      token: String(form.get("t") ?? ""),
      userId: String(form.get("u") ?? ""),
    });
    return result.ok ? "done" : "invalid";
  } catch (error) {
    console.error("[career-unsubscribe] failed", error);
    return "error";
  }
}
