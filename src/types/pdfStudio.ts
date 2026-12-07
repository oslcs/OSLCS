export interface PdfHistoryRecord {
  id: string;
  originalFilename: string;
  modifiedFilename: string;
  fileSizeBytes: number;
  originalSizeBytes: number;
  pageCount: number;
  operationsSummary: string;
  operationsCount: number;
  downloadCount: number;
  isEncrypted: boolean;
  inlinePdfBase64?: string;
  actor: string;
  uploadedAt: Date;
  lastModifiedAt: Date;
}

export type PdfEditorTool =
  | 'pages'
  | 'edit-text'
  | 'change-logo'
  | 'merge'
  | 'split'
  | 'compress'
  | 'convert'
  | 'annotate'
  | 'security'
  | 'ocr';

export interface PdfExtractedTextItem {
  id: string;
  pageNumber: number;
  text: string;
  fontSize: number;
  fontFamily: 'helvetica' | 'times' | 'courier';
  bold: boolean;
  italic: boolean;
  // Viewport-normalized percentages (0..100) for click-to-edit overlay
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  // Viewport scale=1 coordinates for exact PDF coordinate round-trip
  vx: number;
  vy: number;
  vWidth: number;
  vHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  // Unrotated PDF page point coordinates
  pdfX: number;
  pdfY: number;
  pdfBoxX: number;
  pdfBoxY: number;
  pdfBoxWidth: number;
  pdfBoxHeight: number;
  pageRotationDeg: number;
}

export interface PdfTextEditInstruction {
  targetItem?: PdfExtractedTextItem;
  // Optional freehand box when clicking anywhere (e.g. scanned PDFs)
  customArea?: {
    pageNumber: number;
    leftPct: number;
    topPct: number;
    widthPct: number;
    heightPct: number;
  };
  newText: string;
  fontSize: number;
  fontFamily: 'helvetica' | 'times' | 'courier';
  bold: boolean;
  italic: boolean;
  textColorHex: string;
  bgColorHex: string; // 'transparent' or '#FFFFFF' etc.
  expandMaskToFit: boolean;
  xNudgePt?: number;
  yNudgePt?: number;
  align?: 'left' | 'center' | 'right';
  maskPadXPt?: number;
  maskPadYPt?: number;
  letterSpacingPt?: number;
  opacity?: number;
  rotationDeg?: number;
  lineHeight?: number;
}

export type PdfPreviewMode = 'after' | 'before' | 'split';

export type PdfOverlayPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'custom';

export interface PdfTextOverlayOptions {
  text: string;
  fontSize: number;
  colorHex: string;
  opacity: number;
  bold: boolean;
  position: PdfOverlayPosition;
  customXPercent: number;
  customYPercent: number;
  targetPages: number[]; // 1-based page numbers
}

export interface PdfPageNumberOptions {
  format: 'page_x_of_y' | 'x_slash_y' | 'x_only';
  position: 'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-right';
  fontSize: number;
  colorHex: string;
  startNumber: number;
}

export interface PdfWatermarkOptions {
  text: string;
  fontSize: number;
  colorHex: string;
  opacity: number;
  rotationDeg: number;
  targetPages: number[];
}

export interface PdfLogoOverlayOptions {
  position: PdfOverlayPosition;
  customXPercent: number;
  customYPercent: number;
  widthPercent: number;
  customBox?: {
    leftPct: number;
    topPct: number;
    widthPct: number;
    heightPct: number;
  };
  fitMode?: 'contain' | 'stretch';
  coverBgHex?: string; // 'transparent' or '#FFFFFF' etc. to mask an existing logo
  opacity: number;
  targetPages: number[];
}

export type PdfCompressPreset = 'structure' | 'balanced' | 'compact';

export interface PdfMergeQueueItem {
  id: string;
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  sizeBytes: number;
  password?: string;
}
