import { fireEvent, screen } from '@testing-library/react';
import { CHAT_ASK_EVENT, type ChatAsk } from '@/lib/chat-launcher';

/** What the page asks the chat after a click on its "AI analysis" button. */
export function clickAnalyze(): ChatAsk | undefined {
  let asked: ChatAsk | undefined;
  const listen = (e: Event) => { asked = (e as CustomEvent<ChatAsk>).detail; };
  window.addEventListener(CHAT_ASK_EVENT, listen);
  fireEvent.click(screen.getByTestId('page-analyze'));
  window.removeEventListener(CHAT_ASK_EVENT, listen);
  return asked;
}
