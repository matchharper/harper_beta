/**
 * 사람을 가리키는 주소를 한 가지로 적는 규칙. 웹과 실행기(headhunter/src/store.ts)가 같이 쓴다. 실행기는 Next 밖에서 이
 * 파일을 바로 읽으므로 "@/"와 server-only를 쓰지 않는다.
 */

// One way to write each address, so that the same page is the same string wherever it came from:
// kr.linkedin.com, m.linkedin.com and www.linkedin.com are one profile, a Korean handle may come
// percent-encoded, and a Scholar profile with its language setting or without.
export function normalizeRef(ref: string) {
  let r = ref.trim().normalize("NFC").replace(/^https?:\/\//i, "").replace(/^(www\.|[a-z]{1,2}\.(?=linkedin\.com))/i, "");
  if (/^linkedin\.com\/in\//i.test(r)) {
    const [page, name] = r.split("#");
    r = page.replace(/\?.*$/, "").replace(/^(linkedin\.com\/in\/[^/]+).*$/i, "$1") + (name ? `#${name}` : "");
    try {
      r = decodeURIComponent(r).normalize("NFC");
    } catch {}
  }
  const scholar = r.match(/^scholar\.google\.[a-z.]+\/citations\?(?:.*&)?user=([\w-]+)/i);
  return (scholar ? `scholar.google.com/citations?user=${scholar[1]}` : r).toLowerCase().replace(/[/?#]+$/, "");
}

export const pageOf = (ref: string) => normalizeRef(ref.split("#")[0]);
export const pagesOf = (refs: string[]) => [...new Set(refs.map(pageOf).filter(Boolean))];
