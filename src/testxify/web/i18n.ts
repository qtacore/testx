import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.ts';
import zhCN from './locales/zh-cn.ts';

export const SUPPORTED_LANGUAGES = ['en', 'zh-CN'] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export interface LanguageOption {
  value: SupportedLanguage;
  label: string;
}

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { value: 'en', label: 'English' },
  { value: 'zh-CN', label: '简体中文' },
];

const DEFAULT_LANGUAGE: SupportedLanguage = 'en';
const STORAGE_KEY = 'testxify.locale';

export function normalizeLanguage(tag: string | null | undefined): SupportedLanguage | null {
  if (!tag) return null;
  const lower = tag.trim().toLowerCase();
  if (lower === 'en' || lower.startsWith('en-') || lower.startsWith('en_')) return 'en';
  if (
    lower === 'zh' ||
    lower.startsWith('zh-cn') ||
    lower.startsWith('zh_cn') ||
    lower.startsWith('zh-hans') ||
    lower.startsWith('zh_hans') ||
    lower.startsWith('zh-sg') ||
    lower.startsWith('zh_sg')
  ) {
    return 'zh-CN';
  }
  return null;
}

function readQueryLanguage(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('lang');
}

function readStoredLanguage(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function detectLanguage(): SupportedLanguage {
  const candidates: (string | null | undefined)[] = [readQueryLanguage(), readStoredLanguage()];
  if (typeof navigator !== 'undefined') {
    candidates.push(...(navigator.languages ?? []), navigator.language);
  }
  for (const candidate of candidates) {
    const language = normalizeLanguage(candidate);
    if (language) return language;
  }
  return DEFAULT_LANGUAGE;
}

function applyDocumentLanguage(language: string): void {
  if (typeof document !== 'undefined') document.documentElement.lang = language;
}

function persistLanguage(language: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // Ignore storage failures in restricted environments.
  }
}

i18next.on('languageChanged', (language) => {
  applyDocumentLanguage(language);
  persistLanguage(language);
});

void i18next.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    'zh-CN': { translation: zhCN },
  },
  lng: detectLanguage(),
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: [...SUPPORTED_LANGUAGES],
  initAsync: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

applyDocumentLanguage(i18next.resolvedLanguage ?? i18next.language ?? DEFAULT_LANGUAGE);

export function changeLanguage(tag: string | null | undefined): void {
  const next = normalizeLanguage(tag);
  if (!next) return;
  void i18next.changeLanguage(next);
}

export { i18next };
export default i18next;
