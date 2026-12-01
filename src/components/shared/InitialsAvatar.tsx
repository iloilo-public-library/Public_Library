"use client";

import { User } from "lucide-react";
import { cn } from "@/lib/utils";
import { getInitials } from "./initials";

export type AvatarSize = "sm" | "md" | "lg";

export interface InitialsAvatarProps {
  firstname?: string | null;
  lastname?: string | null;
  fullname?: string | null;
  size?: AvatarSize;
  decorative?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<AvatarSize, string> = {
  sm: "h-9 w-9 text-xs",
  md: "h-11 w-11 text-sm",
  lg: "h-14 w-14 text-base",
};

const ICON_SIZE_CLASSES: Record<AvatarSize, string> = {
  sm: "h-4 w-4",
  md: "h-5 w-5",
  lg: "h-6 w-6",
};

export function InitialsAvatar({
  firstname,
  lastname,
  fullname,
  size = "md",
  decorative = false,
  className,
}: InitialsAvatarProps) {
  const initials = getInitials(firstname, lastname, fullname);
  const resolvedName =
    fullname?.trim() ||
    [firstname?.trim(), lastname?.trim()].filter(Boolean).join(" ") ||
    "Member profile";

  return (
    <span
      {...(decorative
        ? { "aria-hidden": true }
        : { role: "img", "aria-label": resolvedName })}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full border border-accent/40 bg-gradient-to-br from-accent to-accent2 font-serif font-bold tracking-wide text-on-accent",
        SIZE_CLASSES[size],
        className
      )}
    >
      {initials ? (
        initials
      ) : (
        <User className={ICON_SIZE_CLASSES[size]} aria-hidden="true" />
      )}
    </span>
  );
}
