import freeEmailDomains from "free-email-domains";
import { parse } from "tldts";

const personal = new Set<string>(freeEmailDomains);

/**
 * 회사 메일 주소의 등록 도메인(예: mail.acme.co.kr → acme.co.kr). 무료 메일·IP·모르는 도메인이면 null.
 * 접수 페이지는 이것이 있는 주소만 받고, 받은 메일에서 같은 도메인의 동료는 그 회사의 연락처로 더한다.
 */
export function companyDomainOf(email: string): string | null {
  const host = email.trim().toLowerCase().split("@")[1];
  if (!host || personal.has(host)) return null;
  const parsed = parse(host, { allowPrivateDomains: true });
  if (!parsed.domain || parsed.isIp || !(parsed.isIcann || parsed.isPrivate) || personal.has(parsed.domain)) return null;
  return parsed.domain;
}
