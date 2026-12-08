import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { EmployeeRecord } from '../types/oslcs';

export const MASTER_TEMPLATE_PATH = '/assets/aistudio/Odisha_Labour_Co-operative_ID_Card_6ecc4d1a.png';
export const OSLCS_CARD_LOGO_PATH = '/assets/aistudio/WhatsApp_Image_2026-10-29_at_9.16.11_AM_57460a2b.jpeg';
export const CARD_WIDTH = 937;
export const CARD_HEIGHT = 1678;

const HEX_POLYGON: Array<[number, number]> = [
  [470, 341],
  [649, 471],
  [649, 779],
  [470, 911],
  [290, 779],
  [290, 471],
];

let cachedTemplatePromise: Promise<HTMLImageElement> | null = null;
let cachedLogoPromise: Promise<HTMLImageElement> | null = null;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Unable to load image asset: ${src}`));
    img.src = src;
  });
}

function getMasterTemplateImage(): Promise<HTMLImageElement> {
  if (!cachedTemplatePromise) {
    cachedTemplatePromise = loadImage(MASTER_TEMPLATE_PATH).catch((err) => {
      cachedTemplatePromise = null;
      throw err;
    });
  }
  return cachedTemplatePromise;
}

function getSocietyLogoImage(): Promise<HTMLImageElement> {
  if (!cachedLogoPromise) {
    cachedLogoPromise = loadImage(OSLCS_CARD_LOGO_PATH).catch((err) => {
      cachedLogoPromise = null;
      throw err;
    });
  }
  return cachedLogoPromise;
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  minSize: number,
  fontWeight: number | string,
  fontFamily: string
): number {
  let size = startSize;
  while (size > minSize) {
    ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
    if (ctx.measureText(text).width <= maxWidth) {
      return size;
    }
    size -= 2;
  }
  return minSize;
}

export interface RenderCardOptions {
  watermark?: boolean;
}

export async function renderIdCardCanvas(
  employee: Pick<EmployeeRecord, 'employeeCode' | 'fullName' | 'designation' | 'mobileNumber' | 'photoDataUrl'>,
  _options: RenderCardOptions = {}
): Promise<HTMLCanvasElement> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed with fallback fonts if font loading promise rejects
    }
  }

  const [templateImg, logoImg, photoImg] = await Promise.all([
    getMasterTemplateImage(),
    getSocietyLogoImage(),
    loadImage(employee.photoDataUrl),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize HTML Canvas 2D context.');
  }

  // 1. Draw the exact permanent master OSLCS template untouched
  ctx.drawImage(templateImg, 0, 0, CARD_WIDTH, CARD_HEIGHT);

  // 1b. Replace the top-left circular logo slot with the official uploaded OSLCS society logo
  const logoCx = 118.5;
  const logoCy = 124;
  const logoRadius = 97;

  ctx.save();
  ctx.beginPath();
  ctx.arc(logoCx, logoCy, logoRadius + 3, 0, Math.PI * 2);
  ctx.fillStyle = '#FCFCE8';
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(logoCx, logoCy, logoRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  const srcMarginX = Math.round(logoImg.naturalWidth * 0.028);
  const srcMarginY = Math.round(logoImg.naturalHeight * 0.028);
  ctx.drawImage(
    logoImg,
    srcMarginX,
    srcMarginY,
    logoImg.naturalWidth - srcMarginX * 2,
    logoImg.naturalHeight - srcMarginY * 2,
    logoCx - logoRadius,
    logoCy - logoRadius,
    logoRadius * 2,
    logoRadius * 2
  );
  ctx.restore();

  // 2. Mask ONLY the dynamic value regions with exact sampled template ivory/cream
  // E.ID value region (preserving "E.ID :" on the left and the red diagonal banner on the right)
  ctx.fillStyle = '#FCFCE8';
  ctx.fillRect(376, 214, 456, 54);

  // Employee Name region
  ctx.fillStyle = '#FCFCE9';
  ctx.fillRect(42, 1000, 854, 100);

  // Designation value region (preserving "Designation" label above)
  ctx.fillStyle = '#FCFCE9';
  ctx.fillRect(45, 1187, 847, 80);

  // Mobile number region (preserving "Authorized By" below)
  ctx.fillStyle = '#FCFCE9';
  ctx.fillRect(235, 1280, 505, 64);

  // 3. Draw employee photograph cleanly inside the exact inner hexagonal frame
  ctx.save();
  ctx.beginPath();
  HEX_POLYGON.forEach(([x, y], idx) => {
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.clip();

  const hexLeft = 290;
  const hexTop = 341;
  const hexWidth = 649 - 290;
  const hexHeight = 911 - 341;

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(hexLeft, hexTop, hexWidth, hexHeight);

  const boxRatio = hexWidth / hexHeight;
  const imgRatio = photoImg.naturalWidth / photoImg.naturalHeight;
  let drawW = hexWidth;
  let drawH = hexHeight;
  let drawX = hexLeft;
  let drawY = hexTop;

  if (imgRatio > boxRatio) {
    drawW = hexHeight * imgRatio;
    drawX = hexLeft - (drawW - hexWidth) / 2;
  } else {
    drawH = hexWidth / imgRatio;
    drawY = hexTop - (drawH - hexHeight) * 0.25;
  }
  ctx.drawImage(photoImg, drawX, drawY, drawW, drawH);
  ctx.restore();

  // Crisp inner dark-green border stroke matching the original green hexagon outline
  ctx.save();
  ctx.beginPath();
  HEX_POLYGON.forEach(([x, y], idx) => {
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#055C16';
  ctx.stroke();
  ctx.restore();

  // 4. Render Employee Code at the E.ID location
  const eidFontFamily = '"Plus Jakarta Sans", Arial, sans-serif';
  const eidText = employee.employeeCode.trim();
  const eidSize = fitFontSize(ctx, eidText, 444, 48, 32, 700, eidFontFamily);
  ctx.font = `700 ${eidSize}px ${eidFontFamily}`;
  ctx.fillStyle = '#0F0F0F';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(eidText, 384, 261, 444);

  // 5. Render Employee Full Name at the original name position (purple)
  const nameText = employee.fullName.trim().toUpperCase();
  const nameFontFamily = '"Oswald", "Plus Jakarta Sans", Arial, sans-serif';
  const nameSize = fitFontSize(ctx, nameText, 836, 78, 42, 700, nameFontFamily);
  ctx.font = `700 ${nameSize}px ${nameFontFamily}`;
  ctx.fillStyle = '#5B047B';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(nameText, CARD_WIDTH / 2, 1052, 836);

  // 6. Render Employee Designation at the original designation position (purple)
  const desigText = employee.designation.trim().toUpperCase();
  const desigFontFamily = '"Plus Jakarta Sans", Arial, sans-serif';
  const desigSize = fitFontSize(ctx, desigText, 820, 52, 30, 800, desigFontFamily);
  ctx.font = `800 ${desigSize}px ${desigFontFamily}`;
  ctx.fillStyle = '#5B047B';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(desigText, CARD_WIDTH / 2, 1226, 820);

  // 7. Render Mobile Number at the original mobile position
  const mobText = `Mob: ${employee.mobileNumber.trim()}`;
  const mobFontFamily = '"Oswald", "Plus Jakarta Sans", Arial, sans-serif';
  ctx.font = `700 48px ${mobFontFamily}`;
  ctx.fillStyle = '#0F0F0F';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(mobText, CARD_WIDTH / 2, 1311, 500);

  return canvas;
}

export async function renderIdCardDataUrl(
  employee: Pick<EmployeeRecord, 'employeeCode' | 'fullName' | 'designation' | 'mobileNumber' | 'photoDataUrl'>,
  options: RenderCardOptions = {}
): Promise<string> {
  const canvas = await renderIdCardCanvas(employee, options);
  return canvas.toDataURL('image/png', 1.0);
}

function sanitizeFileSlug(code: string, name: string): string {
  const cleanCode = code.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanName = name.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32);
  return `OSLCS_${cleanCode}_${cleanName}`;
}

export async function downloadIdCardPng(
  employee: Pick<EmployeeRecord, 'employeeCode' | 'fullName' | 'designation' | 'mobileNumber' | 'photoDataUrl'>,
  options: RenderCardOptions = {}
): Promise<void> {
  const dataUrl = await renderIdCardDataUrl(employee, options);
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${sanitizeFileSlug(employee.employeeCode, employee.fullName)}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function downloadIdCardPdf(
  employee: Pick<EmployeeRecord, 'employeeCode' | 'fullName' | 'designation' | 'mobileNumber' | 'photoDataUrl'>,
  options: RenderCardOptions = {}
): Promise<void> {
  const dataUrl = await renderIdCardDataUrl(employee, options);
  // Exact card proportions in mm (54mm wide x 96.71mm tall)
  const pdfWidth = 54;
  const pdfHeight = Number(((CARD_HEIGHT / CARD_WIDTH) * pdfWidth).toFixed(2));
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [pdfWidth, pdfHeight],
    compress: true,
  });
  pdf.addImage(dataUrl, 'PNG', 0, 0, pdfWidth, pdfHeight, undefined, 'FAST');
  pdf.save(`${sanitizeFileSlug(employee.employeeCode, employee.fullName)}.pdf`);
}

export async function downloadApprovedCardsZip(
  employees: EmployeeRecord[],
  onProgress?: (completed: number, total: number) => void
): Promise<void> {
  const zip = new JSZip();
  const folder = zip.folder('OSLCS_Approved_ID_Cards');
  if (!folder) {
    throw new Error('Failed to initialize ZIP archive.');
  }

  for (let i = 0; i < employees.length; i += 1) {
    const emp = employees[i];
    const dataUrl = await renderIdCardDataUrl(emp, { watermark: false });
    const base64Data = dataUrl.split(',')[1];
    folder.file(`${sanitizeFileSlug(emp.employeeCode, emp.fullName)}.png`, base64Data, {
      base64: true,
    });
    if (onProgress) {
      onProgress(i + 1, employees.length);
    }
  }

  const manifestLines = [
    'OSLCS Official Approved Employee ID Cards Archive',
    `Generated: ${new Date().toISOString()}`,
    `Total Cards: ${employees.length}`,
    '',
    ...employees.map(
      (e) => `${e.employeeCode} | ${e.fullName} | ${e.designation} | ${e.mobileNumber}`
    ),
  ];
  folder.file('manifest.txt', manifestLines.join('\n'));

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `OSLCS_Approved_ID_Cards_${new Date().toISOString().slice(0, 10)}.zip`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportEmployeesSpreadsheet(
  employees: EmployeeRecord[],
  format: 'xlsx' | 'csv'
): void {
  const rows = employees.map((emp) => ({
    'Application No.': emp.applicationNumber,
    'Employee Code': emp.employeeCode,
    'Full Name': emp.fullName,
    Designation: emp.designation,
    'Mobile Number': emp.mobileNumber,
    Status: emp.status.toUpperCase(),
    'Registration Date': emp.submittedAt.toLocaleString('en-IN'),
    'Reviewed By': emp.reviewedBy || '-',
    'Reviewed Date': emp.reviewedAt ? emp.reviewedAt.toLocaleString('en-IN') : '-',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'OSLCS Employees');

  const dateSlug = new Date().toISOString().slice(0, 10);
  if (format === 'csv') {
    XLSX.writeFile(workbook, `OSLCS_Employees_${dateSlug}.csv`, { bookType: 'csv' });
  } else {
    XLSX.writeFile(workbook, `OSLCS_Employees_${dateSlug}.xlsx`, { bookType: 'xlsx' });
  }
}
