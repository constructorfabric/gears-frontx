'use client';

import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cva, cx, type VariantProps } from 'class-variance-authority';
import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type RefObject } from 'react';

import { Button, type ButtonProps } from '../button/button.js';
import styles from './attachment.module.css';

/*
 * A faithful port of shadcn/ui's base Attachment
 * (registry/bases/base/ui/attachment.tsx): a file/image attachment card
 * with media, metadata, upload state, and actions. No primitive to lean
 * on — the upload state machine (`state`) is plain data-attribute-driven
 * CSS, same shape as Message/Bubble, for every part EXCEPT the shimmer
 * below.
 *
 * Uses two utilities from this package's global stylesheet
 * (src/styles/utilities.css, imported alongside theme.css — see that
 * file's own header): `shimmer` on `AttachmentTitle` while uploading or
 * processing, and `scroll-fade-x` + `no-scrollbar` on `AttachmentGroup`'s
 * scroll track.
 *
 * Upstream drives the shimmer purely through a CSS ancestor selector
 * (`group-data-[state=processing]/attachment:shimmer`) with no extra prop
 * on `AttachmentTitle` at all. `shimmer` is a GLOBAL utility class, not a
 * CSS Modules class — there is no CSS-only way to conditionally attach an
 * unrelated global class name to a descendant based on an ancestor's data
 * attribute (a plain descendant selector can style `.attachmentTitle`
 * directly, but it cannot make that element also match every rule the
 * literal `.shimmer` class carries). Every other ancestor-state read
 * below (`AttachmentMedia`'s size/orientation/error styling,
 * `AttachmentDescription`'s error tint) stays pure CSS for exactly this
 * reason — only the shimmer needs it. React context carries the state
 * down to `AttachmentTitle` instead, so the API stays prop-free like
 * upstream — the consumer never re-passes `state` to a child part.
 */
const AttachmentStateContext = createContext<AttachmentProps['state']>('done');

const attachmentVariants = cva(styles.attachment, {
  variants: {
    size: {
      default: styles.sizeDefault,
      sm: styles.sizeSm,
      xs: styles.sizeXs,
    },
    orientation: {
      horizontal: styles.orientationHorizontal,
      vertical: styles.orientationVertical,
    },
  },
  defaultVariants: {
    size: 'default',
    orientation: 'horizontal',
  },
});

export interface AttachmentProps extends ComponentProps<'div'>, VariantProps<typeof attachmentVariants> {
  /**
   * The upload state. Drives styling (idle's dashed border, error's
   * destructive tint on the media/description) and `AttachmentTitle`'s
   * shimmer.
   * @default 'done'
   */
  state?: 'idle' | 'uploading' | 'processing' | 'error' | 'done';
}

/** The root attachment container. */
export function Attachment({
  className,
  state = 'done',
  size = 'default',
  orientation = 'horizontal',
  ...props
}: AttachmentProps) {
  return (
    <AttachmentStateContext.Provider value={state}>
      <div
        data-state={state}
        data-size={size}
        data-orientation={orientation}
        className={attachmentVariants({ size, orientation, className })}
        {...props}
      />
    </AttachmentStateContext.Provider>
  );
}

const attachmentMediaVariants = cva(styles.attachmentMedia, {
  variants: {
    variant: {
      icon: styles.variantIcon,
      image: styles.variantImage,
    },
  },
  defaultVariants: {
    variant: 'icon',
  },
});

export interface AttachmentMediaProps
  extends ComponentProps<'div'>, VariantProps<typeof attachmentMediaVariants> {}

/** The media slot for an icon or image preview. Sizes and tints itself off
 * the ancestor `Attachment`'s `size`/`orientation`/`state` via CSS — no
 * extra props needed. */
