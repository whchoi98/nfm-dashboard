'use client';
// Opens the chat (FloatingChat). In the top bar, because a button over the page covers what is below it.
import { MessageCircle } from 'lucide-react';
import { askInChat } from '@/lib/chat-launcher';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export default function ChatButton({ ref }: { ref: React.Ref<HTMLButtonElement> }) {
  const { t } = useLanguage();
  return (
    <button
      ref={ref}
      type="button"
      data-testid="chat-button"
      aria-haspopup="dialog"
      aria-label={t('chat.title')}
      title={t('chat.title')}
      onClick={() => askInChat('')}
      // The ::after makes it 44px for a finger.
      className="relative ml-1 flex h-9 w-9 items-center justify-center gap-2 rounded-lg bg-ink text-white after:absolute after:-inset-1 hover:opacity-90 lg:w-auto lg:px-3 lg:after:hidden dark:bg-white dark:text-ink"
    >
      <MessageCircle size={16} strokeWidth={1.5} aria-hidden />
      <span aria-hidden className="hidden whitespace-nowrap text-xs font-medium lg:inline">{t('chat.title')}</span>
    </button>
  );
}
