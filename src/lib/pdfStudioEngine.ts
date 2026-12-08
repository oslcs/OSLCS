import { PDFDocument, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import Tesseract from 'tesseract.js';
import type {
  PdfCompressPreset,
  PdfExtractedTextItem,
  PdfLogoOverlayOptions,
  PdfOverlayPosition,
  PdfPageNumberOptions,
  PdfTextEditInstruction,
  PdfTextOverlayOptions,
  PdfWatermarkOptions,
} from '../types/pdfStudio';

pdfjsLib.GlobalWorkerOptions.workerSrc = import.meta.env.PROD
  ? new URL(`${import.meta.env.BASE_URL}pdf.worker.min.js`, window.location.origin).toString()
  : new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();

export const MAX_PDF_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const OSLCS_OFFICIAL_LOGO_URL =
  '/assets/aistudio/WhatsApp_Image_2026-10-29_at_9.16.11_AM_57460a2b.jpeg';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function sanitizeFilenameBase(name: string): string {
  const withoutExt = name.replace(/\.pdf$/i, '').trim() || 'document';
  return withoutExt.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 100);
}

function toSafeWinAnsiText(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return { r: 0.12, g: 0.12, b: 0.15 };
  }
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return { r, g, b };
}

export function validatePdfFileHeader(bytes: Uint8Array, fileName: string): void {
  if (bytes.length === 0) {
    throw new Error(`"${fileName}" is empty.`);
  }
  if (bytes.length > MAX_PDF_FILE_BYTES) {
    throw new Error(`"${fileName}" exceeds the 25 MB maximum upload limit.`);
  }
  const head = new TextDecoder('ascii').decode(bytes.subarray(0, Math.min(1024, bytes.length)));
  if (!head.includes('%PDF-')) {
    throw new Error(`"${fileName}" is not a valid PDF file.`);
  }
}

export async function readAndValidatePdfFile(file: File): Promise<Uint8Array> {
  if (file.size > MAX_PDF_FILE_BYTES) {
    throw new Error(`"${file.name}" is ${formatBytes(file.size)}, which exceeds the 25 MB limit.`);
  }
  const isPdfType =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf') || file.type === '';
  if (!isPdfType) {
    throw new Error(`"${file.name}" must be a PDF document (.pdf).`);
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  validatePdfFileHeader(bytes, file.name);
  return bytes;
}

export interface PdfInspectionResult {
  pageCount: number;
  isEncrypted: boolean;
  needsPassword: boolean;
  invalidPassword?: boolean;
}

export async function inspectPdfBytes(
  bytes: Uint8Array,
  password?: string
): Promise<PdfInspectionResult> {
  try {
    const doc = await PDFDocument.load(bytes, password ? { password } : undefined);
    return {
      pageCount: doc.getPageCount(),
      isEncrypted: Boolean(doc.isEncrypted),
      needsPassword: false,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    if (lower.includes('encrypted') || lower.includes('password')) {
      return {
        pageCount: 0,
        isEncrypted: true,
        needsPassword: true,
        invalidPassword: Boolean(password),
      };
    }
    throw err;
  }
}

async function loadDocumentForEdit(bytes: Uint8Array, password?: string): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, password ? { password } : undefined);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('encrypted') || msg.toLowerCase().includes('password')) {
      throw new Error(
        password
          ? 'Incorrect PDF password. Enter the valid password to unlock and edit this PDF.'
          : 'This PDF is password-protected. Unlock it in the Security tool before editing.'
      );
    }
    throw err;
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadPdfBytes(bytes: Uint8Array, filename: string): void {
  const safeBytes = new Uint8Array(bytes.byteLength);
  safeBytes.set(bytes);
  const blob = new Blob([safeBytes.buffer], { type: 'application/pdf' });
  const finalName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  triggerBlobDownload(blob, finalName);
}

export function printPdfBytes(bytes: Uint8Array): void {
  const safeBytes = new Uint8Array(bytes.byteLength);
  safeBytes.set(bytes);
  const blob = new Blob([safeBytes.buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.src = url;
  iframe.onload = () => {
    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          iframe.remove();
          URL.revokeObjectURL(url);
        }, 60000);
      }
    }, 250);
  };
  document.body.appendChild(iframe);
}

export async function renderPdfPageToCanvas(params: {
  bytes: Uint8Array;
  pageNumber: number;
  canvas: HTMLCanvasElement;
  scale: number;
  password?: string;
  activeRenderTaskRef?: { current: { cancel: () => void } | null };
}): Promise<{ width: number; height: number }> {
  const loadingTask = pdfjsLib.getDocument({
    data: params.bytes.slice(),
    password: params.password || undefined,
  });
  const pdf = await loadingTask.promise;
  try {
    const safePage = Math.max(1, Math.min(pdf.numPages, params.pageNumber));
    const page = await pdf.getPage(safePage);
    const viewport = page.getViewport({ scale: params.scale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const canvas = params.canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to initialize canvas rendering context.');

    canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
    canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewport.width, viewport.height);

    if (params.activeRenderTaskRef?.current) {
      try {
        params.activeRenderTaskRef.current.cancel();
      } catch {
        // Ignore prior cancellation
      }
    }

    const renderTask = page.render({ canvas, canvasContext: ctx, viewport });
    if (params.activeRenderTaskRef) {
      params.activeRenderTaskRef.current = renderTask;
    }
    await renderTask.promise;
    return { width: viewport.width, height: viewport.height };
  } finally {
    await loadingTask.destroy();
  }
}

export async function renderPdfThumbnails(
  bytes: Uint8Array,
  targetWidth = 170,
  password?: string
): Promise<string[]> {
  const loadingTask = pdfjsLib.getDocument({
    data: bytes.slice(),
    password: password || undefined,
  });
  const pdf = await loadingTask.promise;
  const thumbs: string[] = [];
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.max(0.15, Math.min(1.2, targetWidth / baseViewport.width));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        thumbs.push('');
        continue;
      }
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      thumbs.push(canvas.toDataURL('image/jpeg', 0.78));
    }
  } finally {
    await loadingTask.destroy();
  }
  return thumbs;
}