export function AttachmentMedia({ className, variant, ...props }: AttachmentMediaProps) {
  // cva's own VariantProps types this `| null` (a consumer can pass
  // `variant={null}` to explicitly reset to the default), which a default
  // parameter value alone doesn't absorb — only `undefined` does. cva reads
  // that null as "emit no variant class at all" while `data-variant` would
  // still be dropped by React, so the media slot would come out with neither
  // the default class nor the attribute. Resolved once here, same as
  // marker.tsx, so class and attribute always agree.
  const resolvedVariant = variant ?? 'icon';
  return (
    <div
      data-variant={resolvedVariant}
      className={attachmentMediaVariants({ variant: resolvedVariant, className })}
      {...props}
    />
  );
}

export type AttachmentContentProps = ComponentProps<'div'>;

/** Wraps the title and description. */
export function AttachmentContent({ className, ...props }: AttachmentContentProps) {
  return <div className={cx(styles.attachmentContent, className)} {...props} />;
}

export type AttachmentTitleProps = ComponentProps<'span'>;

/** The attachment name. Shimmers (via the global `shimmer` utility class —
 * see this file's own header) while the ancestor `Attachment`'s `state` is
 * `'uploading'` or `'processing'` — read from context, not a prop. */
export function AttachmentTitle({ className, ...props }: AttachmentTitleProps) {
  const state = useContext(AttachmentStateContext);
  return (
    <span
      className={cx(styles.attachmentTitle, (state === 'uploading' || state === 'processing') && 'shimmer', className)}
      {...props}
    />
  );
}

export type AttachmentDescriptionProps = ComponentProps<'span'>;

/** Secondary metadata such as the file type, size, or upload status. Picks
 * up the ancestor `Attachment`'s `error` tint via a CSS descendant
 * selector — no extra prop needed. */
export function AttachmentDescription({ className, ...props }: AttachmentDescriptionProps) {
  return <span className={cx(styles.attachmentDescription, className)} {...props} />;
}

export type AttachmentActionsProps = ComponentProps<'div'>;

/** A container for one or more actions, aligned to the end of the
 * attachment. */
export function AttachmentActions({ className, ...props }: AttachmentActionsProps) {
  return <div className={cx(styles.attachmentActions, className)} {...props} />;
}

export type AttachmentActionProps = ButtonProps;

/**
 * An action button. Renders the kit `Button` and accepts all of its props.
 *
 * DRIFT from upstream: shadcn's `AttachmentAction` defaults to
 * `size="icon-xs"` - a dedicated micro icon-only step this kit's `Button`
 * does not have.
 * `size="sm"` is the smallest step available; passing the glyph through
 * the `icon` slot is what squares the button and sizes the glyph: Button sets
 * its `[data-icon-only]` attribute and sizes the slot's svg for its
 * `icon` prop alone (button.tsx, button.module.css), while a glyph passed
 * as children renders as the label and the button stays a wide pill, so
 * the visual result is a slightly larger action button (32px) than
 * upstream's (24px), not a broken one.
 */
export function AttachmentAction({ className, variant, size = 'sm', ...props }: AttachmentActionProps) {
  return (
    <Button
      variant={variant ?? 'ghost'}
      size={size}
      className={cx(styles.attachmentAction, className)}
      {...props}
    />
  );
}

export type AttachmentTriggerProps = useRender.ComponentProps<'button'>;

/** A full-card overlay that activates the attachment — opens a link or
 * dialog while `AttachmentActions` stay independently clickable (it sits
 * behind them in the stacking order). Renders a `<button>` by default. */
export function AttachmentTrigger({ className, render, type, ...props }: AttachmentTriggerProps) {
  return useRender({
    defaultTagName: 'button',
    render,
    props: mergeProps<'button'>(
      {
        type: render ? type : (type ?? 'button'),
        className: cx(styles.attachmentTrigger, className),
      },
      props,
    ),
  });
}

export interface AttachmentGroupProps extends ComponentProps<'div'> {
  /**
   * Accessible name for the row (`role="group"` + `aria-label`). Announced
   * when keyboard focus lands on an overflowing row; without it the group
   * has no role and no name.
   */
  label?: string;
}

