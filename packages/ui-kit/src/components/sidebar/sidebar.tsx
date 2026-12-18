// Load-bearing: SidebarProvider/Sidebar/SidebarMenuButton call useContext
// (useSidebar) and useState/useEffect directly in their own render body,
// same shape as DrawerContent's useDrawer() — see that file's own banner
// comment. Coupled to CLIENT_COMPONENTS in scripts/verify-consumer.sh —
// keep both in sync if this ever changes.
'use client';

import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cva, cx, type VariantProps } from 'class-variance-authority';
import { PanelLeftIcon } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
} from 'react';

import { Button, type ButtonProps } from '../button/button.js';
import { Input, type InputProps } from '../input/input.js';
import { Separator, type SeparatorProps } from '../separator/separator.js';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../sheet/sheet.js';
import { Skeleton } from '../skeleton/skeleton.js';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  type TooltipContentProps,
} from '../tooltip/tooltip.js';
import { useIsMobile } from './use-mobile.js';
import styles from './sidebar.module.css';

/*
 * Upstream (apps/v4/registry/bases/base/ui/sidebar.tsx) has no Base UI
 * primitive of its own — it is the kit's own application-shell state
 * machine (open/collapsed, mobile-vs-desktop, three collapse modes) built
 * ENTIRELY on composed kit parts (Sheet for the mobile drawer, Button,
 * Input, Separator, Skeleton, Tooltip) plus Base UI's headless
 * `useRender`/`mergeProps` render-prop utilities for the parts upstream
 * itself makes polymorphic. See sidebar.md for the parts whose visual
 * design is this port's own (upstream routes them through a marker-class
 * layer the fetched registry file doesn't include).
 */

const SIDEBAR_COOKIE_NAME = 'sidebar_state';
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;
const SIDEBAR_WIDTH = '16rem';
const SIDEBAR_WIDTH_MOBILE = '18rem';
const SIDEBAR_WIDTH_ICON = '3rem';
const SIDEBAR_KEYBOARD_SHORTCUT = 'b';
/** The registration list a trigger reads outside a provider's channel: one stable empty list. */
const NO_PANELS: SidebarPanelRegistration[] = [];

function readOpenCookie(defaultOpen: boolean): boolean {
  // SSR guard: this is a 'use client' component, but a framework can still
  // render it once on the server before hydration, where `document` does
  // not exist — same defensive shape as use-mobile.ts's effect-only window
  // reads, just at initializer time instead.
  if (typeof document === 'undefined') {
    return defaultOpen;
  }
  const match = document.cookie.match(new RegExp(`(?:^|; )${SIDEBAR_COOKIE_NAME}=([^;]*)`));
  return match ? match[1] === 'true' : defaultOpen;
}

