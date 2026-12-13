import type { ChatAttachment } from "../types";

export const MAX_ATTACHMENTS_PER_MESSAGE = 4;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
export const MAX_TEXT_BYTES = 256 * 1024; // 256 KB
export const MAX_TEXT_CHARS = 32000;

const ALLOWED_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".json",
  ".csv",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".sql",
  ".yml",
  ".yaml",
  ".xml",
  ".log",
  ".env",
  ".sh",
  ".go",
  ".rs",
  ".java",
  ".c",
  ".cpp",
  ".h",
]);

function makeAttachmentId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `att-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Nie udało się odczytać pliku ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export async function parseUploadedFiles(
  files: FileList | File[],
  existingCount: number
): Promise<{ attachments: ChatAttachment[]; errors: string[] }> {
  const fileArray = Array.from(files);
  const attachments: ChatAttachment[] = [];
  const errors: string[] = [];

  for (const file of fileArray) {
    if (existingCount + attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      errors.push(`Maksymalnie ${MAX_ATTACHMENTS_PER_MESSAGE} załączniki na wiadomość.`);
      break;
    }

    if (ALLOWED_IMAGE_MIME.has(file.type)) {
      if (file.size > MAX_IMAGE_BYTES) {
        errors.push(`Obraz „${file.name}” przekracza limit 4 MB.`);
        continue;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        attachments.push({
          id: makeAttachmentId(),
          name: file.name || "obraz.png",
          mimeType: file.type,
          kind: "image",
          size: file.size,
          dataUrl,
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Błąd odczytu pliku ${file.name}`);
      }
      continue;
    }

    const ext = getFileExtension(file.name);
    const isTextLike =
      file.type.startsWith("text/") ||
      file.type === "application/json" ||
      file.type === "application/xml" ||
      TEXT_EXTENSIONS.has(ext);

    if (isTextLike) {
      if (file.size > MAX_TEXT_BYTES) {
        errors.push(`Plik tekstowy „${file.name}” przekracza limit 256 KB.`);
        continue;
      }
      try {
        const rawText = await file.text();
        const truncated =
          rawText.length > MAX_TEXT_CHARS
            ? `${rawText.slice(0, MAX_TEXT_CHARS)}\n\n[...treść skrócona do ${MAX_TEXT_CHARS} znaków...]`
            : rawText;
        attachments.push({
          id: makeAttachmentId(),
          name: file.name || "plik.txt",
          mimeType: file.type || "text/plain",
          kind: "text",
          size: file.size,
          textContent: truncated,
        });
      } catch {
        errors.push(`Nie udało się odczytać pliku „${file.name}”.`);
      }
      continue;
    }

    errors.push(
      `Nieobsługiwany typ pliku „${file.name}”. Obsługiwane: obrazy (PNG, JPG, WEBP, GIF) oraz pliki tekstowe i kod.`
    );
  }

  return { attachments, errors };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
