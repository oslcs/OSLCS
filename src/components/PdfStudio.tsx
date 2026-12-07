import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckSquare,
  Combine,
  Copy,
  Download,
  Eraser,
  Eye,
  FileCheck2,
  FileImage,
  FileKey2,
  FilePenLine,
  FilePlus2,
  FileText,
  FolderOpen,
  GripVertical,
  History,
  ImagePlus,
  Layers,
  ListPlus,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Minimize,
  Move,
  Pipette,
  Printer,
  RotateCcw,
  RotateCw,
  Save,
  ScanText,
  Scissors,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Stamp,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addImageOrLogoToPdf,
  addPageNumbersToPdf,
  addTextOverlayToPdf,
  addWatermarkToPdf,
  applyPdfTextEdits,
  compressPdf,
  deletePdfPages,
  downloadPdfBytes,
  erasePdfArea,
  exportPdfPagesAsImages,
  extractPdfPages,
  extractPdfPageTextItems,
  findAndReplacePdfText,
  formatBytes,
  imagesToPdf,
  inspectPdfBytes,
  MAX_PDF_FILE_BYTES,
  mergePdfs,
  OSLCS_OFFICIAL_LOGO_URL,
  printPdfBytes,
  protectPdfWithPassword,
  readAndValidatePdfFile,
  removePdfPassword,
  renderPdfPageToCanvas,
  renderPdfThumbnails,
  reorderPdfPages,
  rotatePdfPages,
  runOcrOnPdfPage,
  sanitizeFilenameBase,
  splitPdfByRanges,
  splitPdfToAllPagesZip,
  triggerBlobDownload,
} from '../lib/pdfStudioEngine';
import {
  base64ToUint8,
  createPdfHistoryEntry,
  deletePdfHistoryEntry,
  generatePdfDocId,
  incrementPdfDownloadCount,
  loadLocalPdfBinaries,
  subscribePdfDocuments,
  updatePdfHistoryEntry,
} from '../lib/pdfStudioStorage';
import type {
  PdfCompressPreset,
  PdfEditorTool,
  PdfExtractedTextItem,
  PdfHistoryRecord,
  PdfMergeQueueItem,
  PdfOverlayPosition,
  PdfPreviewMode,
  PdfTextEditInstruction,
} from '../types/pdfStudio';

interface PdfStudioProps {
  adminActorLabel: string;
  onToast: (type: 'success' | 'error', text: string) => void;
}

interface ActiveWorkspaceDoc {
  id: string;
  originalFilename: string;
  modifiedFilename: string;
  originalBytes: Uint8Array;
  currentBytes: Uint8Array;
  pageCount: number;
  operations: string[];
  downloadCount: number;
  isEncrypted: boolean;
  needsPassword: boolean;
  activePassword?: string;
  savedToHistory: boolean;
}

interface UndoSnapshot {
  bytes: Uint8Array;
  pageCount: number;
  operations: string[];
  modifiedFilename: string;
  isEncrypted: boolean;
}

interface StagedTextEdit {
  id: string;
  pageNumber: number;
  label: string;
  instruction: PdfTextEditInstruction;
}

const SAMPLE_QUOTATIONS = [
  {
    label: 'OSLCS Solar Quotation',
    filename: 'PRIYANKA_QUOTATION.pdf',
    url: '/assets/aistudio/PRIYANKA_QUOTATION__2___1__3b41dc75.pdf',
  },
  {
    label: 'Green Mission Quotation',
    filename: 'GREEN_MISSION_QUOTATION.pdf',
    url: '/assets/aistudio/GREEN_MISSION_QUOTATION__a1aef6ac.pdf',
  },
];

