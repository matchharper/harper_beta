"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { unsubscribeCareerEmail } from "./actions";

type Locale = "ko" | "en";

const MESSAGES = {
  question: {
    ko: "Harper가 먼저 보내는 메일을 그만 받으시겠어요?",
    en: "Stop the emails Harper sends you on its own?",
  },
  button: {
    ko: "수신 거부",
    en: "Unsubscribe",
  },
  done: {
    ko: "앞으로 Harper가 먼저 보내는 메일은 보내지 않을게요. 직접 부탁한 일의 결과는 계속 메일로 받고, Harper와의 대화도 그대로예요. 설정 > 기회 설정에서 다시 켤 수 있어요.",
    en: "Harper won’t email you on its own anymore. Results of things you asked Harper to do still come by email, and your chat stays as it is. You can turn them back on in Settings > Opportunity settings.",
  },
  invalid: {
    ko: "링크가 올바르지 않아요.",
    en: "This link is not valid.",
  },
  error: {
    ko: "처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
    en: "Something went wrong. Please try again later.",
  },
};

function Message({ text }: { text: string }) {
  return (
    <Text as="h1" variant="title" className="leading-6">
      {text}
    </Text>
  );
}

export default function UnsubscribeForm({
  token,
  userId,
  locale,
}: {
  token: string;
  userId: string;
  locale: Locale;
}) {
  const [result, submit, pending] = useActionState(unsubscribeCareerEmail, null);
  if (result) return <Message text={MESSAGES[result][locale]} />;
  return (
    <form action={submit} className="flex flex-col items-start gap-6">
      <input type="hidden" name="u" value={userId} />
      <input type="hidden" name="t" value={token} />
      <Message text={MESSAGES.question[locale]} />
      <Button type="submit" variant="black" size="md" pending={pending}>
        {MESSAGES.button[locale]}
      </Button>
    </form>
  );
}