export function parsePageRanges(rangeInput: string, totalPages: number): number[][] {
  const trimmed = rangeInput.trim();
  if (!trimmed) {
    throw new Error('Please enter page ranges (e.g., 1-2, 3, 4-5).');
  }
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) {
    throw new Error('Please enter at least one valid page or range.');
  }
  const groups: number[][] = [];
  for (const part of parts) {
    const dashMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (dashMatch) {
      const start = Number(dashMatch[1]);
      const end = Number(dashMatch[2]);
      if (start < 1 || end > totalPages || start > end) {
        throw new Error(`Invalid range "${part}" for a ${totalPages}-page document.`);
      }
      const list: number[] = [];
      for (let i = start; i <= end; i++) list.push(i);
      groups.push(list);
      continue;
    }
    if (/^\d+$/.test(part)) {
      const pageNum = Number(part);
      if (pageNum < 1 || pageNum > totalPages) {
        throw new Error(`Page ${pageNum} is out of bounds (1-${totalPages}).`);
      }
      groups.push([pageNum]);
      continue;
    }
    throw new Error(`Unrecognized page range format "${part}". Use formats like 1-3, 5.`);
  }
  return groups;
}

export async function mergePdfs(
  items: Array<{ bytes: Uint8Array; password?: string }>
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (items.length < 2) {
    throw new Error('Add at least two PDF files to merge.');
  }
  const merged = await PDFDocument.create();
  for (const item of items) {
    const src = await loadDocumentForEdit(item.bytes, item.password);
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach((p) => merged.addPage(p));
  }
  const bytes = await merged.save();
  if (bytes.length > MAX_PDF_FILE_BYTES) {
    throw new Error('Merged PDF exceeds 25 MB limit. Remove a file or compress first.');
  }
  return { bytes, pageCount: merged.getPageCount() };
}

export async function splitPdfToAllPagesZip(
  bytes: Uint8Array,
  baseName: string,
  password?: string
): Promise<Blob> {
  const src = await loadDocumentForEdit(bytes, password);
  const total = src.getPageCount();
  const zip = new JSZip();
  const safeBase = sanitizeFilenameBase(baseName);

  for (let idx = 0; idx < total; idx++) {
    const out = await PDFDocument.create();
    const [copied] = await out.copyPages(src, [idx]);
    out.addPage(copied);
    const pageBytes = await out.save();
    zip.file(`${safeBase}_page_${String(idx + 1).padStart(3, '0')}.pdf`, pageBytes);
  }
  return zip.generateAsync({ type: 'blob' });
}

export async function splitPdfByRanges(
  bytes: Uint8Array,
  rangesText: string,
  baseName: string,
  password?: string
): Promise<{ singlePdfBytes?: Uint8Array; zipBlob?: Blob; count: number }> {
  const src = await loadDocumentForEdit(bytes, password);
  const groups = parsePageRanges(rangesText, src.getPageCount());
  const safeBase = sanitizeFilenameBase(baseName);

  if (groups.length === 1) {
    const out = await PDFDocument.create();
    const zeroIndices = groups[0].map((p) => p - 1);
    const copied = await out.copyPages(src, zeroIndices);
    copied.forEach((p) => out.addPage(p));
    const singlePdfBytes = await out.save();
    return { singlePdfBytes, count: 1 };
  }

  const zip = new JSZip();
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const out = await PDFDocument.create();
    const copied = await out.copyPages(
      src,
      group.map((p) => p - 1)
    );
    copied.forEach((p) => out.addPage(p));
    const partBytes = await out.save();
    const label =
      group.length === 1
        ? `p${group[0]}`
        : `p${group[0]}-${group[group.length - 1]}`;
    zip.file(`${safeBase}_part${i + 1}_${label}.pdf`, partBytes);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return { zipBlob, count: groups.length };
}

export async function deletePdfPages(
  bytes: Uint8Array,
  pageNumbersOneBased: number[],
  password?: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const doc = await loadDocumentForEdit(bytes, password);
  const total = doc.getPageCount();
  const deleteSet = new Set(pageNumbersOneBased.map((p) => p - 1));
  if (deleteSet.size === 0) {
    throw new Error('Select at least one page to delete.');
  }
  if (deleteSet.size >= total) {
    throw new Error('At least 1 page must remain in the PDF document.');
  }
  const descending = Array.from(deleteSet).sort((a, b) => b - a);
  for (const idx of descending) {
    if (idx >= 0 && idx < doc.getPageCount()) {
      doc.removePage(idx);
    }
  }
  return { bytes: await doc.save(), pageCount: doc.getPageCount() };
}

export async function reorderPdfPages(
  bytes: Uint8Array,
  newOrderOneBased: number[],
  password?: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const src = await loadDocumentForEdit(bytes, password);
  const out = await PDFDocument.create();
  const indices = newOrderOneBased.map((p) => p - 1);
  const copied = await out.copyPages(src, indices);
  copied.forEach((p) => out.addPage(p));
  return { bytes: await out.save(), pageCount: out.getPageCount() };
}

export async function rotatePdfPages(
  bytes: Uint8Array,
  pageNumbersOneBased: number[],
  deltaDegrees: 90 | -90,
  password?: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const doc = await loadDocumentForEdit(bytes, password);
  const total = doc.getPageCount();
  const targets =
    pageNumbersOneBased.length > 0
      ? pageNumbersOneBased
      : Array.from({ length: total }, (_, i) => i + 1);

  for (const pageNum of targets) {
    const idx = pageNum - 1;
    if (idx < 0 || idx >= total) continue;
    const page = doc.getPage(idx);
    const current = page.getRotation().angle || 0;
    const next = (((current + deltaDegrees) % 360) + 360) % 360;
    page.setRotation(degrees(next));
  }
  return { bytes: await doc.save(), pageCount: total };
}

export async function extractPdfPages(
  bytes: Uint8Array,
  pageNumbersOneBased: number[],
  password?: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const uniqueSorted = Array.from(new Set(pageNumbersOneBased)).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) {
    throw new Error('Select at least one page to extract.');
  }
  const src = await loadDocumentForEdit(bytes, password);
  const out = await PDFDocument.create();
  const copied = await out.copyPages(
    src,
    uniqueSorted.map((p) => p - 1)
  );
  copied.forEach((p) => out.addPage(p));
  return { bytes: await out.save(), pageCount: out.getPageCount() };
}