/*
 * The row hides its scrollbar, so while its attachments overflow it a
 * keyboard user needs the row itself as a tab stop to scroll it with the
 * arrow keys (WCAG 2.1.1), the same reason Table's scroll wrapper is one.
 * Unlike Table, the stop is held only while the content overflows, the way
 * Base UI's ScrollArea viewport does it: the usual composer row holds one or
 * two attachments that fit, and an unconditional stop would add an empty one
 * to every such row. Overflow is re-measured when the row or one of its
 * children resizes and when children come or go. A focused row keeps its
 * stop until it blurs. A `tabIndex` the caller passes always wins.
 *
 * `label` gives `role="group"`, not Table's `role="region"`: a message list
 * can hold many attachment rows, and a landmark per row would flood
 * landmark navigation.
 */
function useHorizontalOverflow(ref: RefObject<HTMLDivElement | null>): boolean {
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => setOverflowing(element.scrollWidth > element.clientWidth);
    measure();
    // Each observer is optional on its own: without ResizeObserver the row
    // still re-measures when children come or go.
    const resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    const observeChildren = () => {
      if (!resizeObserver) return;
      resizeObserver.disconnect();
      resizeObserver.observe(element);
      for (const child of element.children) resizeObserver.observe(child);
    };
    observeChildren();
    const mutationObserver =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(() => {
            observeChildren();
            measure();
          });
    mutationObserver?.observe(element, { childList: true });
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [ref]);
  return overflowing;
}

/*
 * A card focused with the keyboard has to sit whole inside the row. The
 * browser's own focus scrolling moves the least that makes the focused
 * element visible, and the row's mandatory snap then re-snaps to the
 * nearest snap position, which is an earlier card's start: the focused
 * card ends partly outside the row with the inline-end side of its focus
 * ring cut by the row's overflow. No declaration in the snapping layer
 * fixes this while the snap stays mandatory: scroll-padding and
 * scroll-margin move every snap position together, so the focused card's
 * own position stays one card pitch away while the visibility the focus
 * scroll restores is at most a gap wide, and the nearest snap position to
 * the focus scroll's destination is the previous card's whatever they
 * declare. So on keyboard focus the row scrolls the card onto its own
 * snap position inside a frame, where mandatory snapping holds it.
 *
 * The scroll follows the target's :focus-visible, read after the frame,
 * the same signal every kit focus ring keys on (attachment.module.css,
 * button.module.css): an ordinary pointer focus does not match it and
 * scrolls nothing, and a browser set to show a focus ring on every focus
 * scrolls the row on a pointer focus too, as it draws the ring. A target that lost focus before the frame (fast
 * tabbing) matches nothing and scrolls nothing.
 *
 * A card already whole inside the snapport (the scrollport reduced by the
 * scroll padding; the inset ring lies inside the card's own box) does not
 * move the row: the browser's focus scroll and the mandatory snap leave
 * such a card alone, and scrolling it to its snap position would drag a
 * neighbouring card out of view for no visibility gain. Only a card the
 * focus scroll left partly outside is taken to its snap position.
 *
 * A card wider than the snapport (a row narrower than the card's minimum
 * width) cannot sit whole anywhere, so the row keeps the focused control
 * inside the snapport instead: a control already inside does not move the
 * row, and one partly outside moves it by the least distance that brings
 * the control inside while the card still covers the whole snapport, a
 * position the mandatory snap keeps (CSS Scroll Snap 1, 6.2): the shift is
 * limited to the range in which the card covers the snapport, and a control
 * narrower than the snapport and inside the card fits the snapport
 * somewhere in that range. The row moves as far as it can scroll.
 * For a control wider than the snapport, such as the trigger that covers
 * the whole card, the card's start, counted in the row's direction (also
 * for a card with a `dir` of its own), goes onto the snapport's inline
 * start, as a fitting card's does. The width comparison allows one
 * pixel: the snapport comes from the row's integer client width and the
 * scale from its integer layout width, each rounded by up to half a pixel,
 * and a card whose fractional width fits the row's fractional snapport is a
 * fitting card.
 *
 * The scroll padding is read as the computed value gives it: a length in
 * px, or a percentage of the scrollport's width. Any other computed value,
 * such as a `calc()` that mixes a percentage with a length and so stays
 * unresolved, reads as 0.
 *
 * The destination is computed from the live boxes, never from a scrollLeft
 * sign convention, which engines disagree on in right-to-left rows: the
 * card's inline start (its right edge in RTL) is put onto the scrollport's
 * inline start plus the group's scroll-padding-inline start, the position
 * `scroll-snap-align: start` aims at. The delta from the current
 * scrollLeft is clamped to the reachable range, at most the scrollable
 * overflow away in either direction and sign-free, so the last cards,
 * whose snap position lies past the row's end, land on the row's end and
 * stay whole inside it.
 *
 * The scroll goes through scrollTo with an explicit behavior: instant
 * under prefers-reduced-motion, even when a consumer sets
 * `scroll-behavior: smooth` on the group, and `auto` otherwise. Per
 * CSSOM View, behavior `auto` performs the scroll with the element's own
 * computed scroll-behavior, which is exactly what a plain scrollLeft
 * assignment follows; the explicit `instant` is the only way to keep the
 * jump instant against a group that declares smooth scrolling, which a
 * scrollLeft assignment cannot override.
 */
