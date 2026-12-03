import { toBlob } from 'html-to-image';

export async function copyText(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is not available in this browser.');
  await navigator.clipboard.writeText(text);
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** Renders a DOM node to PNG and copies it; falls back to a download when image clipboard is unsupported. */
export async function copyNodeAsPng(node: HTMLElement, filename: string): Promise<'copied' | 'downloaded'> {
  const blob = await toBlob(node, { backgroundColor: '#ffffff', pixelRatio: 2, cacheBust: true });
  if (!blob) throw new Error('Could not render the visual.');
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    } catch {
      // Permission denied or unsupported type: fall through to download.
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
