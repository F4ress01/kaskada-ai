/**
 * Czyta strumień SSE i przekazuje zdarzenia JSON do onEvent.
 * Wyjątki z onEvent lecą dalej (try/catch obejmuje wyłącznie parsowanie JSON).
 */
export async function readSse(
  response: Response,
  onEvent: (data: Record<string, unknown>, eventName?: string) => void,
  signal?: AbortSignal
): Promise<void> {
  if (!response.body) throw new Error("Brak strumienia odpowiedzi od dostawcy.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "";

  const handleLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line) {
      currentEvent = "";
      return;
    }
    if (line.startsWith("event:")) {
      currentEvent = line.slice(6).trim();
      return;
    }
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(payload) as Record<string, unknown>;
    } catch {
      return; // keepalive / niepełne dane
    }
    onEvent(parsed, currentEvent || undefined);
  };

  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("Przerwano", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      lines.forEach(handleLine);
    }
    handleLine(buffer + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}
