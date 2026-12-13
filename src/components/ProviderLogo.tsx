import type { ProviderType } from "../types";

export function getProviderTone(provider?: ProviderType): string {
  switch (provider) {
    case "openai":
      return "tone-gpt";
    case "anthropic":
      return "tone-claude";
    case "gemini":
      return "tone-gemini";
    case "groq":
      return "tone-groq";
    case "mistral":
      return "tone-mistral";
    case "nvidia":
      return "tone-nvidia";
    case "openrouter":
      return "tone-openrouter";
    case "ollama":
      return "tone-ollama";
    default:
      return "tone-other";
  }
}

export function ProviderLogo({
  provider,
  size = 16,
}: {
  provider?: ProviderType;
  size?: number;
}) {
  switch (provider) {
    case "openai":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M21.1 10.1a5.4 5.4 0 0 0-.46-4.44 5.5 5.5 0 0 0-5.9-2.64A5.4 5.4 0 0 0 10.67 1a5.5 5.5 0 0 0-5.24 3.81 5.4 5.4 0 0 0-3.61 2.62 5.5 5.5 0 0 0 .68 6.47 5.4 5.4 0 0 0 .46 4.44 5.5 5.5 0 0 0 5.9 2.64A5.4 5.4 0 0 0 12.93 23a5.5 5.5 0 0 0 5.25-3.81 5.4 5.4 0 0 0 3.6-2.62 5.5 5.5 0 0 0-.68-6.47ZM12.93 21.55a4.06 4.06 0 0 1-2.61-.95l.13-.07 4.34-2.5a.7.7 0 0 0 .35-.61v-6.12l1.84 1.06a.06.06 0 0 1 .04.05v5.06a4.09 4.09 0 0 1-4.09 4.08ZM4.18 17.8a4.06 4.06 0 0 1-.48-2.73l.13.08 4.34 2.5a.7.7 0 0 0 .71 0l5.3-3.06v2.12a.06.06 0 0 1-.03.05l-4.38 2.53a4.09 4.09 0 0 1-5.59-1.49Zm-1.14-9.48a4.06 4.06 0 0 1 2.13-1.78v5.16a.7.7 0 0 0 .35.61l5.3 3.06-1.84 1.06a.06.06 0 0 1-.06 0L4.54 13.9a4.09 4.09 0 0 1-1.5-5.58Zm15.08 3.5-5.3-3.06 1.84-1.06a.06.06 0 0 1 .06 0l4.38 2.53a4.09 4.09 0 0 1-.63 7.37v-5.17a.7.7 0 0 0-.35-.61Zm1.83-2.75-.13-.08-4.34-2.5a.7.7 0 0 0-.71 0l-5.3 3.06V7.43a.06.06 0 0 1 .03-.05l4.38-2.53a4.09 4.09 0 0 1 6.07 4.22ZM8.44 12.83l-1.84-1.06a.06.06 0 0 1-.03-.05V6.66a4.09 4.09 0 0 1 6.7-3.13l-.13.07-4.34 2.5a.7.7 0 0 0-.36.61v6.12Zm1-2.16L12 9.18l2.56 1.48v2.96L12 15.1l-2.56-1.48v-2.95Z"
            fill="currentColor"
          />
        </svg>
      );

    case "anthropic":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 2.5v5.1M12 16.4v5.1M4.2 7l4.4 2.55M15.4 14.45 19.8 17M19.8 7l-4.4 2.55M8.6 14.45 4.2 17M6.3 4.3l3.1 4.1M14.6 15.6l3.1 4.1M17.7 4.3l-3.1 4.1M9.4 15.6l-3.1 4.1M2.5 12h5.1M16.4 12h5.1"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );

    case "gemini":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 2C12.35 7.45 16.55 11.65 22 12C16.55 12.35 12.35 16.55 12 22C11.65 16.55 7.45 12.35 2 12C7.45 11.65 11.65 7.45 12 2Z"
            fill="currentColor"
          />
        </svg>
      );

    case "mistral":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M3 4h4v3.5H3V4Zm14 0h4v3.5h-4V4ZM3 8.5h8V12H3V8.5Zm10 0h8V12h-8V8.5ZM3 13h18v3.5H3V13Zm0 4.5h4V21H3v-3.5Zm7 0h4V21h-4v-3.5Zm7 0h4V21h-4v-3.5Z"
            fill="currentColor"
          />
        </svg>
      );

    case "groq":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3a9 9 0 1 0 9 9h-4.5a4.5 4.5 0 1 1-1.32-3.18L12 12h9"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "nvidia":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M2.5 12c2.4-4 6.1-6 9.5-6 4.7 0 8.2 3.2 9.5 6-1.3 2.8-4.8 6-9.5 6-3.4 0-7.1-2-9.5-6Z"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="2.7" fill="currentColor" />
        </svg>
      );

    case "openrouter":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="5.5" cy="12" r="2.3" fill="currentColor" />
          <circle cx="18.5" cy="6.5" r="2.3" fill="currentColor" />
          <circle cx="18.5" cy="17.5" r="2.3" fill="currentColor" />
          <path
            d="M7.8 12H12l4.4-4.5M12 12l4.4 4.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "ollama":
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M8.5 4.5 9.5 8h5l1-3.5 1.8 1.2-.8 4.3a4.5 4.5 0 0 1 1.5 3.4V17a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3v-3.6A4.5 4.5 0 0 1 7.5 10l-.8-4.3 1.8-1.2Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <circle cx="10" cy="13.2" r="1" fill="currentColor" />
          <circle cx="14" cy="13.2" r="1" fill="currentColor" />
        </svg>
      );

    default:
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="4" y="4" width="7" height="7" rx="1.8" fill="currentColor" />
          <rect x="13" y="4" width="7" height="7" rx="1.8" fill="currentColor" fillOpacity="0.45" />
          <rect x="4" y="13" width="7" height="7" rx="1.8" fill="currentColor" fillOpacity="0.45" />
          <rect x="13" y="13" width="7" height="7" rx="1.8" fill="currentColor" />
        </svg>
      );
  }
}
