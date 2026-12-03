function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The /org sign-in code mail. It carries the code only: company mail
 * gateways often open links to scan them, and opening the sign-in link
 * would use up the same one-time code.
 */
export function buildOrgLoginCodeEmail(args: {
  code: string;
  locale: "ko" | "en";
}) {
  const en = args.locale === "en";
  const subject = en
    ? `[Harper] Your sign-in code: ${args.code}`
    : `[Harper] 로그인 코드 ${args.code}`;
  const intro = en
    ? "Enter this code on Harper to sign in."
    : "Harper 화면에 아래 코드를 입력하면 로그인돼요.";
  const ignore = en
    ? "If you didn't ask for this, you can ignore this mail."
    : "요청하지 않으셨다면 이 메일은 무시해 주세요.";
  return {
    subject,
    text: [intro, "", args.code, "", ignore].join("\n"),
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1f1f1f;line-height:1.6;max-width:480px">
<p>${escapeHtml(intro)}</p>
<p style="font-size:28px;font-weight:600;letter-spacing:6px;margin:16px 0">${escapeHtml(args.code)}</p>
<p style="color:#8a8a8a;font-size:12px">${escapeHtml(ignore)}</p>
</div>`,
  };
}
