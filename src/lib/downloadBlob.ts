import { isHarperApp, saveFileInHarperApp } from "@/lib/harperApp";

/** Saves a file the page made; inside the Harper app it opens the share sheet instead. */
export async function downloadBlob(blob: Blob, name: string) {
  if (isHarperApp() && (await saveFileInHarperApp(blob, name))) return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