export async function compressPdf(
  bytes: Uint8Array,
  preset: PdfCompressPreset,
  onProgress?: (pct: number) => void,
  password?: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  onProgress?.(5);
  if (preset === 'structure') {
    const src = await loadDocumentForEdit(bytes, password);
    const clean = await PDFDocument.create();
    const copied = await clean.copyPages(src, src.getPageIndices());
    copied.forEach((p) => clean.addPage(p));
    onProgress?.(70);
    const saved = await clean.save({ useObjectStreams: true, addDefaultPage: false });
    onProgress?.(100);
    return {
      bytes: saved.length <= bytes.length ? saved : bytes,
      pageCount: clean.getPageCount(),
    };
  }

  const scale = preset === 'balanced' ? 1.45 : 1.05;
  const quality = preset === 'balanced' ? 0.78 : 0.56;

  const loadingTask = pdfjsLib.getDocument({
    data: bytes.slice(),
    password: password || undefined,
  });
  const pdf = await loadingTask.promise;
  const out = await PDFDocument.create();

  try {
    const total = pdf.numPages;
    for (let p = 1; p <= total; p++) {
      const page = await pdf.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const renderViewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(renderViewport.width));
      canvas.height = Math.max(1, Math.floor(renderViewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable during compression.');

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: renderViewport }).promise;

      const jpegBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode compressed page.'))),
          'image/jpeg',
          quality
        );
      });
      const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
      const embedded = await out.embedJpg(jpegBytes);
      const outPage = out.addPage([baseViewport.width, baseViewport.height]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: baseViewport.width,
        height: baseViewport.height,
      });

      onProgress?.(Math.round((p / total) * 92));
    }

    const compressedBytes = await out.save({ useObjectStreams: true });
    onProgress?.(100);
    return { bytes: compressedBytes, pageCount: out.getPageCount() };
  } finally {
    await loadingTask.destroy();
  }
}

