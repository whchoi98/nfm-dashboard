// Lets any page open the chat drawer (FloatingChat) with a question typed in but not sent.

export const CHAT_ASK_EVENT = 'nfm:chat-ask';

/** Does nothing on a page without FloatingChat. An empty question only opens the drawer. */
export function askInChat(question: string): void {
  window.dispatchEvent(new CustomEvent<string>(CHAT_ASK_EVENT, { detail: question }));
}