function scrollPaddingPx(value: string, scrollportWidth: number): number {
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount)) return 0;
  if (value.endsWith('%')) return (amount * scrollportWidth) / 100;
  return value.endsWith('px') ? amount : 0;
}

function scrollFocusedCardToSnapPosition(group: HTMLDivElement, target: EventTarget): void {
  requestAnimationFrame(() => {
    if (!(target instanceof Element) || !target.matches(':focus-visible')) return;
    const card = Array.from(group.children).find(
      (child) => child.classList.contains(styles.attachment) && child.contains(target),
    );
    if (!card) return;
    const groupRect = group.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    // One coordinate system, layout pixels: the scroll delta is consumed by
    // `scrollTo`/`scrollLeft`, which count layout pixels, and the scrollport
    // bounds (`clientLeft`, `clientWidth`) and the computed scroll paddings
    // are layout sizes too. The card's and the group's rectangles report
    // what a transformed ancestor paints, so they are read as offsets from
    // the group's own box and divided by the scale the group's two sizes
    // yield -- the same ancestor scales both, so its factor is the ratio of
    // the group's visual border box to its layout one, the `offsetWidth` the
    // layout itself reports. The client size alone would answer wrong for
    // a classic vertical scrollbar beside the row, which the layout width
    // counts and the client width does not: the scrollbar would read as
    // scale and shrink every card box by the scrollbar's share. When either
    // width reads zero (nothing rendered, a `scaleX(0)` ancestor that keeps
    // the layout scrollport, jsdom among them) the coordinate conversion is
    // unavailable, so the row scrolls nothing.
    const layoutWidth = group.offsetWidth;
    if (groupRect.width === 0 || layoutWidth === 0) return;
    const scale = groupRect.width / layoutWidth;
    // The scrollport is the client box: the border box without the borders
    // and the scrollbar. The snapport is the scrollport reduced by the
    // scroll padding, the inline-start side on the reading direction's
    // start and the inline-end side on its end.
    const computed = getComputedStyle(group);
    const scrollportStart = group.clientLeft;
    const scrollportEnd = scrollportStart + group.clientWidth;
    const rtl = computed.direction === 'rtl';
    const paddingStart = scrollPaddingPx(computed.scrollPaddingInlineStart, group.clientWidth);
    const paddingEnd = scrollPaddingPx(computed.scrollPaddingInlineEnd, group.clientWidth);
    const snapportStart = rtl ? scrollportStart + paddingEnd : scrollportStart + paddingStart;
    const snapportEnd = rtl ? scrollportEnd - paddingStart : scrollportEnd - paddingEnd;
    // The card's edges in layout pixels, as distances from the group's own
    // border-box start.
    const cardStart = (cardRect.left - groupRect.left) / scale;
    const cardEnd = (cardRect.right - groupRect.left) / scale;
    const snapportWidth = snapportEnd - snapportStart;
    // A box's start, or its end in RTL, onto the snapport's inline start.
    const toInlineStart = (start: number, end: number) =>
      rtl ? end - snapportEnd : start - snapportStart;
    let delta: number;
    if (cardEnd - cardStart <= snapportWidth + 1) {
      // A card already whole inside the snapport does not move the row.
      if (cardStart >= snapportStart && cardEnd <= snapportEnd) return;
      delta = toInlineStart(cardStart, cardEnd);
    } else {
      // A card that cannot sit whole: the focused control stays inside the
      // snapport, read in the same layout pixels as the card.
      const targetRect = target.getBoundingClientRect();
      const targetStart = (targetRect.left - groupRect.left) / scale;
      const targetEnd = (targetRect.right - groupRect.left) / scale;
      if (targetStart >= snapportStart && targetEnd <= snapportEnd) return;
      if (targetEnd - targetStart > snapportWidth) delta = toInlineStart(cardStart, cardEnd);
      else delta = targetStart < snapportStart ? targetStart - snapportStart : targetEnd - snapportEnd;
      // The card keeps covering the snapport, so the mandatory snap keeps the position.
      delta = Math.max(cardStart - snapportStart, Math.min(cardEnd - snapportEnd, delta));
    }
    // The reachable scroll positions lie at most the scrollable overflow
    // away from the current one, whichever sign scrollLeft follows.
    const overflow = group.scrollWidth - group.clientWidth;
    group.scrollTo({
      left: group.scrollLeft + Math.max(-overflow, Math.min(overflow, delta)),
      top: group.scrollTop,
      // Instant under prefers-reduced-motion even against a group that
      // declares smooth scrolling; `auto` follows the group's own computed
      // scroll-behavior, which a plain scrollLeft assignment follows too.
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'auto',
    });
  });
}

