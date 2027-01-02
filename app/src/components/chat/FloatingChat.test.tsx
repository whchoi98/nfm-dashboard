// Render-smoke tests for the FloatingChat drawer (Phase 5 Task 5): the button of
// the top bar opens the slide-over drawer (role=dialog), ESC closes it and
// restores focus to the button, and "open in new window" branches per lib/ua.ts — Firefox popup falls
// back to the iframe modal IMMEDIATELY when window.open is blocked (no timer).
// Full focus-trap behavior is not exercised (jsdom has no real tab order);
// we assert the dialog holds focus and contains focusable controls.
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LanguageProvider } from '@/lib/i18n/LanguageContext';
import ko from '@/lib/i18n/translations/ko.json';
import { analyzeInChat, askInChat, CHAT_ASK_EVENT } from '@/lib/chat-launcher';
import { sendSse, type SseHandlers } from '@/lib/use-sse';
import ChatButton from './ChatButton';
import FloatingChat from './FloatingChat';

// ChatPanel is rendered inside the drawer — keep its SSE client inert.
vi.mock('@/lib/use-sse', () => ({ sendSse: vi.fn() }));

const FF_UA = 'Mozilla/5.0 (X11; Linux) Gecko/20100101 Firefox/128.0';

function stubUserAgent(ua: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
}

beforeEach(() => {
  vi.mocked(sendSse).mockReset();
  sessionStorage.clear();
  localStorage.clear();
});

// No vitest globals in this repo — clean the DOM and stubs between tests.
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // Remove any per-test userAgent override (falls back to the prototype getter).
  delete (window.navigator as unknown as Record<string, unknown>).userAgent;
});

function Chat() {
  const button = useRef<HTMLButtonElement>(null);
  return <><ChatButton ref={button} /><FloatingChat button={button} /></>;
}
const renderChat = () => render(<LanguageProvider><Chat /></LanguageProvider>);

function openDrawer() {
  const button = screen.getByTestId('chat-button');
  button.focus(); // as a real click does
  fireEvent.click(button);
  return screen.getByRole('dialog');
}

describe('FloatingChat', () => {
  it('the button opens the drawer dialog with header controls and focus inside', () => {
    renderChat();
    const button = screen.getByRole('button', { name: ko['chat.title'] });
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');

    const dialog = openDrawer();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-label')).toBe(ko['chat.title']);
    expect(dialog.contains(document.activeElement)).toBe(true);
    // Focusable controls exist for the tab trap to cycle through.
    expect(within(dialog).getByTestId('chat-open-popup').getAttribute('aria-label')).toBe(
      ko['chat.openInNewWindow'],
    );
    expect(within(dialog).getByLabelText(ko['common.close'])).toBeTruthy();
    expect(within(dialog).getByTestId('chat-input')).toBeTruthy();
  });

  it('dims pages above the home panel (z-[55]) and keeps the drawer on top', () => {
    renderChat();
    const dialog = openDrawer();
    const scrim = dialog.previousElementSibling!;
    expect(scrim.className).toContain('z-[60]');
    expect(dialog.className).toContain('z-[60]');
  });

  it('ESC closes the drawer and restores focus to the button', () => {
    renderChat();
    openDrawer();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('chat-button'));
  });

  it('open-in-window on non-Firefox desktop swaps the drawer for the iframe modal (ESC closes it)', () => {
    // jsdom's default UA is neither mobile nor Firefox → 'desktop-iframe'.
    const openSpy = vi.spyOn(window, 'open');
    renderChat();
    openDrawer();
    fireEvent.click(screen.getByTestId('chat-open-popup'));

    expect(openSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('chat-drawer')).toBeNull();
    const modal = screen.getByTestId('chat-iframe-modal');
    expect(modal.getAttribute('aria-modal')).toBe('true');
    expect(modal.querySelector('iframe')?.getAttribute('src')).toBe('/chat-popup');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('chat-iframe-modal')).toBeNull();
  });

  it('Firefox: window.open succeeds → no iframe modal; blocked → immediate iframe fallback', () => {
    stubUserAgent(FF_UA);
    const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    renderChat();
    openDrawer();
    fireEvent.click(screen.getByTestId('chat-open-popup'));
    expect(openSpy).toHaveBeenCalledWith('/chat-popup', 'nfmchat', 'width=420,height=640');
    expect(screen.queryByRole('dialog')).toBeNull(); // drawer closed, popup owns the chat

    // Popup blocked (window.open → null): iframe modal appears synchronously.
    openSpy.mockReturnValue(null);
    openDrawer();
    fireEvent.click(screen.getByTestId('chat-open-popup'));
    expect(screen.getByTestId('chat-iframe-modal')).toBeTruthy();
    expect(screen.queryByTestId('chat-drawer')).toBeNull();
  });
});

