import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useEffect, useLayoutEffect } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declarationMap, declaredIn, extractRules } from '../../__test-utils__/css-rules';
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
