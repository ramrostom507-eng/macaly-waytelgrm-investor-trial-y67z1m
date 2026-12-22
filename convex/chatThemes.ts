/**
 * Chat backgrounds a member can pick PER CONVERSATION. Single source of truth: the server validates
 * against it and the app builds the picker from it. The first four ids are the original ones, so a
 * background chosen in an earlier version still resolves.
 */
export const CHAT_THEME_IDS = [
  'default',
  'ocean',
  'forest',
  'sunset',
  'lavender',
  'sand',
  'rose',
  'aqua',
] as const

export type ChatThemeId = (typeof CHAT_THEME_IDS)[number]

export function normalizeChatTheme(value: unknown): ChatThemeId {
  return CHAT_THEME_IDS.includes(value as ChatThemeId) ? (value as ChatThemeId) : 'default'
}