async function fileToPngBytes(file: File): Promise<Uint8Array> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Unable to decode image "${file.name}".`));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable for image conversion.');
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Image conversion failed.'))),
        'image/png'
      );
    });
    return new Uint8Array(await pngBlob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function imagesToPdf(
  files: File[],
  pageMode: 'fit' | 'a4'
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (files.length === 0) {
    throw new Error('Select at least one JPG or PNG image.');
  }
  const totalInputBytes = files.reduce((acc, f) => acc + f.size, 0);
  if (totalInputBytes > MAX_PDF_FILE_BYTES) {
    throw new Error('Total selected image size exceeds 25 MB.');
  }

  const doc = await PDFDocument.create();
  for (const file of files) {
    const lowerName = file.name.toLowerCase();
    const isJpg =
      file.type === 'image/jpeg' ||
      file.type === 'image/jpg' ||
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg');
    const isPng = file.type === 'image/png' || lowerName.endsWith('.png');
    if (!isJpg && !isPng) {
      throw new Error(`Unsupported file "${file.name}". Only JPG, JPEG, and PNG are allowed.`);
    }

    const raw = new Uint8Array(await file.arrayBuffer());
    let embedded;
    try {
      embedded = isPng ? await doc.embedPng(raw) : await doc.embedJpg(raw);
    } catch {
      const normalizedPng = await fileToPngBytes(file);
      embedded = await doc.embedPng(normalizedPng);
    }

    if (pageMode === 'fit') {
      const page = doc.addPage([embedded.width, embedded.height]);
      page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
    } else {
      // Standard A4 portrait 595 x 842 pt with clean margin
      const a4W = 595.28;
      const a4H = 841.89;
      const margin = 28;
      const maxW = a4W - margin * 2;
      const maxH = a4H - margin * 2;
      const ratio = Math.min(maxW / embedded.width, maxH / embedded.height);
      const drawW = embedded.width * ratio;
      const drawH = embedded.height * ratio;
      const x = (a4W - drawW) / 2;
      const y = (a4H - drawH) / 2;
      const page = doc.addPage([a4W, a4H]);
      page.drawImage(embedded, { x, y, width: drawW, height: drawH });
    }
  }

  const outBytes = await doc.save();
  return { bytes: outBytes, pageCount: doc.getPageCount() };
}

export async function exportPdfPagesAsImages(params: {
  bytes: Uint8Array;
  format: 'png' | 'jpg';
  scale: number;
  pageNumbersOneBased: number[];
  baseName: string;
  password?: string;
}): Promise<{ singleImageBlob?: Blob; singleImageName?: string; zipBlob?: Blob; count: number }> {
  const loadingTask = pdfjsLib.getDocument({
    data: params.bytes.slice(),
    password: params.password || undefined,
  });
  const pdf = await loadingTask.promise;
  const safeBase = sanitizeFilenameBase(params.baseName);
  const mime = params.format === 'png' ? 'image/png' : 'image/jpeg';
  const ext = params.format === 'png' ? 'png' : 'jpg';
  const targets =
    params.pageNumbersOneBased.length > 0
      ? params.pageNumbersOneBased
      : Array.from({ length: pdf.numPages }, (_, i) => i + 1);

  try {
    if (targets.length === 1) {
      const pageNum = targets[0];
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: params.scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');
      if (params.format === 'jpg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Image export failed.'))),
          mime,
          0.92
        );
      });
      return {
        singleImageBlob: blob,
        singleImageName: `${safeBase}_page_${pageNum}.${ext}`,
        count: 1,
      };
    }

    const zip = new JSZip();
    for (const pageNum of targets) {
      if (pageNum < 1 || pageNum > pdf.numPages) continue;
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: params.scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      if (params.format === 'jpg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Image export failed.'))),
          mime,
          0.92
        );
      });
      zip.file(`${safeBase}_page_${String(pageNum).padStart(3, '0')}.${ext}`, blob);
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    return { zipBlob, count: targets.length };
  } finally {
    await loadingTask.destroy();
  }
}

function resolveOverlayCoordinates(params: {
  position: PdfOverlayPosition;
  pageWidth: number;
  pageHeight: number;
  itemWidth: number;
  itemHeight: number;
  customXPercent: number;
  customYPercent: number;
}): { x: number; y: number } {
  const pad = 28;
  const { position, pageWidth, pageHeight, itemWidth, itemHeight } = params;
  switch (position) {
    case 'top-left':
      return { x: pad, y: pageHeight - pad - itemHeight };
    case 'top-center':
      return { x: (pageWidth - itemWidth) / 2, y: pageHeight - pad - itemHeight };
    case 'top-right':
      return { x: pageWidth - pad - itemWidth, y: pageHeight - pad - itemHeight };
    case 'center':
      return { x: (pageWidth - itemWidth) / 2, y: (pageHeight - itemHeight) / 2 };
    case 'bottom-left':
      return { x: pad, y: pad };
    case 'bottom-center':
      return { x: (pageWidth - itemWidth) / 2, y: pad };
    case 'bottom-right':
      return { x: pageWidth - pad - itemWidth, y: pad };
    case 'custom': {
      const clampedX = Math.max(0, Math.min(100, params.customXPercent)) / 100;
      const clampedY = Math.max(0, Math.min(100, params.customYPercent)) / 100;
      return {
        x: clampedX * Math.max(0, pageWidth - itemWidth),
        y: (1 - clampedY) * Math.max(0, pageHeight - itemHeight),
      };
    }
  }
}

export async function addTextOverlayToPdf(
  bytes: Uint8Array,
  options: PdfTextOverlayOptions,
  password?: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const cleanText = toSafeWinAnsiText(options.text.trim());
  if (!cleanText) {
    throw new Error('Please enter text to add to the PDF.');
  }

  const doc = await loadDocumentForEdit(bytes, password);
  const font = await doc.embedFont(
    options.bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica
  );
  const { r, g, b } = hexToRgb01(options.colorHex);
  const total = doc.getPageCount();
  const targets =
    options.targetPages.length > 0
      ? options.targetPages
      : Array.from({ length: total }, (_, i) => i + 1);

  const fontSize = Math.max(8, Math.min(72, options.fontSize));
  const textWidth = font.widthOfTextAtSize(cleanText, fontSize);
  const textHeight = font.heightAtSize(fontSize);

  for (const pageNum of targets) {
    const idx = pageNum - 1;
    if (idx < 0 || idx >= total) continue;
    const page = doc.getPage(idx);
    const { width, height } = page.getSize();
    const { x, y } = resolveOverlayCoordinates({
      position: options.position,
      pageWidth: width,
      pageHeight: height,
      itemWidth: textWidth,
      itemHeight: textHeight,
      customXPercent: options.customXPercent,
      customYPercent: options.customYPercent,
    });
    page.drawText(cleanText, {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(r, g, b),
      opacity: Math.max(0.1, Math.min(1, options.opacity)),
    });
  }

  return { bytes: await doc.save(), pageCount: total };
}

export async function addPageNumbersToPdf(
  bytes: Uint8Array,
  options: PdfPageNumberOptions,
  password?: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const doc = await loadDocumentForEdit(bytes, password);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const { r, g, b } = hexToRgb01(options.colorHex);
  const total = doc.getPageCount();
  const fontSize = Math.max(8, Math.min(28, options.fontSize));
  const startNum = Math.max(1, options.startNumber);

  for (let i = 0; i < total; i++) {
    const page = doc.getPage(i);
    const { width, height } = page.getSize();
    const displayNum = startNum + i;
    const totalDisplayed = startNum + total - 1;
    const label =
      options.format === 'page_x_of_y'
        ? `Page ${displayNum} of ${totalDisplayed}`
        : options.format === 'x_slash_y'
          ? `${displayNum} / ${totalDisplayed}`
          : `${displayNum}`;

    const textW = font.widthOfTextAtSize(label, fontSize);
    const textH = font.heightAtSize(fontSize);
    const { x, y } = resolveOverlayCoordinates({
      position: options.position,
      pageWidth: width,
      pageHeight: height,
      itemWidth: textW,
      itemHeight: textH,
      customXPercent: 50,
      customYPercent: 95,
    });

    page.drawText(label, {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(r, g, b),
    });
  }

  return { bytes: await doc.save(), pageCount: total };
}

export async function addWatermarkToPdf(
  bytes: Uint8Array,
  options: PdfWatermarkOptions,
  password?: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const cleanText = toSafeWinAnsiText(options.text.trim());
  if (!cleanText) {
    throw new Error('Please enter watermark text.');
  }

  const doc = await loadDocumentForEdit(bytes, password);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const { r, g, b } = hexToRgb01(options.colorHex);
  const total = doc.getPageCount();
  const targets =
    options.targetPages.length > 0
      ? options.targetPages
      : Array.from({ length: total }, (_, i) => i + 1);

  const fontSize = Math.max(16, Math.min(96, options.fontSize));
  const opacity = Math.max(0.05, Math.min(0.85, options.opacity));
  const rad = (options.rotationDeg * Math.PI) / 180;
  const textW = font.widthOfTextAtSize(cleanText, fontSize);
  const textH = font.heightAtSize(fontSize);

  for (const pageNum of targets) {
    const idx = pageNum - 1;
    if (idx < 0 || idx >= total) continue;
    const page = doc.getPage(idx);
    const { width, height } = page.getSize();

    const cx = width / 2;
    const cy = height / 2;
    const dx = (textW / 2) * Math.cos(rad) - (textH / 2) * Math.sin(rad);
    const dy = (textW / 2) * Math.sin(rad) + (textH / 2) * Math.cos(rad);

    page.drawText(cleanText, {
      x: cx - dx,
      y: cy - dy,
      size: fontSize,
      font,
      color: rgb(r, g, b),
      opacity,
      rotate: degrees(options.rotationDeg),
    });
  }

  return { bytes: await doc.save(), pageCount: total };
}

export async function addImageOrLogoToPdf(params: {
  pdfBytes: Uint8Array;
  imageBytes: Uint8Array;
  isPng: boolean;
  options: PdfLogoOverlayOptions;
  password?: string;
}): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const doc = await loadDocumentForEdit(params.pdfBytes, params.password);
  const embedded = params.isPng
    ? await doc.embedPng(params.imageBytes)
    : await doc.embedJpg(params.imageBytes);

  const total = doc.getPageCount();
  const targets =
    params.options.targetPages.length > 0
      ? params.options.targetPages
      : Array.from({ length: total }, (_, i) => i + 1);

  const widthFraction = Math.max(0.05, Math.min(0.85, params.options.widthPercent / 100));
  const opacity = Math.max(0.1, Math.min(1, params.options.opacity));
  const coverHex = params.options.coverBgHex;
  const hasCoverBg = Boolean(coverHex && coverHex !== 'transparent');
  const bgRgb = hasCoverBg && coverHex ? hexToRgb01(coverHex) : { r: 1, g: 1, b: 1 };
  const fitMode = params.options.fitMode || 'contain';

  for (const pageNum of targets) {
    const idx = pageNum - 1;
    if (idx < 0 || idx >= total) continue;
    const page = doc.getPage(idx);
    const { width, height } = page.getSize();

    if (params.options.customBox) {
      const box = params.options.customBox;
      const boxX = (Math.max(0, Math.min(98, box.leftPct)) / 100) * width;
      const boxW = (Math.max(2, Math.min(98, box.widthPct)) / 100) * width;
      const boxH = (Math.max(2, Math.min(98, box.heightPct)) / 100) * height;
      const boxTopFromBottom = height - (Math.max(0, Math.min(98, box.topPct)) / 100) * height;
      const boxY = Math.max(0, boxTopFromBottom - boxH);

      if (hasCoverBg) {
        page.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxW,
          height: boxH,
          color: rgb(bgRgb.r, bgRgb.g, bgRgb.b),
        });
      }

      let drawX = boxX;
      let drawY = boxY;
      let drawW = boxW;
      let drawH = boxH;

      if (fitMode === 'contain') {
        const scale = Math.min(boxW / embedded.width, boxH / embedded.height);
        drawW = embedded.width * scale;
        drawH = embedded.height * scale;
        drawX = boxX + (boxW - drawW) / 2;
        drawY = boxY + (boxH - drawH) / 2;
      }

      page.drawImage(embedded, {
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
        opacity,
      });
    } else {
      const drawW = width * widthFraction;
      const drawH = (embedded.height / embedded.width) * drawW;

      const { x, y } = resolveOverlayCoordinates({
        position: params.options.position,
        pageWidth: width,
        pageHeight: height,
        itemWidth: drawW,
        itemHeight: drawH,
        customXPercent: params.options.customXPercent,
        customYPercent: params.options.customYPercent,
      });

      if (hasCoverBg) {
        page.drawRectangle({
          x,
          y,
          width: drawW,
          height: drawH,
          color: rgb(bgRgb.r, bgRgb.g, bgRgb.b),
        });
      }

      page.drawImage(embedded, {
        x,
        y,
        width: drawW,
        height: drawH,
        opacity,
      });
    }
  }

  return { bytes: await doc.save(), pageCount: total };
}

export async function erasePdfArea(params: {
  pdfBytes: Uint8Array;
  box: { leftPct: number; topPct: number; widthPct: number; heightPct: number };
  bgColorHex: string;
  targetPages: number[];
  password?: string;
}): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const doc = await loadDocumentForEdit(params.pdfBytes, params.password);
  const total = doc.getPageCount();
  const targets =
    params.targetPages.length > 0
      ? params.targetPages
      : Array.from({ length: total }, (_, i) => i + 1);
  const bgRgb = hexToRgb01(params.bgColorHex || '#FFFFFF');

  for (const pageNum of targets) {
    const idx = pageNum - 1;
    if (idx < 0 || idx >= total) continue;
    const page = doc.getPage(idx);
    const { width, height } = page.getSize();
    const boxX = (Math.max(0, Math.min(98, params.box.leftPct)) / 100) * width;
    const boxW = (Math.max(2, Math.min(98, params.box.widthPct)) / 100) * width;
    const boxH = (Math.max(1.5, Math.min(98, params.box.heightPct)) / 100) * height;
    const boxTopFromBottom = height - (Math.max(0, Math.min(98, params.box.topPct)) / 100) * height;
    const boxY = Math.max(0, boxTopFromBottom - boxH);

    page.drawRectangle({
      x: boxX,
      y: boxY,
      width: boxW,
      height: boxH,
      color: rgb(bgRgb.r, bgRgb.g, bgRgb.b),
    });
  }

  return { bytes: await doc.save(), pageCount: total };
}

export async function protectPdfWithPassword(params: {
  bytes: Uint8Array;
  userPassword: string;
  ownerPassword?: string;
  allowPrinting: boolean;
  allowCopying: boolean;
  currentPassword?: string;
}): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const userPw = params.userPassword.trim();
  const ownerPw = (params.ownerPassword || '').trim() || userPw;
  if (userPw.length < 4 || userPw.length > 64) {
    throw new Error('PDF password must be between 4 and 64 characters.');
  }

  const src = await loadDocumentForEdit(params.bytes, params.currentPassword);
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, src.getPageIndices());
  copied.forEach((p) => out.addPage(p));

  out.encrypt({
    userPassword: userPw,
    ownerPassword: ownerPw,
    permissions: {
      printing: params.allowPrinting ? 'highResolution' : false,
      copying: params.allowCopying,
      modifying: false,
      annotating: false,
      fillingForms: false,
      contentAccessibility: true,
      documentAssembly: false,
    },
  });

  return { bytes: await out.save(), pageCount: out.getPageCount() };
}

export async function removePdfPassword(
  bytes: Uint8Array,
  password: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const cleanPw = password.trim();
  if (!cleanPw) {
    throw new Error('Enter the valid PDF password to authorize password removal.');
  }

  let src: PDFDocument;
  try {
    src = await PDFDocument.load(bytes, { password: cleanPw });
  } catch {
    throw new Error('Incorrect PDF password. Password removal is only permitted with the valid password.');
  }

  const unlocked = await PDFDocument.create();
  const copied = await unlocked.copyPages(src, src.getPageIndices());
  copied.forEach((p) => unlocked.addPage(p));

  return { bytes: await unlocked.save(), pageCount: unlocked.getPageCount() };
}

export async function runOcrOnPdfPage(params: {
  bytes: Uint8Array;
  pageNumber: number;
  password?: string;
  onProgress?: (pct: number, status: string) => void;
}): Promise<string> {
  params.onProgress?.(5, 'Rendering PDF page for OCR...');
  const canvas = document.createElement('canvas');
  await renderPdfPageToCanvas({
    bytes: params.bytes,
    pageNumber: params.pageNumber,
    canvas,
    scale: 2.0,
    password: params.password,
  });

  params.onProgress?.(20, 'Initializing OCR engine...');
  const result = await Tesseract.recognize(canvas, 'eng', {
    logger: (m) => {
      if (typeof m.progress === 'number') {
        const mapped = 20 + Math.round(m.progress * 78);
        params.onProgress?.(mapped, m.status || 'Recognizing text...');
      }
    },
  });

  params.onProgress?.(100, 'OCR complete.');
  return (result.data.text || '').trim();
}

function getStandardFontKey(
  family: 'helvetica' | 'times' | 'courier',
  bold: boolean,
  italic: boolean
): StandardFonts {
  if (family === 'times') {
    if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
    if (bold) return StandardFonts.TimesRomanBold;
    if (italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (family === 'courier') {
    if (bold && italic) return StandardFonts.CourierBoldOblique;
    if (bold) return StandardFonts.CourierBold;
    if (italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (bold && italic) return StandardFonts.HelveticaBoldOblique;
  if (bold) return StandardFonts.HelveticaBold;
  if (italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

function mergeTextItemsIntoLines(items: PdfExtractedTextItem[]): PdfExtractedTextItem[] {
  if (items.length <= 1) return items;
  const sortedByY = [...items].sort((a, b) => a.vy - b.vy || a.vx - b.vx);
  const rows: Array<{ baselineY: number; fontSize: number; items: PdfExtractedTextItem[] }> = [];

  for (const item of sortedByY) {
    const tol = Math.max(2.4, item.fontSize * 0.38);
    let matchedRow = rows.find(
      (r) =>
        r.items[0].pageRotationDeg === item.pageRotationDeg &&
        Math.abs(r.baselineY - item.vy) <= Math.max(tol, r.fontSize * 0.38)
    );
    if (!matchedRow) {
      matchedRow = { baselineY: item.vy, fontSize: item.fontSize, items: [item] };
      rows.push(matchedRow);
    } else {
      matchedRow.items.push(item);
    }
  }

  const mergedAll: PdfExtractedTextItem[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.vx - b.vx);
    let cur: PdfExtractedTextItem = { ...row.items[0] };
    for (let i = 1; i < row.items.length; i++) {
      const next = row.items[i];
      const maxFs = Math.max(cur.fontSize, next.fontSize);
      const gap = next.vx - (cur.vx + cur.vWidth);
      const canMerge = gap >= -maxFs * 0.45 && gap <= maxFs * 1.25;

      if (!canMerge) {
        mergedAll.push(cur);
        cur = { ...next };
        continue;
      }

      const spacer = gap > maxFs * 0.22 && !cur.text.endsWith(' ') && !next.text.startsWith(' ') ? ' ' : '';
      const combinedText = `${cur.text}${spacer}${next.text}`;
      const newRightV = Math.max(cur.vx + cur.vWidth, next.vx + next.vWidth);
      const curRightPdf = cur.pdfBoxX + cur.pdfBoxWidth;
      const nextRightPdf = next.pdfBoxX + next.pdfBoxWidth;
      const curTopPdf = cur.pdfBoxY + cur.pdfBoxHeight;
      const nextTopPdf = next.pdfBoxY + next.pdfBoxHeight;
      const minPdfX = Math.min(cur.pdfBoxX, next.pdfBoxX);
      const minPdfY = Math.min(cur.pdfBoxY, next.pdfBoxY);

      cur = {
        ...cur,
        text: combinedText,
        vWidth: Math.max(8, newRightV - cur.vx),
        vHeight: Math.max(cur.vHeight, next.vHeight),
        topPct: Math.min(cur.topPct, next.topPct),
        widthPct: Math.max(1, Math.min(100, ((newRightV - cur.vx) / cur.viewportWidth) * 100)),
        heightPct: Math.max(
          1.2,
          Math.min(100, (Math.max(cur.vHeight, next.vHeight) / cur.viewportHeight) * 100)
        ),
        pdfBoxX: minPdfX,
        pdfBoxY: minPdfY,
        pdfBoxWidth: Math.max(curRightPdf, nextRightPdf) - minPdfX,
        pdfBoxHeight: Math.max(curTopPdf, nextTopPdf) - minPdfY,
      };
    }
    mergedAll.push(cur);
  }

  mergedAll.sort((a, b) => a.topPct - b.topPct || a.leftPct - b.leftPct);
  return mergedAll;
}

export async function extractPdfPageTextItems(
  bytes: Uint8Array,
  pageNumber: number,
  password?: string,
  options?: { mergeLines?: boolean }
): Promise<PdfExtractedTextItem[]> {
  const loadingTask = pdfjsLib.getDocument({
    data: bytes.slice(),
    password: password || undefined,
  });
  const pdf = await loadingTask.promise;
  try {
    const safePage = Math.max(1, Math.min(pdf.numPages, pageNumber));
    const page = await pdf.getPage(safePage);
    const viewport = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const styles = tc.styles || {};
    const results: PdfExtractedTextItem[] = [];

    for (let idx = 0; idx < tc.items.length; idx++) {
      const rawItem = tc.items[idx] as {
        str?: string;
        width?: number;
        height?: number;
        transform?: number[];
        fontName?: string;
      };
      if (!rawItem.str || !rawItem.str.trim() || !rawItem.transform) continue;

      const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
      const fontSize = Math.max(
        6,
        Math.round(
          (Math.hypot(tx[2], tx[3]) ||
            rawItem.height ||
            Math.hypot(rawItem.transform[0], rawItem.transform[1]) ||
            10) * 10
        ) / 10
      );
      const vx = tx[4];
      const vy = tx[5];
      const vWidth = Math.max(8, Number(rawItem.width || fontSize * 0.6 * rawItem.str.length));
      const vHeight = Math.max(fontSize * 1.15, Number(rawItem.height || fontSize * 1.15));
      const vLeft = vx;
      const vTop = vy - fontSize * 0.88;

      // Skip items that lie completely outside visible page area
      if (
        vLeft > viewport.width ||
        vLeft + vWidth < 0 ||
        vTop > viewport.height ||
        vTop + vHeight < 0
      ) {
        continue;
      }

      const [pdfX, pdfY] = viewport.convertToPdfPoint(vx, vy);
      const [p1x, p1y] = viewport.convertToPdfPoint(vLeft - 1.5, vTop + vHeight + 1.0);
      const [p2x, p2y] = viewport.convertToPdfPoint(vLeft + vWidth + 2.0, vTop - 1.0);

      const fontNameRaw = `${rawItem.fontName || ''} ${styles[rawItem.fontName || '']?.fontFamily || ''}`.toLowerCase();
      const fontFamily: 'helvetica' | 'times' | 'courier' = fontNameRaw.includes('courier') || fontNameRaw.includes('mono')
        ? 'courier'
        : fontNameRaw.includes('times') || (fontNameRaw.includes('serif') && !fontNameRaw.includes('sans'))
          ? 'times'
          : 'helvetica';

      results.push({
        id: `p${safePage}_t${idx}`,
        pageNumber: safePage,
        text: rawItem.str,
        fontSize,
        fontFamily,
        bold: /bold|black|heavy|bd/i.test(fontNameRaw),
        italic: /italic|oblique/i.test(fontNameRaw),
        leftPct: Math.max(0, Math.min(99, (vLeft / viewport.width) * 100)),
        topPct: Math.max(0, Math.min(99, (vTop / viewport.height) * 100)),
        widthPct: Math.max(1, Math.min(100, (vWidth / viewport.width) * 100)),
        heightPct: Math.max(1.2, Math.min(100, (vHeight / viewport.height) * 100)),
        vx,
        vy,
        vWidth,
        vHeight,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        pdfX,
        pdfY,
        pdfBoxX: Math.min(p1x, p2x),
        pdfBoxY: Math.min(p1y, p2y),
        pdfBoxWidth: Math.abs(p2x - p1x),
        pdfBoxHeight: Math.abs(p2y - p1y),
        pageRotationDeg: page.rotate || 0,
      });
    }

    if (options?.mergeLines) {
      return mergeTextItemsIntoLines(results);
    }
    results.sort((a, b) => a.topPct - b.topPct || a.leftPct - b.leftPct);
    return results;
  } finally {
    await loadingTask.destroy();
  }
}

type EmbeddedPdfFont = Awaited<ReturnType<PDFDocument['embedFont']>>;

function measureLineWidthWithSpacing(
  font: EmbeddedPdfFont,
  text: string,
  fontSize: number,
  letterSpacingPt: number
): number {
  if (!text) return 0;
  const baseWidth = font.widthOfTextAtSize(text, fontSize);
  if (Math.abs(letterSpacingPt) < 0.01) return baseWidth;
  return Math.max(0, baseWidth + letterSpacingPt * Math.max(0, text.length - 1));
}

function wrapMultilineTextForWidth(
  font: EmbeddedPdfFont,
  rawText: string,
  fontSize: number,
  maxWidth: number,
  letterSpacingPt: number,
  wrapWords: boolean
): string[] {
  const paragraphs = rawText.replace(/\r\n/g, '\n').split('\n');
  if (!wrapWords || maxWidth < 20) {
    return paragraphs;
  }

  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (!current || measureLineWidthWithSpacing(font, candidate, fontSize, letterSpacingPt) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

function drawTextLineStyled(params: {
  page: ReturnType<PDFDocument['getPage']>;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  font: EmbeddedPdfFont;
  color: ReturnType<typeof rgb>;
  opacity: number;
  rotateDeg: number;
  letterSpacingPt: number;
}): void {
  const { page, text, x, y, fontSize, font, color, opacity, rotateDeg, letterSpacingPt } = params;
  if (!text) return;
  if (Math.abs(letterSpacingPt) < 0.01) {
    page.drawText(text, {
      x,
      y,
      size: fontSize,
      font,
      color,
      opacity,
      rotate: degrees(rotateDeg),
    });
    return;
  }

  const rad = (rotateDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let cx = x;
  let cy = y;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    page.drawText(ch, {
      x: cx,
      y: cy,
      size: fontSize,
      font,
      color,
      opacity,
      rotate: degrees(rotateDeg),
    });
    const adv = font.widthOfTextAtSize(ch, fontSize) + letterSpacingPt;
    cx += adv * cos;
    cy += adv * sin;
  }
}

export async function applyPdfTextEdits(
  bytes: Uint8Array,
  edits: PdfTextEditInstruction[],
  password?: string
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (edits.length === 0) {
    throw new Error('No PDF text edits specified.');
  }

  const doc = await loadDocumentForEdit(bytes, password);
  const total = doc.getPageCount();
  const fontCache = new Map<string, EmbeddedPdfFont>();

  const getFont = async (
    family: 'helvetica' | 'times' | 'courier',
    bold: boolean,
    italic: boolean
  ) => {
    const key = `${family}_${bold}_${italic}`;
    const existing = fontCache.get(key);
    if (existing) return existing;
    const embedded = await doc.embedFont(getStandardFontKey(family, bold, italic));
    fontCache.set(key, embedded);
    return embedded;
  };

  for (const edit of edits) {
    const font = await getFont(edit.fontFamily, edit.bold, edit.italic);
    const fontSize = Math.max(5, Math.min(72, edit.fontSize));
    const safeNewText = edit.newText ? toSafeWinAnsiText(edit.newText) : '';
    const textRgb = hexToRgb01(edit.textColorHex);
    const textColor = rgb(textRgb.r, textRgb.g, textRgb.b);
    const hasBg = edit.bgColorHex !== 'transparent';
    const bgRgb = hasBg ? hexToRgb01(edit.bgColorHex) : { r: 1, g: 1, b: 1 };
    const align = edit.align || 'left';
    const padX = Math.max(-4, Math.min(30, edit.maskPadXPt ?? 0));
    const padY = Math.max(-4, Math.min(30, edit.maskPadYPt ?? 0));
    const letterSpacingPt = Math.max(-2, Math.min(12, edit.letterSpacingPt ?? 0));
    const opacity = Math.max(0.1, Math.min(1, edit.opacity ?? 1));
    const lineStep = fontSize * Math.max(0.95, Math.min(2.2, edit.lineHeight ?? 1.22));

    if (edit.targetItem) {
      const item = edit.targetItem;
      const idx = item.pageNumber - 1;
      if (idx < 0 || idx >= total) continue;
      const page = doc.getPage(idx);

      const xShift = edit.xNudgePt || 0;
      const yShift = edit.yNudgePt || 0;
      const movedFar = Math.abs(xShift) > 6 || Math.abs(yShift) > 6;
      const lines = safeNewText
        ? wrapMultilineTextForWidth(font, safeNewText, fontSize, 0, letterSpacingPt, false)
        : [];
      const maxLineW = lines.reduce(
        (m, l) => Math.max(m, measureLineWidthWithSpacing(font, l, fontSize, letterSpacingPt)),
        0
      );
      const maskWidth = Math.max(
        6,
        (!movedFar && edit.expandMaskToFit && item.pageRotationDeg === 0
          ? Math.max(item.pdfBoxWidth, maxLineW + 4)
          : item.pdfBoxWidth) +
          padX * 2
      );
      const maskHeight = Math.max(
        6,
        (item.pageRotationDeg === 0
          ? Math.max(item.pdfBoxHeight, fontSize * 1.18 + Math.max(0, lines.length - 1) * lineStep)
          : item.pdfBoxHeight) +
          padY * 2
      );

      if (hasBg) {
        page.drawRectangle({
          x: item.pdfBoxX - padX,
          y: item.pdfBoxY - padY - Math.max(0, lines.length - 1) * lineStep,
          width: maskWidth,
          height: maskHeight,
          color: rgb(bgRgb.r, bgRgb.g, bgRgb.b),
        });
      }

      const rotDeg = (item.pageRotationDeg || 0) + (edit.rotationDeg || 0);
      const alignRefWidth = Math.max(item.pdfBoxWidth, maxLineW);
      lines.forEach((line, lineIdx) => {
        if (!line) return;
        const lineW = measureLineWidthWithSpacing(font, line, fontSize, letterSpacingPt);
        const alignOffset =
          align === 'center'
            ? (alignRefWidth - lineW) / 2
            : align === 'right'
              ? alignRefWidth - lineW
              : 0;
        drawTextLineStyled({
          page,
          text: line,
          x: item.pdfX + xShift + alignOffset,
          y: item.pdfY + yShift - lineIdx * lineStep,
          fontSize,
          font,
          color: textColor,
          opacity,
          rotateDeg: rotDeg,
          letterSpacingPt,
        });
      });
    } else if (edit.customArea) {
      const area = edit.customArea;
      const idx = area.pageNumber - 1;
      if (idx < 0 || idx >= total) continue;
      const page = doc.getPage(idx);
      const { width: pageW, height: pageH } = page.getSize();

      const rectX = (Math.max(0, Math.min(100, area.leftPct)) / 100) * pageW;
      const rectW = (Math.max(2, Math.min(100, area.widthPct)) / 100) * pageW;
      const rectH = (Math.max(1.5, Math.min(100, area.heightPct)) / 100) * pageH;
      const rectTopFromBottom =
        pageH - (Math.max(0, Math.min(100, area.topPct)) / 100) * pageH;
      const rectY = Math.max(0, rectTopFromBottom - rectH);

      if (hasBg) {
        page.drawRectangle({
          x: rectX - padX,
          y: rectY - padY,
          width: Math.max(6, rectW + padX * 2),
          height: Math.max(6, rectH + padY * 2),
          color: rgb(bgRgb.r, bgRgb.g, bgRgb.b),
        });
      }

      if (safeNewText.length > 0) {
        const innerW = Math.max(24, rectW - 4);
        const lines = wrapMultilineTextForWidth(
          font,
          safeNewText,
          fontSize,
          innerW,
          letterSpacingPt,
          true
        );
        const topBaselineY = rectY + Math.max(2, rectH - fontSize * 0.95) + (edit.yNudgePt || 0);
        const rotDeg = edit.rotationDeg || 0;

        lines.forEach((line, lineIdx) => {
          if (!line) return;
          const lineW = measureLineWidthWithSpacing(font, line, fontSize, letterSpacingPt);
          const alignOffset =
            align === 'center'
              ? Math.max(0, (innerW - lineW) / 2)
              : align === 'right'
                ? Math.max(0, innerW - lineW)
                : 0;
          drawTextLineStyled({
            page,
            text: line,
            x: rectX + 2 + alignOffset + (edit.xNudgePt || 0),
            y: topBaselineY - lineIdx * lineStep,
            fontSize,
            font,
            color: textColor,
            opacity,
            rotateDeg: rotDeg,
            letterSpacingPt,
          });
        });
      }
    }
  }

  return { bytes: await doc.save(), pageCount: total };
}

export async function findAndReplacePdfText(params: {
  bytes: Uint8Array;
  findText: string;
  replaceText: string;
  matchCase: boolean;
  pageNumbersOneBased: number[];
  fontFamily: 'helvetica' | 'times' | 'courier';
  bold: boolean;
  italic: boolean;
  textColorHex: string;
  bgColorHex: string;
  password?: string;
}): Promise<{ bytes: Uint8Array; pageCount: number; replacementsCount: number }> {
  const query = params.findText;
  if (!query.trim()) {
    throw new Error('Enter text to find.');
  }

  const instructions: PdfTextEditInstruction[] = [];
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escaped, params.matchCase ? 'g' : 'gi');

  for (const pageNum of params.pageNumbersOneBased) {
    const items = await extractPdfPageTextItems(params.bytes, pageNum, params.password);
    for (const item of items) {
      regex.lastIndex = 0;
      if (!regex.test(item.text)) continue;
      regex.lastIndex = 0;
      const updatedStr = item.text.replace(regex, params.replaceText);
      instructions.push({
        targetItem: item,
        newText: updatedStr,
        fontSize: item.fontSize,
        fontFamily: params.fontFamily || item.fontFamily,
        bold: params.bold || item.bold,
        italic: params.italic || item.italic,
        textColorHex: params.textColorHex,
        bgColorHex: params.bgColorHex,
        expandMaskToFit: true,
      });
    }
  }

  if (instructions.length === 0) {
    throw new Error(`No matching text "${query}" found on the selected page(s).`);
  }

  const res = await applyPdfTextEdits(params.bytes, instructions, params.password);
  return {
    bytes: res.bytes,
    pageCount: res.pageCount,
    replacementsCount: instructions.length,
  };
}

