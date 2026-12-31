// Lets any page open the chat drawer (FloatingChat) with a question.
import type { ChatHint } from './chat/types';

export const CHAT_ASK_EVENT = 'nfm:chat-question';

/** `hint`: what the page knows about its question, so that nobody has to find it out from the text. */
export interface ChatAsk { question: string; hint?: ChatHint; send?: boolean }

const launch = (detail: ChatAsk) => window.dispatchEvent(new CustomEvent<ChatAsk>(CHAT_ASK_EVENT, { detail }));

/** Types the question in and leaves it to the user to send it. An empty one only opens the drawer. Does nothing on a page without FloatingChat. */
export function askInChat(question: string, hint?: ChatHint): void {
  launch({ question, hint });
}

/** Sends the question at once: the button says that this is what it does. */
export function analyzeInChat(question: string, hint: ChatHint): void {
  launch({ question, hint, send: true });
}
