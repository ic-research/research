"use client";

import { Upload } from "lucide-react";
import { ChangeEvent, useRef, useState } from "react";

import { UploadError, uploadDocument } from "@/lib/api";

export function UploadButton({
  onUploaded,
  layout = "sidebar",
}: {
  onUploaded: () => void;
  layout?: "sidebar" | "toolbar";
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const isToolbar = layout === "toolbar";

  async function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploading(true);
    setError(null);
    try {
      await uploadDocument(file);
      onUploaded();
    } catch (err) {
      setError(err instanceof UploadError ? err.message : "Upload failed. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className={isToolbar ? "flex flex-col items-end" : undefined}>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        className={`flex items-center justify-center gap-2 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:opacity-90 disabled:opacity-50 ${
          isToolbar ? "px-3 py-2" : "w-full px-3 py-2.5"
        }`}
      >
        <Upload className="h-4 w-4" />
        {uploading ? "Uploading..." : "Upload a paper"}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx"
        onChange={handleChange}
        className="hidden"
      />
      {!isToolbar && (
        <p className="mt-2.5 px-2.5 text-xs leading-relaxed text-muted-foreground">
          PDF or Docx, up to 100 pages / 20MB.
        </p>
      )}
      {error && (
        <p className={`text-xs text-destructive ${isToolbar ? "mt-1.5" : "mt-2 px-2.5"}`}>
          {error}
        </p>
      )}
    </div>
  );
}