function writeOpenCookie(open: boolean): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.cookie = `${SIDEBAR_COOKIE_NAME}=${open}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
}

interface SidebarContextValue {
  state: 'expanded' | 'collapsed';
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  openMobile: boolean;
  setOpenMobile: Dispatch<SetStateAction<boolean>>;
  isMobile: boolean;
  toggleSidebar: () => void;
  /**
   * The id of the one panel element the provider's single registered Sidebar
   * renders, while the element that carries it is mounted; `undefined` while
   * the provider holds no Sidebar or more than one, and while the panel
   * element is not mounted (a closed mobile sheet mounts no popup once its
   * exit transition has ended, and a sheet whose portal has no target mounts
   * none either). The desktop panel
   * and the mobile sheet's popup carry the id while they are mounted.
   */
  panelId: string | undefined;
}

const SidebarContext = createContext<SidebarContextValue | null>(null);

/**
 * One registration per mounted `Sidebar`, held for as long as that Sidebar is
 * mounted: the key is that Sidebar's own generated id (unique per element,
 * stable across hydration), the `panelId` is the id the Sidebar renders on its
 * panel element -- a consumer's own `id`, or that Sidebar's own generated id
 * -- and `canCollapse` says whether the panel takes part in the open state
 * (`collapsible="none"` cannot collapse). `panelInDocument` says whether the
 * element that carries the panel id is mounted: the desktop
 * panel and the `collapsible="none"` panel are, for as long as their Sidebar is
 * mounted, and the mobile sheet's popup is only while it is mounted, through
 * the exit transition that follows a close, so a closed sheet whose exit
 * transition has ended and a sheet whose portal has no target report false.
 */
interface SidebarPanelRegistration {
  key: string;
  panelId: string;
  canCollapse: boolean;
  panelInDocument: boolean;
}

/**
 * The one channel a `Sidebar` uses to hand the provider its registration, kept
 * off the public `useSidebar` surface: every mounted `Sidebar` registers (see
 * `SidebarPanelRegistration`) and unregisters when it unmounts. The channel
 * also publishes every registration the provider holds, which `SidebarTrigger`
 * derives its generated `aria-expanded` from -- the one part of the
 * registrations the public `panelId` cannot carry, and a mobile value that
 * reads every collapsible registration's popup presence when the provider
 * holds more than one Sidebar. The key makes each registration one Sidebar's
 * own: a second Sidebar never overwrites or resets another one's entry, and
 * one Sidebar unmounting removes only its own. A null registration with a key
 * is the unmount cleanup.
 */
const PanelRegistrationContext = createContext<
  | {
      setPanelRegistration: (key: string, registration: SidebarPanelRegistration | null) => void;
      panels: SidebarPanelRegistration[];
    }
  | null
>(null);

/**
 * Reads the nearest SidebarProvider's open/collapsed state and controls —
 * `SidebarTrigger`/`SidebarRail` are thin wrappers over `toggleSidebar`
 * from this same hook, so any custom trigger a consumer builds (e.g. a
 * command-palette action) uses the exact same call.
 *
 * @throws {Error} outside a `SidebarProvider` — matching upstream's own
 * contract; there is no sensible default state to fall back to (a bare
 * `Sidebar` still needs to know whether it's mobile, and asking the
 * question outside a Provider means no one is answering it).
 */
export function useSidebar(): SidebarContextValue {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error('useSidebar must be used within a SidebarProvider.');
  }
  return context;
}

export interface SidebarProviderProps extends Omit<ComponentProps<'div'>, 'className'> {
  className?: string;
  /**
   * Initial expanded/collapsed state for an uncontrolled Sidebar. Pass it
   * and it wins over the persisted cookie on the first render; omit it and
   * the last persisted state is restored instead (falling back to expanded
   * on a first visit).
   *
   * It is NOT an opt-out of the cookie: a provider given `defaultOpen`
   * still writes the cookie on every desktop toggle and still answers
   * Cmd/Ctrl+B. That is what the server-read model in sidebar.md depends
   * on - an app that reads `sidebar_state` on the server and hands it down
   * as `defaultOpen` needs its toggles written back for the next visit.
   * A second provider on a page that must not move with the first is
   * `isolated` instead.
   */
  defaultOpen?: boolean;
  /** Controlled desktop open state — pass with `onOpenChange` to own it entirely. */
  open?: boolean;
  /**
   * Fires on every desktop expand/collapse (trigger click, rail click, the
   * Cmd/Ctrl+B shortcut) whether or not `open` is controlled — the cookie
   * write below always runs from here, not from a `useEffect` on `open`,
   * so an external state manager driving `open` still gets the persistence
   * for free by simply passing this through.
   */
  onOpenChange?: (open: boolean) => void;
  /**
   * Lay the sidebar out inside a bounded container (a panel, a card, a
   * page section) instead of against the viewport: the wrapper fills its
   * parent rather than the screen height, and a `collapsible="none"`
   * Sidebar sticks to the top of it with a border toward the content. On a
   * narrow screen the sidebar stacks above the content and its list caps
   * its height and scrolls.
   *
   * A contained sidebar is one section of a page, not the shell, so being
   * contained also implies `isolated`: it reads and writes no
   * `sidebar_state` cookie and does not answer Cmd/Ctrl+B. Layout itself
   * is keyed on this prop alone.
   * @default false
   */
  contained?: boolean;
  /**
   * Cut this provider off from the document-wide sidebar integrations: it
   * reads no `sidebar_state` cookie, writes none, and does not answer
   * Cmd/Ctrl+B. Layout is untouched - the wrapper, the panel and the
   * mobile sheet behave exactly as without it. This is what a second
   * provider on a page (a gallery, a split view, a docs example) passes so
   * it does not move with (or move) the page's app sidebar.
   *
   * Implied by `contained`. `defaultOpen` keeps its exact meaning (see
   * above) and is not an isolation switch.
   * @default false
   */
  isolated?: boolean;
}

export function SidebarProvider({
  defaultOpen,
  contained = false,
  isolated = false,
  open: openProp,
  onOpenChange,
  className,
  style,
  children,
  ...props
}: SidebarProviderProps) {
  const isMobile = useIsMobile();
  const [openMobile, setOpenMobile] = useState(false);

  // Adjust state when isMobile changes (the render-time form, no effect):
  // the mobile sheet's openMobile is never reset by anything else, and
  // Sidebar unmounts the Sheet while the viewport is desktop-wide, so a
  // sheet left open would remount open when the viewport returns to the
  // mobile range - close it the moment the viewport leaves the mobile
  // range.
  const [wasMobile, setWasMobile] = useState(isMobile);
  if (wasMobile !== isMobile) {
    setWasMobile(isMobile);
    if (!isMobile) {
      setOpenMobile(false);
    }
  }

  // Deterministic first render, cookie restored after mount. Reading
  // `document.cookie` in the state initializer instead would make the
  // first client render disagree with the server's (which has no cookie
  // to read and always produced the expanded default) — a hydration
  // mismatch on the one attribute the whole layout keys off,
  // `data-state`. Restoring in an effect keeps render pure and pays for
  // it with one frame of expanded sidebar before a persisted collapsed
  // state applies. An app that owns a server render and wants that frame
  // back reads the cookie there and hands the answer down as
  // `defaultOpen` - upstream's own model: a given `defaultOpen` skips the
  // restore below, while the cookie writes and the shortcut stay on (see
  // its JSDoc).
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen ?? true);
  const open = openProp ?? uncontrolledOpen;

  // An isolated provider is one section of a page, not its shell: it keeps
  // its own state, out of the shared cookie and the global shortcut, so it
  // never moves with (or against) the page's app sidebar. `contained`
  // implies it (a contained sidebar is equally not the shell); layout
  // stays keyed on `contained` alone.
  const isIsolated = isolated || contained;
  useEffect(() => {
    if (defaultOpen !== undefined || isIsolated) {
      return;
    }
    // Reading a browser-owned store that has no render-time equivalent is
    // the "subscribe to an external system" case effects exist for; the
    // lint rule's static heuristic can't tell it apart from derived state
    // (same call, same reasoning, as carousel.tsx's embla snapshot).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUncontrolledOpen(readOpenCookie(true));
  }, [defaultOpen, isIsolated]);

  // setOpen keeps its identity across renders (it must not change on every
  // toggle - the context value and the shortcut listener depend on it), so
  // it cannot close over `open`: two functional updates in one batch would
  // otherwise read the same value twice and collapse into one change. A ref
  // that setOpen advances itself answers that, and the insertion effect
  // below re-syncs the ref with the rendered value on every commit. An
  // insertion effect, not a layout effect: React runs the insertion effects
  // of a commit before any layout effect in it, and a child's layout effect
  // runs before its parent's, so a child that calls setOpen from its own
  // layout effect in the commit that changed `open` already reads the value
  // it rendered with. A render React discards commits nothing, so it runs no
  // effect and leaves the ref alone. setOpen also triggers a render of its
  // own (the rerender tick): a controlled provider whose parent ignores a
  // change re-renders with the same `open`, and without the tick a second
  // ignored change would cause no render at all, so the ref would keep the
  // rejected value and the next call would report it. With the tick every
  // setOpen is followed by a commit, and the insertion effect puts the ref
  // back to the rendered `open` before the next call reads it.
  const openRef = useRef(open);
  useInsertionEffect(() => {
    openRef.current = open;
  });
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const setOpen = useCallback<Dispatch<SetStateAction<boolean>>>(
    (value) => {
      const next = typeof value === 'function' ? value(openRef.current) : value;
      openRef.current = next;
      onOpenChange?.(next);
      setUncontrolledOpen(next);
      rerender();
      if (!isIsolated) {
        writeOpenCookie(next);
      }
    },
    [onOpenChange, isIsolated],
  );

  const toggleSidebar = useCallback(() => {
    if (isMobile) {
      setOpenMobile((value) => !value);
    } else {
      setOpen((value) => !value);
    }
  }, [isMobile, setOpen]);

  // Cmd/Ctrl+B toggles the sidebar from anywhere in the document —
  // upstream's own shortcut, kept at the same key.
  useEffect(() => {
    if (isIsolated) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === SIDEBAR_KEYBOARD_SHORTCUT && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        toggleSidebar();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebar, isIsolated]);

  const state: SidebarContextValue['state'] = open ? 'expanded' : 'collapsed';

  /*
   * The panels' registrations: one per mounted Sidebar, held for as long as it
   * is mounted, each carrying the panel id that Sidebar renders, whether the
   * panel can collapse, and whether the element that carries the id is
   * mounted (see `PanelRegistrationContext`). `panel` -- the single
   * registered panel while exactly one Sidebar is registered, `undefined`
   * while none or more than one is -- is what the published `panelId` is
   * derived from: that panel's id while its element is mounted and
   * `undefined` otherwise: with none registered (markup produced without
   * running effects, a server render included), with the one registration
   * staying in place with its presence false (a closed mobile sheet once its
   * exit transition has ended, a sheet whose portal has no target), or with
   * more than one Sidebar (no single panel is the one to name). The trigger reads every registration from the same
   * channel, so its mobile `aria-expanded` reads the popup presence of all the
   * collapsible registrations while more than one Sidebar is registered.
   */
  const [panelRegistrations, setPanelRegistrations] = useState<SidebarPanelRegistration[]>([]);
  const setPanelRegistration = useCallback(
    (key: string, registration: SidebarPanelRegistration | null) => {
      setPanelRegistrations((prev) => {
        // A null registration is the unmount cleanup: it removes exactly the
        // entry the calling Sidebar registered under its own key.
        if (!registration) {
          if (!prev.some((candidate) => candidate.key === key)) return prev;
          return prev.filter((candidate) => candidate.key !== key);
        }
        const existing = prev.find((candidate) => candidate.key === key);
        // A re-registration that carries everything already held is a no-op,
        // so the effects of one Sidebar never re-render the provider on their
        // own.
        if (existing) {
          if (
            existing.panelId === registration.panelId &&
            existing.canCollapse === registration.canCollapse &&
            existing.panelInDocument === registration.panelInDocument
          ) {
            return prev;
          }
          return prev.map((candidate) => (candidate.key === key ? registration : candidate));
        }
        return [...prev, registration];
      });
    },
    [],
  );

  const panel =
    panelRegistrations.length === 1 ? panelRegistrations[0] : undefined;
  const panelId = panel?.panelInDocument ? panel.panelId : undefined;
  const panelRegistry = useMemo(
    () => ({ setPanelRegistration, panels: panelRegistrations }),
    [setPanelRegistration, panelRegistrations],
  );

  const contextValue = useMemo<SidebarContextValue>(
    () => ({ state, open, setOpen, openMobile, setOpenMobile, isMobile, toggleSidebar, panelId }),
    [state, open, setOpen, openMobile, isMobile, toggleSidebar, panelId],
  );

  return (
    <SidebarContext.Provider value={contextValue}>
      <PanelRegistrationContext.Provider value={panelRegistry}>
      {/*
       * delayDuration={0} (upstream's own value) is what makes the icon
       * rail usable: collapsed to 48px the label IS the tooltip, so the
       * default hover delay would leave a nav with no readable names for
       * as long as it lasts. Nesting inside a consumer's own
       * TooltipProvider is fine — Base UI's Provider is scoped, so this
       * only retimes tooltips belonging to this sidebar.
       */}
      <TooltipProvider delay={0}>
        <div
          style={
            {
              '--sidebar-width': SIDEBAR_WIDTH,
              '--sidebar-width-icon': SIDEBAR_WIDTH_ICON,
              ...style,
            } as CSSProperties
          }
          className={cx(styles.wrapper, contained && styles.contained, className)}
          {...props}
        >
          {children}
        </div>
      </TooltipProvider>
      </PanelRegistrationContext.Provider>
    </SidebarContext.Provider>
  );
}

export interface SidebarProps extends Omit<ComponentProps<'div'>, 'className'> {
  className?: string;
  /** Which edge the sidebar is anchored to. @default 'left' */
  side?: 'left' | 'right';
  /**
   * `sidebar` sits flush against the edge; `floating` and `inset` add a
   * margin so it (and, for `inset`, the page content in `SidebarInset`)
   * read as a raised card instead. @default 'sidebar'
   */
  variant?: 'sidebar' | 'floating' | 'inset';
  /**
   * How the sidebar behaves when collapsed: `offcanvas` slides fully out
   * of view, `icon` shrinks to an icon-only rail, `none` disables
   * collapsing (and the mobile Sheet behavior) entirely — a fixed-width
   * panel at every viewport. @default 'offcanvas'
   */
  collapsible?: 'offcanvas' | 'icon' | 'none';
}

export function Sidebar({
  side = 'left',
  variant = 'sidebar',
  collapsible = 'offcanvas',
  className,
  children,
  id,
  ref,
  ...props
}: SidebarProps) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar();
  const { setPanelRegistration } = useContext(PanelRegistrationContext) ?? {};
  const ownGeneratedId = useId();

  /*
   * The panel's id is one id at every render, server markup included: a
   * consumer's own `id` where one is given, otherwise this Sidebar's own
   * generated id. It never reads another Sidebar's registration and never
   * changes while this Sidebar stays mounted and the supplied `id` stays the
   * same, so a link a consumer holds to it survives every other Sidebar of
   * the provider mounting or unmounting. The same id names the element that
   * carries the panel in the mode in use: the desktop panel in every
   * collapsible mode (`collapsible="none"` included), or the mobile sheet's
   * popup while it is mounted -- a closed mobile sheet mounts no popup once
   * its exit transition has ended, so the id has no element in the document
   * then.
   */
  const panelId = id ?? ownGeneratedId;
  const canCollapse = collapsible !== 'none';

  // Whether the element that carries the panel id is mounted. The ref
  // callback fires when the element mounts -- the mobile sheet's
  // popup only when it is open and its portal has a target to mount into --
  // and with null when it unmounts; the registration effect below reads it.
  const [panelInDocument, setPanelInDocument] = useState(false);
  const panelElementRef = useCallback((node: HTMLElement | null) => {
    setPanelInDocument(node !== null);
  }, []);

  // One ref for every branch the panel element renders in: the registration's
  // presence term and the consumer's own `ref` both reach the same element, so
  // a consumer ref never takes the panel out of the registration (a replaced
  // internal ref would leave the provider reading no mounted panel,
  // and a lone desktop panel without its `aria-controls` reference with it).
  // A consumer callback ref that returns a cleanup gets it run: the merged ref
  // returns a cleanup of its own, which React runs in place of a call with
  // null when the panel unmounts or the consumer's ref changes, so that
  // cleanup clears the presence too before it runs the consumer's.
  const setPanelElement = useCallback(
    (node: HTMLDivElement | null) => {
      panelElementRef(node);
      let consumerCleanup: unknown;
      if (typeof ref === 'function') {
        consumerCleanup = ref(node);
      } else if (ref) {
        ref.current = node;
      }
      if (typeof consumerCleanup !== 'function') {
        return undefined;
      }
      return () => {
        panelElementRef(null);
        (consumerCleanup as () => void)();
      };
    },
    [ref, panelElementRef],
  );

  // One registration for as long as this Sidebar is mounted, keyed on its own
  // generated id: it re-runs when the id, the collapse capability or the
  // panel's mount state changes, so the registration always says what the
  // provider should read, and registering the same value again
  // changes nothing. The cleanup removes exactly this Sidebar's entry.
  useLayoutEffect(() => {
    setPanelRegistration?.(ownGeneratedId, {
      key: ownGeneratedId,
      panelId,
      canCollapse,
      panelInDocument,
    });
    return () => {
      setPanelRegistration?.(ownGeneratedId, null);
    };
  }, [ownGeneratedId, panelId, canCollapse, panelInDocument, setPanelRegistration]);

  if (collapsible === 'none') {
    return (
      <div ref={setPanelElement} id={panelId} className={cx(styles.none, className)} {...props}>
        {children}
      </div>
    );
  }

  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile}>
        <SheetContent
          ref={setPanelElement}
          id={panelId}
          side={side}
          showCloseButton={false}
          className={cx(styles.mobileContent, className)}
          style={{ '--sidebar-width': SIDEBAR_WIDTH_MOBILE } as CSSProperties}
          {...props}
        >
          {/*
           * Required by SheetContent's underlying Dialog (an accessible
           * name is not optional there) but redundant for a sighted user —
           * "Sidebar" is the whole panel's own identity, not new
           * information. Visually hidden the same way CommandDialog hides
           * its own title/description (see command.tsx).
           */}
          <SheetHeader className={styles.srOnly}>
            <SheetTitle>Sidebar</SheetTitle>
            <SheetDescription>Displays the mobile sidebar.</SheetDescription>
          </SheetHeader>
          <div className={styles.mobileInner}>{children}</div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <div
      className={styles.root}
      data-state={state}
      data-collapsible={state === 'collapsed' ? collapsible : ''}
      data-variant={variant}
      data-side={side}
    >
      <div className={styles.gap} />
      {/*
       * No cva here despite `variant` being a real prop: every visual
       * difference between sidebar/floating/inset is a `[data-variant='x']`
       * attribute selector in sidebar.module.css (the "descendant/attribute
       * selectors keyed off data-state/data-collapsible" translation of
       * upstream's group-data variants), not a swapped class — a cva call
       * whose every branch adds the same class would be dead ceremony.
       */}
      <div ref={setPanelElement} id={panelId} data-side={side} className={cx(styles.container, className)} {...props}>
        <div className={styles.inner}>{children}</div>
      </div>
    </div>
  );
}

export interface SidebarTriggerProps extends Omit<ButtonProps, 'icon' | 'end' | 'children'> {
  /** Accessible name for the icon-only button. @default 'Toggle Sidebar' */
  label?: string;
}

export function SidebarTrigger({ className, onClick, label = 'Toggle Sidebar', ...props }: SidebarTriggerProps) {
  const { toggleSidebar, state, openMobile, isMobile, panelId } = useSidebar();
  const panels = useContext(PanelRegistrationContext)?.panels ?? NO_PANELS;
  // The one registered panel while exactly one Sidebar is registered: the
  // collapse capability the omission of `aria-expanded` reads, and the
  // condition `aria-controls`' own gate (the published `panelId`) applies.
  const singlePanel = panels.length === 1 ? panels[0] : undefined;
  // Every collapsible registration whose panel element is mounted. On
  // a mobile viewport such an element is the Sidebar's sheet popup -- a
  // collapsible Sidebar mounts nothing else there -- so this is the popup
  // presence across all the Sidebars of the provider, one of them included.
  const sheetPopupInDocument = panels.some(
    (candidate) => candidate.canCollapse && candidate.panelInDocument,
  );
  return (
    <Button
      variant="ghost"
      size="sm"
      className={className}
      icon={<PanelLeftIcon className={styles.triggerIcon} />}
      aria-label={label}
      /*
       * The trigger reports the state of the element it controls and names it,
       * and both generated attributes come from the provider's panel
       * registrations. `aria-controls` names the published `panelId`, which is
       * set only while exactly one Sidebar is registered and the element that
       * carries its panel id is mounted, so the reference points at an
       * element that exists whenever the attribute is there: the desktop panel
       * in every collapsible mode, `collapsible="none"` included, or the mobile
       * sheet's popup while it is mounted. `aria-expanded` is present unless
       * the single registered panel cannot collapse -- a `collapsible="none"`
       * panel takes no part in the open state, so the click moves nothing
       * there and the attribute says nothing. Its value is the mode's own: on
       * a desktop viewport the provider's open state, on mobile `true` only
       * while the sheet is open and a collapsible Sidebar's popup is in the
       * document (`false` while the sheet is closed and while an open sheet
       * waits for a portal target), with one Sidebar as with several -- the
       * mobile value reads every registration's popup presence, so one closed
       * sheet beside an open one does not report `false` for the provider.
       * Before any registration has run (markup produced without
       * running effects, a server render included) the first client render
       * equals the server markup -- the attribute present with the mode's
       * value -- and the effects then take it off a lone `collapsible="none"`
       * panel, so hydration reports no mismatch. A consumer's own
       * `aria-expanded`, `aria-controls` and `id` props keep winning.
       */
      aria-expanded={
        singlePanel && !singlePanel.canCollapse
          ? undefined
          : isMobile
            ? openMobile && sheetPopupInDocument
            : state === 'expanded'
      }
      aria-controls={panelId}
      onClick={(event) => {
        onClick?.(event);
        toggleSidebar();
      }}
      {...props}
    />
  );
}

export type SidebarRailProps = Omit<ComponentProps<'button'>, 'children'>;

/**
 * An invisible, wide hit-target hugging the sidebar's collapsed edge —
 * `SidebarTrigger`'s alternative for a resize-handle-shaped affordance.
 * Not in the tab order (`tabIndex={-1}`): a keyboard user already has
 * `SidebarTrigger` and the Cmd/Ctrl+B shortcut for the same action, and a
 * near-invisible full-height button in the tab order would be a confusing
 * stop with no visible focus target.
 */
export function SidebarRail({ className, onClick, ...props }: SidebarRailProps) {
  const { toggleSidebar } = useSidebar();
  return (
    <button
      type="button"
      aria-label="Toggle Sidebar"
      title="Toggle Sidebar"
      tabIndex={-1}
      className={cx(styles.rail, className)}
      {...props}
      onClick={(event) => {
        onClick?.(event);
        toggleSidebar();
      }}
    />
  );
}

export type SidebarInsetProps = useRender.ComponentProps<'main'>;

/*
 * The page's main landmark by default. `render` swaps the element for a
 * sidebar layout embedded in a page that already has its main (a demo, a
 * panel, a nested app), where a second, nested `main` is an axe landmark
 * error.
 */
export function SidebarInset({ className, render, ...props }: SidebarInsetProps) {
  return useRender({
    defaultTagName: 'main',
    render,
    props: mergeProps<'main'>({ className: cx(styles.inset, className) }, props),
  });
}

export type SidebarInputProps = InputProps;

export function SidebarInput({ className, ...props }: SidebarInputProps) {
  return <Input className={cx(styles.input, className)} {...props} />;
}

export type SidebarHeaderProps = ComponentProps<'div'>;

export function SidebarHeader({ className, ...props }: SidebarHeaderProps) {
  return <div className={cx(styles.header, className)} {...props} />;
}

export type SidebarFooterProps = ComponentProps<'div'>;

export function SidebarFooter({ className, ...props }: SidebarFooterProps) {
  return <div className={cx(styles.footer, className)} {...props} />;
}

export type SidebarSeparatorProps = SeparatorProps;

export function SidebarSeparator({ className, ...props }: SidebarSeparatorProps) {
  return <Separator className={cx(styles.separator, className)} {...props} />;
}

export type SidebarContentProps = ComponentProps<'div'>;

export function SidebarContent({ className, ...props }: SidebarContentProps) {
  return <div className={cx(styles.content, className)} {...props} />;
}

export type SidebarGroupProps = ComponentProps<'div'>;

export function SidebarGroup({ className, ...props }: SidebarGroupProps) {
  return <div className={cx(styles.group, className)} {...props} />;
}

export type SidebarGroupLabelProps = useRender.ComponentProps<'div'>;

/** Polymorphic via `render` (e.g. `render={<label htmlFor="..." />}`) — same
 * `useRender`/`mergeProps` idiom as Badge (see badge.tsx). */
export function SidebarGroupLabel({ className, render, ...props }: SidebarGroupLabelProps) {
  return useRender({
    defaultTagName: 'div',
    render,
    props: mergeProps<'div'>({ className: cx(styles.groupLabel, className) }, props),
  });
}

export type SidebarGroupActionProps = useRender.ComponentProps<'button'>;

export function SidebarGroupAction({ className, render, ...props }: SidebarGroupActionProps) {
  return useRender({
    defaultTagName: 'button',
    render,
    props: mergeProps<'button'>({ className: cx(styles.groupAction, className) }, props),
  });
}

export type SidebarGroupContentProps = ComponentProps<'div'>;

export function SidebarGroupContent({ className, ...props }: SidebarGroupContentProps) {
  return <div className={cx(styles.groupContent, className)} {...props} />;
}

export type SidebarMenuProps = ComponentProps<'ul'>;

export function SidebarMenu({ className, ...props }: SidebarMenuProps) {
  return <ul className={cx(styles.menu, className)} {...props} />;
}

export type SidebarMenuItemProps = ComponentProps<'li'>;

export function SidebarMenuItem({ className, ...props }: SidebarMenuItemProps) {
  return <li className={cx(styles.menuItem, className)} {...props} />;
}

const sidebarMenuButtonVariants = cva(styles.menuButton, {
  variants: {
    variant: {
      default: styles.variantDefault,
      outline: styles.variantOutline,
    },
    size: {
      default: styles.sizeDefault,
      sm: styles.sizeSm,
      lg: styles.sizeLg,
    },
  },
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
});

/** A string renders as the tooltip's whole content; an object is forwarded
 * to `TooltipContent` as-is (so `side`/`align`/etc. can be overridden). */
export type SidebarMenuButtonTooltip = string | TooltipContentProps;

export interface SidebarMenuButtonProps
  extends useRender.ComponentProps<'button'>,
    VariantProps<typeof sidebarMenuButtonVariants> {
  /** Marks this as the current nav item — accent fill plus `data-active`. @default false */
  isActive?: boolean;
  /**
   * Shows a `Tooltip` with this content — but ONLY while the sidebar is
   * desktop-collapsed to its icon rail (`state === 'collapsed'` and not
   * mobile); expanded or on mobile, the label is already visible next to
   * the icon, so no tooltip is mounted at all. A stricter reproduction of
   * upstream's own intent than its literal mechanism: upstream always
   * mounts `TooltipContent` and toggles a `hidden` attribute on it, which
   * only suppresses paint if something declares `[hidden] { display: none
   * }` for that popup — this kit's own tooltip.module.css (an existing
   * component this port must not edit) declares no such rule, so `hidden`
   * alone would not actually hide it here. Conditionally mounting the
   * `Tooltip` wrapper achieves the same visible behavior without that gap.
   */
  tooltip?: SidebarMenuButtonTooltip;
}

export function SidebarMenuButton({
  render,
  isActive = false,
  variant,
  size,
  tooltip,
  className,
  ...props
}: SidebarMenuButtonProps) {
  const { isMobile, state: sidebarState } = useSidebar();
  const showTooltip = tooltip != null && sidebarState === 'collapsed' && !isMobile;

  const button = useRender({
    defaultTagName: 'button',
    render: showTooltip ? <TooltipTrigger render={render} /> : render,
    // `state`/`stateAttributesMapping` (not a plain `data-active` prop,
    // which mergeProps's HTML-attribute typing has no index signature for)
    // is Base UI's own mechanism for reflecting a boolean as a bare
    // `data-active` attribute (see getStateAttributesProps: `true` becomes
    // `''`, `false` is omitted entirely) — same utility item.tsx uses, just
    // NOT suppressed here: unlike Item's variant/size (fully expressed by
    // the CVA class already), `data-active` is the actual mechanism
    // sidebar.module.css's `.menuButton[data-active]` selector reads.
    state: { active: isActive },
    // While the rail is collapsed the label is hidden and a string tooltip
    // is the only text left, so it names the button (axe `button-name`);
    // an `aria-label` the caller passes wins.
    props: mergeProps<'button'>(
      {
        className: sidebarMenuButtonVariants({ variant, size, className }),
        'aria-label': showTooltip && typeof tooltip === 'string' ? tooltip : undefined,
      },
      props,
    ),
  });

  if (!showTooltip) {
    return button;
  }

  const content: TooltipContentProps = typeof tooltip === 'string' ? { children: tooltip } : tooltip;

  return (
    <Tooltip>
      {button}
      <TooltipContent side="right" align="center" {...content} />
    </Tooltip>
  );
}

export { sidebarMenuButtonVariants };

export interface SidebarMenuActionProps extends useRender.ComponentProps<'button'> {
  /** Only paint on hover/focus-within of the parent `SidebarMenuItem` (or
   * while `aria-expanded`) instead of always-visible. @default false */
  showOnHover?: boolean;
}

export function SidebarMenuAction({ className, render, showOnHover = false, ...props }: SidebarMenuActionProps) {
  return useRender({
    defaultTagName: 'button',
    render,
    props: mergeProps<'button'>(
      { className: cx(styles.menuAction, showOnHover && styles.menuActionShowOnHover, className) },
      props,
    ),
  });
}

export type SidebarMenuBadgeProps = ComponentProps<'div'>;

export function SidebarMenuBadge({ className, ...props }: SidebarMenuBadgeProps) {
  return <div className={cx(styles.menuBadge, className)} {...props} />;
}

export interface SidebarMenuSkeletonProps extends ComponentProps<'div'> {
  /** Renders a leading icon-shaped placeholder alongside the text one. @default false */
  showIcon?: boolean;
}

// Spreads a string over the 50-89% width band the skeleton rows vary
// across. FNV-1a: a few lines, no dependency, and well-enough distributed
// that neighbouring `useId` values (which differ by one character) land on
// visibly different widths instead of a near-repeat.
function widthFromKey(key: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return 50 + (Math.abs(hash) % 40);
}

export function SidebarMenuSkeleton({ className, showIcon = false, style, ...props }: SidebarMenuSkeletonProps) {
  // Upstream rolls this width with `Math.random()` in a lazy state
  // initializer. That varies the rows (the point — a column of identical
  // bars reads as one repeated tile, not as loading content) but renders
  // a different number on the server than on the client, so the width
  // lands in the hydration diff. `useId` is the deterministic source of
  // the same per-row variety: React guarantees the same value for the
  // same position in the tree on both sides of hydration, and it differs
  // between sibling rows, which is all the width needs from it.
  const width = `${widthFromKey(useId())}%`;
  return (
    <div className={cx(styles.menuSkeleton, className)} style={style} {...props}>
      {showIcon && <Skeleton className={styles.menuSkeletonIcon} />}
      <Skeleton
        className={styles.menuSkeletonText}
        style={{ '--skeleton-width': width } as CSSProperties}
      />
    </div>
  );
}

export type SidebarMenuSubProps = ComponentProps<'ul'>;

export function SidebarMenuSub({ className, ...props }: SidebarMenuSubProps) {
  return <ul className={cx(styles.menuSub, className)} {...props} />;
}

export type SidebarMenuSubItemProps = ComponentProps<'li'>;

export function SidebarMenuSubItem({ className, ...props }: SidebarMenuSubItemProps) {
  return <li className={cx(styles.menuSubItem, className)} {...props} />;
}

const sidebarMenuSubButtonVariants = cva(styles.menuSubButton, {
  variants: {
    size: {
      sm: styles.subSizeSm,
      md: styles.subSizeMd,
    },
  },
  defaultVariants: {
    size: 'md',
  },
});

export interface SidebarMenuSubButtonProps
  extends useRender.ComponentProps<'a'>,
    VariantProps<typeof sidebarMenuSubButtonVariants> {
  isActive?: boolean;
}

export function SidebarMenuSubButton({
  render,
  size,
  isActive = false,
  className,
  ...props
}: SidebarMenuSubButtonProps) {
  return useRender({
    defaultTagName: 'a',
    render,
    // See SidebarMenuButton's identical comment on this same mechanism.
    state: { active: isActive },
    props: mergeProps<'a'>(
      { className: sidebarMenuSubButtonVariants({ size, className }) },
      props,
    ),
  });
}
