import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight, MoreHorizontal, type LucideIcon } from "lucide-react";
import { cn } from "../lib/cn";
import { useOverlayStack } from "./Modal";
import { IconButton } from "../primitives/IconButton";
import { Kbd } from "../primitives/Kbd";

export type MenuEntry =
  | {
      type: "item";
      key: string;
      label: string;
      icon?: LucideIcon;
      /** Shortcut shown as keycaps, right-aligned, e.g. `"Ctrl+Shift+F"`. */
      shortcut?: string;
      onSelect: () => void;
      danger?: boolean;
      disabled?: boolean;
    }
  | { type: "checkbox-item"; key: string; label: string; checked: boolean; shortcut?: string; onSelect: () => void; disabled?: boolean }
  | { type: "submenu"; key: string; label: string; icon?: LucideIcon; items: MenuEntry[] }
  | { type: "separator"; key: string }
  | { type: "label"; key: string; label: string };

const EDGE = 8;
const ITEMS = "[role=menuitem]:not([disabled]),[role=menuitemcheckbox]:not([disabled])";

export interface MenuProps {
  /** Viewport coordinates of the anchor point (cursor, or a trigger's corner). */
  x: number;
  y: number;
  items: MenuEntry[];
  onClose: () => void;
  /** `"end"`: the menu's right edge sits on `x` (a "⋯" button on the right). */
  align?: "start" | "end";
}

/** One menu engine for both right-click menus and "⋯" dropdowns: icons,
 * section labels, checkboxes, disabled items, one level of submenus, ↑/↓/→/←
 * keyboard navigation, clamped to the viewport, unfurls from its anchor
 * corner. Closes on Escape (top-most overlay only), outside click, scroll or
 * resize. Prefer `useContextMenu` / `DropdownMenu` over mounting it directly. */
export function Menu({ x, y, items, onClose, align = "start" }: MenuProps) {
  useOverlayStack(onClose);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; visible: boolean; maxHeight?: number }>({ left: x, top: y, visible: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Taller than the window: cap it and let it scroll.
    const room = window.innerHeight - 2 * EDGE;
    const height = Math.min(r.height, room);
    let left = align === "end" ? x - r.width : x;
    let top = y;
    left = Math.max(EDGE, Math.min(left, window.innerWidth - r.width - EDGE));
    if (top + height > window.innerHeight - EDGE) top = y - height >= EDGE ? y - height : Math.max(EDGE, window.innerHeight - height - EDGE);
    setPos({ left, top, visible: true, maxHeight: r.height > room ? room : undefined });
    // The menu itself takes the focus, not its first item: no row looks selected before ↓/↑ (a lone item looked boxed in).
    el.focus();
  }, [x, y, align]);

  useEffect(() => {
    // A scrolling list's own `scroll` doesn't bubble: only the capture phase sees it. The menu's own scroll keeps it open.
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-50"
        onMouseDown={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={ref}
        role="menu"
        tabIndex={-1}
        // shortcut: a scrolling menu clips its submenus (overflow), fine while long menus have none; upgrade to fixed-positioned submenus if one does.
        style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight, overflowY: pos.maxHeight ? "auto" : undefined, visibility: pos.visible ? "visible" : "hidden", transformOrigin: align === "end" ? "top right" : "top left" }}
        className="animate-menu-in fixed z-50 min-w-[200px] outline-none max-w-xs rounded-lg border border-border bg-surface p-1 shadow-float"
        onKeyDown={(e) => moveFocus(e, ref.current)}
      >
        <MenuItems items={items} onDone={onClose} />
      </div>
    </>,
    document.body,
  );
}

function moveFocus(e: React.KeyboardEvent, root: HTMLElement | null) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  // Only the items of the menu level the focus is in, not those of an open submenu.
  const list = [...(root?.querySelectorAll<HTMLElement>(ITEMS) ?? [])].filter((el) => el.closest("[role=menu]") === root);
  if (!list.length) return;
  e.preventDefault();
  e.stopPropagation();
  const i = list.indexOf(document.activeElement as HTMLElement);
  const next = e.key === "ArrowDown" ? (i + 1) % list.length : i <= 0 ? list.length - 1 : i - 1;
  list[next]?.focus();
}

/** How long an open submenu survives the pointer leaving it, so a diagonal move toward it
 * (across a sibling row or the gap) does not close it. Native menus use about the same. */
const SUBMENU_GRACE_MS = 300;

