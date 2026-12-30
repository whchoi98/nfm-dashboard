import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { CHAT_SIZE_KEY, parseChatSizes, shownSize, useChatSize } from './use-chat-size';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const wide = { width: 1600, height: 1000 };

describe('shownSize', () => {
  it('uses the size the user set, inside the window', () => {
    expect(shownSize('drawer', { width: 700, height: 640, large: false }, wide).width).toBe(700);
    expect(shownSize('drawer', { width: 1500, height: 640, large: false }, wide).width).toBe(1440);
    expect(shownSize('modal', { width: 100, height: 100, large: false }, wide)).toEqual({ width: 360, height: 400 });
    expect(shownSize('modal', { width: 5000, height: 5000, large: false }, wide)).toEqual({ width: 1568, height: 900 });
  });

  it('enlarged is up to 1152 px wide and as high as the window allows', () => {
    expect(shownSize('drawer', { width: 416, height: 640, large: true }, wide).width).toBe(1152);
    expect(shownSize('drawer', { width: 416, height: 640, large: true }, { width: 1100, height: 700 }).width).toBe(990);
    expect(shownSize('modal', { width: 420, height: 640, large: true }, wide)).toEqual({ width: 1152, height: 900 });
  });

  it('enlarging a window that is already that wide uses all the width', () => {
    expect(shownSize('drawer', { width: 1201, height: 640, large: true }, wide).width).toBe(1440);
    expect(shownSize('drawer', { width: 1440, height: 640, large: true }, wide).width).toBe(1440);
  });
});

describe('parseChatSizes', () => {
  it('falls back per field for missing, broken or mistyped values', () => {
    const defaults = parseChatSizes(null);
    expect(defaults).toEqual({
      drawer: { width: 416, height: 640, large: false },
      modal: { width: 420, height: 640, large: false },
    });
    expect(parseChatSizes('{')).toEqual(defaults);
    expect(parseChatSizes('[]')).toEqual(defaults);
    expect(parseChatSizes('{"drawer":{"width":"9","large":"yes"},"modal":null}')).toEqual(defaults);
    expect(parseChatSizes('{"drawer":{"width":700,"large":true}}').drawer).toEqual({
      width: 700, height: 640, large: true,
    });
  });
});

describe('useChatSize', () => {
  it('keeps the size of each surface over a reload', () => {
    const drawer = renderHook(() => useChatSize('drawer'));
    const modal = renderHook(() => useChatSize('modal'));
    act(() => drawer.result.current.resize({ width: 600, height: 640 }));
    act(() => modal.result.current.toggleLarge());
    drawer.unmount();
    modal.unmount();

    expect(renderHook(() => useChatSize('drawer')).result.current.size).toEqual({ width: 600, height: 640, large: false });
    expect(renderHook(() => useChatSize('modal')).result.current.size.large).toBe(true);
  });

  it('shrinking an enlarged window brings back the size the user set', () => {
    const { result } = renderHook(() => useChatSize('drawer'));
    act(() => result.current.resize({ width: 600, height: 640 }));
    act(() => result.current.toggleLarge());
    expect(result.current.size.large).toBe(true);
    act(() => result.current.toggleLarge());
    expect(result.current.size).toEqual({ width: 600, height: 640, large: false });
  });

  it('resizing by hand ends the enlarged state, and reset brings back the default', () => {
    const { result } = renderHook(() => useChatSize('drawer'));
    act(() => result.current.toggleLarge());
    act(() => result.current.resize({ width: 800, height: 640 }));
    expect(result.current.size).toEqual({ width: 800, height: 640, large: false });
    act(() => result.current.reset());
    expect(result.current.size).toEqual({ width: 416, height: 640, large: false });
    expect(JSON.parse(localStorage.getItem(CHAT_SIZE_KEY)!).drawer.width).toBe(416);
  });
});
