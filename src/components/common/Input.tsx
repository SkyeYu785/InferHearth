import * as React from "react";
import { cn } from "@/utils/cn";
import { InfoTooltip } from "./Tooltip";

export const inputClass =
  "flex h-9.5 w-full rounded-lg border border-border bg-surface-1 px-3 text-sm text-foreground shadow-inner outline-none transition-colors placeholder:text-subtle focus:border-accent/60 focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:opacity-50";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(inputClass, className)} {...props} />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(inputClass, "min-h-24 resize-y py-2.5 leading-relaxed", className)}
    {...props}
  />
));
Textarea.displayName = "Textarea";

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="mb-1.5 flex min-h-4 items-center gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {hint ? <InfoTooltip content={hint} /> : null}
      </div>
      {children}
    </div>
  );
}
