'use client';

// A plain link: Next would fetch a <Link> in advance, and that alone would log out.
import { LogOut } from 'lucide-react';
import { forgetChat } from '@/lib/chat-launcher';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export default function LogoutLink({ className, iconOnly = false }: { className: string; iconOnly?: boolean }) {
  const { t } = useLanguage();
  return (
    <a
      href="/api/auth/logout"
      // The chat, the last paths and the filters belong to the person who leaves.
      onClick={() => { forgetChat(); sessionStorage.clear(); }}
      {...(iconOnly ? { 'aria-label': t('auth.logout'), title: t('auth.logout') } : {})}
      className={`flex items-center rounded-card px-3 text-sm text-muted ${className}`}
    >
      <LogOut size={16} strokeWidth={1.5} aria-hidden />
      {iconOnly ? null : t('auth.logout')}
    </a>
  );
}
