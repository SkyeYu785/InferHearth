import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button, type ButtonProps } from "./Button";
import { copyText } from "@/utils/format";
import { toast } from "@/app/store/useToastStore";
import { useI18n } from "@/i18n/useI18n";

export function CopyButton({
  value,
  label,
  size = "icon-sm",
  variant = "ghost",
  className,
}: {
  value: string;
  label?: string;
  size?: ButtonProps["size"];
  variant?: ButtonProps["variant"];
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const { t } = useI18n();
  const onCopy = async () => {
    try {
      await copyText(value);
      setCopied(true);
      toast.success(t("toast.copyOk"));
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error(t("errors.copyFailed"));
    }
  };
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      onClick={onCopy}
      title={label ?? t("common.copy")}
      aria-label={label ?? t("common.copy")}
    >
      {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
      {label ? <span>{copied ? t("common.copied") : label}</span> : null}
    </Button>
  );
}