const QUESTION = 'Why did retransmissions rise?';
const ask = (question = QUESTION) => act(() => askInChat(question));
const chatInput = () => screen.getByTestId('chat-input') as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(chatInput(), { target: { value } });
const pressEscape = () => fireEvent.keyDown(document, { key: 'Escape' });

const callers: HTMLButtonElement[] = [];

/** A page button outside FloatingChat, holding focus like the caller of askInChat. */
function focusedCaller() {
  const button = document.body.appendChild(document.createElement('button'));
  callers.push(button);
  button.focus();
  return button;
}

describe('FloatingChat askInChat', () => {
  // Only what a test added: the rendered tree is removed by cleanup().
  afterEach(() => {
    callers.splice(0).forEach((button) => button.remove());
  });

  it('askInChat opens the drawer, fills chat-input and sends nothing', () => {
    // Depends on the value, so the height is 60 only when it was measured with the question in.
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return (this as HTMLTextAreaElement).value ? 60 : 20;
    });
    renderChat();
    ask();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(chatInput().value).toBe(QUESTION);
    expect(chatInput().style.height).toBe('60px');
    expect(document.activeElement).toBe(chatInput());
    expect(screen.queryByText(ko['chat.draftKept'])).toBeNull();
    expect(sendSse).not.toHaveBeenCalled();
  });

  it('sends a question filled into an open drawer when the user presses Enter', () => {
    vi.mocked(sendSse).mockReturnValue({ done: Promise.resolve(), abort: vi.fn() });
    renderChat();
    openDrawer();
    ask();
    fireEvent.keyDown(chatInput(), { key: 'Enter' });
    expect(sendSse).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendSse).mock.calls[0][1]).toMatchObject({
      messages: [{ role: 'user', content: QUESTION }],
    });
  });

  it('keeps the text the user was writing and shows chat.draftKept', () => {
    renderChat();
    openDrawer();
    type('my own words');
    ask();
    expect(chatInput().value).toBe('my own words');
    expect(screen.getByRole('status').textContent).toBe(ko['chat.draftKept']);
    expect(sendSse).not.toHaveBeenCalled();
  });

  it.each([['white space', '  \n '], ['the same question', QUESTION]])(
    'fills without a notice when the input holds only %s',
    (_name, value) => {
      renderChat();
      openDrawer();
      type(value);
      ask();
      expect(chatInput().value).toBe(QUESTION);
      expect(document.activeElement).toBe(chatInput());
      expect(screen.queryByText(ko['chat.draftKept'])).toBeNull();
    },
  );

  it('removes the notice when the input becomes empty, and does not bring it back', () => {
    renderChat();
    openDrawer();
    type('mine');
    ask();
    type('');
    expect(screen.queryByText(ko['chat.draftKept'])).toBeNull();
    type('again');
    expect(screen.queryByText(ko['chat.draftKept'])).toBeNull();
  });

  it('removes the notice when the user sends', () => {
    renderChat();
    openDrawer();
    type('mine');
    ask();
    fireEvent.keyDown(chatInput(), { key: 'Enter' });
    expect(screen.queryByText(ko['chat.draftKept'])).toBeNull();
  });

  it('removes the notice when a later question is filled in', () => {
    renderChat();
    openDrawer();
    type('mine');
    ask();
    type(QUESTION);
    ask();
    expect(screen.queryByText(ko['chat.draftKept'])).toBeNull();
  });

  it('does not touch the input while an answer is streaming, nor after it ends', () => {
    let handlers: SseHandlers | undefined;
    vi.mocked(sendSse).mockImplementation((_url, _body, h) => {
      handlers = h;
      return { done: Promise.resolve(), abort: vi.fn() };
    });
    renderChat();
    openDrawer();
    type('first');
    fireEvent.keyDown(chatInput(), { key: 'Enter' });
    ask();
    expect(chatInput().value).toBe('');
    expect(screen.queryByText(ko['chat.draftKept'])).toBeNull();

    act(() => handlers?.onDone?.({ content: 'answer', usedTools: [], elapsedMs: 1, model: 'm' }));
    expect(chatInput().value).toBe('');
    expect(sendSse).toHaveBeenCalledTimes(1);
  });

  it('asking the same question twice fills the input again after it was cleared', () => {
    renderChat();
    ask();
    type('');
    ask();
    expect(chatInput().value).toBe(QUESTION);
    expect(sendSse).not.toHaveBeenCalled();
  });

  it('a draft belongs to one opening: the button then opens an empty input', () => {
    renderChat();
    ask();
    pressEscape();
    openDrawer();
    expect(chatInput().value).toBe('');
  });

  it.each(['', '  \n '])('an empty question (%j) only opens the drawer', (question) => {
    renderChat();
    ask();
    pressEscape();
    ask(question);
    expect(chatInput().value).toBe('');
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('closing returns focus to the caller of askInChat', () => {
    renderChat();
    const caller = focusedCaller();
    ask();
    pressEscape();
    expect(document.activeElement).toBe(caller);

    // The next opening by the button returns to the button again.
    openDrawer();
    pressEscape();
    expect(document.activeElement).toBe(screen.getByTestId('chat-button'));
  });

  it('a second question while open keeps the first caller', () => {
    renderChat();
    const caller = focusedCaller();
    ask();
    ask();
    pressEscape();
    expect(document.activeElement).toBe(caller);
  });

  it('falls back to the button when the caller left the document or nothing had focus', () => {
    renderChat();
    const caller = focusedCaller();
    ask();
    caller.remove();
    pressEscape();
    expect(document.activeElement).toBe(screen.getByTestId('chat-button'));

    (document.activeElement as HTMLElement).blur();
    ask();
    pressEscape();
    expect(document.activeElement).toBe(screen.getByTestId('chat-button'));
  });

  it('falls back to the button when the caller cannot take the focus', () => {
    renderChat();
    const caller = focusedCaller();
    ask();
    caller.disabled = true;
    pressEscape();
    expect(document.activeElement).toBe(screen.getByTestId('chat-button'));
  });

  it('does nothing after FloatingChat unmounted', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = renderChat();
    const added = add.mock.calls.find(([type]) => type === CHAT_ASK_EVENT)?.[1];
    expect(added).toBeTypeOf('function');
    unmount();
    expect(remove).toHaveBeenCalledWith(CHAT_ASK_EVENT, added);
    ask();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('chat window size', () => {
  const drawerWidth = () => screen.getByTestId('chat-drawer').style.getPropertyValue('--chat-w');
  // The jsdom window is 1024 px wide, so the drawer can be up to 921 px.
  beforeEach(() => {
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => true);
  });

  it('the header button enlarges the drawer and shrinks it again', () => {
    renderChat();
    openDrawer();
    expect(drawerWidth()).toBe('416px');
    fireEvent.click(screen.getByRole('button', { name: ko['chat.enlarge'] }));
    expect(drawerWidth()).toBe('921px');
    fireEvent.click(screen.getByRole('button', { name: ko['chat.shrink'] }));
    expect(drawerWidth()).toBe('416px');
  });

  it('dragging the left edge to the left makes the drawer wider, and the width is kept', () => {
    renderChat();
    openDrawer();
    const edge = screen.getByRole('separator', { name: ko['chat.resizeWidth'] });
    fireEvent.pointerDown(edge, { pointerId: 1, button: 0, clientX: 600, clientY: 10 });
    // Without it the drag ends at the border of the iframe.
    expect(Element.prototype.setPointerCapture).toHaveBeenCalledWith(1);
    fireEvent.pointerMove(edge, { pointerId: 1, clientX: 500, clientY: 10 });
    expect(drawerWidth()).toBe('516px');
    fireEvent.pointerUp(edge, { pointerId: 1, clientX: 500, clientY: 10 });
    fireEvent.pointerMove(edge, { pointerId: 1, clientX: 300, clientY: 10 });
    expect(drawerWidth()).toBe('516px');
    expect(edge.getAttribute('aria-valuenow')).toBe('516');

    fireEvent.keyDown(document, { key: 'Escape' });
    openDrawer();
    expect(drawerWidth()).toBe('516px');
  });

  it('the edge works with the keyboard and stops at the limits', () => {
    renderChat();
    openDrawer();
    const edge = screen.getByRole('separator', { name: ko['chat.resizeWidth'] });
    fireEvent.keyDown(edge, { key: 'ArrowLeft' });
    expect(drawerWidth()).toBe('448px');
    fireEvent.keyDown(edge, { key: 'ArrowRight' });
    expect(drawerWidth()).toBe('416px');
    fireEvent.keyDown(edge, { key: 'Home' });
    expect(drawerWidth()).toBe('360px');
    fireEvent.keyDown(edge, { key: 'ArrowRight' });
    expect(drawerWidth()).toBe('360px');
    fireEvent.keyDown(edge, { key: 'End' });
    expect(drawerWidth()).toBe('921px');
    fireEvent.doubleClick(edge);
    expect(drawerWidth()).toBe('416px');
  });

  it('follows the size of the browser window', () => {
    renderChat();
    openDrawer();
    fireEvent.click(screen.getByRole('button', { name: ko['chat.enlarge'] }));
    const edge = screen.getByRole('separator', { name: ko['chat.resizeWidth'] });
    try {
      window.innerWidth = 800;
      fireEvent(window, new Event('resize'));
      expect(drawerWidth()).toBe('720px');
      expect(edge.getAttribute('aria-valuenow')).toBe('720');
      fireEvent.pointerDown(edge, { pointerId: 1, button: 0, clientX: 80, clientY: 10 });
      fireEvent.pointerMove(edge, { pointerId: 1, clientX: 180, clientY: 10 });
      expect(drawerWidth()).toBe('620px');
    } finally {
      window.innerWidth = 1024;
    }
  });

  it('the iframe window can be enlarged and resized in both directions', () => {
    renderChat();
    openDrawer();
    fireEvent.click(screen.getByTestId('chat-open-popup'));
    const modal = screen.getByTestId('chat-iframe-modal');
    expect([modal.style.width, modal.style.height]).toEqual(['420px', '640px']);

    const corner = screen.getByRole('button', { name: ko['chat.resizeBoth'] });
    // The window is centered: each edge moves half of the growth.
    fireEvent.pointerDown(corner, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(corner, { pointerId: 1, clientX: 50, clientY: 20 });
    expect([modal.style.width, modal.style.height]).toEqual(['520px', '680px']);
    fireEvent.pointerUp(corner, { pointerId: 1 });
    fireEvent.keyDown(corner, { key: 'ArrowUp' });
    fireEvent.keyDown(corner, { key: 'ArrowRight' });
    expect([modal.style.width, modal.style.height]).toEqual(['552px', '648px']);

    fireEvent.click(screen.getByRole('button', { name: ko['chat.enlarge'] }));
    expect([modal.style.width, modal.style.height]).toEqual(['992px', '691px']);
    expect(screen.getByRole('button', { name: ko['chat.shrink'] })).toBeTruthy();
  });

  it('the parts that small screens hide are neither the first nor the last stop of the Tab trap', () => {
    renderChat();
    const dialog = openDrawer();
    const stops = [...dialog.querySelectorAll<HTMLElement>('button, textarea, [tabindex="0"]')];
    for (const el of [stops[0], stops[stops.length - 1]]) expect(el.className).not.toContain('lg:');
  });
});

it('the button of a page opens the drawer and sends its question', async () => {
  renderChat();
  act(() => analyzeInChat('question', { kind: 'cost', deep: true }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  await waitFor(() => expect(sendSse).toHaveBeenCalledTimes(1));
  expect(vi.mocked(sendSse).mock.calls[0][1]).toMatchObject({ hint: { kind: 'cost', deep: true }, messages: [{ content: 'question' }] });
});
