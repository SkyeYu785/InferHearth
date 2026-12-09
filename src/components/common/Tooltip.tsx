import * as React from "react";
import { createPortal } from "react-dom";
import { CircleHelp } from "lucide-react";
import { cn } from "@/utils/cn";
import { useI18n } from "@/i18n/useI18n";

/**
 * A small info icon that reveals supporting text on hover or keyboard focus.
 *
 * The tooltip renders in a portal so scrollable dialogs do not clip it, and it
 * opens above the trigger when it fits, otherwise below.
 */
export function InfoTooltip({
  content,
  label,
  className,
}: {
  content: React.ReactNode;
  label?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [style, setStyle] = React.useState<React.CSSProperties>({
    position: "fixed",
    left: 0,
    top: 0,
    visibility: "hidden",
  });
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const tooltipRef = React.useRef<HTMLDivElement>(null);
  const tooltipId = React.useId();

  const position = React.useCallback(() => {
    const trigger = triggerRef.current;
    const tooltip = tooltipRef.current;
    if (!trigger || !tooltip) return;

    const rect = trigger.getBoundingClientRect();
    const gap = 6;
    const width = Math.min(280, window.innerWidth - 16);
    // Apply the final width before measuring so wrapped height matches what is shown.
    tooltip.style.width = `${width}px`;
    const height = tooltip.offsetHeight;
    const left = Math.min(
      Math.max(8, rect.left + rect.width / 2 - width / 2),
      window.innerWidth - width - 8,
    );
    const openUp = rect.top - height - gap >= 8;
    const top = openUp
      ? rect.top - height - gap
      : Math.min(rect.bottom + gap, window.innerHeight - height - 8);

    setStyle({
      position: "fixed",
      left,
      top,
      width,
      zIndex: 60,
      visibility: "visible",
    });
  }, []);

  React.useLayoutEffect(() => {
    if (!open) return;
    position();
  }, [open, position, content]);

  React.useEffect(() => {
    if (!open) return;

    const onScroll = () => position();
    const onResize = () => position();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };

    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, position]);

  const accessibleLabel =
    label ?? (typeof content === "string" ? content : t("common.moreInfo"));

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={accessibleLabel}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className={cn(
          "inline-flex size-4 shrink-0 items-center justify-center rounded-full text-subtle outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-accent/40",
          className,
        )}
      >
        <CircleHelp className="size-3.5" aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={tooltipRef}
              id={tooltipId}
              role="tooltip"
              style={style}
              className="pointer-events-none animate-in rounded-lg border border-border-strong bg-background-elevated px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground shadow-lg"
            >
              {content}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
