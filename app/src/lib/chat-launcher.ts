// Lets any page open the chat drawer (FloatingChat) with a question typed in but not sent.
import type { ChatHint } from './chat/types';

export const CHAT_ASK_EVENT = 'nfm:chat-question';

/** `hint`: what the page knows about its question, so that nobody has to find it out from the text. */
export interface ChatAsk { question: string; hint?: ChatHint }

/** Does nothing on a page without FloatingChat. An empty question only opens the drawer. */
export function askInChat(question: string, hint?: ChatHint): void {
  window.dispatchEvent(new CustomEvent<ChatAsk>(CHAT_ASK_EVENT, { detail: { question, hint } }));
}
