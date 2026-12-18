/** Generowanie obrazów przez OpenAI (bezpośrednio z przeglądarki). Zwraca zmniejszony JPEG jako data URL. */
export interface GeneratedImage {
  dataUrl: string;
  model: string;
}

const MAX_DATA_URL = 110_000; // limit zapisu lokalnego (patrz sanitizeMessagesForLocalStorage)

export function sizeFits(dataUrl: string): boolean {
  return dataUrl.length <= MAX_DATA_URL;
}

export function extractImageB64(json: unknown): string | null {
  const d = json as { data?: { b64_json?: string }[] } | null;
  const b64 = d?.data?.[0]?.b64_json;
  return typeof b64 === "string" && b64.length > 100 ? b64 : null;
}

export function describeImageError(status: number, body: string): string {
  if (status === 401) return "Klucz OpenAI został odrzucony.";
  if (status === 429) return "Limit OpenAI wyczerpany — spróbuj później.";
  if (status === 400 && /safety|content_policy|moderation/i.test(body)) return "OpenAI odrzuciło opis (polityka treści). Zmień opis.";
  return `Nie udało się wygenerować obrazu (${status}).`;
}

async function shrink(srcDataUrl: string): Promise<string> {
  const img = new Image();
  img.src = srcDataUrl;
  await img.decode();
  for (const [side, q] of [[768, 0.8], [640, 0.72], [512, 0.65], [384, 0.6]] as const) {
    const scale = Math.min(1, side / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL("image/jpeg", q);
    if (sizeFits(out)) return out;
  }
  return srcDataUrl;
}

async function request(apiKey: string, model: string, prompt: string, signal?: AbortSignal): Promise<Response> {
  const body: Record<string, unknown> = { model, prompt, n: 1, size: model === "dall-e-3" ? "1024x1024" : "1024x1024" };
  if (model === "dall-e-3") body.response_format = "b64_json";
  return fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal,
  });
}

export async function generateImage(apiKey: string, prompt: string, signal?: AbortSignal): Promise<GeneratedImage> {
  let model = "gpt-image-1";
  let res = await request(apiKey, model, prompt, signal);
  if (!res.ok && (res.status === 403 || res.status === 404)) {
    // gpt-image-1 wymaga zweryfikowanej organizacji — próbujemy starszego modelu
    model = "dall-e-3";
    res = await request(apiKey, model, prompt, signal);
  }
  if (!res.ok) throw new Error(describeImageError(res.status, await res.text().catch(() => "")));
  const b64 = extractImageB64(await res.json());
  if (!b64) throw new Error("OpenAI nie zwróciło obrazu.");
  return { dataUrl: await shrink(`data:image/png;base64,${b64}`), model };
}
