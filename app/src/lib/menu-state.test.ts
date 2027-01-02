import { expect, it } from 'vitest';
import { isFolded, menuCookie } from './menu-state';

it('reads what it wrote, and opens the menu without a choice', () => {
  const value = (folded: boolean) => menuCookie(folded).split(';')[0].split('=')[1];
  expect([isFolded(value(true)), isFolded(value(false)), isFolded(undefined), isFolded('x')]).toEqual([true, false, false, false]);
  expect(menuCookie(true)).toContain('Path=/');
});
