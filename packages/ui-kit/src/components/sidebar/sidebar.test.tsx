import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useEffect, useLayoutEffect } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declarationMap, declaredIn, extractRules } from '../../__test-utils__/css-rules';
import { PortalContainerProvider } from '../portal-container/portal-container.js';
import {
  Sidebar,
  SidebarContent,
  SidebarGroupLabel,
  SidebarInset,
  SidebarMenuButton,
  SidebarMenuSkeleton,
  SidebarMenuSubButton,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from './sidebar';
import styles from './sidebar.module.css';

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
}

function desktopRoot() {
  return document.querySelector(`.${styles.root}`);
}

/*
 * Every id the markup carries, with the ones that appear more than once:
 * the panel ids are per Sidebar, so a duplicate anywhere in a server or
 * hydrated document is a defect in its own right, whatever the assertions
 * on the individual panels find.
 */
function duplicateIdsIn(scope: ParentNode): string[] {
  const counts = new Map<string, number>();
  for (const element of scope.querySelectorAll('[id]')) {
    counts.set(element.id, (counts.get(element.id) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count > 1).map(([id]) => id);
}

function ReadsSidebarOutsideProvider() {
  useSidebar();
  return null;
}

afterEach(() => {
  cleanup();
  // Expire the cookie so persistence assertions in one test never leak
  // into the next — SidebarProvider reads it fresh on every mount.
  document.cookie = 'sidebar_state=; path=/; max-age=0';
  setViewportWidth(1024);
});

describe('Sidebar', () => {
  it('throws when useSidebar is called outside a SidebarProvider', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<ReadsSidebarOutsideProvider />)).toThrow(
      'useSidebar must be used within a SidebarProvider.',
    );
    consoleError.mockRestore();
  });

  it('renders expanded by default, exposing state via data-state on the desktop root', () => {
    render(
      <SidebarProvider>
        <Sidebar />
      </SidebarProvider>,
    );
    expect(desktopRoot()?.getAttribute('data-state')).toBe('expanded');
  });

  it('toggles to collapsed on SidebarTrigger click', () => {
    render(
      <SidebarProvider>
        <Sidebar />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(desktopRoot()?.getAttribute('data-state')).toBe('collapsed');
  });

  it('sets data-collapsible to the current mode only once collapsed', () => {
    render(
      <SidebarProvider>
        <Sidebar collapsible="icon" />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    expect(desktopRoot()?.getAttribute('data-collapsible')).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(desktopRoot()?.getAttribute('data-collapsible')).toBe('icon');
  });

  it('toggles on Cmd/Ctrl+B from anywhere in the document', () => {
    render(
      <SidebarProvider>
        <Sidebar />
      </SidebarProvider>,
    );
    expect(desktopRoot()?.getAttribute('data-state')).toBe('expanded');
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(desktopRoot()?.getAttribute('data-state')).toBe('collapsed');
  });

  it('persists the collapsed state in a cookie and restores it on a fresh mount', () => {
    const { unmount } = render(
      <SidebarProvider>
        <Sidebar />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(document.cookie).toContain('sidebar_state=false');
    unmount();

    // A fresh provider that states no preference of its own — the cookie
    // written by the unmounted instance above is what it starts from.
    render(
      <SidebarProvider>
        <Sidebar />
      </SidebarProvider>,
    );
    expect(desktopRoot()?.getAttribute('data-state')).toBe('collapsed');
  });

  // The cookie is the one piece of state that exists on the client and not
  // on the server, so reading it during render is exactly what puts
  // `data-state` — the attribute the whole layout keys off — into the
  // hydration diff. Rendering the same tree twice, once through
  // renderToString and once by hydrating that output, is the only way to
  // observe that; React reports a mismatch through console.error.
  it('hydrates server markup without a mismatch, then applies the cookie', async () => {
    document.cookie = 'sidebar_state=false; path=/';
    const tree = (
      <SidebarProvider>
        <Sidebar />
      </SidebarProvider>
    );

    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);
    expect(container.querySelector(`.${styles.root}`)?.getAttribute('data-state')).toBe('expanded');

    const errors: string[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(String(args[0]));
    });
    const root = hydrateRoot(container, tree);
    await act(async () => {});
    consoleError.mockRestore();

    expect(errors).toEqual([]);
    expect(container.querySelector(`.${styles.root}`)?.getAttribute('data-state')).toBe('collapsed');

    act(() => root.unmount());
    container.remove();
  });

  it('lets an explicit defaultOpen override the persisted cookie', () => {
    // The cookie is one key for the whole document, so without this
    // opt-out a second Provider on the page could not state its own
    // starting state at all — see SidebarProvider's defaultOpen doc.
    document.cookie = 'sidebar_state=false; path=/';
    render(
      <SidebarProvider defaultOpen>
        <Sidebar />
      </SidebarProvider>,
    );
    expect(desktopRoot()?.getAttribute('data-state')).toBe('expanded');
  });

  it('defers to a controlled open prop and only reports intent via onOpenChange', () => {
    const onOpenChange = vi.fn();
    render(
      <SidebarProvider open onOpenChange={onOpenChange}>
        <Sidebar />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    // The prop was never updated by the (test-harness) consumer, so the
    // rendered state must not have moved on its own.
    expect(desktopRoot()?.getAttribute('data-state')).toBe('expanded');
  });

  it('keeps reporting the parent\'s value on every toggle the parent ignores', () => {
    // A controlled provider whose parent never writes `open` back must keep
    // reporting the parent's value: after a toggle the parent ignores, the
    // rendered value remains the parent's, and a later functional update
    // that read the ref without a re-sync in between would report the
    // ref's own (rejected) value instead of the parent's. Four clicks and
    // two shortcut presses: the third and sixth toggles are the ones that
    // expose a ref left holding a rejected value, because the second and
    // fifth ignored `false` cause no render of their own.
    const onOpenChange = vi.fn();
    render(
      <SidebarProvider open onOpenChange={onOpenChange}>
        <Sidebar />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(onOpenChange.mock.calls).toEqual([[false], [false], [false], [false], [false], [false]]);
    expect(desktopRoot()?.getAttribute('data-state')).toBe('expanded');
  });

  it('renders as a mobile Sheet below the breakpoint instead of the desktop layout', async () => {
    setViewportWidth(375);
    render(
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Mobile nav</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    await waitFor(() => expect(desktopRoot()).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect(screen.getByText('Mobile nav')).toBeTruthy();
  });

  it('renders a fixed-width panel with collapsible="none", ignoring open state', () => {
    render(
      <SidebarProvider defaultOpen={false}>
        <Sidebar collapsible="none">
          <SidebarContent>Nav</SidebarContent>
        </Sidebar>
      </SidebarProvider>,
    );
    expect(document.querySelector(`.${styles.none}`)).toBeTruthy();
    expect(desktopRoot()).toBeNull();
  });

  it('reflects isActive on SidebarMenuButton as a bare data-active attribute', () => {
    render(
      <SidebarProvider>
        <SidebarMenuButton isActive>Home</SidebarMenuButton>
      </SidebarProvider>,
    );
    // Base UI's state-attribute reflection writes booleans as an EMPTY
    // value (`data-active=""`), not the string "true" — see sidebar.tsx's
    // comment on SidebarMenuButton's `state` option.
    expect(screen.getByRole('button', { name: 'Home' }).getAttribute('data-active')).toBe('');
  });

  it('omits data-active on SidebarMenuButton when not active', () => {
    render(
      <SidebarProvider>
        <SidebarMenuButton>Home</SidebarMenuButton>
      </SidebarProvider>,
    );
    expect(screen.getByRole('button', { name: 'Home' }).hasAttribute('data-active')).toBe(false);
  });

  it('does not mount a tooltip while expanded, even with a tooltip prop', async () => {
    render(
      <SidebarProvider defaultOpen>
        <SidebarMenuButton tooltip="Homepage link">Home</SidebarMenuButton>
      </SidebarProvider>,
    );
    fireEvent.focus(screen.getByRole('button', { name: 'Home' }));
    // Absence can't be waited for positively — give Base UI's open delay a
    // moment to have fired if the collapsed/expanded gate were broken (same
    // idiom as tooltip.test.tsx's own disabled-trigger case).
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('Homepage link')).toBeNull();
  });

  it('mounts the tooltip once the sidebar is collapsed to its icon rail', async () => {
    render(
      <SidebarProvider defaultOpen={false}>
        <SidebarMenuButton tooltip="Homepage link">Home</SidebarMenuButton>
      </SidebarProvider>,
    );
    fireEvent.focus(screen.getByRole('button', { name: 'Homepage link' }));
    await waitFor(() => expect(screen.getByText('Homepage link')).toBeTruthy(), { timeout: 1000 });
  });

  it('is named by its string tooltip while collapsed, and by an aria-label the caller passes', () => {
    render(
      <SidebarProvider defaultOpen={false}>
        <SidebarMenuButton tooltip="Home">
          <span>Home</span>
        </SidebarMenuButton>
        <SidebarMenuButton tooltip="Inbox" aria-label="Inbox, 3 unread">
          <span>Inbox</span>
        </SidebarMenuButton>
      </SidebarProvider>,
    );
    expect(screen.getByRole('button', { name: 'Home' }).getAttribute('aria-label')).toBe('Home');
    expect(screen.getByRole('button', { name: 'Inbox, 3 unread' })).toBeDefined();
  });

  it('adds no aria-label while expanded', () => {
    render(
      <SidebarProvider defaultOpen>
        <SidebarMenuButton tooltip="Homepage link">Home</SidebarMenuButton>
      </SidebarProvider>,
    );
    expect(screen.getByRole('button', { name: 'Home' }).hasAttribute('aria-label')).toBe(false);
  });

  it('renders SidebarInset as main, or as the element render gives it', () => {
    const { rerender } = render(<SidebarInset data-testid="inset">Body</SidebarInset>);
    expect(screen.getByTestId('inset').tagName).toBe('MAIN');
    rerender(
      <SidebarInset data-testid="inset" render={<div />}>
        Body
      </SidebarInset>,
    );
    const inset = screen.getByTestId('inset');
    expect(inset.tagName).toBe('DIV');
    expect(inset.className).toContain(styles.inset);
  });

  it('renders SidebarMenuButton as a link via render, keeping isActive reflected', () => {
    // The overwhelmingly common real shape: a nav row IS the anchor, not a
    // button wrapping one — so `render` has to survive alongside the
    // state-attribute reflection rather than being swallowed by it.
    render(
      <SidebarProvider>
        <SidebarMenuButton isActive render={<a href="/inbox" />}>
          Inbox
        </SidebarMenuButton>
      </SidebarProvider>,
    );
    const link = screen.getByRole('link', { name: 'Inbox' });
    expect(link.getAttribute('href')).toBe('/inbox');
    expect(link.getAttribute('data-active')).toBe('');
  });

  it('reflects isActive on SidebarMenuSubButton, which defaults to an anchor', () => {
    render(
      <SidebarProvider>
        <SidebarMenuSubButton isActive href="/overview">
          Overview
        </SidebarMenuSubButton>
      </SidebarProvider>,
    );
    const link = screen.getByRole('link', { name: 'Overview' });
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('data-active')).toBe('');
  });

  it('renders SidebarGroupLabel as a custom element via render', () => {
    render(
      <SidebarProvider>
        <SidebarGroupLabel render={<label htmlFor="search" />}>Search</SidebarGroupLabel>
      </SidebarProvider>,
    );
    const label = screen.getByText('Search');
    expect(label.tagName).toBe('LABEL');
    expect(label.getAttribute('for')).toBe('search');
  });

  // Varied between rows (a column of identical bars reads as one tile, not
  // as loading content) but not RANDOM: a random width is a different
  // number on each side of hydration, which is what the server/hydrate
  // round-trip below is there to catch.
  it('varies SidebarMenuSkeleton text widths between rows, identically across hydration', async () => {
    const rows = (
      <>
        <SidebarMenuSkeleton />
        <SidebarMenuSkeleton />
        <SidebarMenuSkeleton />
      </>
    );
    const widthsIn = (element: ParentNode) =>
      Array.from(element.querySelectorAll<HTMLElement>(`.${styles.menuSkeletonText}`), (text) =>
        Number.parseFloat(text.style.getPropertyValue('--skeleton-width')),
      );

    const container = document.createElement('div');
    container.innerHTML = renderToString(rows);
    document.body.appendChild(container);

    const served = widthsIn(container);
    expect(served).toHaveLength(3);
    for (const width of served) {
      expect(width).toBeGreaterThanOrEqual(50);
      expect(width).toBeLessThanOrEqual(89);
    }
    expect(new Set(served).size).toBeGreaterThan(1);

    const root = hydrateRoot(container, rows);
    await act(async () => {});
    expect(widthsIn(container)).toEqual(served);

    act(() => root.unmount());
    container.remove();
  });
});

/*
 * Two guards on the panel's horizontal geometry. Neither is observable
 * through the DOM: jsdom applies no stylesheet, so the CSS text is the only
 * place the answer exists — the same reason button.test.tsx reads its own
 * module (see that file's note on the idiom).
 */
const cssDir = dirname(fileURLToPath(import.meta.url));
const sidebarRules = extractRules(readFileSync(join(cssDir, 'sidebar.module.css'), 'utf8'));

describe('sidebar.module.css horizontal geometry', () => {
  /*
   * Upstream's `w-full` means "including the padding" because Tailwind's
   * preflight sets border-box globally; this kit ships no preflight, so the
   * same pair of declarations silently renders 16px wider than the panel and
   * puts a horizontal scrollbar inside it — which is exactly what
   * SidebarGroup did until it was given the box-sizing below.
   */
  it('gives every full-width padded part a border-box, since the kit has no preflight', () => {
    const offenders = sidebarRules
      .map((rule) => ({ selector: rule.selector, decls: declarationMap(rule.body) }))
      .filter(
        ({ decls }) =>
          decls.get('width') === '100%' &&
          // A `padding: 0` (SidebarMenu's list reset) adds nothing to the
          // box, so it is not a case border-box changes.
          [...decls].some(([prop, value]) => prop.startsWith('padding') && value !== '0') &&
          decls.get('box-sizing') !== 'border-box',
      )
      .map(({ selector }) => selector);
    expect(offenders).toEqual([]);
  });

  /*
   * SidebarSeparator's 8px inset (upstream's `mx-2 w-auto`) only survives the
   * cascade if it is stated on the same orientation-qualified selector
   * separator.module.css uses for its own `width` — an attribute selector
   * outranks a bare class, so a plain `.separator { width: auto }` loses and
   * the divider overhangs the panel's border into SidebarInset. Read from
   * both files so a change to either side of that coupling fails here rather
   * than in a screenshot.
   */
  it('states the separator inset on the same selector separator.module.css sizes it with', () => {
    const separatorRules = extractRules(
      readFileSync(join(cssDir, '..', 'separator', 'separator.module.css'), 'utf8'),
    );
    const qualifier = separatorRules.find((rule) => declarationMap(rule.body).has('width'))?.selector;
    expect(qualifier).toBe(".separator[data-orientation='horizontal']");

    const insetRule = sidebarRules.find(
      (rule) => rule.selector.startsWith('.separator') && declarationMap(rule.body).has('margin-inline'),
    );
    expect(insetRule?.selector).toBe(qualifier);
    expect(declarationMap(insetRule?.body ?? '').get('width')).toBe('auto');
  });

  /*
   * jsdom resolves neither flex layout nor `:dir()`, so the RTL reservation
   * is read off the module source: in a right-to-left row the spacer follows
   * the reading direction while the fixed panel anchors to the physical edge
   * `side` names, and the root's flex order is what moves the spacer to the
   * panel's edge (left side last, right side first). The selectors key on a
   * direct child of the wrapper, so a Sidebar nested deeper (which `order`
   * could not place anyway) never matches.
   */
  it('orders the RTL root onto the panel\'s physical side', () => {
    const declared = declaredIn(import.meta.url, 'sidebar.module.css');
    expect(declared(".wrapper > .root:dir(rtl)[data-side='left']", 'order')).toBe('1');
    expect(declared(".wrapper > .root:dir(rtl)[data-side='right']", 'order')).toBe('-1');
    // Negative arm: the reordering is keyed on the row's own direction, so
    // the same selectors without the :dir(rtl) modifier declare nothing -
    // an LTR row keeps the DOM order.
    expect(declared(".wrapper > .root[data-side='left']", 'order')).toBeUndefined();
    expect(declared(".wrapper > .root[data-side='right']", 'order')).toBeUndefined();
  });

  /*
   * The fixed panel of a floating or inset icon rail adds 2px for its own
   * border, so the spacer must reserve the same width or the panel's box
   * lies over SidebarInset. Both widths are read and compared so a change
   * to either side of that coupling fails here.
   */
  it('reserves the fixed panel\'s width for an icon rail in the floating and inset variants', () => {
    // Both rules group their two variants into one comma-separated
    // selector, so the rules are found by a fragment of that selector
    // rather than an exact match.
    const widthOf = (fragment: string) =>
      declarationMap(sidebarRules.find((rule) => rule.selector.includes(fragment))?.body ?? '').get(
        'width',
      );
    for (const variant of ['floating', 'inset'] as const) {
      const gap = widthOf(`[data-collapsible='icon'][data-variant='${variant}'] .gap`);
      const container = widthOf(`[data-variant='${variant}'][data-collapsible='icon'] .container`);
      expect(gap, `the ${variant} spacer matches the panel's width`).toBe(container);
      expect(gap).toContain('+ 2px');
    }
  });
});

describe('SidebarProvider open state', () => {
  const originalMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  function State({ label }: { label: string }) {
    const { state } = useSidebar();
    return <span data-testid={label}>{state}</span>;
  }

  it('does not reopen the mobile sheet after a resize to desktop and back', async () => {
    const listeners: Array<() => void> = [];
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    const resize = (width: number) =>
      act(() => {
        setViewportWidth(width);
        for (const listener of listeners) listener();
      });

    setViewportWidth(375);
    render(
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Mobile nav</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    resize(1024);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    resize(375);
    // Absence can't be waited for positively - give the Sheet a moment to
    // have opened if the stale openMobile survived the round trip.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('collapses the app provider and leaves an isolated one expanded on one Ctrl+B', () => {
    render(
      <>
        <SidebarProvider>
          <State label="shell" />
        </SidebarProvider>
        <SidebarProvider isolated defaultOpen>
          <State label="example" />
        </SidebarProvider>
      </>,
    );
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(screen.getByTestId('shell').textContent).toBe('collapsed');
    expect(screen.getByTestId('example').textContent).toBe('expanded');
  });

  it('keeps a provider that opted out of the cookie from writing it', () => {
    render(
      <SidebarProvider isolated defaultOpen={false}>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(document.cookie).not.toContain('sidebar_state');
  });

  it('keeps writing the cookie and answering the shortcut with defaultOpen (the SSR model)', () => {
    // The server-read model in sidebar.md: the app reads `sidebar_state`
    // on the server and hands it down as `defaultOpen`; for the next visit
    // to see the new state, that provider must still write the cookie, and
    // the app shell must keep Cmd/Ctrl+B.
    document.cookie = 'sidebar_state=; path=/; max-age=0';
    render(
      <SidebarProvider defaultOpen>
        <Sidebar />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(document.cookie).toContain('sidebar_state=false');
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(desktopRoot()?.getAttribute('data-state')).toBe('expanded');
  });

  it('does not read an existing cookie when isolated', () => {
    document.cookie = 'sidebar_state=false; path=/';
    render(
      <SidebarProvider isolated>
        <Sidebar />
      </SidebarProvider>,
    );
    expect(desktopRoot()?.getAttribute('data-state')).toBe('expanded');
    document.cookie = 'sidebar_state=; path=/; max-age=0';
  });

  it('implies isolation from the cookie and the shortcut when contained', () => {
    document.cookie = 'sidebar_state=; path=/; max-age=0';
    const onOpenChange = vi.fn();
    const { container } = render(
      <SidebarProvider contained onOpenChange={onOpenChange}>
        <Sidebar />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    // Layout key stays `contained`: the wrapper gets the contained class.
    expect(container.firstElementChild?.className).toContain(styles.contained);
    // A cookie left by an earlier visit is not read...
    expect(desktopRoot()?.getAttribute('data-state')).toBe('expanded');
    // ...a toggle still reports but writes no cookie...
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(document.cookie).not.toContain('sidebar_state');
    // ...and the shortcut does nothing.
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    document.cookie = 'sidebar_state=; path=/; max-age=0';
  });

  it('applies two functional updates in one batch as two changes', () => {
    const onOpenChange = vi.fn();
    // The setter reaches the test through a holder filled in an effect:
    // assigning an outer variable during render is the side effect
    // react-hooks/globals rejects, and an effect runs before the act block
    // below (render flushes it), so the capture is ready by then either way.
    const capture: { current: ReturnType<typeof useSidebar>['setOpen'] } = { current: () => {} };
    function CaptureSetOpen() {
      const { setOpen } = useSidebar();
      useEffect(() => {
        capture.current = setOpen;
      });
      return null;
    }
    render(
      <SidebarProvider defaultOpen onOpenChange={onOpenChange}>
        <CaptureSetOpen />
        <State label="state" />
      </SidebarProvider>,
    );
    act(() => {
      capture.current((value) => !value);
      capture.current((value) => !value);
    });
    expect(onOpenChange.mock.calls).toEqual([[false], [true]]);
    expect(screen.getByTestId('state').textContent).toBe('expanded');
  });

  it('applies two functional updates in one batch as two changes under StrictMode', () => {
    const onOpenChange = vi.fn();
    const capture: { current: ReturnType<typeof useSidebar>['setOpen'] } = { current: () => {} };
    function CaptureSetOpen() {
      const { setOpen } = useSidebar();
      useEffect(() => {
        capture.current = setOpen;
      });
      return null;
    }
    render(
      <SidebarProvider defaultOpen onOpenChange={onOpenChange}>
        <CaptureSetOpen />
        <State label="state" />
      </SidebarProvider>,
      { wrapper: StrictMode },
    );
    act(() => {
      capture.current((value) => !value);
      capture.current((value) => !value);
    });
    expect(onOpenChange.mock.calls).toEqual([[false], [true]]);
    expect(screen.getByTestId('state').textContent).toBe('expanded');
  });

  it('keeps reporting the parent\'s value on every ignored toggle under StrictMode', () => {
    const onOpenChange = vi.fn();
    render(
      <SidebarProvider open onOpenChange={onOpenChange}>
        <Sidebar />
        <SidebarTrigger />
      </SidebarProvider>,
      { wrapper: StrictMode },
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(onOpenChange.mock.calls).toEqual([[false], [false], [false], [false], [false], [false]]);
    expect(desktopRoot()?.getAttribute('data-state')).toBe('expanded');
  });

  it('keeps one setOpen identity across toggles', () => {
    const seen = new Set<ReturnType<typeof useSidebar>['setOpen']>();
    function CollectSetOpen() {
      const { setOpen } = useSidebar();
      useEffect(() => {
        seen.add(setOpen);
      });
      return null;
    }
    render(
      <SidebarProvider defaultOpen>
        <CollectSetOpen />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    expect(seen.size).toBe(1);
  });

  it('reads the rendered value in a child layout effect of the commit that changes a controlled open', () => {
    // A child's layout effect runs before its provider's effects in the
    // same commit. A functional update made there, in the commit where the
    // parent moved `open` from true to false, must start from the `false`
    // the child rendered with, so it reports `true`.
    const onOpenChange = vi.fn();
    function ToggleOnClose() {
      const { open, setOpen } = useSidebar();
      useLayoutEffect(() => {
        if (!open) {
          setOpen((value) => !value);
        }
      }, [open, setOpen]);
      return null;
    }
    function Parent({ open }: { open: boolean }) {
      return (
        <SidebarProvider open={open} onOpenChange={onOpenChange}>
          <ToggleOnClose />
        </SidebarProvider>
      );
    }
    const { rerender } = render(<Parent open />);
    rerender(<Parent open={false} />);
    expect(onOpenChange.mock.calls).toEqual([[true]]);
  });
});

describe('SidebarTrigger state', () => {
  it('reports the desktop panel\'s state and names it in aria-controls', () => {
    render(
      <SidebarProvider>
        <Sidebar />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const panel = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
    expect(panel).not.toBeNull();
    expect(panel?.className).toContain(styles.container);
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')).toBe(panel);
  });

  it('reports the mobile sheet\'s open state and names the sheet popup', async () => {
    setViewportWidth(375);
    render(
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Mobile nav</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    // A closed Base UI sheet popup is unmounted, so the panel is not in the
    // document: the trigger reports the state as `false` -- the sheet is not
    // open -- but the reference would name an id no element carries, so
    // `aria-controls` is absent.
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')).toBe(
      screen.getByRole('dialog'),
    );
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });

  it('reports the sheet closed and names nothing while the open sheet waits for a portal target', async () => {
    // The provider's portal has no target, so the open sheet's popup mounts
    // nowhere: the trigger keeps reporting `aria-expanded="false"` -- the open
    // state the user cannot see is not reported as open -- and it names no
    // panel, since the id the markup carries has no element in the document.
    setViewportWidth(375);
    render(
      <PortalContainerProvider value={null}>
        <SidebarProvider>
          <Sidebar>
            <SidebarContent>Mobile nav</SidebarContent>
          </Sidebar>
          <SidebarTrigger />
        </SidebarProvider>
      </PortalContainerProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    fireEvent.click(trigger);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });

  /*
   * The mobile report reads every collapsible registration's popup presence,
   * not the single registration's: one closed sheet beside an open one, or
   * two open ones, leave the provider's sheet open with a popup in the
   * document, and that is what the trigger describes.
   */
  it('reports open while the sheets of two Sidebars are open on a mobile viewport', async () => {
    setViewportWidth(375);
    render(
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Left</SidebarContent>
        </Sidebar>
        <Sidebar side="right">
          <SidebarContent>Right</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    fireEvent.click(trigger);
    // Two sibling Base UI dialogs hide each other from the accessibility
    // tree, so the popups are counted in the DOM, not by role.
    await waitFor(() =>
      expect(document.querySelectorAll(`.${styles.mobileContent}`)).toHaveLength(2),
    );
    // One open state drives both sheets, so a popup of either Sidebar in the
    // document is the state the trigger reports; two registered panels are
    // not one to name.
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });

  it('reports false with two Sidebars whose sheets are closed on a mobile viewport', async () => {
    setViewportWidth(375);
    render(
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Left</SidebarContent>
        </Sidebar>
        <Sidebar side="right">
          <SidebarContent>Right</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });

  it('reports the provider\'s open state with a none Sidebar beside a collapsible one, and no panel named', () => {
    render(
      <SidebarProvider>
        <Sidebar collapsible="none">
          <SidebarContent>Fixed</SidebarContent>
        </Sidebar>
        <Sidebar>
          <SidebarContent>Collapsible</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    // Two registered panels: the attribute is present with the provider's own
    // open state (the collapsible one can take part in it), and no single
    // panel is the one to name.
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('reports the sheet of two Sidebars by the collapsible one\'s popup, never by a fixed panel beside it', async () => {
    setViewportWidth(375);
    function MixedSidebars({ portalTarget }: { portalTarget: HTMLElement | null }) {
      return (
        <PortalContainerProvider value={portalTarget}>
          <SidebarProvider>
            <Sidebar collapsible="none">
              <SidebarContent>Fixed</SidebarContent>
            </Sidebar>
            <Sidebar>
              <SidebarContent>Collapsible</SidebarContent>
            </Sidebar>
            <SidebarTrigger />
          </SidebarProvider>
        </PortalContainerProvider>
      );
    }
    // The sheet opens with no portal target: the collapsible popup mounts
    // nowhere, and the fixed panel is the only panel in the document. It is
    // no sheet popup, so its presence alone must not report the sheet open.
    const { rerender } = render(<MixedSidebars portalTarget={null} />);
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    fireEvent.click(trigger);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelectorAll(`.${styles.none}`)).toHaveLength(1);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    // With a portal target the collapsible popup mounts, and the report
    // follows it to open; two registered panels are not one to name.
    rerender(<MixedSidebars portalTarget={document.body} />);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });

  it('reports the provider\'s open state with no Sidebar registered on a desktop viewport, and no panel named', () => {
    render(
      <SidebarProvider>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('reports false with no Sidebar registered on a mobile viewport', async () => {
    setViewportWidth(375);
    render(
      <SidebarProvider>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });

  it('reports the provider\'s open state and names no panel with two Sidebars on a desktop viewport', () => {
    render(
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Left</SidebarContent>
        </Sidebar>
        <Sidebar side="right">
          <SidebarContent>Right</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('gives each provider its own panel id', () => {
    render(
      <>
        <SidebarProvider>
          <Sidebar />
          <SidebarTrigger />
        </SidebarProvider>
        <SidebarProvider isolated>
          <Sidebar />
          <SidebarTrigger />
        </SidebarProvider>
      </>,
    );
    const triggers = screen.getAllByRole('button', { name: 'Toggle Sidebar' });
    expect(triggers).toHaveLength(2);
    const ids = triggers.map((trigger) => trigger.getAttribute('aria-controls'));
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(document.getElementById(id ?? '')?.className).toContain(styles.container);
    }
  });

  it('gives two id-less Sidebars under one provider their own panel ids and names neither', () => {
    render(
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Left</SidebarContent>
        </Sidebar>
        <Sidebar side="right">
          <SidebarContent>Right</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    // Two panels, two ids: each Sidebar carries its own generated id, so the
    // ids never collide whatever the mount order.
    const panels = document.querySelectorAll(`.${styles.container}`);
    expect(panels).toHaveLength(2);
    const panelIds = Array.from(panels).map((panel) => panel.id);
    expect(panelIds[0]).not.toBe('');
    expect(new Set(panelIds).size).toBe(2);
    // One reference among several panels would name an arbitrary one, so the
    // trigger carries no aria-controls at all while two are registered.
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    for (const id of panelIds) {
      expect(document.getElementById(id)).toBeTruthy();
    }
  });

  it('reports the mode and no aria-controls in the server markup of a single id-less Sidebar', () => {
    const tree = (
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Nav</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);

    // Markup produced without running effects (a server render, before
    // hydration) has no registration to read, so `aria-controls` is absent --
    // the reference would name an id the markup does carry but no
    // registration stands behind. `aria-expanded` stays present with the
    // mode's own value (the desktop open state, the only mode a server render
    // answers), so the first client render equals the markup.
    const trigger = container.querySelector('button[aria-label="Toggle Sidebar"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(trigger?.getAttribute('aria-controls')).toBeNull();
    const panel = container.querySelector(`.${styles.container}`);
    expect(panel?.id).not.toBe('');
    expect(panel?.id).not.toContain(' ');
    expect(duplicateIdsIn(container)).toEqual([]);
  });

  it('reports the mode and no aria-controls in the server markup of two id-less Sidebars', () => {
    const tree = (
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Left</SidebarContent>
        </Sidebar>
        <Sidebar side="right">
          <SidebarContent>Right</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);

    // Each id-less Sidebar carries its own generated id at every render,
    // server markup included, so the two ids already differ before any
    // registration has run. The trigger reports the mode's value -- the
    // omission is the lone `collapsible="none"` panel's alone -- and names
    // neither panel.
    const trigger = container.querySelector('button[aria-label="Toggle Sidebar"]');
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(trigger?.getAttribute('aria-controls')).toBeNull();
    const panelIds = Array.from(container.querySelectorAll(`.${styles.container}`)).map(
      (panel) => panel.id,
    );
    expect(panelIds).toHaveLength(2);
    expect(panelIds[0]).not.toBe('');
    expect(new Set(panelIds).size).toBe(2);
    expect(duplicateIdsIn(container)).toEqual([]);
  });

  it('reports the mode and no aria-controls in the server markup of a provider with no Sidebar', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(
      <SidebarProvider>
        <SidebarTrigger />
      </SidebarProvider>,
    );

    // No Sidebar is registered, so the provider holds no panel to name:
    // `aria-controls` is absent. `aria-expanded` keeps the mode's value, the
    // omission being reserved for a lone panel that cannot collapse.
    const trigger = container.querySelector('button[aria-label="Toggle Sidebar"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(trigger?.getAttribute('aria-controls')).toBeNull();
    expect(duplicateIdsIn(container)).toEqual([]);
  });

  it('hydrates one Sidebar so the trigger names the server panel id without a mismatch', async () => {
    const tree = (
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>Nav</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      // The panel id is one id at every render, server markup included, so
      // the id the hydrated link names is the very string the server carried.
      const serverPanelId = container.querySelector(`.${styles.container}`)?.id ?? '';
      expect(serverPanelId).not.toBe('');
      root = hydrateRoot(container, tree);
      await act(async () => {});
      // A hydration mismatch would be reported on one of these channels; the
      // panel id and the state attributes are the parts that can differ.
      expect(consoleError.mock.calls).toEqual([]);
      expect(consoleWarn.mock.calls).toEqual([]);
      const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
      const controls = trigger.getAttribute('aria-controls') ?? '';
      expect(controls).not.toBe('');
      const panel = document.getElementById(controls);
      expect(panel).not.toBeNull();
      expect(panel?.className).toContain(styles.container);
      expect(panel?.id).toBe(serverPanelId);
    } finally {
      consoleError.mockRestore();
      consoleWarn.mockRestore();
      act(() => { root?.unmount(); });
      container.remove();
    }
  });

  it('hydrates a consumer id so the trigger names it without a mismatch', async () => {
    const tree = (
      <SidebarProvider>
        <Sidebar id="hydrate-panel">
          <SidebarContent>Nav</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      // The consumer's id is the panel's id in the server markup already, so
      // the hydrated link names what the server carried.
      expect(container.querySelector(`.${styles.container}`)?.id).toBe('hydrate-panel');
      root = hydrateRoot(container, tree);
      await act(async () => {});
      expect(consoleError.mock.calls).toEqual([]);
      expect(consoleWarn.mock.calls).toEqual([]);
      const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
      expect(trigger.getAttribute('aria-controls')).toBe('hydrate-panel');
      expect(document.getElementById('hydrate-panel')?.className).toContain(styles.container);
    } finally {
      consoleError.mockRestore();
      consoleWarn.mockRestore();
      act(() => { root?.unmount(); });
      container.remove();
    }
  });

  it('hydrates a lone collapsible="none" Sidebar without a mismatch, then drops the state report', async () => {
    const tree = (
      <SidebarProvider>
        <Sidebar collapsible="none">
          <SidebarContent>Nav</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      // The server markup reports the mode's value, and the first client
      // render equals it: whether the panel can collapse is the
      // registration's to say, and no registration has run yet.
      expect(container.querySelector('button[aria-label="Toggle Sidebar"]')?.getAttribute('aria-expanded')).toBe(
        'true',
      );
      root = hydrateRoot(container, tree);
      await act(async () => {});
      expect(consoleError.mock.calls).toEqual([]);
      expect(consoleWarn.mock.calls).toEqual([]);
      // The effects then register the panel, which cannot collapse, and the
      // report goes away while `aria-controls` names the column.
      const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
      expect(trigger.getAttribute('aria-expanded')).toBeNull();
      const panel = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
      expect(panel?.className).toContain(styles.none);
    } finally {
      consoleError.mockRestore();
      consoleWarn.mockRestore();
      act(() => { root?.unmount(); });
      container.remove();
    }
  });

  it('publishes panelId and no other registration field on useSidebar', () => {
    function ReadsRegistration() {
      const value = useSidebar();
      const keys = Object.keys(value).sort();
      // `panelId` is the one registration fact the public hook carries; the
      // rest of the registration stays internal to the trigger.
      expect(keys).toEqual([
        'isMobile',
        'open',
        'openMobile',
        'panelId',
        'setOpen',
        'setOpenMobile',
        'state',
        'toggleSidebar',
      ]);
      expect(value.panelId).toBe(document.querySelector(`.${styles.container}`)?.id);
      return null;
    }
    render(
      <SidebarProvider>
        <Sidebar />
        <ReadsRegistration />
      </SidebarProvider>,
    );
  });

  it('keeps the first panel\'s id and the attribute through a neighbour mounting and unmounting', () => {
    function WithNeighbour({ neighbour }: { neighbour: boolean }) {
      return (
        <SidebarProvider>
          <Sidebar>
            <SidebarContent>First</SidebarContent>
          </Sidebar>
          {neighbour && (
            <Sidebar side="right">
              <SidebarContent>Second</SidebarContent>
            </Sidebar>
          )}
          <SidebarTrigger />
        </SidebarProvider>
      );
    }
    const { rerender } = render(<WithNeighbour neighbour={false} />);
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    // One registered Sidebar: the trigger names it and the reference resolves.
    const panelId = trigger.getAttribute('aria-controls') ?? '';
    expect(panelId).not.toBe('');
    expect(document.getElementById(panelId)?.className).toContain(styles.container);

    // A neighbour's registration makes it two: the attribute goes away and
    // the first panel keeps the id string the link held.
    rerender(<WithNeighbour neighbour />);
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    expect(document.getElementById(panelId)?.id).toBe(panelId);

    // The neighbour unmounts its own registration only: the attribute returns
    // naming the same panel by the same id.
    rerender(<WithNeighbour neighbour={false} />);
    expect(trigger.getAttribute('aria-controls')).toBe(panelId);
    expect(document.getElementById(panelId)?.className).toContain(styles.container);
  });

  it('names no panel once a second Sidebar mounts later, the first panel id unchanged', () => {
    function TwoPanels({ second }: { second: boolean }) {
      return (
        <SidebarProvider>
          <Sidebar>
            <SidebarContent>First</SidebarContent>
          </Sidebar>
          {second && (
            <Sidebar side="right">
              <SidebarContent>Second</SidebarContent>
            </Sidebar>
          )}
          <SidebarTrigger />
        </SidebarProvider>
      );
    }
    const { rerender } = render(<TwoPanels second={false} />);
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    // One registered Sidebar: the trigger names it, and the reference
    // resolves.
    const firstName = trigger.getAttribute('aria-controls') ?? '';
    expect(firstName).not.toBe('');
    expect(document.getElementById(firstName)?.className).toContain(styles.container);

    // A second registration leaves the provider holding two panels: the
    // attribute goes away rather than naming an arbitrary one of them, and
    // the first panel keeps the id string it was linked with.
    rerender(<TwoPanels second />);
    const panels = Array.from(document.querySelectorAll(`.${styles.container}`));
    expect(panels).toHaveLength(2);
    expect(panels[0].id).toBe(firstName);
    expect(panels[1].id).not.toBe('');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });

  it('names the surviving panel once the first of two unmounts, whose id did not change', () => {
    function TwoPanels({ first }: { first: boolean }) {
      return (
        <SidebarProvider>
          {first && (
            <Sidebar>
              <SidebarContent>First</SidebarContent>
            </Sidebar>
          )}
          <Sidebar side="right">
            <SidebarContent>Second</SidebarContent>
          </Sidebar>
          <SidebarTrigger />
        </SidebarProvider>
      );
    }
    const { rerender } = render(<TwoPanels first />);
    const survivorId = Array.from(document.querySelectorAll(`.${styles.container}`)).map(
      (panel) => panel.id,
    )[1];
    expect(survivorId).not.toBe('');

    // Two registered Sidebars name none; the unmount of one takes its own
    // registration off the provider's list, the attribute returns and names
    // the survivor, whose id is the same string before and after.
    expect(screen.getByRole('button', { name: 'Toggle Sidebar' }).getAttribute('aria-controls')).toBeNull();
    rerender(<TwoPanels first={false} />);
    const survivor = document.querySelector(`.${styles.container}`);
    expect(survivor?.id).toBe(survivorId);
    expect(document.getElementById(survivorId)).toBe(survivor);
    expect(screen.getByRole('button', { name: 'Toggle Sidebar' }).getAttribute('aria-controls')).toBe(
      survivorId,
    );
  });

  it('keeps the consumer id on its panel while a second id-less Sidebar mounts beside it', () => {
    render(
      <SidebarProvider>
        <Sidebar id="custom-panel">
          <SidebarContent>Main</SidebarContent>
        </Sidebar>
        <Sidebar side="right">
          <SidebarContent>Right</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    // Two registered panels: the trigger names neither, and each panel keeps
    // its own id -- the consumer's where given, the generated one beside it.
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    const panels = Array.from(document.querySelectorAll(`.${styles.container}`));
    expect(panels).toHaveLength(2);
    const panelIds = panels.map((panel) => panel.id);
    expect(panelIds).toContain('custom-panel');
    expect(new Set(panelIds).size).toBe(2);
    expect(document.getElementById('custom-panel')?.className).toContain(styles.container);
  });

  it('names the surviving panel once one of two unmounts', () => {
    function TwoPanels({ both }: { both: boolean }) {
      return (
        <SidebarProvider>
          <Sidebar id="keep-panel">
            <SidebarContent>Main</SidebarContent>
          </Sidebar>
          {both && (
            <Sidebar id="gone-panel">
              <SidebarContent>Right</SidebarContent>
            </Sidebar>
          )}
          <SidebarTrigger />
        </SidebarProvider>
      );
    }
    const { rerender } = render(<TwoPanels both />);
    expect(screen.getByRole('button', { name: 'Toggle Sidebar' }).getAttribute('aria-controls')).toBeNull();
    // The unmounted Sidebar's cleanup removes its own registration only, so
    // the survivor's link returns naming the panel the consumer named.
    rerender(<TwoPanels both={false} />);
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    expect(trigger.getAttribute('aria-controls')).toBe('keep-panel');
    expect(document.getElementById('keep-panel')?.className).toContain(styles.container);
    expect(document.getElementById('gone-panel')).toBeNull();
  });

  it('names the fixed panel and reports no state with collapsible="none", where the click moves nothing', async () => {
    setViewportWidth(375);
    render(
      <SidebarProvider>
        <Sidebar collapsible="none">
          <SidebarContent>Nav</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    // The panel cannot collapse, so it takes no part in the open state: the
    // trigger names it in `aria-controls` and generates no `aria-expanded`
    // to describe -- a report the click could never make true. The mode
    // mounts no sheet below the breakpoint either: the fixed column answers
    // on both viewports.
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBeNull());
    const panel = document.querySelector(`.${styles.none}`);
    expect(panel).toBeTruthy();
    expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')).toBe(panel);
    fireEvent.click(trigger);
    // The click moves nothing on screen: the column stays, and no sheet
    // appears, and the trigger keeps saying nothing about a state.
    expect(trigger.getAttribute('aria-expanded')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector(`.${styles.none}`)).toBe(panel);
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBeNull();
  });

  it('lets consumer aria-expanded, aria-controls and id props win', () => {
    // `aria-expanded={false}` against a provider the trigger reports open:
    // the consumer's value must win the spread, not merely equal it. The
    // `aria-controls` points somewhere else on purpose: equal to the
    // Sidebar's id it would pass whether or not the consumer's value wins
    // the spread, since the Sidebar's id is the panel id the trigger names
    // anyway.
    render(
      <SidebarProvider>
        <Sidebar id="own-panel" />
        <SidebarTrigger aria-expanded={false} aria-controls="elsewhere" id="own-trigger" />
      </SidebarProvider>,
    );
    const trigger = document.getElementById('own-trigger');
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(trigger?.getAttribute('aria-controls')).toBe('elsewhere');
    expect(document.getElementById('own-panel')?.className).toContain(styles.container);
  });

  /*
   * The consumer's ref must reach the panel element beside the internal one
   * the registration reads, in every branch the panel renders in: a replaced
   * internal ref would leave the provider reading no mounted panel (no
   * reference on a lone panel), and a missing consumer ref would leave the
   * consumer without the element the trigger names. One Sidebar per row, so
   * the reference is generated and must resolve to the consumer's element.
   */
  it.each([
    { panel: 'the desktop panel', width: 1024, collapsible: 'offcanvas', opens: false, expanded: 'true' },
    { panel: 'the collapsible="none" panel', width: 1024, collapsible: 'none', opens: false, expanded: null },
    { panel: 'the collapsible="none" panel on a mobile viewport', width: 375, collapsible: 'none', opens: false, expanded: null },
    { panel: 'the open sheet popup', width: 375, collapsible: 'offcanvas', opens: true, expanded: 'true' },
  ] as const)(
    'a consumer ref object on a lone Sidebar holds $panel, the element aria-controls names, and clears on unmount',
    async ({ width, collapsible, opens, expanded }) => {
      setViewportWidth(width);
      const panelRef = { current: null as HTMLDivElement | null };
      const { unmount } = render(
        <SidebarProvider>
          <Sidebar collapsible={collapsible} ref={panelRef}>
            <SidebarContent>Nav</SidebarContent>
          </Sidebar>
          <SidebarTrigger />
        </SidebarProvider>,
      );
      const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
      if (opens) {
        fireEvent.click(trigger);
        await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
      }
      await waitFor(() => expect(trigger.getAttribute('aria-controls')).not.toBeNull());
      expect(panelRef.current).not.toBeNull();
      expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')).toBe(panelRef.current);
      // The report is the one the branch gives without a consumer ref.
      expect(trigger.getAttribute('aria-expanded')).toBe(expanded);
      unmount();
      expect(panelRef.current).toBeNull();
    },
  );

  it('a consumer ref callback on Sidebar keeps the sheet\'s report and receives the popup', async () => {
    setViewportWidth(375);
    const received: (HTMLDivElement | null)[] = [];
    render(
      <SidebarProvider>
        <Sidebar
          ref={(node: HTMLDivElement | null) => {
            received.push(node);
          }}
        />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')).toBe(
      screen.getByRole('dialog'),
    );
    // The callback saw the popup element itself, the same element the
    // registration reads its presence from.
    expect(received).toContain(screen.getByRole('dialog'));
  });

  /*
   * A React 19 callback ref may return a cleanup, and React then runs that
   * cleanup in place of a call with null when the element leaves or the ref
   * changes. The recorder's ref returns one per attach and records every
   * call, so each row can check that every attached element was cleaned up,
   * that no call with null replaced a cleanup, and that the trigger stops
   * naming the element once it is gone.
   */
  function cleanupRecorder() {
    const attached: HTMLDivElement[] = [];
    const cleaned: HTMLDivElement[] = [];
    let nullCalls = 0;
    const attach = (node: HTMLDivElement | null) => {
      if (node === null) {
        nullCalls += 1;
        return undefined;
      }
      attached.push(node);
      return () => {
        cleaned.push(node);
      };
    };
    return { attach, attached, cleaned, nullCalls: () => nullCalls };
  }

  function expectEveryAttachCleaned(recorder: ReturnType<typeof cleanupRecorder>) {
    expect(recorder.attached.length).toBeGreaterThan(0);
    expect(recorder.cleaned).toEqual(recorder.attached);
    expect(recorder.nullCalls()).toBe(0);
  }

  it('runs a callback ref\'s cleanup when the desktop panel unmounts, and stops naming it', () => {
    const listeners: Array<() => void> = [];
    const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }) as unknown as MediaQueryList,
    );
    try {
      const recorder = cleanupRecorder();
      render(
        <SidebarProvider>
          <Sidebar ref={recorder.attach} />
          <SidebarTrigger />
        </SidebarProvider>,
      );
      const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
      expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')).toBe(
        recorder.attached[recorder.attached.length - 1],
      );
      // The viewport narrows: the desktop panel unmounts and the closed
      // sheet mounts no popup, so no element carries the panel id.
      act(() => {
        setViewportWidth(375);
        for (const listener of listeners) listener();
      });
      expect(document.querySelector(`.${styles.container}`)).toBeNull();
      expectEveryAttachCleaned(recorder);
      expect(trigger.getAttribute('aria-controls')).toBeNull();
    } finally {
      matchMedia.mockRestore();
    }
  });

  it('runs a callback ref\'s cleanup when the collapsible="none" panel unmounts, and stops naming it', async () => {
    setViewportWidth(375);
    const recorder = cleanupRecorder();
    const attach = recorder.attach;
    function Switching({ collapsible }: { collapsible: 'none' | 'offcanvas' }) {
      return (
        <SidebarProvider>
          <Sidebar collapsible={collapsible} ref={attach} />
          <SidebarTrigger />
        </SidebarProvider>
      );
    }
    const { rerender } = render(<Switching collapsible="none" />);
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    await waitFor(() => expect(trigger.getAttribute('aria-controls')).not.toBeNull());
    expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')).toBe(
      recorder.attached[recorder.attached.length - 1],
    );
    // The fixed panel gives way to a closed mobile sheet, which mounts no
    // popup: no element carries the panel id.
    rerender(<Switching collapsible="offcanvas" />);
    expect(document.querySelector(`.${styles.none}`)).toBeNull();
    expectEveryAttachCleaned(recorder);
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('runs a callback ref\'s cleanup when the sheet popup unmounts, and stops naming it', async () => {
    setViewportWidth(375);
    const recorder = cleanupRecorder();
    render(
      <SidebarProvider>
        <Sidebar ref={recorder.attach} />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect(recorder.attached).toContain(screen.getByRole('dialog'));
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expectEveryAttachCleaned(recorder);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });

  it('runs a callback ref\'s cleanup when its Sidebar unmounts', () => {
    const recorder = cleanupRecorder();
    const { unmount } = render(
      <SidebarProvider>
        <Sidebar ref={recorder.attach} />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    unmount();
    expectEveryAttachCleaned(recorder);
  });

  it('runs the replaced callback ref\'s cleanup and keeps naming the panel for the new one', () => {
    const first = cleanupRecorder();
    const second = cleanupRecorder();
    function Switching({ useFirst }: { useFirst: boolean }) {
      return (
        <SidebarProvider>
          <Sidebar ref={useFirst ? first.attach : second.attach} />
          <SidebarTrigger />
        </SidebarProvider>
      );
    }
    const { rerender } = render(<Switching useFirst />);
    rerender(<Switching useFirst={false} />);
    expectEveryAttachCleaned(first);
    expect(second.cleaned).toEqual([]);
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    // The panel stays mounted through the swap: the cleanup clears the
    // presence and the new ref restores it in the same commit.
    expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')).toBe(
      second.attached[second.attached.length - 1],
    );
  });

  it('moves the panel id and the trigger\'s reference when the supplied id changes', () => {
    function TitledSidebar({ id }: { id: string }) {
      return (
        <SidebarProvider>
          <Sidebar id={id} />
          <SidebarTrigger />
        </SidebarProvider>
      );
    }
    const { rerender } = render(<TitledSidebar id="primary-panel" />);
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    expect(trigger.getAttribute('aria-controls')).toBe('primary-panel');
    expect(document.getElementById('primary-panel')?.className).toContain(styles.container);

    // The id is stable while the supplied `id` stays the same, and a changed
    // one is a changed id: the panel carries the new value and the trigger
    // names it there.
    rerender(<TitledSidebar id="secondary-panel" />);
    expect(document.getElementById('primary-panel')).toBeNull();
    expect(document.getElementById('secondary-panel')?.className).toContain(styles.container);
    expect(trigger.getAttribute('aria-controls')).toBe('secondary-panel');
  });

  it('publishes a consumer id on Sidebar as the panel id the trigger names', () => {
    render(
      <SidebarProvider>
        <Sidebar id="own-panel" />
        <SidebarTrigger />
      </SidebarProvider>,
    );
    // The panel carries the consumer's id, and the trigger - which passes
    // no aria-controls of its own - names that same element, not the
    // generated one.
    expect(document.getElementById('own-panel')?.className).toContain(styles.container);
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    expect(trigger.getAttribute('aria-controls')).toBe('own-panel');
  });

  it('renders the panel id on a collapsible="none" Sidebar, and lets a consumer id take it over', () => {
    render(
      <>
        <SidebarProvider>
          <Sidebar collapsible="none">
            <SidebarContent>Nav</SidebarContent>
          </Sidebar>
          <SidebarTrigger />
        </SidebarProvider>
        <SidebarProvider isolated>
          <Sidebar collapsible="none" id="fixed-panel" />
        </SidebarProvider>
      </>,
    );
    // `aria-controls` must name an element that exists whenever the panel
    // is in the document: the none branch renders the panel id, so the
    // first provider's trigger resolves its reference there.
    const [joined] = screen.getAllByRole('button', { name: 'Toggle Sidebar' });
    const panel = document.getElementById(joined?.getAttribute('aria-controls') ?? '');
    expect(panel?.className).toContain(styles.none);
    // A consumer's own id stays the panel's id in this mode too.
    expect(document.getElementById('fixed-panel')?.className).toContain(styles.none);
  });

  it('names the panel but reports no state with collapsible="none" on a desktop viewport', () => {
    render(
      <SidebarProvider>
        <Sidebar collapsible="none">
          <SidebarContent>Nav</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>,
    );
    // The trigger cannot move this panel, so it does not describe a state:
    // `aria-expanded` is absent while `aria-controls` still names the column.
    const trigger = screen.getByRole('button', { name: 'Toggle Sidebar' });
    expect(trigger.getAttribute('aria-expanded')).toBeNull();
    expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')?.className).toContain(
      styles.none,
    );
  });
});

describe('SidebarProvider contained', () => {
  it('marks the wrapper and keeps an in-flow sidebar', () => {
    const { container } = render(
      <SidebarProvider contained defaultOpen>
        <Sidebar collapsible="none" data-testid="sidebar">
          Files
        </Sidebar>
      </SidebarProvider>,
    );
    expect(container.firstElementChild?.className).toContain(styles.contained);
    expect(screen.getByTestId('sidebar').className).toContain(styles.none);
  });

  it('neither answers the shortcut nor writes the shared cookie', () => {
    document.cookie = 'sidebar_state=; path=/; max-age=0';
    const onOpenChange = vi.fn();
    render(
      <SidebarProvider contained defaultOpen onOpenChange={onOpenChange}>
        <SidebarTrigger />
        <Sidebar collapsible="none">Files</Sidebar>
      </SidebarProvider>,
    );
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /toggle sidebar/i }));
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(document.cookie).not.toContain('sidebar_state');
  });

  it('ignores a persisted state from the shared cookie', () => {
    document.cookie = 'sidebar_state=false; path=/';
    const { container } = render(
      <SidebarProvider contained>
        <Sidebar collapsible="offcanvas">Files</Sidebar>
      </SidebarProvider>,
    );
    expect(container.querySelector('[data-state]')?.getAttribute('data-state')).toBe('expanded');
    document.cookie = 'sidebar_state=; path=/; max-age=0';
  });

  it('caps the stacked list on a narrow screen and lets the content scroll', () => {
    const declared = declaredIn(import.meta.url, 'sidebar.module.css');
    expect(declared('.contained > .none .content', 'max-height')).toBe('190px');
  });

  it('lets the content beside the sidebar scroll inside the container', () => {
    const declared = declaredIn(import.meta.url, 'sidebar.module.css');
    expect(declared('.contained > .inset', 'overflow')).toBe('auto');
  });

  it('fills its parent and sticks the sidebar to the top of it', () => {
    const declared = declaredIn(import.meta.url, 'sidebar.module.css');
    expect(declared('.wrapper.contained', 'height')).toBe('100%');
    expect(declared('.wrapper.contained', 'min-height')).toBe('0');
    expect(declared('.contained > .none', 'position')).toBe('sticky');
    expect(declared('.contained > .none', 'border-inline-end')).toBe(
      'var(--border-width) solid var(--sidebar-border)',
    );
  });
});
