import * as React from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/utils/cn";

type SelectOption = {
  value: string;
  label: React.ReactNode;
  text: string;
  disabled: boolean;
};

export type SelectChangeEvent = {
  target: { value: string; name?: string };
};

export interface SelectProps {
  value?: string;
  onChange?: (event: SelectChangeEvent) => void;
  children?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
  name?: string;
  id?: string;
  "aria-label"?: string;
}

export const Select = React.forwardRef<HTMLButtonElement, SelectProps>(function Select(
  { value, onChange, children, className, disabled, title, name, id, "aria-label": ariaLabel },
  forwardedRef,
) {
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const [menuStyle, setMenuStyle] = React.useState<React.CSSProperties>({});
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const listboxId = React.useId();

  const options = React.useMemo<SelectOption[]>(() => {
    return React.Children.toArray(children)
      .filter(
        (
          child,
        ): child is React.ReactElement<{
          value?: string | number;
          disabled?: boolean;
          children?: React.ReactNode;
        }> => React.isValidElement(child),
      )
      .map((child, index) => {
        const rawValue = child.props.value;
        const optionValue = rawValue == null ? String(index) : String(rawValue);
        const label = child.props.children;
        const text =
          typeof label === "string" || typeof label === "number"
            ? String(label)
            : optionValue;
        return {
          value: optionValue,
          label,
          text,
          disabled: Boolean(child.props.disabled),
        };
      });
  }, [children]);

  const selectedIndex = options.findIndex((option) => option.value === (value ?? ""));
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  const setTriggerRef = (node: HTMLButtonElement | null) => {
    triggerRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const computePosition = React.useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const desiredHeight = Math.min(options.length * 34 + 10, 288);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp = spaceBelow < desiredHeight && spaceAbove > spaceBelow;
    const width = Math.min(
      Math.max(rect.width, 200),
      Math.max(160, window.innerWidth - 16),
    );
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - width - 8),
    );
    const maxHeight = Math.max(120, Math.min(288, openUp ? spaceAbove : spaceBelow));

    setMenuStyle({
      position: "fixed",
      left,
      width,
      maxHeight,
      top: openUp ? undefined : rect.bottom + 4,
      bottom: openUp ? window.innerHeight - rect.top + 4 : undefined,
      zIndex: 55,
    });
  }, [options.length]);

  React.useLayoutEffect(() => {
    if (open) computePosition();
  }, [open, computePosition]);

  React.useEffect(() => {
    if (!open) return;
    const onScroll = () => computePosition();
    const onResize = () => computePosition();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, computePosition]);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("keydown", onEscape, true);
    return () => document.removeEventListener("keydown", onEscape, true);
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, selectedIndex]);

  React.useEffect(() => {
    if (!open || activeIndex < 0) return;
    menuRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const commit = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange?.({ target: { value: option.value, name } });
    setOpen(false);
    triggerRef.current?.focus();
  };

  const move = (delta: number) => {
    if (options.length === 0) return;
    let next = activeIndex >= 0 ? activeIndex : selectedIndex >= 0 ? selectedIndex : 0;
    for (let step = 0; step < options.length; step += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) break;
    }
    setActiveIndex(next);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!open) {
          setOpen(true);
          setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
        } else {
          move(event.key === "ArrowDown" ? 1 : -1);
        }
        break;
      }
      case "Enter":
      case " ": {
        event.preventDefault();
        if (open) {
          commit(activeIndex >= 0 ? activeIndex : selectedIndex);
        } else {
          setOpen(true);
          setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
        }
        break;
      }
      case "Escape": {
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
        break;
      }
      case "Tab": {
        if (open) setOpen(false);
        break;
      }
      case "Home": {
        if (open) {
          event.preventDefault();
          setActiveIndex(0);
        }
        break;
      }
      case "End": {
        if (open) {
          event.preventDefault();
          setActiveIndex(Math.max(0, options.length - 1));
        }
        break;
      }
      default:
        break;
    }
  };

  return (
    <>
      <button
        ref={setTriggerRef}
        type="button"
        role="combobox"
        id={id}
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={
          open && activeIndex >= 0 ? optionId(activeIndex) : undefined
        }
        onClick={() => {
          if (!disabled) setOpen((current) => !current);
        }}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (menuRef.current?.contains(event.relatedTarget as Node)) return;
          setOpen(false);
        }}
        className={cn(
          "flex h-9.5 w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface-1 px-3 text-left text-sm text-foreground shadow-inner outline-none transition-colors hover:border-border-strong focus:border-accent/60 focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:opacity-50",
          open && "border-accent/60 ring-2 ring-accent/15",
          className,
        )}
      >
        <span
          className={cn("min-w-0 truncate", selected ? "text-foreground" : "text-subtle")}
          title={selected?.text}
        >
          {selected?.label ?? ""}
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-subtle transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>

      {open
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel ?? title}
              style={menuStyle}
              onMouseDown={(event) => event.preventDefault()}
              className="scrollbar animate-in overflow-y-auto rounded-lg border border-border-strong bg-background-elevated p-1 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.7)]"
            >
              {options.map((option, index) => {
                const isSelected = index === selectedIndex;
                const isActive = index === activeIndex;
                return (
                  <div
                    key={option.value}
                    id={optionId(index)}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={option.disabled || undefined}
                    data-index={index}
                    title={option.text}
                    onMouseEnter={() => {
                      if (!option.disabled) setActiveIndex(index);
                    }}
                    onClick={() => commit(index)}
                    className={cn(
                      "flex cursor-default items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm transition-colors",
                      isActive
                        ? "bg-surface-2 text-foreground"
                        : "text-muted-foreground",
                      isSelected && "text-foreground",
                      option.disabled && "cursor-not-allowed opacity-45",
                    )}
                  >
                    <span className="min-w-0 truncate">{option.label}</span>
                    {isSelected ? (
                      <Check className="size-3.5 shrink-0 text-accent" />
                    ) : null}
                  </div>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
});
Select.displayName = "Select";