/** Lays out attachments in a horizontally scrollable, snapping row with an
 * edge fade. Applies `scroll-fade-x` and `no-scrollbar` (this package's
 * global utilities, see this file's own header) directly, by class name,
 * alongside the module's own layout class. */
export function AttachmentGroup({ className, label, tabIndex, ref, ...props }: AttachmentGroupProps) {
  const groupRef = useRef<HTMLDivElement>(null);
  const overflowing = useHorizontalOverflow(groupRef);
  // Once focused, the row keeps its stop until it loses focus: dropping
  // tabindex from the focused element (an attachment removed, the viewport
  // widened) would send focus to the body and lose the user's place.
  const [focused, setFocused] = useState(false);
  return useRender({
    defaultTagName: 'div',
    ref: ref === undefined ? groupRef : [groupRef, ref],
    props: mergeProps<'div'>(
      {
        role: label === undefined ? undefined : 'group',
        'aria-label': label,
        tabIndex: tabIndex ?? (overflowing || focused ? 0 : undefined),
        onFocus: (event) => {
          if (event.target === event.currentTarget) {
            setFocused(true);
            return;
          }
          // currentTarget is the row the handler is attached to; reading it
          // here keeps the scroll off the render-time ref.
          scrollFocusedCardToSnapPosition(event.currentTarget, event.target);
        },
        onBlur: (event) => {
          if (event.target === event.currentTarget) setFocused(false);
        },
        className: cx(styles.attachmentGroup, 'scroll-fade-x', 'no-scrollbar', className),
      },
      props,
    ),
  });
}

export { attachmentMediaVariants, attachmentVariants };
