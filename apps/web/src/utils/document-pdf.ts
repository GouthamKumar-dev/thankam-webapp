import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

export async function renderDocumentPdf(html: string, filename: string): Promise<string> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  Object.assign(iframe.style, {
    position: 'fixed', left: '-10000px', top: '0', width: '794px', height: '1123px',
    border: '0', opacity: '0', pointerEvents: 'none',
  });
  document.body.appendChild(iframe);

  try {
    const doc = iframe.contentDocument;
    if (!doc) throw new Error('Unable to prepare the document');
    doc.open();
    doc.write(html);
    doc.close();
    await doc.fonts.ready;
    await Promise.all(Array.from(doc.images, async (img) => {
      try {
        if (img.src.startsWith('data:')) {
          await img.decode();
          return;
        }
        const response = await fetch(img.src);
        if (!response.ok) throw new Error('Image unavailable');
        const blob = await response.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        img.src = dataUrl;
        await img.decode();
      } catch {
        img.style.visibility = 'hidden';
      }
    }));

    const content = doc.querySelector<HTMLElement>('.doc') ?? doc.body;
    const canvas = await html2canvas(content, {
      scale: 2,
      useCORS: true,
      logging: false,
      windowWidth: 794,
      foreignObjectRendering: true,
    });
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    const margin = 8;
    const width = 210 - margin * 2;
    const pagePixels = Math.floor((297 - margin * 2) * canvas.width / width);
    const page = doc.createElement('canvas');
    page.width = canvas.width;
    const context = page.getContext('2d');
    if (!context) throw new Error('Unable to render PDF');
    const contentTop = content.getBoundingClientRect().top;
    const scale = canvas.width / content.getBoundingClientRect().width;
    const protectedBlocks = Array.from(content.querySelectorAll(
      'tr, p, h2, h3, .sec-title, .doc-header, .mini-header, .cover-grid, .party-grid, .summary-grid, .sig-grid, .total-box, .totals-wrap, .acceptance-box',
    ))
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return { top: (rect.top - contentTop) * scale, bottom: (rect.bottom - contentTop) * scale };
      });
    for (let top = 0; top < canvas.height;) {
      let bottom = Math.min(top + pagePixels, canvas.height);
      const crossing = protectedBlocks
        .filter((block) => block.top < bottom && block.bottom > bottom && block.top > top + pagePixels / 2)
        .sort((a, b) => a.top - b.top)[0];
      if (crossing) bottom = Math.floor(crossing.top);
      const height = bottom - top;
      page.height = height;
      context.drawImage(canvas, 0, top, canvas.width, height, 0, 0, canvas.width, height);
      if (top > 0) pdf.addPage();
      pdf.addImage(page.toDataURL('image/jpeg', 0.95), 'JPEG', margin, margin, width, height * width / canvas.width);
      top = bottom;
    }
    const dataUri = pdf.output('datauristring', { filename });
    if (!dataUri.includes(',')) throw new Error('Unable to generate PDF');
    return dataUri.split(',')[1];
  } finally {
    iframe.remove();
  }
}

export function saveDocumentPdf(base64: string, filename: string): void {
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function downloadElementPdf(element: HTMLElement, filename: string): Promise<void> {
  const styles = Array.from(document.styleSheets).map((sheet) => {
    try {
      return Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n');
    } catch {
      return '';
    }
  }).join('\n');
  const html = `<!doctype html><html><head><base href="${document.baseURI}"><style>${styles}</style><style>body{margin:0;background:white}.invoice-export{box-sizing:border-box;width:794px;max-width:none;padding:40px;border:0;box-shadow:none;border-radius:0}</style></head><body><div class="doc invoice-export">${element.innerHTML}</div></body></html>`;
  saveDocumentPdf(await renderDocumentPdf(html, filename), filename);
}