function MenuItems({ items, onDone }: { items: MenuEntry[]; onDone: () => void }) {
  // One open submenu per level; hovering changes it only after the grace delay (hover intent).
  const [openKey, setOpenKey] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later = (key: string | null) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpenKey(key), SUBMENU_GRACE_MS);
  };
  const hover = (key: string) => {
    clearTimeout(timer.current);
    if (openKey === null) setOpenKey(key);
    else if (openKey !== key) later(key);
  };
  const openNow = (key: string | null) => {
    clearTimeout(timer.current);
    setOpenKey(key);
  };
  return (
    <>
      {items.map((it) => {
        if (it.type === "separator") return <div key={it.key} role="separator" className="my-1 h-px bg-border" />;
        if (it.type === "label")
          return (
            <p key={it.key} className="px-3 pb-1 pt-1.5 text-xs text-text-muted">
              {it.label}
            </p>
          );
        if (it.type === "submenu")
          return (
            <Submenu
              key={it.key}
              entry={it}
              onDone={onDone}
              open={openKey === it.key}
              onHover={() => hover(it.key)}
              onLeave={() => later(null)}
              setOpen={(o) => openNow(o ? it.key : null)}
            />
          );
        const Icon = it.type === "item" ? it.icon : undefined;
        const danger = it.type === "item" && it.danger;
        return (
          <button
            key={it.key}
            type="button"
            role={it.type === "checkbox-item" ? "menuitemcheckbox" : "menuitem"}
            aria-checked={it.type === "checkbox-item" ? it.checked : undefined}
            disabled={it.disabled}
            onClick={() => {
              it.onSelect();
              onDone();
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm outline-none transition-colors duration-150 focus-visible:bg-surface-hover disabled:opacity-50",
              danger ? "text-danger hover:bg-danger/10" : "text-text hover:bg-surface-hover",
            )}
          >
            {it.type === "checkbox-item" && <span className="w-3 shrink-0 text-accent">{it.checked && <Check className="h-3 w-3" />}</span>}
            {Icon && <Icon className={cn("h-3.5 w-3.5 shrink-0", danger ? "text-danger" : "text-text-muted")} />}
            <span className={cn("truncate", it.shortcut && "flex-1")}>{it.label}</span>
            {it.shortcut && <Kbd keys={[it.shortcut]} className="ml-4 shrink-0" />}
          </button>
        );
      })}
    </>
  );
}

function Submenu({
  entry,
  onDone,
  open,
  onHover,
  onLeave,
  setOpen,
}: {
  entry: Extract<MenuEntry, { type: "submenu" }>;
  onDone: () => void;
  open: boolean;
  onHover: () => void;
  onLeave: () => void;
  setOpen: (open: boolean) => void;
}) {
  const itemRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<"right" | "left">("right");
  // Shift up so the panel stays in the window; taller than the window: capped, its list scrolls.
  const [shift, setShift] = useState<{ top: number; maxHeight?: number }>({ top: 0 });
  const Icon = entry.icon;

  useLayoutEffect(() => {
    if (!open) return setShift({ top: 0 }); // measured afresh, uncapped, on the next opening
    if (!itemRef.current || !panelRef.current) return;
    const item = itemRef.current.getBoundingClientRect();
    const { width, height } = panelRef.current.getBoundingClientRect();
    setSide(item.right + width > window.innerWidth - EDGE ? "left" : "right");
    const room = window.innerHeight - 2 * EDGE;
    const h = Math.min(height, room);
    setShift({ top: Math.max(EDGE, Math.min(item.top, window.innerHeight - EDGE - h)) - item.top, maxHeight: height > room ? room : undefined });
  }, [open]);

  const focusFirst = () => requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>(ITEMS)?.focus());

  return (
    <div ref={itemRef} className="relative" onMouseEnter={onHover} onMouseLeave={onLeave}>
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
          focusFirst();
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight") return;
          e.preventDefault();
          setOpen(true);
          focusFirst();
        }}
        className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm text-text outline-none transition-colors duration-150 hover:bg-surface-hover focus-visible:bg-surface-hover"
      >
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-text-muted" />}
        <span className="flex-1 truncate">{entry.label}</span>
        <ChevronRight className="h-3 w-3 shrink-0 text-text-muted" />
      </button>
      {open && (
        <div
          ref={panelRef}
          role="menu"
          style={{ top: shift.top }}
          className={cn(
            "absolute min-w-[180px] rounded-lg border border-border bg-surface shadow-float",
            // the before: strip covers the gap so the pointer never leaves the item on its way in
            side === "right"
              ? "left-full ml-1 before:absolute before:inset-y-0 before:-left-2 before:w-2 before:content-['']"
              : "right-full mr-1 before:absolute before:inset-y-0 before:-right-2 before:w-2 before:content-['']",
          )}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              itemRef.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus();
              return;
            }
            moveFocus(e, panelRef.current);
          }}
        >
          <div className="overflow-y-auto p-1" style={{ maxHeight: shift.maxHeight }}>
            <MenuItems items={entry.items} onDone={onDone} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Right-click menu: `onContextMenu={(e) => menu.open(e, items)}`, then render `menu.element`. */
export function useContextMenu() {
  const [state, setState] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  return {
    open: (e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation?: () => void }, items: MenuEntry[]) => {
      e.preventDefault();
      e.stopPropagation?.();
      setState({ x: e.clientX, y: e.clientY, items });
    },
    close: () => setState(null),
    element: state ? <Menu x={state.x} y={state.y} items={state.items} onClose={() => setState(null)} /> : null,
  };
}

export interface DropdownMenuProps {
  items: MenuEntry[];
  /** Accessible name of the default "⋯" trigger. */
  label?: string;
  /** Custom trigger: call `open` from its click handler. */
  trigger?: (open: (e: ReactMouseEvent<HTMLElement>) => void) => ReactNode;
  /** Which edge of the trigger the menu lines up with. */
  align?: "start" | "end";
  className?: string;
}

/** "⋯" overflow menu anchored under a trigger button. */
export function DropdownMenu({ items, label = "More actions", trigger, align = "end", className }: DropdownMenuProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const open = (e: ReactMouseEvent<HTMLElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setAt({ x: align === "end" ? r.right : r.left, y: r.bottom + 4 });
  };
  return (
    <>
      {trigger ? (
        trigger(open)
      ) : (
        <IconButton aria-label={label} onClick={open} className={className}>
          <MoreHorizontal />
        </IconButton>
      )}
      {at && <Menu x={at.x} y={at.y} items={items} onClose={() => setAt(null)} align={align} />}
    </>
  );
}
