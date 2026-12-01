"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";

const MAX_BOOK_COVER_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_EXT_RE = /\.(jpe?g|png|webp)$/i;

interface BookCoverFieldProps {
  value: string | null;
  onChange: (nextRef: string | null) => void;
  onUploadingChange?: (uploading: boolean) => void;
  bookTitle?: string;
  disabled?: boolean;
  idPrefix?: string;
}

export function BookCoverField({
  value,
  onChange,
  onUploadingChange,
  bookTitle,
  disabled = false,
  idPrefix,
}: BookCoverFieldProps) {
  const autoId = useId();
  const baseId = idPrefix ? `${idPrefix}-${autoId}` : autoId;
  const inputId = `${baseId}-cover-input`;
  const helpId = `${baseId}-cover-help`;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);

  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedFile, setFailedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [previewBroken, setPreviewBroken] = useState(false);

  useEffect(() => {
    setPreviewBroken(false);
  }, [value, localPreviewUrl]);

  useEffect(() => {
    return () => {
      if (xhrRef.current) {
        xhrRef.current.abort();
        xhrRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (localPreviewUrl) {
        URL.revokeObjectURL(localPreviewUrl);
      }
    };
  }, [localPreviewUrl]);

  const setUploadingState = (next: boolean) => {
    setUploading(next);
    onUploadingChange?.(next);
  };

  const validateFile = (file: File): string | null => {
    const typeOk = file.type
      ? ALLOWED_MIME_TYPES.has(file.type.toLowerCase())
      : ALLOWED_EXT_RE.test(file.name);
    if (!typeOk || !ALLOWED_EXT_RE.test(file.name)) {
      return "Unsupported file type. Please choose a JPEG, PNG, or WebP image.";
    }
    if (file.size === 0) {
      return "The selected file is empty.";
    }
    if (file.size > MAX_BOOK_COVER_BYTES) {
      return "Cover image is larger than 2 MB. Choose an image at most 2 MB.";
    }
    return null;
  };

  const uploadFile = (file: File) => {
    if (disabled) return;
    const validationErr = validateFile(file);
    if (validationErr) {
      setErrorMsg(validationErr);
      setFailedFile(null);
      return;
    }

    if (xhrRef.current) {
      xhrRef.current.abort();
    }

    const objectUrl = URL.createObjectURL(file);
    setLocalPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return objectUrl;
    });
    setErrorMsg(null);
    setFailedFile(null);
    setProgress(0);
    setUploadingState(true);

    const formData = new FormData();
    formData.append("folder", "book-covers");
    formData.append("file", file);

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        setProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      xhrRef.current = null;
      setUploadingState(false);
      try {
        const json = JSON.parse(xhr.responseText || "{}") as {
          ok?: boolean;
          url?: string;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && json.ok && json.url) {
          setProgress(100);
          setFailedFile(null);
          setErrorMsg(null);
          onChange(json.url);
          return;
        }
        setFailedFile(file);
        setErrorMsg(json.error || "Cover upload failed. Try again.");
      } catch {
        setFailedFile(file);
        setErrorMsg("Cover upload failed. Try again.");
      }
    };

    xhr.onerror = () => {
      xhrRef.current = null;
      setUploadingState(false);
      setFailedFile(file);
      setErrorMsg("Network error while uploading cover image.");
    };

    xhr.onabort = () => {
      xhrRef.current = null;
      setUploadingState(false);
    };

    xhr.open("POST", "/api/storage/upload");
    xhr.send(formData);
  };

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0] ?? null;
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (!file) return;
    uploadFile(file);
  };

  const handleRemove = () => {
    if (disabled || uploading) return;
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
      setLocalPreviewUrl(null);
    }
    setFailedFile(null);
    setErrorMsg(null);
    setProgress(0);
    onChange(null);
  };

  const coverSrc = !previewBroken ? value || localPreviewUrl || "" : "";
  const altText = bookTitle?.trim()
    ? `Cover preview for ${bookTitle.trim()}`
    : "Book cover preview";

  return (
    <div className="space-y-2">
      <label
        htmlFor={inputId}
        className="flex items-center justify-between whitespace-nowrap text-[0.7rem] font-semibold uppercase tracking-[0.06em] text-tl/85"
      >
        <span>Cover image (optional)</span>
      </label>

      <input
        ref={fileInputRef}
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        aria-describedby={helpId}
        disabled={disabled || uploading}
        onChange={(e) => handleFiles(e.target.files)}
        className="sr-only"
      />

      {/* 3:4 Preview & Drop Target */}
      <div
        onDragOver={(e) => {
          if (disabled || uploading) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (disabled || uploading) return;
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => {
          if (!disabled && !uploading) {
            fileInputRef.current?.click();
          }
        }}
        className={`relative mx-auto flex aspect-[3/4] w-full max-w-[152px] flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed bg-bg1/85 text-center transition motion-reduce:transition-none ${
          dragging
            ? "border-accent bg-accent/10"
            : "border-white/15 hover:border-accent/50"
        } ${disabled || uploading ? "cursor-wait opacity-85" : "cursor-pointer"}`}
      >
        {coverSrc ? (
          <img
            src={coverSrc}
            alt={altText}
            onError={() => setPreviewBroken(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center gap-1.5 px-3 text-tl/65">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-accent/80">
              <BookOpen className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-[0.68rem] font-medium text-white/80">
              Drop cover here
            </span>
            <span className="text-[0.62rem] text-tl/55">3:4 aspect ratio</span>
          </div>
        )}

        {uploading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-bg1/85 px-3 backdrop-blur-[1px]">
            <Loader2
              className="h-5 w-5 animate-spin motion-reduce:animate-none text-accent"
              aria-hidden="true"
            />
            <span className="font-mono text-[0.68rem] font-semibold text-white">
              Uploading {progress > 0 ? `${progress}%` : "..."}
            </span>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-accent transition-[width] duration-150 motion-reduce:transition-none"
                style={{ width: `${Math.max(12, progress)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Controls: minimum 44px tap targets & clear keyboard focus */}
      <div className="mx-auto flex max-w-[152px] flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={disabled || uploading}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-2.5 py-2 text-[0.7rem] font-semibold text-white transition hover:border-accent/45 hover:bg-white/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none cursor-pointer"
        >
          {value ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Replace</span>
            </>
          ) : (
            <>
              <ImagePlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Choose image</span>
            </>
          )}
        </button>

        {(value || localPreviewUrl) && !uploading && (
          <button
            type="button"
            disabled={disabled}
            onClick={handleRemove}
            aria-label="Remove cover image"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border border-danger/30 bg-danger/10 px-2.5 py-2 text-[0.7rem] font-semibold text-danger transition hover:bg-danger/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Remove</span>
          </button>
        )}
      </div>

      <p id={helpId} className="text-center text-[0.65rem] text-tl/65">
        JPEG, PNG, or WebP, up to 2 MB
      </p>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-danger/35 bg-danger/12 px-2.5 py-2 text-[0.68rem] text-danger space-y-1.5"
        >
          <div className="flex items-start gap-1.5">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="break-words">{errorMsg}</span>
          </div>
          {failedFile && (
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={() => uploadFile(failedFile)}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-danger/40 bg-danger/15 px-2.5 py-1.5 text-[0.68rem] font-semibold text-danger transition hover:bg-danger/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger motion-reduce:transition-none cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