export function PdfStudio({ adminActorLabel, onToast }: PdfStudioProps) {
  // Persisted Firestore PDF history
  const [historyDocs, setHistoryDocs] = useState<PdfHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historySearch, setHistorySearch] = useState('');

  // Active editor workspace state
  const [activeDoc, setActiveDoc] = useState<ActiveWorkspaceDoc | null>(null);
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [selectedPages, setSelectedPages] = useState<number[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1.0);
  const [previewMode, setPreviewMode] = useState<PdfPreviewMode>('after');
  const [isFullscreenModal, setIsFullscreenModal] = useState(false);

  // Preview canvases & thumbnails
  const afterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const afterRenderTaskRef = useRef<{ cancel: () => void } | null>(null);
  const beforeRenderTaskRef = useRef<{ cancel: () => void } | null>(null);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [thumbsLoading, setThumbsLoading] = useState(false);
  const [dragPageIdx, setDragPageIdx] = useState<number | null>(null);

  // Busy & progress states
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState<number | null>(null);
  const [dragOverUpload, setDragOverUpload] = useState(false);
  const pdfUploadInputRef = useRef<HTMLInputElement | null>(null);
  const mergeUploadInputRef = useRef<HTMLInputElement | null>(null);
  const imagesToPdfInputRef = useRef<HTMLInputElement | null>(null);
  const overlayImageInputRef = useRef<HTMLInputElement | null>(null);

  // Tool panel selector
  const [activeTool, setActiveTool] = useState<PdfEditorTool>('pages');

  // Password unlock prompt for encrypted PDFs
  const [unlockInput, setUnlockInput] = useState('');

  // Merge tool state
  const [mergeQueue, setMergeQueue] = useState<PdfMergeQueueItem[]>([]);

  // Split tool state
  const [splitRanges, setSplitRanges] = useState('1-1');

  // Compress tool state
  const [compressPreset, setCompressPreset] = useState<PdfCompressPreset>('balanced');

  // Convert tool state
  const [imageToPdfFiles, setImageToPdfFiles] = useState<File[]>([]);
  const [imageToPdfLayout, setImageToPdfLayout] = useState<'fit' | 'a4'>('a4');
  const [exportImgFormat, setExportImgFormat] = useState<'png' | 'jpg'>('png');
  const [exportImgScale, setExportImgScale] = useState<number>(2);
  const [exportImgScope, setExportImgScope] = useState<'current' | 'selected' | 'all'>('all');

  // Annotate & Stamp tool state
  const [annotateSubTab, setAnnotateSubTab] = useState<'text' | 'numbers' | 'watermark' | 'logo'>(
    'text'
  );
  const [overlayText, setOverlayText] = useState('VERIFIED BY OSLCS');
  const [overlayTextSize, setOverlayTextSize] = useState(16);
  const [overlayTextColor, setOverlayTextColor] = useState('#5B047B');
  const [overlayTextBold, setOverlayTextBold] = useState(true);
  const [overlayTextPos, setOverlayTextPos] = useState<PdfOverlayPosition>('top-right');
  const [overlayTextCustomX, setOverlayTextCustomX] = useState(50);
  const [overlayTextCustomY, setOverlayTextCustomY] = useState(50);
  const [overlayScope, setOverlayScope] = useState<'current' | 'selected' | 'all'>('all');

  const [pageNumFormat, setPageNumFormat] = useState<'page_x_of_y' | 'x_slash_y' | 'x_only'>(
    'page_x_of_y'
  );
  const [pageNumPos, setPageNumPos] = useState<
    'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-right'
  >('bottom-center');
  const [pageNumSize, setPageNumSize] = useState(11);
  const [pageNumColor, setPageNumColor] = useState('#1E293B');
  const [pageNumStart, setPageNumStart] = useState(1);

  const [wmText, setWmText] = useState('OSLCS OFFICIAL');
  const [wmSize, setWmSize] = useState(44);
  const [wmColor, setWmColor] = useState('#C8102E');
  const [wmOpacity, setWmOpacity] = useState(0.22);
  const [wmRotation, setWmRotation] = useState(-45);

  const [logoBytes, setLogoBytes] = useState<Uint8Array | null>(null);
  const [logoIsPng, setLogoIsPng] = useState(false);
  const [logoLabel, setLogoLabel] = useState<string>('No image selected');
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [logoPos, setLogoPos] = useState<PdfOverlayPosition>('top-left');
  const [logoWidthPct, setLogoWidthPct] = useState(16);
  const [logoOpacity, setLogoOpacity] = useState(1);
  const [logoBox, setLogoBox] = useState<{
    leftPct: number;
    topPct: number;
    widthPct: number;
    heightPct: number;
  }>({ leftPct: 4, topPct: 4, widthPct: 18, heightPct: 10 });
  const [logoCoverOld, setLogoCoverOld] = useState(true);
  const [logoCoverBgHex, setLogoCoverBgHex] = useState('#FFFFFF');
  const [logoFitMode, setLogoFitMode] = useState<'contain' | 'stretch'>('contain');
  const [logoTargetScope, setLogoTargetScope] = useState<'current' | 'all'>('current');

  // Security tool state
  const [protectUserPw, setProtectUserPw] = useState('');
  const [protectOwnerPw, setProtectOwnerPw] = useState('');
  const [protectAllowPrint, setProtectAllowPrint] = useState(true);
  const [protectAllowCopy, setProtectAllowCopy] = useState(false);
  const [removePwInput, setRemovePwInput] = useState('');

  // OCR tool state
  const [ocrText, setOcrText] = useState('');

  // Interactive Edit PDF Text tool state
  const [pageTextItems, setPageTextItems] = useState<PdfExtractedTextItem[]>([]);
  const [textItemsLoading, setTextItemsLoading] = useState(false);
  const [textExtractMode, setTextExtractMode] = useState<'line' | 'word'>('line');
  const [editSubMode, setEditSubMode] = useState<'click-edit' | 'find-replace'>('click-edit');
  const [textClickMode, setTextClickMode] = useState<'select' | 'custom-area'>('select');
  const [selectedTextItem, setSelectedTextItem] = useState<PdfExtractedTextItem | null>(null);
  const [customEditArea, setCustomEditArea] = useState<{
    pageNumber: number;
    leftPct: number;
    topPct: number;
    widthPct: number;
    heightPct: number;
  } | null>(null);
  const [editNewText, setEditNewText] = useState('');
  const [editFontSize, setEditFontSize] = useState(11);
  const [editFontFamily, setEditFontFamily] = useState<'helvetica' | 'times' | 'courier'>('helvetica');
  const [editBold, setEditBold] = useState(false);
  const [editItalic, setEditItalic] = useState(false);
  const [editTextColor, setEditTextColor] = useState('#0F172A');
  const [editBgColor, setEditBgColor] = useState('#FFFFFF');
  const [editBgTransparent, setEditBgTransparent] = useState(false);
  const [editExpandMask, setEditExpandMask] = useState(true);
  const [editXNudgePt, setEditXNudgePt] = useState(0);
  const [editYNudgePt, setEditYNudgePt] = useState(0);
  const [editNudgeStep, setEditNudgeStep] = useState<number>(2);
  const [editAlign, setEditAlign] = useState<'left' | 'center' | 'right'>('left');
  const [editLetterSpacing, setEditLetterSpacing] = useState(0);
  const [editOpacity, setEditOpacity] = useState(1);
  const [editRotationDeg, setEditRotationDeg] = useState(0);
  const [editMaskPadX, setEditMaskPadX] = useState(1);
  const [editMaskPadY, setEditMaskPadY] = useState(1);
  const [stagedTextEdits, setStagedTextEdits] = useState<StagedTextEdit[]>([]);
  const [textListFilter, setTextListFilter] = useState('');
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findMatchCase, setFindMatchCase] = useState(false);
  const [findScope, setFindScope] = useState<'current' | 'all'>('all');

  const previewSurfaceRef = useRef<HTMLDivElement | null>(null);
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const editTextInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [canvasBaseWidth, setCanvasBaseWidth] = useState(595);
  const [canvasRenderedWidth, setCanvasRenderedWidth] = useState(595);
  const [activeCanvasDrag, setActiveCanvasDrag] = useState<{
    kind:
      | 'move-selected-text'
      | 'move-custom-text'
      | 'resize-custom-text'
      | 'move-logo-box'
      | 'resize-logo-box';
    startClientX: number;
    startClientY: number;
    startXNudgePt?: number;
    startYNudgePt?: number;
    startBox?: { leftPct: number; topPct: number; widthPct: number; heightPct: number };
  } | null>(null);

  // Subscribe to Firestore pdf_documents
  useEffect(() => {
    setHistoryLoading(true);
    const unsub = subscribePdfDocuments(
      (docs) => {
        setHistoryDocs(docs);
        setHistoryLoading(false);
      },
      (err) => {
        console.error('PDF history listener error:', err);
        setHistoryLoading(false);
      }
    );
    return () => unsub();
  }, []);

  // Load interactive text items when Edit PDF Text tool is active
  useEffect(() => {
    if (!activeDoc || activeDoc.needsPassword || activeTool !== 'edit-text') {
      return;
    }
    let cancelled = false;
    setTextItemsLoading(true);
    extractPdfPageTextItems(activeDoc.currentBytes, currentPage, activeDoc.activePassword, {
      mergeLines: textExtractMode === 'line',
    })
      .then((items) => {
        if (!cancelled) {
          setPageTextItems(items);
          setSelectedTextItem(null);
          setCustomEditArea(null);
        }
      })
      .catch((err) => {
        console.warn('Text layer extraction note:', err);
        if (!cancelled) setPageTextItems([]);
      })
      .finally(() => {
        if (!cancelled) setTextItemsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDoc, currentPage, activeTool, textExtractMode]);

  // Track rendered canvas width for accurate CSS overlay typography scaling
  useEffect(() => {
    const el = previewSurfaceRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 0) setCanvasRenderedWidth(w);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [activeDoc, previewMode, zoom]);

  // Keyboard arrow nudging for precision positioning
  useEffect(() => {
    if (!activeDoc || activeDoc.needsPassword) return;
    if (activeTool !== 'edit-text' && activeTool !== 'change-logo') return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        return;
      }

      if (activeTool === 'edit-text' && selectedTextItem) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : editNudgeStep;
        if (e.key === 'ArrowLeft') setEditXNudgePt((x) => Number((x - step).toFixed(1)));
        if (e.key === 'ArrowRight') setEditXNudgePt((x) => Number((x + step).toFixed(1)));
        if (e.key === 'ArrowUp') setEditYNudgePt((y) => Number((y + step).toFixed(1)));
        if (e.key === 'ArrowDown') setEditYNudgePt((y) => Number((y - step).toFixed(1)));
      } else if (activeTool === 'edit-text' && customEditArea) {
        e.preventDefault();
        const delta = (e.shiftKey ? 5 : editNudgeStep) * 0.35;
        setCustomEditArea((a) => {
          if (!a) return a;
          if (e.key === 'ArrowLeft') return { ...a, leftPct: Math.max(0, Number((a.leftPct - delta).toFixed(2))) };
          if (e.key === 'ArrowRight') return { ...a, leftPct: Math.min(98 - a.widthPct, Number((a.leftPct + delta).toFixed(2))) };
          if (e.key === 'ArrowUp') return { ...a, topPct: Math.max(0, Number((a.topPct - delta).toFixed(2))) };
          return { ...a, topPct: Math.min(98 - a.heightPct, Number((a.topPct + delta).toFixed(2))) };
        });
      } else if (activeTool === 'change-logo') {
        e.preventDefault();
        const delta = e.shiftKey ? 2 : 0.5;
        setLogoPos('custom');
        setLogoBox((b) => {
          if (e.key === 'ArrowLeft') return { ...b, leftPct: Math.max(0, Number((b.leftPct - delta).toFixed(1))) };
          if (e.key === 'ArrowRight') return { ...b, leftPct: Math.min(98 - b.widthPct, Number((b.leftPct + delta).toFixed(1))) };
          if (e.key === 'ArrowUp') return { ...b, topPct: Math.max(0, Number((b.topPct - delta).toFixed(1))) };
          return { ...b, topPct: Math.min(98 - b.heightPct, Number((b.topPct + delta).toFixed(1))) };
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDoc, activeTool, selectedTextItem, customEditArea, editNudgeStep]);

  const sampleCanvasPixelHex = useCallback((leftPct: number, topPct: number): string => {
    const canvas = afterCanvasRef.current;
    if (!canvas) return '#FFFFFF';
    const ctx = canvas.getContext('2d');
    if (!ctx) return '#FFFFFF';
    const px = Math.max(
      0,
      Math.min(canvas.width - 1, Math.floor((leftPct / 100) * canvas.width))
    );
    const py = Math.max(
      0,
      Math.min(canvas.height - 1, Math.floor((topPct / 100) * canvas.height))
    );
    try {
      const [r, g, b, a] = ctx.getImageData(px, py, 1, 1).data;
      if (a < 30) return '#FFFFFF';
      return (
        '#' +
        [r, g, b]
          .map((n) => n.toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase()
      );
    } catch {
      return '#FFFFFF';
    }
  }, []);

  const handleSelectTextItemForEdit = (item: PdfExtractedTextItem, focusInput = false) => {
    const existingStaged = stagedTextEdits.find((s) => s.id === item.id);
    setSelectedTextItem(item);
    setCustomEditArea(null);
    setTextClickMode('select');
    if (existingStaged) {
      const inst = existingStaged.instruction;
      setEditNewText(inst.newText);
      setEditFontSize(inst.fontSize);
      setEditFontFamily(inst.fontFamily);
      setEditBold(inst.bold);
      setEditItalic(inst.italic);
      setEditTextColor(inst.textColorHex);
      setEditBgTransparent(inst.bgColorHex === 'transparent');
      if (inst.bgColorHex !== 'transparent') setEditBgColor(inst.bgColorHex);
      setEditExpandMask(inst.expandMaskToFit);
      setEditXNudgePt(inst.xNudgePt ?? 0);
      setEditYNudgePt(inst.yNudgePt ?? 0);
      setEditAlign(inst.align ?? 'left');
      setEditLetterSpacing(inst.letterSpacingPt ?? 0);
      setEditOpacity(inst.opacity ?? 1);
      setEditRotationDeg(inst.rotationDeg ?? 0);
      setEditMaskPadX(inst.maskPadXPt ?? 1);
      setEditMaskPadY(inst.maskPadYPt ?? 1);
    } else {
      setEditNewText(item.text);
      setEditFontSize(Math.round(item.fontSize * 10) / 10);
      setEditFontFamily(item.fontFamily);
      setEditBold(item.bold);
      setEditItalic(item.italic);
      setEditBgTransparent(false);
      setEditBgColor(sampleCanvasPixelHex(item.leftPct, item.topPct));
      setEditXNudgePt(0);
      setEditYNudgePt(0);
      setEditAlign('left');
      setEditLetterSpacing(0);
      setEditOpacity(1);
      setEditRotationDeg(0);
      setEditMaskPadX(1);
      setEditMaskPadY(1);
    }
    if (focusInput) {
      setTimeout(() => {
        editTextInputRef.current?.focus();
        editTextInputRef.current?.select();
      }, 30);
    }
  };

  const handleCanvasCustomSpotClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!activeDoc) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (activeTool === 'change-logo') {
      const clickX = ((e.clientX - rect.left) / rect.width) * 100;
      const clickY = ((e.clientY - rect.top) / rect.height) * 100;
      const newLeft = Math.max(0, Math.min(98 - logoBox.widthPct, clickX - logoBox.widthPct / 2));
      const newTop = Math.max(0, Math.min(98 - logoBox.heightPct, clickY - logoBox.heightPct / 2));
      setLogoBox((prev) => ({
        ...prev,
        leftPct: Number(newLeft.toFixed(1)),
        topPct: Number(newTop.toFixed(1)),
      }));
      setLogoPos('custom');
      setLogoCoverBgHex(sampleCanvasPixelHex(Math.max(0.5, newLeft), Math.max(0.5, newTop)));
      return;
    }

    if (activeTool !== 'edit-text' || textClickMode !== 'custom-area') return;
    const leftPct = Math.max(0, Math.min(88, ((e.clientX - rect.left) / rect.width) * 100));
    const topPct = Math.max(0, Math.min(94, ((e.clientY - rect.top) / rect.height) * 100));
    setSelectedTextItem(null);
    setEditXNudgePt(0);
    setEditYNudgePt(0);
    setCustomEditArea({
      pageNumber: currentPage,
      leftPct: Number(leftPct.toFixed(2)),
      topPct: Number(topPct.toFixed(2)),
      widthPct: 22,
      heightPct: 3.2,
    });
    setEditNewText('');
    setEditBgTransparent(false);
    setEditBgColor(sampleCanvasPixelHex(leftPct, topPct));
  };

  // Drag / resize interaction on the live PDF canvas
  useEffect(() => {
    if (!activeCanvasDrag) return;
    const handlePointerMove = (ev: PointerEvent) => {
      const surface = previewSurfaceRef.current;
      if (!surface) return;
      const rect = surface.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dxPct = ((ev.clientX - activeCanvasDrag.startClientX) / rect.width) * 100;
      const dyPct = ((ev.clientY - activeCanvasDrag.startClientY) / rect.height) * 100;

      if (activeCanvasDrag.kind === 'move-selected-text' && selectedTextItem) {
        const dxPt = (dxPct / 100) * selectedTextItem.viewportWidth;
        const dyPt = -(dyPct / 100) * selectedTextItem.viewportHeight;
        setEditXNudgePt(Number(((activeCanvasDrag.startXNudgePt || 0) + dxPt).toFixed(1)));
        setEditYNudgePt(Number(((activeCanvasDrag.startYNudgePt || 0) + dyPt).toFixed(1)));
      } else if (activeCanvasDrag.kind === 'move-custom-text' && activeCanvasDrag.startBox) {
        const b = activeCanvasDrag.startBox;
        setCustomEditArea((prev) =>
          prev
            ? {
                ...prev,
                leftPct: Number(Math.max(0, Math.min(98 - b.widthPct, b.leftPct + dxPct)).toFixed(2)),
                topPct: Number(Math.max(0, Math.min(98 - b.heightPct, b.topPct + dyPct)).toFixed(2)),
              }
            : prev
        );
      } else if (activeCanvasDrag.kind === 'resize-custom-text' && activeCanvasDrag.startBox) {
        const b = activeCanvasDrag.startBox;
        setCustomEditArea((prev) =>
          prev
            ? {
                ...prev,
                widthPct: Number(
                  Math.max(4, Math.min(98 - b.leftPct, b.widthPct + dxPct)).toFixed(2)
                ),
                heightPct: Number(
                  Math.max(1.8, Math.min(40, b.heightPct + dyPct)).toFixed(2)
                ),
              }
            : prev
        );
      } else if (activeCanvasDrag.kind === 'move-logo-box' && activeCanvasDrag.startBox) {
        const b = activeCanvasDrag.startBox;
        setLogoPos('custom');
        setLogoBox({
          ...b,
          leftPct: Number(Math.max(0, Math.min(98 - b.widthPct, b.leftPct + dxPct)).toFixed(1)),
          topPct: Number(Math.max(0, Math.min(98 - b.heightPct, b.topPct + dyPct)).toFixed(1)),
        });
      } else if (activeCanvasDrag.kind === 'resize-logo-box' && activeCanvasDrag.startBox) {
        const b = activeCanvasDrag.startBox;
        setLogoPos('custom');
        setLogoBox({
          ...b,
          widthPct: Number(Math.max(4, Math.min(96 - b.leftPct, b.widthPct + dxPct)).toFixed(1)),
          heightPct: Number(
            Math.max(3, Math.min(96 - b.topPct, b.heightPct + dyPct)).toFixed(1)
          ),
        });
      }
    };
    const handlePointerUp = () => {
      setActiveCanvasDrag(null);
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [activeCanvasDrag, selectedTextItem]);

  useEffect(() => {
    return () => {
      if (logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
    };
  }, [logoPreviewUrl]);

  const filteredTextItems = useMemo(() => {
    const q = textListFilter.trim().toLowerCase();
    if (!q) return pageTextItems;
    return pageTextItems.filter((item) => item.text.toLowerCase().includes(q));
  }, [pageTextItems, textListFilter]);

  // Studio summary KPIs
  const studioStats = useMemo(() => {
    const totalPdfs = historyDocs.length;
    const recentCount = Math.min(5, totalPdfs);
    const totalEdits = historyDocs.reduce((acc, d) => acc + (d.operationsCount || 0), 0);
    const totalDownloads = historyDocs.reduce((acc, d) => acc + (d.downloadCount || 0), 0);
    return { totalPdfs, recentCount, totalEdits, totalDownloads };
  }, [historyDocs]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return historyDocs;
    return historyDocs.filter((d) =>
      [d.originalFilename, d.modifiedFilename, d.operationsSummary]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [historyDocs, historySearch]);

  // Render thumbnails when active document bytes or password change
  useEffect(() => {
    if (!activeDoc || activeDoc.needsPassword) {
      setThumbnails([]);
      return;
    }
    let cancelled = false;
    setThumbsLoading(true);
    renderPdfThumbnails(activeDoc.currentBytes, 150, activeDoc.activePassword)
      .then((thumbs) => {
        if (!cancelled) setThumbnails(thumbs);
      })
      .catch((err) => {
        console.warn('Thumbnail render warning:', err);
        if (!cancelled) setThumbnails([]);
      })
      .finally(() => {
        if (!cancelled) setThumbsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDoc]);

  // Render main preview canvas(es) when page, zoom, mode, or bytes change
  useEffect(() => {
    if (!activeDoc || activeDoc.needsPassword) return;
    let cancelled = false;

    const drawMain = async () => {
      try {
        const appliedScale = previewMode === 'split' ? Math.min(zoom, 0.95) : zoom;
        if ((previewMode === 'after' || previewMode === 'split') && afterCanvasRef.current) {
          const dims = await renderPdfPageToCanvas({
            bytes: activeDoc.currentBytes,
            pageNumber: currentPage,
            canvas: afterCanvasRef.current,
            scale: appliedScale,
            password: activeDoc.activePassword,
            activeRenderTaskRef: afterRenderTaskRef,
          });
          if (!cancelled && dims.width > 0) {
            setCanvasBaseWidth(dims.width / Math.max(0.1, appliedScale));
            setCanvasRenderedWidth(previewSurfaceRef.current?.clientWidth || dims.width);
          }
        }
        if ((previewMode === 'before' || previewMode === 'split') && beforeCanvasRef.current) {
          await renderPdfPageToCanvas({
            bytes: activeDoc.originalBytes,
            pageNumber: Math.min(currentPage, activeDoc.pageCount),
            canvas: beforeCanvasRef.current,
            scale: appliedScale,
            password: activeDoc.activePassword,
            activeRenderTaskRef: beforeRenderTaskRef,
          });
        }
        if (isFullscreenModal && fullscreenCanvasRef.current && !cancelled) {
          await renderPdfPageToCanvas({
            bytes: activeDoc.currentBytes,
            pageNumber: currentPage,
            canvas: fullscreenCanvasRef.current,
            scale: Math.max(zoom, 1.35),
            password: activeDoc.activePassword,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('RenderingCancelledException') && !cancelled) {
          console.warn('Preview render note:', msg);
        }
      }
    };

    void drawMain();
    return () => {
      cancelled = true;
    };
  }, [activeDoc, currentPage, zoom, previewMode, isFullscreenModal]);

  const syncSavedRecord = useCallback(
    async (docState: ActiveWorkspaceDoc, isNewRecord: boolean) => {
      const summary = docState.operations.slice(-12).join(' · ').slice(0, 500) || 'Uploaded';
      if (isNewRecord) {
        await createPdfHistoryEntry({
          id: docState.id,
          originalFilename: docState.originalFilename,
          modifiedFilename: docState.modifiedFilename,
          originalBytes: docState.originalBytes,
          currentBytes: docState.currentBytes,
          pageCount: docState.pageCount,
          operationsSummary: summary,
          operationsCount: docState.operations.length,
          isEncrypted: docState.isEncrypted,
          actor: adminActorLabel,
        });
      } else {
        await updatePdfHistoryEntry({
          id: docState.id,
          modifiedFilename: docState.modifiedFilename,
          originalBytes: docState.originalBytes,
          currentBytes: docState.currentBytes,
          pageCount: docState.pageCount,
          operationsSummary: summary,
          operationsCount: docState.operations.length,
          downloadCount: docState.downloadCount,
          isEncrypted: docState.isEncrypted,
          actor: adminActorLabel,
        });
      }
    },
    [adminActorLabel]
  );

  const openBytesInStudio = useCallback(
    async (params: {
      bytes: Uint8Array;
      filename: string;
      operationLabel: string;
      password?: string;
    }) => {
      const inspection = await inspectPdfBytes(params.bytes, params.password);
      const id = generatePdfDocId();
      const base = sanitizeFilenameBase(params.filename);
      const cleanOrig = params.filename.slice(0, 160);
      const cleanMod = `${base}_edited.pdf`.slice(0, 160);

      const newDoc: ActiveWorkspaceDoc = {
        id,
        originalFilename: cleanOrig,
        modifiedFilename: cleanMod,
        originalBytes: params.bytes.slice(),
        currentBytes: params.bytes.slice(),
        pageCount: inspection.needsPassword ? 1 : inspection.pageCount,
        operations: [params.operationLabel],
        downloadCount: 0,
        isEncrypted: inspection.isEncrypted,
        needsPassword: inspection.needsPassword,
        activePassword: params.password,
        savedToHistory: true,
      };

      setActiveDoc(newDoc);
      setUndoStack([]);
      setStagedTextEdits([]);
      setSelectedPages([]);
      setCurrentPage(1);
      setZoom(1.0);
      setPreviewMode('after');
      setOcrText('');

      if (!inspection.needsPassword) {
        await syncSavedRecord(newDoc, true);
        setSplitRanges(`1-${inspection.pageCount}`);
      }
      return newDoc;
    },
    [syncSavedRecord]
  );

  const commitEdit = useCallback(
    async (params: {
      newBytes: Uint8Array;
      newPageCount: number;
      operationLabel: string;
      isEncrypted?: boolean;
      activePassword?: string;
      newModifiedFilename?: string;
    }) => {
      if (!activeDoc) return;
      if (params.newBytes.length > MAX_PDF_FILE_BYTES) {
        throw new Error('Resulting PDF exceeds 25 MB maximum size.');
      }

      setUndoStack((prev) => [
        ...prev.slice(-9),
        {
          bytes: activeDoc.currentBytes.slice(),
          pageCount: activeDoc.pageCount,
          operations: [...activeDoc.operations],
          modifiedFilename: activeDoc.modifiedFilename,
          isEncrypted: activeDoc.isEncrypted,
        },
      ]);

      const updated: ActiveWorkspaceDoc = {
        ...activeDoc,
        currentBytes: params.newBytes.slice(),
        pageCount: params.newPageCount,
        modifiedFilename: (params.newModifiedFilename || activeDoc.modifiedFilename).slice(0, 160),
        operations: [...activeDoc.operations, params.operationLabel],
        isEncrypted:
          typeof params.isEncrypted === 'boolean' ? params.isEncrypted : activeDoc.isEncrypted,
        needsPassword: false,
        activePassword:
          params.isEncrypted === false
            ? undefined
            : params.activePassword !== undefined
              ? params.activePassword
              : activeDoc.activePassword,
      };

      setActiveDoc(updated);
      setCurrentPage((prev) => Math.max(1, Math.min(params.newPageCount, prev)));
      setSelectedPages((prev) => prev.filter((p) => p <= params.newPageCount));
      setSplitRanges(`1-${params.newPageCount}`);

      await syncSavedRecord(updated, !activeDoc.savedToHistory);
      if (!activeDoc.savedToHistory) {
        setActiveDoc((cur) => (cur ? { ...cur, savedToHistory: true } : cur));
      }
    },
    [activeDoc, syncSavedRecord]
  );

  const handleUndoLastEdit = async () => {
    if (!activeDoc || undoStack.length === 0) return;
    const prevSnap = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    const reverted: ActiveWorkspaceDoc = {
      ...activeDoc,
      currentBytes: prevSnap.bytes.slice(),
      pageCount: prevSnap.pageCount,
      operations: prevSnap.operations,
      modifiedFilename: prevSnap.modifiedFilename,
      isEncrypted: prevSnap.isEncrypted,
    };
    setActiveDoc(reverted);
    setCurrentPage((p) => Math.max(1, Math.min(prevSnap.pageCount, p)));
    setSelectedPages([]);
    try {
      await syncSavedRecord(reverted, false);
      onToast('success', 'Reverted last PDF edit.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to sync undo.');
    }
  };

  const handleResetToOriginal = async () => {
    if (!activeDoc) return;
    try {
      const inspection = await inspectPdfBytes(activeDoc.originalBytes, activeDoc.activePassword);
      await commitEdit({
        newBytes: activeDoc.originalBytes.slice(),
        newPageCount: inspection.pageCount || activeDoc.pageCount,
        operationLabel: 'Reset to Original',
        isEncrypted: inspection.isEncrypted,
      });
      onToast('success', 'Restored original uploaded PDF.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to restore original PDF.');
    }
  };

  const handlePdfUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setBusyMessage(`Validating ${files.length} PDF file(s)...`);
    try {
      const validated: Array<{ file: File; bytes: Uint8Array }> = [];
      for (const file of files) {
        const bytes = await readAndValidatePdfFile(file);
        validated.push({ file, bytes });
      }

      // Open first uploaded file into active workspace
      const first = validated[0];
      const opened = await openBytesInStudio({
        bytes: first.bytes,
        filename: first.file.name,
        operationLabel: 'Uploaded',
      });

      // If multiple files uploaded, save remaining files to history & add all unlocked ones to merge queue
      const queueAdditions: PdfMergeQueueItem[] = [];
      if (!opened.needsPassword) {
        queueAdditions.push({
          id: opened.id,
          name: opened.originalFilename,
          bytes: opened.currentBytes,
          pageCount: opened.pageCount,
          sizeBytes: opened.currentBytes.length,
        });
      }

      for (let i = 1; i < validated.length; i++) {
        const item = validated[i];
        const insp = await inspectPdfBytes(item.bytes);
        const docId = generatePdfDocId();
        const base = sanitizeFilenameBase(item.file.name);
        if (!insp.needsPassword) {
          await createPdfHistoryEntry({
            id: docId,
            originalFilename: item.file.name.slice(0, 160),
            modifiedFilename: `${base}_edited.pdf`.slice(0, 160),
            originalBytes: item.bytes,
            currentBytes: item.bytes,
            pageCount: insp.pageCount,
            operationsSummary: 'Uploaded (Batch)',
            operationsCount: 1,
            isEncrypted: insp.isEncrypted,
            actor: adminActorLabel,
          });
          queueAdditions.push({
            id: docId,
            name: item.file.name,
            bytes: item.bytes,
            pageCount: insp.pageCount,
            sizeBytes: item.bytes.length,
          });
        }
      }

      if (queueAdditions.length > 0) {
        setMergeQueue((prev) => [...prev, ...queueAdditions]);
      }

      if (opened.needsPassword) {
        onToast(
          'success',
          `"${first.file.name}" uploaded. Enter its password to unlock preview & editing.`
        );
      } else {
        onToast(
          'success',
          files.length > 1
            ? `Uploaded ${files.length} PDFs (${first.file.name} opened in editor; all added to Merge Queue).`
            : `Loaded "${first.file.name}" (${opened.pageCount} page${opened.pageCount > 1 ? 's' : ''}).`
        );
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'PDF upload failed.');
    } finally {
      setBusyMessage(null);
      if (pdfUploadInputRef.current) pdfUploadInputRef.current.value = '';
    }
  };

  const handleLoadSamplePdf = async (sample: (typeof SAMPLE_QUOTATIONS)[number]) => {
    setBusyMessage(`Loading ${sample.label}...`);
    try {
      const resp = await fetch(sample.url);
      if (!resp.ok) throw new Error('Unable to load sample PDF file.');
      const bytes = new Uint8Array(await resp.arrayBuffer());
      const opened = await openBytesInStudio({
        bytes,
        filename: sample.filename,
        operationLabel: 'Loaded Sample PDF',
      });
      setMergeQueue((prev) => [
        ...prev,
        {
          id: opened.id,
          name: opened.originalFilename,
          bytes: opened.currentBytes,
          pageCount: opened.pageCount,
          sizeBytes: opened.currentBytes.length,
        },
      ]);
      onToast('success', `Loaded "${sample.filename}" (${opened.pageCount} pages).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to load sample PDF.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleUnlockUploadedPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoc) return;
    const pw = unlockInput.trim();
    if (!pw) {
      onToast('error', 'Enter the PDF password.');
      return;
    }
    setBusyMessage('Verifying password & unlocking preview...');
    try {
      const insp = await inspectPdfBytes(activeDoc.currentBytes, pw);
      if (insp.needsPassword) {
        throw new Error('Incorrect password for this PDF document.');
      }
      const unlockedState: ActiveWorkspaceDoc = {
        ...activeDoc,
        pageCount: insp.pageCount,
        isEncrypted: true,
        needsPassword: false,
        activePassword: pw,
        operations: [...activeDoc.operations, 'Unlocked Session'],
      };
      setActiveDoc(unlockedState);
      setSplitRanges(`1-${insp.pageCount}`);
      setUnlockInput('');
      await syncSavedRecord(unlockedState, true);
      onToast('success', `Unlocked "${activeDoc.originalFilename}" (${insp.pageCount} pages).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Invalid PDF password.');
    } finally {
      setBusyMessage(null);
    }
  };

  const resolveScopePages = (scope: 'current' | 'selected' | 'all'): number[] => {
    if (!activeDoc) return [];
    if (scope === 'current') return [currentPage];
    if (scope === 'selected') {
      return selectedPages.length > 0 ? selectedPages : [currentPage];
    }
    return Array.from({ length: activeDoc.pageCount }, (_, i) => i + 1);
  };

  const togglePageSelection = (pageNum: number) => {
    setSelectedPages((prev) =>
      prev.includes(pageNum)
        ? prev.filter((p) => p !== pageNum)
        : [...prev, pageNum].sort((a, b) => a - b)
    );
  };

  // --- Page Operations (Rotate, Delete, Reorder, Extract) ---
  const handleRotatePages = async (delta: 90 | -90) => {
    if (!activeDoc) return;
    const targets = selectedPages.length > 0 ? selectedPages : [currentPage];
    setBusyMessage(`Rotating page(s) ${targets.join(', ')}...`);
    try {
      const res = await rotatePdfPages(
        activeDoc.currentBytes,
        targets,
        delta,
        activeDoc.activePassword
      );
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Rotated P${targets.join(',')} ${delta > 0 ? '+90°' : '-90°'}`,
      });
      onToast('success', `Rotated ${targets.length} page(s).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Rotation failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleDeleteSelectedPages = async () => {
    if (!activeDoc) return;
    const targets = selectedPages.length > 0 ? selectedPages : [currentPage];
    setBusyMessage('Deleting selected page(s)...');
    try {
      const res = await deletePdfPages(activeDoc.currentBytes, targets, activeDoc.activePassword);
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Deleted Page(s) ${targets.join(',')}`,
      });
      setSelectedPages([]);
      onToast('success', `Removed ${targets.length} page(s).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Page deletion failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleReorderSwap = async (fromIdxZero: number, toIdxZero: number) => {
    if (!activeDoc) return;
    if (
      fromIdxZero === toIdxZero ||
      fromIdxZero < 0 ||
      toIdxZero < 0 ||
      fromIdxZero >= activeDoc.pageCount ||
      toIdxZero >= activeDoc.pageCount
    ) {
      return;
    }
    const order = Array.from({ length: activeDoc.pageCount }, (_, i) => i + 1);
    const [moved] = order.splice(fromIdxZero, 1);
    order.splice(toIdxZero, 0, moved);

    setBusyMessage('Reordering pages...');
    try {
      const res = await reorderPdfPages(activeDoc.currentBytes, order, activeDoc.activePassword);
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Moved P${fromIdxZero + 1}→P${toIdxZero + 1}`,
      });
      setCurrentPage(toIdxZero + 1);
      onToast('success', `Reordered page ${fromIdxZero + 1} to position ${toIdxZero + 1}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Reorder failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleExtractSelected = async (openInEditor: boolean) => {
    if (!activeDoc) return;
    const targets = selectedPages.length > 0 ? selectedPages : [currentPage];
    setBusyMessage('Extracting selected page(s)...');
    try {
      const res = await extractPdfPages(activeDoc.currentBytes, targets, activeDoc.activePassword);
      const base = sanitizeFilenameBase(activeDoc.modifiedFilename);
      const newName = `${base}_extracted.pdf`;
      if (openInEditor) {
        await openBytesInStudio({
          bytes: res.bytes,
          filename: newName,
          operationLabel: `Extracted P${targets.join(',')} from ${activeDoc.originalFilename}`,
        });
        onToast('success', `Extracted ${res.pageCount} page(s) into new active workspace.`);
      } else {
        downloadPdfBytes(res.bytes, newName);
        onToast('success', `Downloaded extracted ${res.pageCount}-page PDF.`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Extraction failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  // --- Merge Tool ---
  const handleAddFilesToMerge = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setBusyMessage('Adding PDFs to merge queue...');
    try {
      const additions: PdfMergeQueueItem[] = [];
      for (const file of files) {
        const bytes = await readAndValidatePdfFile(file);
        const insp = await inspectPdfBytes(bytes);
        if (insp.needsPassword) {
          throw new Error(`"${file.name}" is encrypted. Unlock it individually first.`);
        }
        additions.push({
          id: generatePdfDocId(),
          name: file.name,
          bytes,
          pageCount: insp.pageCount,
          sizeBytes: bytes.length,
        });
      }
      setMergeQueue((prev) => [...prev, ...additions]);
      onToast('success', `Added ${additions.length} PDF(s) to merge queue.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to add file to merge queue.');
    } finally {
      setBusyMessage(null);
      if (mergeUploadInputRef.current) mergeUploadInputRef.current.value = '';
    }
  };

  const handleAddHistoryDocToMerge = async (rec: PdfHistoryRecord) => {
    try {
      const local = await loadLocalPdfBinaries(rec.id);
      let bytes = local?.currentBytes;
      if (!bytes && rec.inlinePdfBase64) {
        bytes = base64ToUint8(rec.inlinePdfBase64);
      }
      if (!bytes) {
        throw new Error('PDF binary not cached in this browser. Re-upload the PDF to merge.');
      }
      if (rec.isEncrypted) {
        throw new Error('Remove PDF password before adding to merge queue.');
      }
      setMergeQueue((prev) => [
        ...prev,
        {
          id: `${rec.id}_${Date.now()}`,
          name: rec.modifiedFilename,
          bytes,
          pageCount: rec.pageCount,
          sizeBytes: bytes.length,
        },
      ]);
      onToast('success', `Queued "${rec.modifiedFilename}" for merge.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to queue document.');
    }
  };

  const handleExecuteMerge = async () => {
    if (mergeQueue.length < 2) {
      onToast('error', 'Add at least 2 PDF files to the merge queue.');
      return;
    }
    setBusyMessage(`Merging ${mergeQueue.length} PDF documents...`);
    try {
      const merged = await mergePdfs(
        mergeQueue.map((q) => ({ bytes: q.bytes, password: q.password }))
      );
      const outName = `OSLCS_Merged_${mergeQueue.length}files.pdf`;
      await openBytesInStudio({
        bytes: merged.bytes,
        filename: outName,
        operationLabel: `Merged ${mergeQueue.length} PDFs (${merged.pageCount} pages)`,
      });
      onToast('success', `Merged ${mergeQueue.length} files into a ${merged.pageCount}-page PDF.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'PDF merge failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  // --- Split Tool ---
  const handleSplitAllPagesZip = async () => {
    if (!activeDoc) return;
    setBusyMessage('Splitting PDF into individual pages...');
    try {
      const zipBlob = await splitPdfToAllPagesZip(
        activeDoc.currentBytes,
        activeDoc.modifiedFilename,
        activeDoc.activePassword
      );
      const base = sanitizeFilenameBase(activeDoc.modifiedFilename);
      triggerBlobDownload(zipBlob, `${base}_all_pages.zip`);
      await incrementPdfDownloadCount(activeDoc.id, activeDoc.downloadCount);
      setActiveDoc((cur) => (cur ? { ...cur, downloadCount: cur.downloadCount + 1 } : cur));
      onToast('success', `Downloaded ${activeDoc.pageCount} individual page PDFs in ZIP.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Split failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSplitByCustomRanges = async () => {
    if (!activeDoc) return;
    setBusyMessage('Splitting PDF by page ranges...');
    try {
      const res = await splitPdfByRanges(
        activeDoc.currentBytes,
        splitRanges,
        activeDoc.modifiedFilename,
        activeDoc.activePassword
      );
      const base = sanitizeFilenameBase(activeDoc.modifiedFilename);
      if (res.singlePdfBytes) {
        downloadPdfBytes(res.singlePdfBytes, `${base}_split_range.pdf`);
      } else if (res.zipBlob) {
        triggerBlobDownload(res.zipBlob, `${base}_split_ranges.zip`);
      }
      await incrementPdfDownloadCount(activeDoc.id, activeDoc.downloadCount);
      setActiveDoc((cur) => (cur ? { ...cur, downloadCount: cur.downloadCount + 1 } : cur));
      onToast('success', `Created ${res.count} split PDF output(s).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Range split failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  // --- Compress Tool ---
  const handleCompressPdf = async () => {
    if (!activeDoc) return;
    const beforeSize = activeDoc.currentBytes.length;
    setBusyMessage('Compressing PDF document...');
    setProgressPct(5);
    try {
      const res = await compressPdf(
        activeDoc.currentBytes,
        compressPreset,
        (pct) => setProgressPct(pct),
        activeDoc.activePassword
      );
      const afterSize = res.bytes.length;
      const pctSaved =
        beforeSize > 0 ? Math.round(((beforeSize - afterSize) / beforeSize) * 100) : 0;
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Compressed (${compressPreset}, ${pctSaved >= 0 ? `-${pctSaved}%` : 'optimized'})`,
      });
      onToast(
        'success',
        `Compressed PDF: ${formatBytes(beforeSize)} → ${formatBytes(afterSize)}${pctSaved > 0 ? ` (${pctSaved}% smaller)` : ''}.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Compression failed.');
    } finally {
      setBusyMessage(null);
      setProgressPct(null);
    }
  };

  // --- Convert Tools (Images -> PDF, PDF -> PNG/JPG) ---
  const handleConvertImagesToPdf = async () => {
    if (imageToPdfFiles.length === 0) {
      onToast('error', 'Select JPG or PNG images first.');
      return;
    }
    setBusyMessage(`Converting ${imageToPdfFiles.length} image(s) into PDF...`);
    try {
      const res = await imagesToPdf(imageToPdfFiles, imageToPdfLayout);
      const firstBase = sanitizeFilenameBase(imageToPdfFiles[0].name.replace(/\.[^.]+$/, ''));
      await openBytesInStudio({
        bytes: res.bytes,
        filename: `${firstBase}_converted.pdf`,
        operationLabel: `Converted ${imageToPdfFiles.length} Image(s) to PDF`,
      });
      setImageToPdfFiles([]);
      onToast('success', `Created ${res.pageCount}-page PDF from images.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Image-to-PDF conversion failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleExportPdfAsImages = async () => {
    if (!activeDoc) return;
    const targets = resolveScopePages(exportImgScope);
    setBusyMessage(`Rendering ${targets.length} page(s) to ${exportImgFormat.toUpperCase()}...`);
    try {
      const res = await exportPdfPagesAsImages({
        bytes: activeDoc.currentBytes,
        format: exportImgFormat,
        scale: exportImgScale,
        pageNumbersOneBased: targets,
        baseName: activeDoc.modifiedFilename,
        password: activeDoc.activePassword,
      });
      if (res.singleImageBlob && res.singleImageName) {
        triggerBlobDownload(res.singleImageBlob, res.singleImageName);
      } else if (res.zipBlob) {
        const base = sanitizeFilenameBase(activeDoc.modifiedFilename);
        triggerBlobDownload(res.zipBlob, `${base}_${exportImgFormat}_images.zip`);
      }
      await incrementPdfDownloadCount(activeDoc.id, activeDoc.downloadCount);
      setActiveDoc((cur) => (cur ? { ...cur, downloadCount: cur.downloadCount + 1 } : cur));
      onToast(
        'success',
        `Exported ${res.count} page image(s) as ${exportImgFormat.toUpperCase()}.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Image export failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  // --- Annotate Tools (Text, Page Numbers, Watermark, Image/Logo) ---
  const handleApplyTextOverlay = async () => {
    if (!activeDoc) return;
    setBusyMessage('Adding text to PDF...');
    try {
      const res = await addTextOverlayToPdf(
        activeDoc.currentBytes,
        {
          text: overlayText,
          fontSize: overlayTextSize,
          colorHex: overlayTextColor,
          opacity: 1,
          bold: overlayTextBold,
          position: overlayTextPos,
          customXPercent: overlayTextCustomX,
          customYPercent: overlayTextCustomY,
          targetPages: resolveScopePages(overlayScope),
        },
        activeDoc.activePassword
      );
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Added Text ("${overlayText.trim().slice(0, 18)}")`,
      });
      onToast('success', 'Text added to PDF and reflected in live preview.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add text.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleApplyPageNumbers = async () => {
    if (!activeDoc) return;
    setBusyMessage('Stamping page numbers...');
    try {
      const res = await addPageNumbersToPdf(
        activeDoc.currentBytes,
        {
          format: pageNumFormat,
          position: pageNumPos,
          fontSize: pageNumSize,
          colorHex: pageNumColor,
          startNumber: pageNumStart,
        },
        activeDoc.activePassword
      );
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Added Page Numbers (${pageNumPos})`,
      });
      onToast('success', 'Page numbers applied across all pages.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add page numbers.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleApplyWatermark = async () => {
    if (!activeDoc) return;
    setBusyMessage('Applying watermark to PDF...');
    try {
      const res = await addWatermarkToPdf(
        activeDoc.currentBytes,
        {
          text: wmText,
          fontSize: wmSize,
          colorHex: wmColor,
          opacity: wmOpacity,
          rotationDeg: wmRotation,
          targetPages: resolveScopePages(overlayScope),
        },
        activeDoc.activePassword
      );
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Watermark ("${wmText.trim().slice(0, 18)}")`,
      });
      onToast('success', 'Watermark applied to PDF.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to apply watermark.');
    } finally {
      setBusyMessage(null);
    }
  };

  const updateLogoPreviewFromBytes = useCallback((bytes: Uint8Array, isPng: boolean) => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const url = URL.createObjectURL(new Blob([copy], { type: isPng ? 'image/png' : 'image/jpeg' }));
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const aspectRatio = img.naturalHeight / img.naturalWidth;
        setLogoBox((prev) => ({
          ...prev,
          heightPct: Number(
            Math.max(4, Math.min(40, (prev.widthPct * aspectRatio) / 1.414)).toFixed(1)
          ),
        }));
      }
    };
    img.src = url;
    setLogoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });
  }, []);

  const handleSelectOfficialLogo = async () => {
    try {
      const resp = await fetch(OSLCS_OFFICIAL_LOGO_URL);
      if (!resp.ok) throw new Error('Unable to load OSLCS official logo.');
      const bytes = new Uint8Array(await resp.arrayBuffer());
      setLogoBytes(bytes);
      setLogoIsPng(false);
      setLogoLabel('OSLCS Official Crest Logo (JPEG)');
      updateLogoPreviewFromBytes(bytes, false);
      onToast('success', 'Loaded OSLCS official logo ready to place or replace on PDF.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to load logo.');
    }
  };

  const handleSelectCustomOverlayImage = async (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    const isPng = file.type === 'image/png' || lower.endsWith('.png');
    const isJpg =
      file.type === 'image/jpeg' ||
      file.type === 'image/jpg' ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg');
    if (!isPng && !isJpg) {
      onToast('error', 'Choose a PNG or JPG image/logo.');
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    setLogoBytes(bytes);
    setLogoIsPng(isPng);
    setLogoLabel(file.name);
    updateLogoPreviewFromBytes(bytes, isPng);
  };

  const applyLogoPresetToBox = (pos: PdfOverlayPosition) => {
    setLogoPos(pos);
    setLogoBox((prev) => {
      const w = prev.widthPct;
      const h = prev.heightPct;
      const margin = 4;
      switch (pos) {
        case 'top-left':
          return { ...prev, leftPct: margin, topPct: margin };
        case 'top-center':
          return { ...prev, leftPct: Number(((100 - w) / 2).toFixed(1)), topPct: margin };
        case 'top-right':
          return { ...prev, leftPct: Number((100 - margin - w).toFixed(1)), topPct: margin };
        case 'bottom-left':
          return { ...prev, leftPct: margin, topPct: Number((100 - margin - h).toFixed(1)) };
        case 'bottom-center':
          return {
            ...prev,
            leftPct: Number(((100 - w) / 2).toFixed(1)),
            topPct: Number((100 - margin - h).toFixed(1)),
          };
        case 'bottom-right':
          return {
            ...prev,
            leftPct: Number((100 - margin - w).toFixed(1)),
            topPct: Number((100 - margin - h).toFixed(1)),
          };
        case 'center':
          return {
            ...prev,
            leftPct: Number(((100 - w) / 2).toFixed(1)),
            topPct: Number(((100 - h) / 2).toFixed(1)),
          };
        default:
          return prev;
      }
    });
  };

  const handleApplyImageOverlay = async (useInteractiveBox = false) => {
    if (!activeDoc) return;
    if (!logoBytes) {
      onToast('error', 'Upload a logo image or load the OSLCS logo first.');
      return;
    }
    setBusyMessage(useInteractiveBox ? 'Replacing / placing logo on PDF...' : 'Embedding image/logo into PDF...');
    try {
      const targetScope = useInteractiveBox ? logoTargetScope : overlayScope;
      const res = await addImageOrLogoToPdf({
        pdfBytes: activeDoc.currentBytes,
        imageBytes: logoBytes,
        isPng: logoIsPng,
        options: {
          position: useInteractiveBox ? 'custom' : logoPos,
          customXPercent: overlayTextCustomX,
          customYPercent: overlayTextCustomY,
          widthPercent: logoWidthPct,
          customBox: useInteractiveBox ? logoBox : undefined,
          fitMode: logoFitMode,
          coverBgHex: logoCoverOld ? logoCoverBgHex : 'transparent',
          opacity: logoOpacity,
          targetPages: resolveScopePages(targetScope),
        },
        password: activeDoc.activePassword,
      });
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: useInteractiveBox
          ? logoCoverOld
            ? `Changed Logo (${targetScope === 'all' ? 'All Pages' : `P${currentPage}`})`
            : `Placed Logo (${targetScope === 'all' ? 'All Pages' : `P${currentPage}`})`
          : `Embedded Logo (${logoPos})`,
      });
      onToast(
        'success',
        useInteractiveBox && logoCoverOld
          ? 'Old logo covered and new logo applied to PDF.'
          : 'Image/logo embedded into PDF.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to embed image.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleEraseLogoAreaOnly = async () => {
    if (!activeDoc) return;
    setBusyMessage('Covering selected logo area on PDF...');
    try {
      const res = await erasePdfArea({
        pdfBytes: activeDoc.currentBytes,
        box: logoBox,
        bgColorHex: logoCoverBgHex,
        targetPages: resolveScopePages(logoTargetScope),
        password: activeDoc.activePassword,
      });
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Removed Logo Area (${logoTargetScope === 'all' ? 'All Pages' : `P${currentPage}`})`,
      });
      onToast('success', 'Selected logo area covered cleanly.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to erase selected area.');
    } finally {
      setBusyMessage(null);
    }
  };

  // --- Password Security Tools ---
  const handleProtectPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoc) return;
    setBusyMessage('Encrypting PDF with AES-256 password protection...');
    try {
      const res = await protectPdfWithPassword({
        bytes: activeDoc.currentBytes,
        userPassword: protectUserPw,
        ownerPassword: protectOwnerPw,
        allowPrinting: protectAllowPrint,
        allowCopying: protectAllowCopy,
        currentPassword: activeDoc.activePassword,
      });
      const base = sanitizeFilenameBase(activeDoc.modifiedFilename);
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: 'Password Protected (AES-256)',
        isEncrypted: true,
        activePassword: protectUserPw.trim(),
        newModifiedFilename: `${base}_protected.pdf`,
      });
      setProtectUserPw('');
      setProtectOwnerPw('');
      onToast('success', 'PDF encrypted with password protection.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Password protection failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleRemovePdfPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoc) return;
    setBusyMessage('Verifying password & removing encryption...');
    try {
      const res = await removePdfPassword(activeDoc.currentBytes, removePwInput);
      const cleanName = activeDoc.modifiedFilename.replace(/_protected/i, '_unlocked');
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: 'Password Removed',
        isEncrypted: false,
        activePassword: undefined,
        newModifiedFilename: cleanName,
      });
      setRemovePwInput('');
      onToast('success', 'Password verified and removed cleanly.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Password removal failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  // --- OCR Tool ---
  const handleRunOcr = async () => {
    if (!activeDoc) return;
    setBusyMessage(`Running OCR on page ${currentPage}...`);
    setProgressPct(5);
    try {
      const extracted = await runOcrOnPdfPage({
        bytes: activeDoc.currentBytes,
        pageNumber: currentPage,
        password: activeDoc.activePassword,
        onProgress: (pct) => setProgressPct(pct),
      });
      setOcrText(extracted || '[No readable text detected on this page]');
      onToast('success', `OCR completed for page ${currentPage}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'OCR processing failed.');
    } finally {
      setBusyMessage(null);
      setProgressPct(null);
    }
  };

  // --- Download / Print / Save / Reopen History ---
  const handleDownloadActivePdf = async () => {
    if (!activeDoc) return;
    downloadPdfBytes(activeDoc.currentBytes, activeDoc.modifiedFilename);
    await incrementPdfDownloadCount(activeDoc.id, activeDoc.downloadCount);
    setActiveDoc((cur) => (cur ? { ...cur, downloadCount: cur.downloadCount + 1 } : cur));
    onToast('success', `Downloaded "${activeDoc.modifiedFilename}".`);
  };

  const handleDownloadCurrentPagePdf = async () => {
    if (!activeDoc) return;
    setBusyMessage(`Preparing page ${currentPage} PDF...`);
    try {
      const res = await extractPdfPages(
        activeDoc.currentBytes,
        [currentPage],
        activeDoc.activePassword
      );
      const base = sanitizeFilenameBase(activeDoc.modifiedFilename);
      downloadPdfBytes(res.bytes, `${base}_page_${currentPage}.pdf`);
      await incrementPdfDownloadCount(activeDoc.id, activeDoc.downloadCount);
      setActiveDoc((cur) => (cur ? { ...cur, downloadCount: cur.downloadCount + 1 } : cur));
      onToast('success', `Downloaded Page ${currentPage} as PDF.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to export page.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSaveHistoryExplicit = async () => {
    if (!activeDoc) return;
    setBusyMessage('Saving final PDF to document history...');
    try {
      await syncSavedRecord(activeDoc, !activeDoc.savedToHistory);
      setActiveDoc((cur) => (cur ? { ...cur, savedToHistory: true } : cur));
      onToast('success', `Saved "${activeDoc.modifiedFilename}" to PDF history.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleReopenHistoryRecord = async (rec: PdfHistoryRecord) => {
    setBusyMessage(`Loading "${rec.modifiedFilename}"...`);
    try {
      const local = await loadLocalPdfBinaries(rec.id);
      let originalBytes = local?.originalBytes;
      let currentBytes = local?.currentBytes;

      if (!currentBytes && rec.inlinePdfBase64) {
        const decoded = base64ToUint8(rec.inlinePdfBase64);
        currentBytes = decoded;
        originalBytes = decoded;
      }

      if (!currentBytes || !originalBytes) {
        throw new Error(
          'This PDF exceeds 350 KB and its binary cache is stored on the browser where it was edited. Please upload the PDF file again.'
        );
      }

      const insp = await inspectPdfBytes(currentBytes);
      setActiveDoc({
        id: rec.id,
        originalFilename: rec.originalFilename,
        modifiedFilename: rec.modifiedFilename,
        originalBytes,
        currentBytes,
        pageCount: insp.needsPassword ? rec.pageCount : insp.pageCount,
        operations: rec.operationsSummary
          .split('·')
          .map((s) => s.trim())
          .filter(Boolean),
        downloadCount: rec.downloadCount,
        isEncrypted: rec.isEncrypted || insp.isEncrypted,
        needsPassword: insp.needsPassword,
        savedToHistory: true,
      });
      setUndoStack([]);
      setStagedTextEdits([]);
      setSelectedPages([]);
      setCurrentPage(1);
      setZoom(1.0);
      setPreviewMode('after');
      setSplitRanges(`1-${insp.needsPassword ? rec.pageCount : insp.pageCount}`);
      onToast('success', `Reopened "${rec.modifiedFilename}" for editing.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to reopen PDF.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleDownloadHistoryRecord = async (rec: PdfHistoryRecord) => {
    try {
      const local = await loadLocalPdfBinaries(rec.id);
      let bytes = local?.currentBytes;
      if (!bytes && rec.inlinePdfBase64) {
        bytes = base64ToUint8(rec.inlinePdfBase64);
      }
      if (!bytes) {
        throw new Error('PDF file binary is not cached in this browser.');
      }
      downloadPdfBytes(bytes, rec.modifiedFilename);
      await incrementPdfDownloadCount(rec.id, rec.downloadCount);
      onToast('success', `Downloaded "${rec.modifiedFilename}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Download failed.');
    }
  };

  const handleDeleteHistoryRecord = async (rec: PdfHistoryRecord) => {
    try {
      await deletePdfHistoryEntry(rec.id);
      if (activeDoc?.id === rec.id) {
        setActiveDoc(null);
      }
      onToast('success', `Removed "${rec.modifiedFilename}" from PDF history.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const sizeDeltaPercent = useMemo(() => {
    if (!activeDoc || activeDoc.originalBytes.length === 0) return 0;
    return Math.round(
      ((activeDoc.currentBytes.length - activeDoc.originalBytes.length) /
        activeDoc.originalBytes.length) *
        100
    );
  }, [activeDoc]);

  const buildCurrentTextInstruction = (removeOnly = false): PdfTextEditInstruction | null => {
    if (!selectedTextItem && !customEditArea) return null;
    const textValue = removeOnly ? '' : editNewText;
    return {
      targetItem: selectedTextItem || undefined,
      customArea: customEditArea ? { ...customEditArea } : undefined,
      newText: textValue,
      fontSize: editFontSize,
      fontFamily: editFontFamily,
      bold: editBold,
      italic: editItalic,
      textColorHex: editTextColor,
      bgColorHex: editBgTransparent ? 'transparent' : editBgColor,
      expandMaskToFit: editExpandMask,
      xNudgePt: editXNudgePt,
      yNudgePt: editYNudgePt,
      align: editAlign,
      letterSpacingPt: editLetterSpacing,
      opacity: editOpacity,
      rotationDeg: editRotationDeg,
      maskPadXPt: editMaskPadX,
      maskPadYPt: editMaskPadY,
    };
  };

  const handleStageTextEdit = (removeOnly = false) => {
    const inst = buildCurrentTextInstruction(removeOnly);
    if (!inst) {
      onToast('error', 'Click any text on the PDF preview first.');
      return;
    }
    if (!removeOnly && !inst.newText.trim()) {
      onToast('error', 'Enter replacement text or click Erase Text.');
      return;
    }
    const stageId = selectedTextItem
      ? selectedTextItem.id
      : `custom_${currentPage}_${customEditArea?.leftPct}_${customEditArea?.topPct}`;
    const label = removeOnly
      ? `[Erase] ${selectedTextItem?.text.slice(0, 18) || 'Custom Box'}`
      : inst.newText.trim().slice(0, 26);

    setStagedTextEdits((prev) => {
      const idx = prev.findIndex((p) => p.id === stageId);
      const entry: StagedTextEdit = {
        id: stageId,
        pageNumber: selectedTextItem?.pageNumber || customEditArea?.pageNumber || currentPage,
        label,
        instruction: inst,
      };
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = entry;
        return next;
      }
      return [...prev, entry];
    });
    setSelectedTextItem(null);
    setCustomEditArea(null);
    setEditXNudgePt(0);
    setEditYNudgePt(0);
    onToast('success', 'Staged text edit in queue. Continue editing or click Apply Staged.');
  };

  const handleApplyStagedTextEdits = async () => {
    if (!activeDoc || stagedTextEdits.length === 0) return;
    setBusyMessage(`Applying ${stagedTextEdits.length} staged text edit(s) to PDF...`);
    try {
      const res = await applyPdfTextEdits(
        activeDoc.currentBytes,
        stagedTextEdits.map((s) => s.instruction),
        activeDoc.activePassword
      );
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Applied ${stagedTextEdits.length} Text Edit(s)`,
      });
      setStagedTextEdits([]);
      setSelectedTextItem(null);
      setCustomEditArea(null);
      onToast('success', `Committed ${stagedTextEdits.length} text edits cleanly into PDF.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to apply staged edits.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleApplyDirectTextEdit = async (removeOnly = false) => {
    if (!activeDoc) return;
    const inst = buildCurrentTextInstruction(removeOnly);
    if (!inst) {
      onToast('error', 'Click any text on the PDF preview first.');
      return;
    }
    if (!removeOnly && !inst.newText.trim()) {
      onToast('error', 'Enter replacement text or click Erase Text.');
      return;
    }

    setBusyMessage(removeOnly ? 'Removing selected text...' : 'Updating & adjusting PDF text...');
    try {
      const res = await applyPdfTextEdits(
        activeDoc.currentBytes,
        [inst],
        activeDoc.activePassword
      );
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: removeOnly
          ? `Deleted Text (P${currentPage})`
          : `Edited/Adjusted Text ("${inst.newText.trim().slice(0, 18)}")`,
      });
      setSelectedTextItem(null);
      setCustomEditArea(null);
      setEditXNudgePt(0);
      setEditYNudgePt(0);
      onToast('success', removeOnly ? 'Text removed from PDF.' : 'PDF text updated in live preview.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to edit PDF text.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleFitWidthZoom = () => {
    const stageWidth = canvasStageRef.current?.clientWidth || 720;
    const fitted = Math.max(
      0.5,
      Math.min(2.2, Number(((stageWidth - 52) / Math.max(200, canvasBaseWidth)).toFixed(2)))
    );
    setZoom(fitted);
  };

  const canvasCssScale = canvasRenderedWidth / Math.max(1, canvasBaseWidth);

  const handleRunFindAndReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoc) return;
    setBusyMessage('Finding and replacing text across PDF...');
    try {
      const pages =
        findScope === 'current'
          ? [currentPage]
          : Array.from({ length: activeDoc.pageCount }, (_, i) => i + 1);
      const res = await findAndReplacePdfText({
        bytes: activeDoc.currentBytes,
        findText: findQuery,
        replaceText: replaceQuery,
        matchCase: findMatchCase,
        pageNumbersOneBased: pages,
        fontFamily: editFontFamily,
        bold: editBold,
        italic: editItalic,
        textColorHex: editTextColor,
        bgColorHex: editBgTransparent ? 'transparent' : editBgColor,
        password: activeDoc.activePassword,
      });
      await commitEdit({
        newBytes: res.bytes,
        newPageCount: res.pageCount,
        operationLabel: `Replaced "${findQuery.slice(0, 12)}" (${res.replacementsCount}x)`,
      });
      onToast(
        'success',
        `Replaced ${res.replacementsCount} occurrence${res.replacementsCount === 1 ? '' : 's'} cleanly.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Find & Replace failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  const toolItems: Array<{ id: PdfEditorTool; label: string; icon: typeof Layers }> = [
    { id: 'pages', label: 'Pages & Rotate', icon: Layers },
    { id: 'edit-text', label: 'Edit & Adjust Text', icon: FilePenLine },
    { id: 'change-logo', label: 'Change / Place Logo', icon: ImagePlus },
    { id: 'merge', label: 'Merge PDFs', icon: Combine },
    { id: 'split', label: 'Split PDF', icon: Scissors },
    { id: 'compress', label: 'Compress', icon: Minimize },
    { id: 'convert', label: 'Convert', icon: FileImage },
    { id: 'annotate', label: 'Text, Numbers & Stamp', icon: Stamp },
    { id: 'security', label: 'Password Lock', icon: FileKey2 },
    { id: 'ocr', label: 'OCR Text', icon: ScanText },
  ];

  return (
    <div className="space-y-6">
      {/* Studio Overview KPIs */}
      <section
        aria-label="PDF Studio Statistics"
        className="grid grid-cols-2 sm:grid-cols-4 gap-3"
      >
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Total PDFs</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono-tabular">
            {studioStats.totalPdfs}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Recent PDF Files</p>
          <p className="mt-1.5 text-2xl font-bold text-[#5B047B] font-mono-tabular">
            {studioStats.recentCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">PDF Editing History</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono-tabular">
            {studioStats.totalEdits}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Downloaded PDFs</p>
          <p className="mt-1.5 text-2xl font-bold text-[#C8102E] font-mono-tabular">
            {studioStats.totalDownloads}
          </p>
        </div>
      </section>

      {/* Processing Indicator Banner */}
      {busyMessage && (
        <div
          role="status"
          className="bg-[#5B047B]/5 border border-[#5B047B]/25 rounded-xl p-4 flex flex-col gap-2"
        >
          <div className="flex items-center gap-2.5 text-sm font-semibold text-[#5B047B]">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{busyMessage}</span>
            {progressPct !== null && (
              <span className="ml-auto font-mono-tabular text-xs">{progressPct}%</span>
            )}
          </div>
          {progressPct !== null && (
            <div className="w-full h-1.5 bg-[#5B047B]/15 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#5B047B] transition-all duration-200"
                style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Upload PDF & Quick-Start Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#C8102E]" />
              OSLCS PDF Management Studio
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Upload single or multiple PDFs (up to 25 MB each) or convert JPG/PNG images to PDF.
              All processing runs securely in your administrator browser.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={pdfUploadInputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void handlePdfUploadFiles(e.target.files);
              }}
            />
            <button
              type="button"
              onClick={() => pdfUploadInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] rounded-lg transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload PDF(s)
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTool('convert');
                imagesToPdfInputRef.current?.click();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#5B047B] border border-[#5B047B]/30 hover:bg-[#5B047B]/5 rounded-lg transition-colors"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              Images to PDF
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverUpload(true);
          }}
          onDragLeave={() => setDragOverUpload(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverUpload(false);
            if (e.dataTransfer.files?.length) {
              void handlePdfUploadFiles(e.dataTransfer.files);
            }
          }}
          className={`border-2 border-dashed rounded-xl p-5 transition-colors flex flex-col sm:flex-row items-center justify-between gap-4 ${
            dragOverUpload
              ? 'border-[#C8102E] bg-red-50/40'
              : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center gap-3 text-center sm:text-left">
            <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#5B047B] shrink-0">
              <FilePlus2 className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-800">
                Drag and drop PDF files here to preview &amp; edit
              </p>
              <p className="text-xs text-slate-500">
                Supports multi-file upload · Max 25 MB per PDF · Preserves vector quality
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="text-[11px] font-medium text-slate-400">Quick Load:</span>
            {SAMPLE_QUOTATIONS.map((sample) => (
              <button
                key={sample.filename}
                type="button"
                onClick={() => void handleLoadSamplePdf(sample)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-[#5B047B]/40 hover:text-[#5B047B] rounded-lg transition-colors"
              >
                {sample.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Main Interactive PDF Preview & Editor Workspace */}
      {activeDoc ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Top Document Header & Export Actions */}
          <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <div className="flex items-center gap-2">
                <label htmlFor="pdf-mod-filename" className="sr-only">
                  Modified Filename
                </label>
                <input
                  id="pdf-mod-filename"
                  type="text"
                  value={activeDoc.modifiedFilename}
                  onChange={(e) =>
                    setActiveDoc((cur) =>
                      cur ? { ...cur, modifiedFilename: e.target.value.slice(0, 160) } : cur
                    )
                  }
                  className="px-3 py-1.5 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30 w-56 sm:w-64"
                />
              </div>
              <span className="text-xs font-mono-tabular text-slate-600 bg-white border border-slate-200 px-2.5 py-1 rounded-md">
                {activeDoc.pageCount} {activeDoc.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                {formatBytes(activeDoc.currentBytes.length)}
                {sizeDeltaPercent !== 0 && (
                  <span
                    className={`ml-1.5 font-semibold ${
                      sizeDeltaPercent < 0 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    ({sizeDeltaPercent > 0 ? `+${sizeDeltaPercent}%` : `${sizeDeltaPercent}%`})
                  </span>
                )}
              </span>
              {activeDoc.isEncrypted && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-purple-50 text-[#5B047B] border border-purple-200 rounded-md">
                  <Lock className="w-3 h-3" />
                  Password Protected
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={undoStack.length === 0 || Boolean(busyMessage)}
                onClick={() => void handleUndoLastEdit()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 rounded-lg"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Undo
              </button>
              <button
                type="button"
                disabled={activeDoc.operations.length <= 1 || Boolean(busyMessage)}
                onClick={() => void handleResetToOriginal()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Original
              </button>
              <button
                type="button"
                disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                onClick={() => void handleSaveHistoryExplicit()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#5B047B] bg-white border border-[#5B047B]/30 hover:bg-[#5B047B]/5 disabled:opacity-40 rounded-lg"
              >
                <Save className="w-3.5 h-3.5" />
                Save History
              </button>
              <button
                type="button"
                disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                onClick={() => void handleDownloadCurrentPagePdf()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-lg"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                Page {currentPage} PDF
              </button>
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => {
                  printPdfBytes(activeDoc.currentBytes);
                  void incrementPdfDownloadCount(activeDoc.id, activeDoc.downloadCount);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-lg"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handleDownloadActivePdf()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                Download Edited PDF
              </button>
            </div>
          </div>

          {/* Tool Selector Toolbar */}
          <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex flex-wrap gap-1.5">
            {toolItems.map((tool) => {
              const Icon = tool.icon;
              const isSelected = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => {
                    setActiveTool(tool.id);
                    if (tool.id === 'edit-text' || tool.id === 'change-logo') {
                      setPreviewMode('after');
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    isSelected
                      ? 'bg-[#5B047B] text-white'
                      : 'text-slate-600 bg-slate-100 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tool.label}
                </button>
              );
            })}
          </div>

          {/* Contextual Tool Configuration Drawer */}
          <div className="p-4 border-b border-slate-200 bg-slate-50/50">
            {activeTool === 'pages' && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={activeDoc.needsPassword}
                    onClick={() =>
                      setSelectedPages(Array.from({ length: activeDoc.pageCount }, (_, i) => i + 1))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedPages([])}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Clear ({selectedPages.length})
                  </button>
                  <span className="text-xs text-slate-500">
                    {selectedPages.length > 0
                      ? `Selected pages: ${selectedPages.join(', ')}`
                      : `Targeting current page (${currentPage}). Tip: drag thumbnails below to reorder.`}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                    onClick={() => void handleRotatePages(-90)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Rotate Left
                  </button>
                  <button
                    type="button"
                    disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                    onClick={() => void handleRotatePages(90)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    Rotate Right
                  </button>
                  <button
                    type="button"
                    disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                    onClick={() => void handleExtractSelected(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#5B047B] bg-white border border-[#5B047B]/30 hover:bg-[#5B047B]/5 rounded-lg"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Extract to New PDF
                  </button>
                  <button
                    type="button"
                    disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                    onClick={() => void handleExtractSelected(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Extracted
                  </button>
                  <button
                    type="button"
                    disabled={
                      activeDoc.needsPassword ||
                      activeDoc.pageCount <= 1 ||
                      Boolean(busyMessage)
                    }
                    onClick={() => void handleDeleteSelectedPages()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-40 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Selected
                  </button>
                </div>
              </div>
            )}

            {activeTool === 'edit-text' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditSubMode('click-edit')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                        editSubMode === 'click-edit'
                          ? 'bg-[#5B047B] text-white border-[#5B047B]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Click &amp; Edit Existing Text
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditSubMode('find-replace')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                        editSubMode === 'find-replace'
                          ? 'bg-[#5B047B] text-white border-[#5B047B]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Find &amp; Replace Text
                    </button>
                  </div>

                  {editSubMode === 'click-edit' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 mr-1">
                        <button
                          type="button"
                          onClick={() => setTextExtractMode('line')}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            textExtractMode === 'line'
                              ? 'bg-[#5B047B] text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Line Mode
                        </button>
                        <button
                          type="button"
                          onClick={() => setTextExtractMode('word')}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            textExtractMode === 'word'
                              ? 'bg-[#5B047B] text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Word Mode
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setTextClickMode('select');
                          setCustomEditArea(null);
                        }}
                        className={`px-2.5 py-1 rounded-md border font-medium ${
                          textClickMode === 'select'
                            ? 'bg-red-50 text-[#C8102E] border-red-200'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        Select PDF Text ({pageTextItems.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTextClickMode('custom-area');
                          setSelectedTextItem(null);
                        }}
                        className={`px-2.5 py-1 rounded-md border font-medium ${
                          textClickMode === 'custom-area'
                            ? 'bg-red-50 text-[#C8102E] border-red-200'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        Click Anywhere (Custom Box)
                      </button>
                    </div>
                  )}
                </div>

                {stagedTextEdits.length > 0 && (
                  <div className="bg-purple-50/70 border border-purple-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-bold text-[#5B047B]">
                        Staged Batch ({stagedTextEdits.length}):
                      </span>
                      {stagedTextEdits.map((st) => (
                        <span
                          key={st.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-purple-200 rounded text-[11px] text-slate-700"
                        >
                          <span>
                            P{st.pageNumber}: {st.label}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setStagedTextEdits((prev) => prev.filter((x) => x.id !== st.id))
                            }
                            className="text-red-600 hover:text-red-800 font-bold ml-0.5"
                            title="Remove staged edit"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setStagedTextEdits([])}
                        className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-300 rounded hover:bg-slate-50"
                      >
                        Clear Queue
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyMessage)}
                        onClick={() => void handleApplyStagedTextEdits()}
                        className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-40 rounded"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Commit All ({stagedTextEdits.length})
                      </button>
                    </div>
                  </div>
                )}

                {editSubMode === 'click-edit' ? (
                  <div className="grid grid-cols-1 xl:grid-cols-[1.35fr_0.95fr] gap-3">
                    {/* Selected Text Editor Controls */}
                    <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
                      {selectedTextItem || customEditArea ? (
                        <>
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold text-slate-900 truncate">
                              {selectedTextItem
                                ? `Editing: "${selectedTextItem.text.slice(0, 48)}"`
                                : `Custom Box on Page ${currentPage}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTextItem(null);
                                setCustomEditArea(null);
                              }}
                              className="text-slate-400 hover:text-slate-700 font-medium shrink-0"
                            >
                              Clear
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                New / Edited Text (supports multiple lines)
                              </label>
                              <textarea
                                ref={editTextInputRef}
                                rows={2}
                                value={editNewText}
                                onChange={(e) => setEditNewText(e.target.value)}
                                placeholder="Type replacement text..."
                                className="w-full px-3 py-1.5 text-sm font-medium border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30 resize-y"
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                              <select
                                value={editFontFamily}
                                onChange={(e) =>
                                  setEditFontFamily(
                                    e.target.value as 'helvetica' | 'times' | 'courier'
                                  )
                                }
                                className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white"
                              >
                                <option value="helvetica">Sans-Serif (Helvetica)</option>
                                <option value="times">Serif (Times)</option>
                                <option value="courier">Monospace (Courier)</option>
                              </select>
                              <input
                                type="number"
                                min={5}
                                max={72}
                                step={0.5}
                                value={editFontSize}
                                onChange={(e) => setEditFontSize(Number(e.target.value))}
                                className="w-16 px-2 py-1 text-xs font-mono-tabular border border-slate-300 rounded-md"
                                title="Font size (pt)"
                              />
                              <button
                                type="button"
                                onClick={() => setEditBold((b) => !b)}
                                className={`px-2 py-1 text-xs font-bold border rounded-md ${
                                  editBold
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-700 border-slate-300'
                                }`}
                              >
                                B
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditItalic((i) => !i)}
                                className={`px-2 py-1 text-xs italic border rounded-md ${
                                  editItalic
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-700 border-slate-300'
                                }`}
                              >
                                I
                              </button>

                              {/* Text Alignment */}
                              <div className="inline-flex rounded-md border border-slate-300 bg-white overflow-hidden">
                                {(
                                  [
                                    ['left', AlignLeft],
                                    ['center', AlignCenter],
                                    ['right', AlignRight],
                                  ] as const
                                ).map(([alignVal, Icon]) => (
                                  <button
                                    key={alignVal}
                                    type="button"
                                    title={`Align ${alignVal}`}
                                    onClick={() => setEditAlign(alignVal)}
                                    className={`p-1.5 ${
                                      editAlign === alignVal
                                        ? 'bg-[#5B047B] text-white'
                                        : 'text-slate-600 hover:bg-slate-100'
                                    }`}
                                  >
                                    <Icon className="w-3.5 h-3.5" />
                                  </button>
                                ))}
                              </div>

                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                Text
                                <input
                                  type="color"
                                  value={editTextColor}
                                  onChange={(e) => setEditTextColor(e.target.value)}
                                  className="w-7 h-7 p-0.5 border border-slate-300 rounded cursor-pointer"
                                />
                              </label>
                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                Cover BG
                                <input
                                  type="color"
                                  disabled={editBgTransparent}
                                  value={editBgColor}
                                  onChange={(e) => setEditBgColor(e.target.value)}
                                  className="w-7 h-7 p-0.5 border border-slate-300 rounded cursor-pointer disabled:opacity-40"
                                />
                              </label>
                              <button
                                type="button"
                                title="Auto-sample background color from page"
                                onClick={() => {
                                  const lx = selectedTextItem?.leftPct ?? customEditArea?.leftPct ?? 2;
                                  const ty = selectedTextItem?.topPct ?? customEditArea?.topPct ?? 2;
                                  setEditBgTransparent(false);
                                  setEditBgColor(sampleCanvasPixelHex(lx, ty));
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-slate-300 rounded bg-white hover:bg-slate-100 text-slate-700"
                              >
                                <Pipette className="w-3 h-3 text-[#5B047B]" />
                                Sample BG
                              </button>
                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editBgTransparent}
                                  onChange={(e) => setEditBgTransparent(e.target.checked)}
                                />
                                Transparent BG
                              </label>
                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editExpandMask}
                                  onChange={(e) => setEditExpandMask(e.target.checked)}
                                />
                                Fit Mask
                              </label>
                            </div>

                            {/* Fine Typography & Mask Padding */}
                            <div className="sm:col-span-2 grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                              <label className="block text-slate-600">
                                Letter Spacing ({editLetterSpacing > 0 ? `+${editLetterSpacing}` : editLetterSpacing}pt)
                                <input
                                  type="range"
                                  min={-1.5}
                                  max={6}
                                  step={0.25}
                                  value={editLetterSpacing}
                                  onChange={(e) => setEditLetterSpacing(Number(e.target.value))}
                                  className="w-full accent-[#5B047B]"
                                />
                              </label>
                              <label className="block text-slate-600">
                                Opacity ({Math.round(editOpacity * 100)}%)
                                <input
                                  type="range"
                                  min={0.2}
                                  max={1}
                                  step={0.05}
                                  value={editOpacity}
                                  onChange={(e) => setEditOpacity(Number(e.target.value))}
                                  className="w-full accent-[#5B047B]"
                                />
                              </label>
                              <label className="block text-slate-600">
                                <span className="flex items-center justify-between">
                                  <span>Rotate ({editRotationDeg}°)</span>
                                  {editRotationDeg !== 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setEditRotationDeg(0)}
                                      className="text-[10px] text-[#5B047B] underline"
                                    >
                                      0°
                                    </button>
                                  )}
                                </span>
                                <input
                                  type="range"
                                  min={-45}
                                  max={45}
                                  step={1}
                                  value={editRotationDeg}
                                  onChange={(e) => setEditRotationDeg(Number(e.target.value))}
                                  className="w-full accent-[#5B047B]"
                                />
                              </label>
                              <label className="block text-slate-600">
                                Mask Pad X (pt)
                                <input
                                  type="number"
                                  min={-2}
                                  max={24}
                                  step={0.5}
                                  value={editMaskPadX}
                                  onChange={(e) => setEditMaskPadX(Number(e.target.value) || 0)}
                                  className="mt-0.5 w-full px-2 py-0.5 text-xs font-mono-tabular border border-slate-300 rounded bg-white"
                                />
                              </label>
                              <label className="block text-slate-600">
                                Mask Pad Y (pt)
                                <input
                                  type="number"
                                  min={-2}
                                  max={24}
                                  step={0.5}
                                  value={editMaskPadY}
                                  onChange={(e) => setEditMaskPadY(Number(e.target.value) || 0)}
                                  className="mt-0.5 w-full px-2 py-0.5 text-xs font-mono-tabular border border-slate-300 rounded bg-white"
                                />
                              </label>
                            </div>

                            {/* Position & Alignment Adjustment Controls */}
                            <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                                  <Move className="w-3.5 h-3.5 text-[#5B047B]" />
                                  Adjust Position (Drag on canvas, Arrow keys, or nudge)
                                </span>
                                <div className="flex items-center gap-1.5 text-[11px]">
                                  <span className="text-slate-500">Step:</span>
                                  {[0.5, 1, 2, 5].map((stepVal) => (
                                    <button
                                      key={stepVal}
                                      type="button"
                                      onClick={() => setEditNudgeStep(stepVal)}
                                      className={`px-2 py-0.5 rounded border font-mono-tabular ${
                                        editNudgeStep === stepVal
                                          ? 'bg-[#5B047B] text-white border-[#5B047B]'
                                          : 'bg-white text-slate-600 border-slate-300'
                                      }`}
                                    >
                                      {stepVal}
                                    </button>
                                  ))}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditXNudgePt(0);
                                      setEditYNudgePt(0);
                                      setEditRotationDeg(0);
                                      setEditLetterSpacing(0);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    Reset
                                  </button>
                                </div>
                              </div>

                              {selectedTextItem ? (
                                <div className="flex flex-wrap items-center gap-2">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      title="Move Left"
                                      onClick={() =>
                                        setEditXNudgePt((x) => Number((x - editNudgeStep).toFixed(1)))
                                      }
                                      className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                                    >
                                      <ArrowLeft className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Move Up"
                                      onClick={() =>
                                        setEditYNudgePt((y) => Number((y + editNudgeStep).toFixed(1)))
                                      }
                                      className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Move Down"
                                      onClick={() =>
                                        setEditYNudgePt((y) => Number((y - editNudgeStep).toFixed(1)))
                                      }
                                      className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Move Right"
                                      onClick={() =>
                                        setEditXNudgePt((x) => Number((x + editNudgeStep).toFixed(1)))
                                      }
                                      className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                                    >
                                      <ArrowRight className="w-3.5 h-3.5" />
                                    </button>
                                  </div>

                                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                    X (pt)
                                    <input
                                      type="number"
                                      step={0.5}
                                      value={editXNudgePt}
                                      onChange={(e) => setEditXNudgePt(Number(e.target.value) || 0)}
                                      className="w-16 px-2 py-1 text-xs font-mono-tabular border border-slate-300 rounded bg-white"
                                    />
                                  </label>
                                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                    Y (pt)
                                    <input
                                      type="number"
                                      step={0.5}
                                      value={editYNudgePt}
                                      onChange={(e) => setEditYNudgePt(Number(e.target.value) || 0)}
                                      className="w-16 px-2 py-1 text-xs font-mono-tabular border border-slate-300 rounded bg-white"
                                    />
                                  </label>
                                </div>
                              ) : customEditArea ? (
                                <div className="space-y-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        title="Move Left"
                                        onClick={() =>
                                          setCustomEditArea((a) =>
                                            a
                                              ? {
                                                  ...a,
                                                  leftPct: Math.max(
                                                    0,
                                                    Number((a.leftPct - editNudgeStep * 0.4).toFixed(2))
                                                  ),
                                                }
                                              : a
                                          )
                                        }
                                        className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                                      >
                                        <ArrowLeft className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Move Up"
                                        onClick={() =>
                                          setCustomEditArea((a) =>
                                            a
                                              ? {
                                                  ...a,
                                                  topPct: Math.max(
                                                    0,
                                                    Number((a.topPct - editNudgeStep * 0.4).toFixed(2))
                                                  ),
                                                }
                                              : a
                                          )
                                        }
                                        className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                                      >
                                        <ArrowUp className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Move Down"
                                        onClick={() =>
                                          setCustomEditArea((a) =>
                                            a
                                              ? {
                                                  ...a,
                                                  topPct: Math.min(
                                                    96,
                                                    Number((a.topPct + editNudgeStep * 0.4).toFixed(2))
                                                  ),
                                                }
                                              : a
                                          )
                                        }
                                        className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                                      >
                                        <ArrowDown className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Move Right"
                                        onClick={() =>
                                          setCustomEditArea((a) =>
                                            a
                                              ? {
                                                  ...a,
                                                  leftPct: Math.min(
                                                    96,
                                                    Number((a.leftPct + editNudgeStep * 0.4).toFixed(2))
                                                  ),
                                                }
                                              : a
                                          )
                                        }
                                        className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                                      >
                                        <ArrowRight className="w-3.5 h-3.5" />
                                      </button>
                                    </div>

                                    <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                                      Width ({customEditArea.widthPct}%)
                                      <input
                                        type="range"
                                        min={4}
                                        max={75}
                                        value={customEditArea.widthPct}
                                        onChange={(e) =>
                                          setCustomEditArea((a) =>
                                            a ? { ...a, widthPct: Number(e.target.value) } : a
                                          )
                                        }
                                        className="w-24 accent-[#5B047B]"
                                      />
                                    </label>
                                    <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                                      Height ({customEditArea.heightPct}%)
                                      <input
                                        type="range"
                                        min={2}
                                        max={25}
                                        step={0.5}
                                        value={customEditArea.heightPct}
                                        onChange={(e) =>
                                          setCustomEditArea((a) =>
                                            a ? { ...a, heightPct: Number(e.target.value) } : a
                                          )
                                        }
                                        className="w-24 accent-[#5B047B]"
                                      />
                                    </label>
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={Boolean(busyMessage)}
                              onClick={() => void handleApplyDirectTextEdit(true)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Erase Text
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyMessage)}
                              onClick={() => handleStageTextEdit(false)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#5B047B] bg-purple-50 border border-purple-200 hover:bg-purple-100 rounded-lg"
                            >
                              <ListPlus className="w-3.5 h-3.5" />
                              + Stage Edit
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyMessage)}
                              onClick={() => void handleApplyDirectTextEdit(false)}
                              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                            >
                              <FilePenLine className="w-3.5 h-3.5" />
                              Apply Now
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="py-4 text-center space-y-1">
                          <p className="text-xs font-semibold text-slate-800">
                            {textClickMode === 'select'
                              ? 'Click any text on the PDF preview (Line Mode merges phrases; double-click to type immediately).'
                              : 'Click anywhere on the PDF preview below to place a whiteout + multi-line text box.'}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Drag text directly, fine-tune with Arrow keys (Shift = 5pt), or stage multiple edits in one batch.
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Quick Searchable List of Detected Text on Current Page */}
                    <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Page {currentPage} Text ({filteredTextItems.length})
                        </span>
                        <input
                          type="search"
                          value={textListFilter}
                          onChange={(e) => setTextListFilter(e.target.value)}
                          placeholder="Filter text..."
                          className="px-2.5 py-1 text-xs border border-slate-200 rounded-md w-36"
                        />
                      </div>
                      <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                        {textItemsLoading ? (
                          <p className="text-xs text-slate-400 py-3 text-center">
                            Scanning PDF text layer...
                          </p>
                        ) : filteredTextItems.length === 0 ? (
                          <p className="text-xs text-slate-400 py-3 text-center">
                            No selectable text matched. Use &ldquo;Click Anywhere&rdquo; mode for scanned pages.
                          </p>
                        ) : (
                          filteredTextItems.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handleSelectTextItemForEdit(item)}
                              className={`w-full text-left px-2.5 py-1 rounded text-xs truncate transition-colors flex items-center justify-between gap-2 ${
                                selectedTextItem?.id === item.id
                                  ? 'bg-[#5B047B] text-white font-semibold'
                                  : 'bg-slate-50 hover:bg-purple-50 text-slate-700'
                              }`}
                            >
                              <span className="truncate">{item.text}</span>
                              <span className="text-[10px] opacity-70 font-mono-tabular shrink-0">
                                {item.fontSize}pt
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => void handleRunFindAndReplace(e)}
                    className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-end gap-3"
                  >
                    <div className="flex-1 min-w-[160px]">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Find Text
                      </label>
                      <input
                        type="text"
                        required
                        value={findQuery}
                        onChange={(e) => setFindQuery(e.target.value)}
                        placeholder="e.g. 221550"
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="flex-1 min-w-[160px]">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Replace With
                      </label>
                      <input
                        type="text"
                        value={replaceQuery}
                        onChange={(e) => setReplaceQuery(e.target.value)}
                        placeholder="e.g. 235000"
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Scope
                      </label>
                      <select
                        value={findScope}
                        onChange={(e) => setFindScope(e.target.value as 'current' | 'all')}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="all">All Pages ({activeDoc.pageCount})</option>
                        <option value="current">Current Page ({currentPage})</option>
                      </select>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 pb-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={findMatchCase}
                        onChange={(e) => setFindMatchCase(e.target.checked)}
                      />
                      Match Case
                    </label>
                    <button
                      type="submit"
                      disabled={Boolean(busyMessage)}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                    >
                      Replace All Matches
                    </button>
                  </form>
                )}
              </div>
            )}

            {activeTool === 'change-logo' && (
              <div className="space-y-3">
                <input
                  ref={overlayImageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/jpg,.png,.jpg,.jpeg"
                  className="hidden"
                  onChange={(e) => void handleSelectCustomOverlayImage(e.target.files?.[0])}
                />
                <div className="grid grid-cols-1 xl:grid-cols-[1.15fr_1.35fr] gap-3">
                  {/* Step 1: Choose / Upload Replacement Logo */}
                  <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        1. Select New Logo / Image
                      </span>
                      <span className="text-[11px] text-slate-500 truncate max-w-[180px]">
                        {logoLabel}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => overlayImageInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#460361] rounded-lg"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Upload New Logo (PNG/JPG)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSelectOfficialLogo()}
                        className="px-3 py-1.5 text-xs font-semibold text-[#5B047B] border border-[#5B047B]/30 hover:bg-[#5B047B]/5 rounded-lg"
                      >
                        Use Official OSLCS Logo
                      </button>
                    </div>

                    <div className="flex items-center gap-3 p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="w-14 h-14 rounded-lg border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
                        {logoPreviewUrl ? (
                          <img
                            src={logoPreviewUrl}
                            alt="Selected logo preview"
                            className="w-full h-full object-contain p-1"
                          />
                        ) : (
                          <ImagePlus className="w-5 h-5 text-slate-300" />
                        )}
                      </div>
                      <div className="space-y-1 text-[11px] text-slate-600">
                        <p className="font-semibold text-slate-800">
                          Click or drag the box on the PDF preview below
                        </p>
                        <p>
                          Place the dashed box over any existing logo to cover and replace it cleanly, or anywhere to add a new logo.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold text-slate-600">Quick Place:</span>
                      {(
                        [
                          ['top-left', 'Top Left'],
                          ['top-right', 'Top Right'],
                          ['center', 'Center'],
                          ['bottom-left', 'Bottom Left'],
                          ['bottom-right', 'Bottom Right'],
                        ] as Array<[PdfOverlayPosition, string]>
                      ).map(([posKey, posLabel]) => (
                        <button
                          key={posKey}
                          type="button"
                          onClick={() => applyLogoPresetToBox(posKey)}
                          className={`px-2 py-1 text-[11px] font-medium rounded border ${
                            logoPos === posKey
                              ? 'bg-[#5B047B] text-white border-[#5B047B]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {posLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Step 2: Position, Cover Old Logo, Resize & Apply */}
                  <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        2. Adjust Box &amp; Cover Old Logo
                      </span>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          title="Move Box Left"
                          onClick={() => {
                            setLogoPos('custom');
                            setLogoBox((b) => ({
                              ...b,
                              leftPct: Math.max(0, Number((b.leftPct - 1).toFixed(1))),
                            }));
                          }}
                          className="p-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Move Box Up"
                          onClick={() => {
                            setLogoPos('custom');
                            setLogoBox((b) => ({
                              ...b,
                              topPct: Math.max(0, Number((b.topPct - 1).toFixed(1))),
                            }));
                          }}
                          className="p-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Move Box Down"
                          onClick={() => {
                            setLogoPos('custom');
                            setLogoBox((b) => ({
                              ...b,
                              topPct: Math.min(96 - b.heightPct, Number((b.topPct + 1).toFixed(1))),
                            }));
                          }}
                          className="p-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Move Box Right"
                          onClick={() => {
                            setLogoPos('custom');
                            setLogoBox((b) => ({
                              ...b,
                              leftPct: Math.min(96 - b.widthPct, Number((b.leftPct + 1).toFixed(1))),
                            }));
                          }}
                          className="p-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px]">
                      <label className="block text-slate-600">
                        Left ({logoBox.leftPct}%)
                        <input
                          type="range"
                          min={0}
                          max={Math.max(1, 96 - logoBox.widthPct)}
                          step={0.5}
                          value={logoBox.leftPct}
                          onChange={(e) => {
                            setLogoPos('custom');
                            setLogoBox((b) => ({ ...b, leftPct: Number(e.target.value) }));
                          }}
                          className="w-full accent-[#5B047B]"
                        />
                      </label>
                      <label className="block text-slate-600">
                        Top ({logoBox.topPct}%)
                        <input
                          type="range"
                          min={0}
                          max={Math.max(1, 96 - logoBox.heightPct)}
                          step={0.5}
                          value={logoBox.topPct}
                          onChange={(e) => {
                            setLogoPos('custom');
                            setLogoBox((b) => ({ ...b, topPct: Number(e.target.value) }));
                          }}
                          className="w-full accent-[#5B047B]"
                        />
                      </label>
                      <label className="block text-slate-600">
                        Width ({logoBox.widthPct}%)
                        <input
                          type="range"
                          min={4}
                          max={70}
                          step={0.5}
                          value={logoBox.widthPct}
                          onChange={(e) => {
                            setLogoPos('custom');
                            setLogoBox((b) => ({ ...b, widthPct: Number(e.target.value) }));
                          }}
                          className="w-full accent-[#5B047B]"
                        />
                      </label>
                      <label className="block text-slate-600">
                        Height ({logoBox.heightPct}%)
                        <input
                          type="range"
                          min={3}
                          max={45}
                          step={0.5}
                          value={logoBox.heightPct}
                          onChange={(e) => {
                            setLogoPos('custom');
                            setLogoBox((b) => ({ ...b, heightPct: Number(e.target.value) }));
                          }}
                          className="w-full accent-[#5B047B]"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <label className="inline-flex items-center gap-1.5 text-slate-700 font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={logoCoverOld}
                          onChange={(e) => setLogoCoverOld(e.target.checked)}
                        />
                        Cover Old Logo
                      </label>
                      <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                        Cover BG
                        <input
                          type="color"
                          disabled={!logoCoverOld}
                          value={logoCoverBgHex}
                          onChange={(e) => setLogoCoverBgHex(e.target.value)}
                          className="w-7 h-7 p-0.5 border border-slate-300 rounded cursor-pointer disabled:opacity-40"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={!logoCoverOld}
                        title="Sample background color at logo box corner"
                        onClick={() =>
                          setLogoCoverBgHex(
                            sampleCanvasPixelHex(Math.max(0.5, logoBox.leftPct), Math.max(0.5, logoBox.topPct))
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-slate-300 rounded bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700"
                      >
                        <Pipette className="w-3 h-3 text-[#5B047B]" />
                        Sample BG
                      </button>
                      <select
                        value={logoFitMode}
                        onChange={(e) => setLogoFitMode(e.target.value as 'contain' | 'stretch')}
                        className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="contain">Keep Aspect Ratio</option>
                        <option value="stretch">Stretch to Fill Box</option>
                      </select>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                        Opacity ({Math.round(logoOpacity * 100)}%)
                        <input
                          type="range"
                          min={0.15}
                          max={1}
                          step={0.05}
                          value={logoOpacity}
                          onChange={(e) => setLogoOpacity(Number(e.target.value))}
                          className="w-16 accent-[#5B047B]"
                        />
                      </label>
                      <select
                        value={logoTargetScope}
                        onChange={(e) => setLogoTargetScope(e.target.value as 'current' | 'all')}
                        className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="current">Current Page (P{currentPage})</option>
                        <option value="all">All Pages ({activeDoc.pageCount})</option>
                      </select>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                        onClick={() => void handleEraseLogoAreaOnly()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
                      >
                        <Eraser className="w-3.5 h-3.5" />
                        Erase Area Only
                      </button>
                      <button
                        type="button"
                        disabled={activeDoc.needsPassword || !logoBytes || Boolean(busyMessage)}
                        onClick={() => void handleApplyImageOverlay(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                        Apply / Replace Logo
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTool === 'merge' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Merge Queue ({mergeQueue.length} PDF files)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Add 2 or more unlocked PDFs, arrange their order, and combine them into one PDF.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={mergeUploadInputRef}
                      type="file"
                      accept="application/pdf,.pdf"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) void handleAddFilesToMerge(e.target.files);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => mergeUploadInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Add PDFs to Queue
                    </button>
                    {!activeDoc.needsPassword && !activeDoc.isEncrypted && (
                      <button
                        type="button"
                        onClick={() =>
                          setMergeQueue((prev) => [
                            ...prev,
                            {
                              id: `${activeDoc.id}_${Date.now()}`,
                              name: activeDoc.modifiedFilename,
                              bytes: activeDoc.currentBytes.slice(),
                              pageCount: activeDoc.pageCount,
                              sizeBytes: activeDoc.currentBytes.length,
                            },
                          ])
                        }
                        className="px-3 py-1.5 text-xs font-medium text-[#5B047B] bg-white border border-[#5B047B]/30 hover:bg-[#5B047B]/5 rounded-lg"
                      >
                        + Add Active PDF
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={mergeQueue.length < 2 || Boolean(busyMessage)}
                      onClick={() => void handleExecuteMerge()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                    >
                      <Combine className="w-3.5 h-3.5" />
                      Merge {mergeQueue.length} PDFs
                    </button>
                  </div>
                </div>

                {mergeQueue.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                    {mergeQueue.map((item, idx) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {idx + 1}. {item.name}
                          </p>
                          <p className="text-[11px] text-slate-500 font-mono-tabular">
                            {item.pageCount} pages · {formatBytes(item.sizeBytes)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() =>
                              setMergeQueue((q) => {
                                const next = [...q];
                                [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                return next;
                              })
                            }
                            className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                            title="Move earlier"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mergeQueue.length - 1}
                            onClick={() =>
                              setMergeQueue((q) => {
                                const next = [...q];
                                [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                return next;
                              })
                            }
                            className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                            title="Move later"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setMergeQueue((q) => q.filter((_, qIdx) => qIdx !== idx))
                            }
                            className="p-1 text-red-600 hover:text-red-800"
                            title="Remove from queue"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTool === 'split' && (
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label
                      htmlFor="split-ranges"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Custom Page Ranges (1–{activeDoc.pageCount})
                    </label>
                    <input
                      id="split-ranges"
                      type="text"
                      value={splitRanges}
                      onChange={(e) => setSplitRanges(e.target.value)}
                      placeholder="e.g. 1-2, 3, 4-5"
                      className="px-3 py-1.5 text-xs font-mono-tabular bg-white border border-slate-300 rounded-lg w-56 focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                    onClick={() => void handleSplitByCustomRanges()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-40 rounded-lg"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    Split by Ranges
                  </button>
                </div>

                <button
                  type="button"
                  disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                  onClick={() => void handleSplitAllPagesZip()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  Split Every Page ({activeDoc.pageCount} PDFs in ZIP)
                </button>
              </div>
            )}

            {activeTool === 'compress' && (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      {
                        id: 'balanced',
                        title: 'Balanced (150 DPI)',
                        desc: 'Recommended size reduction with sharp text',
                      },
                      {
                        id: 'compact',
                        title: 'Compact (110 DPI)',
                        desc: 'Maximum compression for email/portal upload',
                      },
                      {
                        id: 'structure',
                        title: 'Lossless Stream Optimize',
                        desc: 'Keeps vector fonts & cleans unused streams',
                      },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setCompressPreset(preset.id)}
                      className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors ${
                        compressPreset === preset.id
                          ? 'bg-white border-[#5B047B] ring-2 ring-[#5B047B]/20'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <p className="font-semibold text-slate-900">{preset.title}</p>
                      <p className="text-[11px] text-slate-500">{preset.desc}</p>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                  onClick={() => void handleCompressPdf()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                >
                  <Minimize className="w-3.5 h-3.5" />
                  Compress PDF Now
                </button>
              </div>
            )}

            {activeTool === 'convert' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Images -> PDF */}
                <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-900">
                      Convert Images (JPG / PNG) → PDF
                    </h3>
                    <span className="text-[11px] text-slate-500">
                      {imageToPdfFiles.length} image(s) queued
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={imagesToPdfInputRef}
                      type="file"
                      accept="image/jpeg,image/jpg,image/png,.jpg,.jpeg,.png"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) {
                          setImageToPdfFiles(Array.from(e.target.files));
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => imagesToPdfInputRef.current?.click()}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      Select JPG/PNG
                    </button>
                    <select
                      value={imageToPdfLayout}
                      onChange={(e) => setImageToPdfLayout(e.target.value as 'fit' | 'a4')}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="a4">A4 Portrait Pages</option>
                      <option value="fit">Fit Page to Image</option>
                    </select>
                    <button
                      type="button"
                      disabled={imageToPdfFiles.length === 0 || Boolean(busyMessage)}
                      onClick={() => void handleConvertImagesToPdf()}
                      className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-40 rounded-lg"
                    >
                      Build PDF
                    </button>
                  </div>
                </div>

                {/* PDF -> Images */}
                <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                  <h3 className="text-xs font-bold text-slate-900">
                    Convert Active PDF Pages → JPG / PNG
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={exportImgFormat}
                      onChange={(e) => setExportImgFormat(e.target.value as 'png' | 'jpg')}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="png">PNG (Lossless)</option>
                      <option value="jpg">JPG (Compact)</option>
                    </select>
                    <select
                      value={exportImgScale}
                      onChange={(e) => setExportImgScale(Number(e.target.value))}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value={1}>1x Standard</option>
                      <option value={2}>2x High Res</option>
                      <option value={3}>3x Ultra Crisp</option>
                    </select>
                    <select
                      value={exportImgScope}
                      onChange={(e) =>
                        setExportImgScope(e.target.value as 'current' | 'selected' | 'all')
                      }
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="all">All Pages ({activeDoc.pageCount})</option>
                      <option value="current">Current Page ({currentPage})</option>
                      <option value="selected">Selected ({selectedPages.length})</option>
                    </select>
                    <button
                      type="button"
                      disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                      onClick={() => void handleExportPdfAsImages()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Images
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeTool === 'annotate' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'text', label: 'Add Text', icon: Type },
                        { id: 'numbers', label: 'Page Numbers', icon: FileText },
                        { id: 'watermark', label: 'Watermark', icon: Stamp },
                        { id: 'logo', label: 'Image / Logo', icon: ImagePlus },
                      ] as const
                    ).map((sub) => {
                      const Icon = sub.icon;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => setAnnotateSubTab(sub.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                            annotateSubTab === sub.id
                              ? 'bg-[#5B047B] text-white border-[#5B047B]'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {sub.label}
                        </button>
                      );
                    })}
                  </div>

                  {annotateSubTab !== 'numbers' && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-slate-500 font-medium">Apply to:</span>
                      <select
                        value={overlayScope}
                        onChange={(e) =>
                          setOverlayScope(e.target.value as 'current' | 'selected' | 'all')
                        }
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                      >
                        <option value="all">All Pages ({activeDoc.pageCount})</option>
                        <option value="current">Current Page ({currentPage})</option>
                        <option value="selected">Selected Pages ({selectedPages.length})</option>
                      </select>
                    </div>
                  )}
                </div>

                {annotateSubTab === 'text' && (
                  <div className="flex flex-wrap items-end gap-3 bg-white border border-slate-200 rounded-lg p-3.5">
                    <div className="flex-1 min-w-[200px]">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Text Content
                      </label>
                      <input
                        type="text"
                        value={overlayText}
                        onChange={(e) => setOverlayText(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Position
                      </label>
                      <select
                        value={overlayTextPos}
                        onChange={(e) => setOverlayTextPos(e.target.value as PdfOverlayPosition)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="top-left">Top Left</option>
                        <option value="top-center">Top Center</option>
                        <option value="top-right">Top Right</option>
                        <option value="center">Center</option>
                        <option value="bottom-left">Bottom Left</option>
                        <option value="bottom-center">Bottom Center</option>
                        <option value="bottom-right">Bottom Right</option>
                        <option value="custom">Custom %</option>
                      </select>
                    </div>
                    {overlayTextPos === 'custom' && (
                      <>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            X%
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={overlayTextCustomX}
                            onChange={(e) => setOverlayTextCustomX(Number(e.target.value))}
                            className="w-16 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Y%
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={overlayTextCustomY}
                            onChange={(e) => setOverlayTextCustomY(Number(e.target.value))}
                            className="w-16 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                        </div>
                      </>
                    )}
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Size
                      </label>
                      <input
                        type="number"
                        min={8}
                        max={72}
                        value={overlayTextSize}
                        onChange={(e) => setOverlayTextSize(Number(e.target.value))}
                        className="w-16 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Color
                      </label>
                      <input
                        type="color"
                        value={overlayTextColor}
                        onChange={(e) => setOverlayTextColor(e.target.value)}
                        className="w-10 h-8 p-0.5 border border-slate-300 rounded-lg cursor-pointer"
                      />
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 pb-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={overlayTextBold}
                        onChange={(e) => setOverlayTextBold(e.target.checked)}
                      />
                      Bold
                    </label>
                    <button
                      type="button"
                      disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                      onClick={() => void handleApplyTextOverlay()}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                    >
                      Apply Text
                    </button>
                  </div>
                )}

                {annotateSubTab === 'numbers' && (
                  <div className="flex flex-wrap items-end gap-3 bg-white border border-slate-200 rounded-lg p-3.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Format
                      </label>
                      <select
                        value={pageNumFormat}
                        onChange={(e) =>
                          setPageNumFormat(
                            e.target.value as 'page_x_of_y' | 'x_slash_y' | 'x_only'
                          )
                        }
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="page_x_of_y">Page 1 of N</option>
                        <option value="x_slash_y">1 / N</option>
                        <option value="x_only">1, 2, 3...</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Position
                      </label>
                      <select
                        value={pageNumPos}
                        onChange={(e) =>
                          setPageNumPos(
                            e.target.value as
                              | 'bottom-center'
                              | 'bottom-right'
                              | 'bottom-left'
                              | 'top-right'
                          )
                        }
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="bottom-center">Bottom Center</option>
                        <option value="bottom-right">Bottom Right</option>
                        <option value="bottom-left">Bottom Left</option>
                        <option value="top-right">Top Right</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Start At
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={pageNumStart}
                        onChange={(e) => setPageNumStart(Number(e.target.value))}
                        className="w-16 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Size
                      </label>
                      <input
                        type="number"
                        min={8}
                        max={28}
                        value={pageNumSize}
                        onChange={(e) => setPageNumSize(Number(e.target.value))}
                        className="w-16 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Color
                      </label>
                      <input
                        type="color"
                        value={pageNumColor}
                        onChange={(e) => setPageNumColor(e.target.value)}
                        className="w-10 h-8 p-0.5 border border-slate-300 rounded-lg cursor-pointer"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                      onClick={() => void handleApplyPageNumbers()}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                    >
                      Add Page Numbers
                    </button>
                  </div>
                )}

                {annotateSubTab === 'watermark' && (
                  <div className="flex flex-wrap items-end gap-3 bg-white border border-slate-200 rounded-lg p-3.5">
                    <div className="flex-1 min-w-[200px]">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Watermark Text
                      </label>
                      <input
                        type="text"
                        value={wmText}
                        onChange={(e) => setWmText(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Size
                      </label>
                      <input
                        type="number"
                        min={16}
                        max={96}
                        value={wmSize}
                        onChange={(e) => setWmSize(Number(e.target.value))}
                        className="w-16 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Angle°
                      </label>
                      <select
                        value={wmRotation}
                        onChange={(e) => setWmRotation(Number(e.target.value))}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value={-45}>-45° Diagonal</option>
                        <option value={45}>+45° Diagonal</option>
                        <option value={0}>0° Horizontal</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Opacity ({Math.round(wmOpacity * 100)}%)
                      </label>
                      <input
                        type="range"
                        min={0.08}
                        max={0.75}
                        step={0.04}
                        value={wmOpacity}
                        onChange={(e) => setWmOpacity(Number(e.target.value))}
                        className="w-24 accent-[#5B047B]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Color
                      </label>
                      <input
                        type="color"
                        value={wmColor}
                        onChange={(e) => setWmColor(e.target.value)}
                        className="w-10 h-8 p-0.5 border border-slate-300 rounded-lg cursor-pointer"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                      onClick={() => void handleApplyWatermark()}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                    >
                      Apply Watermark
                    </button>
                  </div>
                )}

                {annotateSubTab === 'logo' && (
                  <div className="flex flex-wrap items-end gap-3 bg-white border border-slate-200 rounded-lg p-3.5">
                    <input
                      ref={overlayImageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/jpg,.png,.jpg,.jpeg"
                      className="hidden"
                      onChange={(e) => void handleSelectCustomOverlayImage(e.target.files?.[0])}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => overlayImageInputRef.current?.click()}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg"
                      >
                        Upload Image/Logo
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSelectOfficialLogo()}
                        className="px-3 py-1.5 text-xs font-semibold text-[#5B047B] border border-[#5B047B]/30 hover:bg-[#5B047B]/5 rounded-lg"
                      >
                        Use Official OSLCS Logo
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTool('change-logo');
                          setPreviewMode('after');
                        }}
                        className="px-3 py-1.5 text-xs font-semibold text-[#C8102E] border border-[#C8102E]/30 hover:bg-red-50 rounded-lg"
                      >
                        Interactive Drag &amp; Replace Mode
                      </button>
                      <span className="text-xs text-slate-500">{logoLabel}</span>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Corner
                      </label>
                      <select
                        value={logoPos}
                        onChange={(e) => setLogoPos(e.target.value as PdfOverlayPosition)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="top-left">Top Left</option>
                        <option value="top-right">Top Right</option>
                        <option value="bottom-left">Bottom Left</option>
                        <option value="bottom-right">Bottom Right</option>
                        <option value="center">Center</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Width ({logoWidthPct}%)
                      </label>
                      <input
                        type="range"
                        min={6}
                        max={60}
                        value={logoWidthPct}
                        onChange={(e) => setLogoWidthPct(Number(e.target.value))}
                        className="w-24 accent-[#5B047B]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Opacity ({Math.round(logoOpacity * 100)}%)
                      </label>
                      <input
                        type="range"
                        min={0.15}
                        max={1}
                        step={0.05}
                        value={logoOpacity}
                        onChange={(e) => setLogoOpacity(Number(e.target.value))}
                        className="w-20 accent-[#5B047B]"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={activeDoc.needsPassword || !logoBytes || Boolean(busyMessage)}
                      onClick={() => void handleApplyImageOverlay(false)}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                    >
                      Place Image/Logo
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeTool === 'security' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <form
                  onSubmit={(e) => void handleProtectPdf(e)}
                  className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <Lock className="w-3.5 h-3.5 text-[#5B047B]" />
                    Password-Protect PDF (AES-256)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Open Password (min 4 chars)
                      </label>
                      <input
                        type="password"
                        required
                        minLength={4}
                        value={protectUserPw}
                        onChange={(e) => setProtectUserPw(e.target.value)}
                        placeholder="Enter password"
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Owner Password (optional)
                      </label>
                      <input
                        type="password"
                        value={protectOwnerPw}
                        onChange={(e) => setProtectOwnerPw(e.target.value)}
                        placeholder="Defaults to open password"
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-4 text-xs text-slate-700">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={protectAllowPrint}
                          onChange={(e) => setProtectAllowPrint(e.target.checked)}
                        />
                        Allow Printing
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={protectAllowCopy}
                          onChange={(e) => setProtectAllowCopy(e.target.checked)}
                        />
                        Allow Copying
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-40 rounded-lg"
                    >
                      Encrypt PDF
                    </button>
                  </div>
                </form>

                <form
                  onSubmit={(e) => void handleRemovePdfPassword(e)}
                  className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <Unlock className="w-3.5 h-3.5 text-[#C8102E]" />
                    Remove PDF Password (Authorized Password Required)
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Enter the current PDF password to verify authorization and generate an unlocked copy.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      required
                      value={removePwInput}
                      onChange={(e) => setRemovePwInput(e.target.value)}
                      placeholder="Enter current PDF password"
                      className="flex-1 min-w-[180px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <button
                      type="submit"
                      disabled={Boolean(busyMessage)}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-40 rounded-lg"
                    >
                      Verify &amp; Remove Password
                    </button>
                  </div>
                </form>
              </div>
            )}

            {activeTool === 'ocr' && (
              <div className="space-y-3 bg-white border border-slate-200 rounded-lg p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Optical Character Recognition (Tesseract OCR)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Extract selectable English text from scanned or image-based Page {currentPage}.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {ocrText && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(ocrText);
                            onToast('success', 'Copied extracted OCR text.');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Copy Text
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const blob = new Blob([ocrText], { type: 'text/plain;charset=utf-8' });
                            triggerBlobDownload(
                              blob,
                              `${sanitizeFilenameBase(activeDoc.modifiedFilename)}_p${currentPage}_ocr.txt`
                            );
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download .TXT
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={activeDoc.needsPassword || Boolean(busyMessage)}
                      onClick={() => void handleRunOcr()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-40 rounded-lg"
                    >
                      <ScanText className="w-3.5 h-3.5" />
                      Extract Text from Page {currentPage}
                    </button>
                  </div>
                </div>
                {ocrText && (
                  <textarea
                    rows={5}
                    value={ocrText}
                    onChange={(e) => setOcrText(e.target.value)}
                    className="w-full p-3 text-xs font-mono-tabular bg-slate-50 border border-slate-200 rounded-lg focus:outline-none"
                  />
                )}
              </div>
            )}
          </div>

          {/* PDF Preview Editor Split Area: Thumbnails + Live Viewer */}
          {activeDoc.needsPassword ? (
            <div className="p-10 text-center max-w-md mx-auto space-y-4">
              <div className="w-12 h-12 rounded-xl bg-purple-50 text-[#5B047B] flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Password Required to Open PDF
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Enter the password for <strong>{activeDoc.originalFilename}</strong> to render
                  previews and unlock editing tools.
                </p>
              </div>
              <form onSubmit={(e) => void handleUnlockUploadedPdf(e)} className="flex gap-2">
                <input
                  type="password"
                  required
                  value={unlockInput}
                  onChange={(e) => setUnlockInput(e.target.value)}
                  placeholder="Enter PDF password"
                  className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#5B047B] hover:bg-[#490363] rounded-lg"
                >
                  Unlock
                </button>
              </form>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[230px_1fr] min-h-[540px]">
              {/* Page Thumbnails Sidebar */}
              <aside className="border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50 p-3 flex flex-col gap-2.5 max-h-[680px] overflow-y-auto">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500 px-1">
                  <span>Pages ({activeDoc.pageCount})</span>
                  {thumbsLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#5B047B]" />}
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-1 gap-2.5">
                  {Array.from({ length: activeDoc.pageCount }, (_, idx) => {
                    const pageNum = idx + 1;
                    const isCurrent = currentPage === pageNum;
                    const isSelected = selectedPages.includes(pageNum);
                    const thumbSrc = thumbnails[idx];

                    return (
                      <div
                        key={`thumb_${pageNum}`}
                        draggable
                        onDragStart={() => setDragPageIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragPageIdx !== null && dragPageIdx !== idx) {
                            void handleReorderSwap(dragPageIdx, idx);
                          }
                          setDragPageIdx(null);
                        }}
                        onClick={() => setCurrentPage(pageNum)}
                        className={`group rounded-lg border p-2 cursor-pointer transition-all bg-white ${
                          isCurrent
                            ? 'border-[#5B047B] ring-2 ring-[#5B047B]/20'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 mb-1.5">
                          <label
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1.5 text-xs font-mono-tabular font-semibold text-slate-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => togglePageSelection(pageNum)}
                              className="accent-[#C8102E]"
                            />
                            P{pageNum}
                          </label>
                          <div
                            className="flex items-center gap-0.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={idx === 0 || Boolean(busyMessage)}
                              onClick={() => void handleReorderSwap(idx, idx - 1)}
                              className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-30"
                              title="Move page up"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === activeDoc.pageCount - 1 || Boolean(busyMessage)}
                              onClick={() => void handleReorderSwap(idx, idx + 1)}
                              className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-30"
                              title="Move page down"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <GripVertical
                              className="w-3 h-3 text-slate-300 hidden lg:inline"
                              aria-hidden="true"
                            />
                          </div>
                        </div>

                        <div className="aspect-[3/4] bg-slate-100 rounded overflow-hidden flex items-center justify-center border border-slate-100">
                          {thumbSrc ? (
                            <img
                              src={thumbSrc}
                              alt={`Page ${pageNum}`}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <span className="text-[11px] text-slate-400 font-mono-tabular">
                              Page {pageNum}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </aside>

              {/* Center Live Canvas Stage */}
              <div className="flex flex-col bg-slate-100/80">
                {/* Viewer Controls */}
                <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  {/* Page Navigation */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <span className="text-xs font-mono-tabular text-slate-700 px-2">
                      Page{' '}
                      <input
                        type="number"
                        min={1}
                        max={activeDoc.pageCount}
                        value={currentPage}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (!Number.isNaN(val)) {
                            setCurrentPage(Math.max(1, Math.min(activeDoc.pageCount, val)));
                          }
                        }}
                        className="w-11 text-center border border-slate-200 rounded py-0.5 mx-0.5"
                      />{' '}
                      / {activeDoc.pageCount}
                    </span>
                    <button
                      type="button"
                      disabled={currentPage >= activeDoc.pageCount}
                      onClick={() => setCurrentPage((p) => Math.min(activeDoc.pageCount, p + 1))}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>

                  {/* Before / After / Split Toggle */}
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                    {(
                      [
                        { id: 'after', label: 'After (Edited)' },
                        { id: 'before', label: 'Before (Original)' },
                        { id: 'split', label: 'Before / After Split' },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setPreviewMode(mode.id)}
                        className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                          previewMode === mode.id
                            ? 'bg-[#5B047B] text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>

                  {/* Zoom & Fullscreen */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                      className="px-2.5 py-1 text-xs font-semibold text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                      title="Zoom out"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1.0)}
                      className="px-2 py-1 text-xs font-mono-tabular text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                      title="Reset zoom to 100%"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                      className="px-2.5 py-1 text-xs font-semibold text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                      title="Zoom in"
                    >
                      +
                    </button>
                    <button
                      type="button"
                      onClick={handleFitWidthZoom}
                      className="px-2 py-1 text-xs font-medium text-[#5B047B] border border-[#5B047B]/30 rounded-md hover:bg-[#5B047B]/5"
                      title="Fit page width to preview panel"
                    >
                      Fit Width
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsFullscreenModal(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 ml-1"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      Fullscreen
                    </button>
                  </div>
                </div>

                {/* Canvas Rendering Area */}
                <div
                  ref={canvasStageRef}
                  className="flex-1 overflow-auto p-5 flex items-start justify-center max-h-[640px]"
                >
                  {previewMode === 'split' ? (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 w-full justify-items-center">
                      <div className="space-y-2 flex flex-col items-center">
                        <span className="text-xs font-semibold text-slate-600 bg-white px-2.5 py-1 rounded border border-slate-200">
                          Before (Original · {formatBytes(activeDoc.originalBytes.length)})
                        </span>
                        <canvas
                          ref={beforeCanvasRef}
                          className="bg-white shadow-sm border border-slate-300 rounded"
                        />
                      </div>
                      <div className="space-y-2 flex flex-col items-center">
                        <span className="text-xs font-semibold text-[#5B047B] bg-purple-50 px-2.5 py-1 rounded border border-purple-200">
                          After (Edited · {formatBytes(activeDoc.currentBytes.length)})
                        </span>
                        <canvas
                          ref={afterCanvasRef}
                          className="bg-white shadow-sm border border-[#5B047B]/40 rounded"
                        />
                      </div>
                    </div>
                  ) : previewMode === 'before' ? (
                    <div className="space-y-2 flex flex-col items-center">
                      <span className="text-xs font-semibold text-slate-600 bg-white px-2.5 py-1 rounded border border-slate-200">
                        Original PDF Preview
                      </span>
                      <canvas
                        ref={beforeCanvasRef}
                        className="bg-white shadow-md border border-slate-300 rounded"
                      />
                    </div>
                  ) : (
                    <div
                      ref={previewSurfaceRef}
                      onClick={handleCanvasCustomSpotClick}
                      className={`relative inline-block select-none ${
                        (activeTool === 'edit-text' && textClickMode === 'custom-area') ||
                        activeTool === 'change-logo'
                          ? 'cursor-crosshair'
                          : ''
                      }`}
                    >
                      <canvas
                        ref={afterCanvasRef}
                        className="bg-white shadow-md border border-slate-300 rounded block"
                      />
                      {activeTool === 'edit-text' &&
                        textClickMode === 'select' &&
                        pageTextItems.map((item) => {
                          const isSelected = selectedTextItem?.id === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              title={`Click to edit or double-click to type: ${item.text}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectTextItemForEdit(item, false);
                              }}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                handleSelectTextItemForEdit(item, true);
                              }}
                              style={{
                                left: `${item.leftPct}%`,
                                top: `${item.topPct}%`,
                                width: `${item.widthPct}%`,
                                height: `${item.heightPct}%`,
                                backgroundColor:
                                  isSelected && !editBgTransparent ? editBgColor : undefined,
                              }}
                              className={`absolute transition-colors rounded-[2px] ${
                                isSelected
                                  ? 'ring-2 ring-dashed ring-slate-400/80'
                                  : 'hover:bg-[#5B047B]/15 hover:ring-1 hover:ring-[#5B047B]/70'
                              }`}
                            />
                          );
                        })}

                      {/* Staged (Pending Batch) Edits Live Overlay */}
                      {activeTool === 'edit-text' &&
                        stagedTextEdits
                          .filter((st) => st.pageNumber === currentPage)
                          .map((st) => {
                            const inst = st.instruction;
                            if (inst.targetItem) {
                              const t = inst.targetItem;
                              const leftPct =
                                t.leftPct +
                                ((inst.xNudgePt || 0) / Math.max(1, t.viewportWidth)) * 100;
                              const topPct =
                                t.topPct -
                                ((inst.yNudgePt || 0) / Math.max(1, t.viewportHeight)) * 100;
                              return (
                                <div key={`staged_${st.id}`} className="pointer-events-none">
                                  {inst.bgColorHex !== 'transparent' && (
                                    <div
                                      style={{
                                        left: `${t.leftPct}%`,
                                        top: `${t.topPct}%`,
                                        width: `${t.widthPct}%`,
                                        height: `${t.heightPct}%`,
                                        backgroundColor: inst.bgColorHex,
                                      }}
                                      className="absolute z-10"
                                    />
                                  )}
                                  <div
                                    style={{
                                      left: `${leftPct}%`,
                                      top: `${topPct}%`,
                                      minWidth: `${t.widthPct}%`,
                                      color: inst.textColorHex,
                                      opacity: inst.opacity ?? 1,
                                      fontFamily:
                                        inst.fontFamily === 'times'
                                          ? 'Georgia, serif'
                                          : inst.fontFamily === 'courier'
                                            ? 'monospace'
                                            : 'sans-serif',
                                      fontWeight: inst.bold ? 700 : 400,
                                      fontStyle: inst.italic ? 'italic' : 'normal',
                                      fontSize: `${Math.max(6, inst.fontSize * canvasCssScale)}px`,
                                      letterSpacing: `${(inst.letterSpacingPt || 0) * canvasCssScale}px`,
                                      textAlign: inst.align || 'left',
                                      transform: inst.rotationDeg
                                        ? `rotate(${-(inst.rotationDeg || 0)}deg)`
                                        : undefined,
                                      lineHeight: 1.15,
                                    }}
                                    className="absolute z-10 border border-dashed border-[#5B047B] bg-white/70 px-0.5 rounded-[2px] whitespace-pre-wrap"
                                  >
                                    {inst.newText || ' '}
                                  </div>
                                </div>
                              );
                            }
                            if (inst.customArea) {
                              const a = inst.customArea;
                              return (
                                <div
                                  key={`staged_${st.id}`}
                                  style={{
                                    left: `${a.leftPct}%`,
                                    top: `${a.topPct}%`,
                                    width: `${a.widthPct}%`,
                                    height: `${a.heightPct}%`,
                                    backgroundColor:
                                      inst.bgColorHex === 'transparent'
                                        ? 'transparent'
                                        : inst.bgColorHex,
                                    color: inst.textColorHex,
                                    opacity: inst.opacity ?? 1,
                                    fontFamily:
                                      inst.fontFamily === 'times'
                                        ? 'Georgia, serif'
                                        : inst.fontFamily === 'courier'
                                          ? 'monospace'
                                          : 'sans-serif',
                                    fontWeight: inst.bold ? 700 : 400,
                                    fontStyle: inst.italic ? 'italic' : 'normal',
                                    fontSize: `${Math.max(6, inst.fontSize * canvasCssScale)}px`,
                                    letterSpacing: `${(inst.letterSpacingPt || 0) * canvasCssScale}px`,
                                    textAlign: inst.align || 'left',
                                  }}
                                  className="absolute z-10 pointer-events-none border border-dashed border-[#5B047B] px-1 overflow-hidden whitespace-pre-wrap"
                                >
                                  {inst.newText}
                                </div>
                              );
                            }
                            return null;
                          })}

                      {/* Alignment Cross-hair Guides While Dragging */}
                      {activeCanvasDrag && (
                        <>
                          {(() => {
                            let cx = 50;
                            let cy = 50;
                            if (
                              activeCanvasDrag.kind === 'move-selected-text' &&
                              selectedTextItem
                            ) {
                              cx =
                                selectedTextItem.leftPct +
                                (editXNudgePt / Math.max(1, selectedTextItem.viewportWidth)) * 100 +
                                selectedTextItem.widthPct / 2;
                              cy =
                                selectedTextItem.topPct -
                                (editYNudgePt / Math.max(1, selectedTextItem.viewportHeight)) * 100 +
                                selectedTextItem.heightPct / 2;
                            } else if (customEditArea) {
                              cx = customEditArea.leftPct + customEditArea.widthPct / 2;
                              cy = customEditArea.topPct + customEditArea.heightPct / 2;
                            } else if (activeTool === 'change-logo') {
                              cx = logoBox.leftPct + logoBox.widthPct / 2;
                              cy = logoBox.topPct + logoBox.heightPct / 2;
                            }
                            return (
                              <>
                                <div
                                  style={{ left: `${cx}%` }}
                                  className="absolute top-0 bottom-0 w-px border-l border-dashed border-[#5B047B]/60 pointer-events-none z-10"
                                />
                                <div
                                  style={{ top: `${cy}%` }}
                                  className="absolute left-0 right-0 h-px border-t border-dashed border-[#5B047B]/60 pointer-events-none z-10"
                                />
                              </>
                            );
                          })()}
                        </>
                      )}

                      {/* Live Draggable & Adjustable Preview for Selected Existing PDF Text */}
                      {activeTool === 'edit-text' &&
                        textClickMode === 'select' &&
                        selectedTextItem && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              editTextInputRef.current?.focus();
                              editTextInputRef.current?.select();
                            }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setActiveCanvasDrag({
                                kind: 'move-selected-text',
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                startXNudgePt: editXNudgePt,
                                startYNudgePt: editYNudgePt,
                              });
                            }}
                            title="Drag to adjust text position (double-click to edit text)"
                            style={{
                              left: `${
                                selectedTextItem.leftPct +
                                (editXNudgePt / Math.max(1, selectedTextItem.viewportWidth)) * 100
                              }%`,
                              top: `${
                                selectedTextItem.topPct -
                                (editYNudgePt / Math.max(1, selectedTextItem.viewportHeight)) * 100
                              }%`,
                              minWidth: `${selectedTextItem.widthPct}%`,
                              minHeight: `${selectedTextItem.heightPct}%`,
                              color: editTextColor,
                              opacity: editOpacity,
                              fontFamily:
                                editFontFamily === 'times'
                                  ? 'Georgia, serif'
                                  : editFontFamily === 'courier'
                                    ? 'monospace'
                                    : 'sans-serif',
                              fontWeight: editBold ? 700 : 400,
                              fontStyle: editItalic ? 'italic' : 'normal',
                              fontSize: `${Math.max(6, editFontSize * canvasCssScale)}px`,
                              letterSpacing: `${editLetterSpacing * canvasCssScale}px`,
                              textAlign: editAlign,
                              transform: editRotationDeg
                                ? `rotate(${-editRotationDeg}deg)`
                                : undefined,
                              lineHeight: 1.18,
                            }}
                            className="absolute z-20 cursor-move touch-none px-0.5 border-2 border-[#C8102E] bg-white/85 shadow-sm rounded-[2px] whitespace-pre flex items-center"
                          >
                            {editNewText || ' '}
                            {activeCanvasDrag?.kind === 'move-selected-text' && (
                              <span className="absolute -top-6 left-0 px-1.5 py-0.5 text-[10px] font-mono-tabular bg-slate-900 text-white rounded whitespace-nowrap pointer-events-none shadow">
                                X: {editXNudgePt > 0 ? `+${editXNudgePt}` : editXNudgePt}pt · Y:{' '}
                                {editYNudgePt > 0 ? `+${editYNudgePt}` : editYNudgePt}pt
                              </span>
                            )}
                          </div>
                        )}

                      {/* Live Draggable & Resizable Custom Text Area */}
                      {activeTool === 'edit-text' &&
                        textClickMode === 'custom-area' &&
                        customEditArea && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              editTextInputRef.current?.focus();
                            }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setActiveCanvasDrag({
                                kind: 'move-custom-text',
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                startBox: { ...customEditArea },
                              });
                            }}
                            style={{
                              left: `${customEditArea.leftPct}%`,
                              top: `${customEditArea.topPct}%`,
                              width: `${customEditArea.widthPct}%`,
                              height: `${customEditArea.heightPct}%`,
                              backgroundColor: editBgTransparent
                                ? 'rgba(200,16,46,0.08)'
                                : editBgColor,
                              color: editTextColor,
                              opacity: editOpacity,
                              fontFamily:
                                editFontFamily === 'times'
                                  ? 'Georgia, serif'
                                  : editFontFamily === 'courier'
                                    ? 'monospace'
                                    : 'sans-serif',
                              fontWeight: editBold ? 700 : 400,
                              fontStyle: editItalic ? 'italic' : 'normal',
                              fontSize: `${Math.max(6, editFontSize * canvasCssScale)}px`,
                              letterSpacing: `${editLetterSpacing * canvasCssScale}px`,
                              textAlign: editAlign,
                              transform: editRotationDeg
                                ? `rotate(${-editRotationDeg}deg)`
                                : undefined,
                              lineHeight: 1.2,
                            }}
                            className="absolute z-20 border-2 border-dashed border-[#C8102E] cursor-move touch-none flex items-start px-1 py-0.5 overflow-visible"
                          >
                            <span className="w-full whitespace-pre-wrap break-words">
                              {editNewText || 'New text here'}
                            </span>
                            {(activeCanvasDrag?.kind === 'move-custom-text' ||
                              activeCanvasDrag?.kind === 'resize-custom-text') && (
                              <span className="absolute -top-6 left-0 px-1.5 py-0.5 text-[10px] font-mono-tabular bg-slate-900 text-white rounded whitespace-nowrap pointer-events-none shadow">
                                L:{customEditArea.leftPct.toFixed(1)}% T:{customEditArea.topPct.toFixed(1)}% · W:
                                {customEditArea.widthPct.toFixed(1)}% H:{customEditArea.heightPct.toFixed(1)}%
                              </span>
                            )}
                            <span
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                e.preventDefault();
                                setActiveCanvasDrag({
                                  kind: 'resize-custom-text',
                                  startClientX: e.clientX,
                                  startClientY: e.clientY,
                                  startBox: { ...customEditArea },
                                });
                              }}
                              title="Drag to resize box"
                              className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-[#C8102E] border border-white rounded-sm cursor-nwse-resize touch-none"
                            />
                          </div>
                        )}

                      {/* Live Draggable & Resizable Logo Replacement Overlay */}
                      {activeTool === 'change-logo' && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            setActiveCanvasDrag({
                              kind: 'move-logo-box',
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                              startBox: { ...logoBox },
                            });
                          }}
                          title="Drag to position over existing logo or new spot"
                          style={{
                            left: `${logoBox.leftPct}%`,
                            top: `${logoBox.topPct}%`,
                            width: `${logoBox.widthPct}%`,
                            height: `${logoBox.heightPct}%`,
                            backgroundColor: logoCoverOld ? logoCoverBgHex : 'rgba(91,4,123,0.08)',
                          }}
                          className="absolute z-20 border-2 border-dashed border-[#C8102E] cursor-move touch-none flex items-center justify-center overflow-visible"
                        >
                          {logoPreviewUrl ? (
                            <img
                              src={logoPreviewUrl}
                              alt="Replacement logo preview"
                              draggable={false}
                              style={{ opacity: logoOpacity }}
                              className={`w-full h-full pointer-events-none ${
                                logoFitMode === 'stretch' ? 'object-fill' : 'object-contain'
                              }`}
                            />
                          ) : (
                            <span className="text-[10px] font-bold text-[#C8102E] bg-white/85 px-1.5 py-0.5 rounded pointer-events-none text-center">
                              Logo Box
                            </span>
                          )}
                          {(activeCanvasDrag?.kind === 'move-logo-box' ||
                            activeCanvasDrag?.kind === 'resize-logo-box') && (
                            <span className="absolute -top-6 left-0 px-1.5 py-0.5 text-[10px] font-mono-tabular bg-slate-900 text-white rounded whitespace-nowrap pointer-events-none shadow">
                              L:{logoBox.leftPct}% T:{logoBox.topPct}% · W:{logoBox.widthPct}% H:{logoBox.heightPct}%
                            </span>
                          )}
                          <span
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setActiveCanvasDrag({
                                kind: 'resize-logo-box',
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                startBox: { ...logoBox },
                              });
                            }}
                            title="Drag corner to resize logo box"
                            className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-[#5B047B] border border-white rounded-sm cursor-nwse-resize touch-none shadow"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <Eye className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-bold text-slate-900">No PDF Open in Preview Editor</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Upload a PDF above, convert JPG/PNG images, load a sample quotation, or click{' '}
            <strong>Reopen &amp; Edit</strong> on any file in your PDF History below.
          </p>
        </section>
      )}

      {/* Recent PDF Files & Complete PDF History Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-[#5B047B]" />
              Recent PDF Files &amp; Editing History
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Reopen saved PDFs to continue editing, queue for merging, or download final versions.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search filename or operation..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Original / Modified Filename</th>
                <th className="py-3 px-4">File Size &amp; Pages</th>
                <th className="py-3 px-4">Uploaded / Modified</th>
                <th className="py-3 px-4">Operations Performed</th>
                <th className="py-3 px-4">Downloads</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {historyLoading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    Loading PDF editing history...
                  </td>
                </tr>
              ) : filteredHistory.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No PDF documents recorded yet. Upload a PDF above to begin.
                  </td>
                </tr>
              ) : (
                filteredHistory.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {rec.modifiedFilename}
                        </span>
                        {rec.isEncrypted && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-purple-50 text-[#5B047B] border border-purple-200 rounded">
                            <ShieldCheck className="w-2.5 h-2.5" />
                            Locked
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Original: {rec.originalFilename}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-700">
                      <div>{formatBytes(rec.fileSizeBytes)}</div>
                      <div className="text-[11px] text-slate-400">{rec.pageCount} pages</div>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-600">
                      <div>{rec.lastModifiedAt.toLocaleString('en-IN')}</div>
                      <div className="text-[11px] text-slate-400">
                        Up: {rec.uploadedAt.toLocaleDateString('en-IN')}
                      </div>
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      <p className="text-slate-700 line-clamp-2" title={rec.operationsSummary}>
                        {rec.operationsSummary}
                      </p>
                      <span className="text-[11px] text-[#5B047B] font-medium">
                        {rec.operationsCount} step{rec.operationsCount === 1 ? '' : 's'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular font-semibold text-slate-700">
                      {rec.downloadCount}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleReopenHistoryRecord(rec)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#5B047B] bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-lg"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Reopen
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAddHistoryDocToMerge(rec)}
                          className="px-2 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-100 rounded-lg"
                          title="Add to Merge Queue"
                        >
                          +Merge
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadHistoryRecord(rec)}
                          className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 hover:bg-slate-100 rounded-lg"
                          title="Download PDF"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteHistoryRecord(rec)}
                          className="p-1.5 text-red-600 hover:text-red-800 border border-red-200 hover:bg-red-50 rounded-lg"
                          title="Delete from history"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Fullscreen Preview Modal */}
      {isFullscreenModal && activeDoc && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex flex-col p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-800 text-white">
            <div className="flex items-center gap-3">
              <span className="text-sm font-bold">{activeDoc.modifiedFilename}</span>
              <span className="text-xs font-mono-tabular text-slate-300">
                Page {currentPage} of {activeDoc.pageCount}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 rounded-lg"
              >
                Prev Page
              </button>
              <button
                type="button"
                disabled={currentPage >= activeDoc.pageCount}
                onClick={() => setCurrentPage((p) => Math.min(activeDoc.pageCount, p + 1))}
                className="px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 rounded-lg"
              >
                Next Page
              </button>
              <button
                type="button"
                onClick={() => setIsFullscreenModal(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#C8102E] hover:bg-[#A50D25] rounded-lg"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                Exit Fullscreen
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-auto flex items-start justify-center pt-5">
            <canvas ref={fullscreenCanvasRef} className="bg-white shadow-2xl rounded" />
          </div>
        </div>
      )}
    </div>
  );
}
