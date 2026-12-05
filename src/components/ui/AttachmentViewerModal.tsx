import React, {useEffect, useMemo} from 'react';
import {Download, FileSpreadsheet, FileText} from 'lucide-react';
import {Modal} from './Modal.tsx';

const ALLOWED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

const EXTENSION_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const SAFE_ATTACHMENT_RE =
  /^data:(image\/(png|jpeg|jpg|gif|webp)|application\/pdf|text\/plain|text\/csv|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet);base64,([A-Za-z0-9+/=]+)$/i;

export interface ParsedAttachment {
  mimeType: string;
  base64: string;
  isImage: boolean;
  isPdf: boolean;
  isText: boolean;
  isWord: boolean;
  isExcel: boolean;
}

export function parseSafeAttachmentDataUrl(dataUrl?: string): ParsedAttachment | null {
  if (!dataUrl) return null;
  const match = String(dataUrl).trim().match(SAFE_ATTACHMENT_RE);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const base64 = match[3];
  return {
    mimeType,
    base64,
    isImage: mimeType.startsWith('image/'),
    isPdf: mimeType === 'application/pdf',
    isText: mimeType === 'text/plain' || mimeType === 'text/csv',
    isWord:
      mimeType === 'application/msword' ||
      mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    isExcel:
      mimeType === 'application/vnd.ms-excel' ||
      mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}

export function isValidAttachmentFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (ALLOWED_MIME_TYPES.includes(mime)) return true;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return Boolean(EXTENSION_TO_MIME[ext]);
}

export function normalizeAttachmentDataUrl(file: File, dataUrl: string): string {
  const trimmed = String(dataUrl || '').trim();
  if (SAFE_ATTACHMENT_RE.test(trimmed)) return trimmed;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const fallbackMime = EXTENSION_TO_MIME[ext];
  const rawMatch = trimmed.match(/^data:([^;]*);base64,([A-Za-z0-9+/=]+)$/i);
  if (fallbackMime && rawMatch) {
    return `data:${fallbackMime};base64,${rawMatch[2]}`;
  }
  return trimmed;
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function downloadAttachment(name: string, dataUrl?: string): boolean {
  const parsed = parseSafeAttachmentDataUrl(dataUrl);
  if (!parsed) return false;
  const bytes = base64ToUint8Array(parsed.base64);
  const blob = new Blob([bytes], {type: parsed.mimeType});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = (name || 'attachment').replace(/[^\w.\-() ]+/g, '_');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

interface AttachmentViewerModalProps {
  open: boolean;
  onClose: () => void;
  attachmentName?: string;
  attachmentDataUrl?: string;
}

export const AttachmentViewerModal: React.FC<AttachmentViewerModalProps> = ({
  open,
  onClose,
  attachmentName,
  attachmentDataUrl,
}) => {
  const parsed = useMemo(
    () => parseSafeAttachmentDataUrl(attachmentDataUrl),
    [attachmentDataUrl]
  );

  const pdfBlobUrl = useMemo(() => {
    if (!open || !parsed?.isPdf) return '';
    try {
      const bytes = base64ToUint8Array(parsed.base64);
      const blob = new Blob([bytes], {type: 'application/pdf'});
      return URL.createObjectURL(blob);
    } catch {
      return '';
    }
  }, [open, parsed]);

  useEffect(() => {
    return () => {
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    };
  }, [pdfBlobUrl]);

  const decodedText = useMemo(() => {
    if (!open || !parsed?.isText) return '';
    try {
      const bytes = base64ToUint8Array(parsed.base64);
      return new TextDecoder().decode(bytes);
    } catch {
      return 'Unable to decode text document.';
    }
  }, [open, parsed]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={attachmentName || 'Attached Document'}
      subtitle={parsed ? `Type: ${parsed.mimeType}` : 'Document Preview'}
      size="lg"
    >
      <div className="space-y-4">
        {!parsed ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30 p-6 text-center text-xs text-amber-900 dark:text-amber-200">
            <FileText className="w-8 h-8 mx-auto mb-2 opacity-75" />
            {attachmentName
              ? `No inline file content is stored for "${attachmentName}", or the file format is unsupported (supported: PDF, Word, Excel, CSV, TXT, PNG, JPG, GIF, WEBP).`
              : 'No document attached.'}
          </div>
        ) : parsed.isImage ? (
          <div className="rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50 dark:bg-slate-950 p-3 flex justify-center max-h-[68vh] overflow-auto">
            <img
              src={attachmentDataUrl}
              alt={attachmentName || 'Attachment preview'}
              className="max-w-full max-h-[62vh] object-contain rounded-lg"
            />
          </div>
        ) : parsed.isPdf ? (
          <div className="rounded-xl border border-[var(--brand-primary)]/40 overflow-hidden bg-slate-100 dark:bg-slate-950">
            <iframe
              title={attachmentName || 'PDF Document Preview'}
              src={pdfBlobUrl}
              className="w-full h-[65vh] border-0"
            />
          </div>
        ) : parsed.isText ? (
          <pre className="rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50 dark:bg-slate-950 p-4 text-xs font-mono text-black dark:text-white whitespace-pre-wrap max-h-[62vh] overflow-auto">
            {decodedText}
          </pre>
        ) : (
          <div className="rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50 dark:bg-slate-950 p-8 text-center space-y-3">
            {parsed.isExcel ? (
              <FileSpreadsheet className="w-12 h-12 mx-auto text-emerald-600 dark:text-emerald-400" />
            ) : (
              <FileText className="w-12 h-12 mx-auto text-[var(--brand-primary)]" />
            )}
            <div>
              <p className="text-sm font-semibold text-black dark:text-white">
                {parsed.isWord ? 'Microsoft Word Document' : 'Microsoft Excel Spreadsheet'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                {attachmentName || 'Document'} is ready for download to view in {parsed.isWord ? 'Word / Docs' : 'Excel / Sheets'}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => downloadAttachment(attachmentName || 'document', attachmentDataUrl)}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl text-white hover:opacity-95"
            >
              <Download className="w-4 h-4" />
              Download to Open
            </button>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs sm:text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
          >
            Close
          </button>
          {parsed && (
            <button
              type="button"
              onClick={() => downloadAttachment(attachmentName || 'document', attachmentDataUrl)}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl text-white hover:opacity-95"
            >
              <Download className="w-4 h-4" />
              Download Document
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};
