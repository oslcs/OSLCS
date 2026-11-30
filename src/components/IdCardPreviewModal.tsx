import { Download, FileText, Printer, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  downloadIdCardPdf,
  downloadIdCardPng,
  renderIdCardDataUrl,
} from '../lib/idCardCanvas';
import type { EmployeeRecord } from '../types/oslcs';

interface IdCardPreviewModalProps {
  employee: EmployeeRecord | null;
  forceWatermark?: boolean;
  onClose: () => void;
  onRecordDownload?: (format: 'PNG' | 'PDF' | 'PRINT', employee: EmployeeRecord) => Promise<void> | void;
}

export function IdCardPreviewModal({
  employee,
  forceWatermark,
  onClose,
  onRecordDownload,
}: IdCardPreviewModalProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const shouldWatermark = Boolean(forceWatermark);

  useEffect(() => {
    let active = true;
    if (!employee) {
      setPreviewUrl(null);
      return;
    }
    setLoading(true);
    setError(null);
    renderIdCardDataUrl(employee, { watermark: shouldWatermark })
      .then((url) => {
        if (active) setPreviewUrl(url);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to render ID card.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [employee, shouldWatermark]);

  if (!employee) return null;

  const handleDownloadPng = async () => {
    setBusyAction('PNG');
    try {
      await downloadIdCardPng(employee, { watermark: shouldWatermark });
      await onRecordDownload?.('PNG', employee);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async () => {
    setBusyAction('PDF');
    try {
      await downloadIdCardPdf(employee, { watermark: shouldWatermark });
      await onRecordDownload?.('PDF', employee);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrint = async () => {
    setBusyAction('PRINT');
    try {
      await onRecordDownload?.('PRINT', employee);
      setTimeout(() => {
        window.print();
      }, 120);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="OSLCS ID Card Preview"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">
              {employee.fullName}
            </h2>
            <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">
              {employee.employeeCode} · {employee.designation} · Official ID Card
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-slate-50 p-6 flex flex-col items-center justify-center">
          {loading ? (
            <div className="w-[280px] aspect-[937/1678] bg-white border border-slate-200 rounded-lg flex items-center justify-center text-sm text-slate-500">
              Rendering high-resolution card...
            </div>
          ) : error ? (
            <div className="p-6 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          ) : previewUrl ? (
            <>
              <img
                src={previewUrl}
                alt={`OSLCS ID Card for ${employee.fullName}`}
                className="max-h-[58vh] w-auto rounded-md border border-slate-200 shadow-sm"
              />
              <div id="oslcs-print-root" className="hidden">
                <img src={previewUrl} alt={`Print OSLCS ID Card for ${employee.fullName}`} />
              </div>
            </>
          ) : null}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            Official card issued by Odisha State Labour Co-operative Society.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={!previewUrl || busyAction !== null}
              onClick={handleDownloadPng}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              {busyAction === 'PNG' ? 'Preparing...' : 'Download PNG'}
            </button>
            <button
              type="button"
              disabled={!previewUrl || busyAction !== null}
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="w-4 h-4" />
              {busyAction === 'PDF' ? 'Preparing...' : 'Download PDF'}
            </button>
            <button
              type="button"
              disabled={!previewUrl || busyAction !== null}
              onClick={handlePrint}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Printer className="w-4 h-4" />
              Print ID Card
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
