import { ReactNode } from "react";

type BadgeVariant = "danger" | "warning" | "success" | "info" | "neutral";
type BadgeSize = "sm" | "md";

interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant;
  size?: BadgeSize;
  uppercase?: boolean;
  className?: string;
}

const variantStyles: Record<BadgeVariant, string> = {
  danger: "bg-red-100 text-red-700",
  warning: "bg-amber-100 text-amber-700",
  success: "bg-green-100 text-green-700",
  info: "bg-blue-100 text-blue-700",
  neutral: "bg-gray-100 text-gray-600",
};

const sizeStyles: Record<BadgeSize, string> = {
  sm: "px-1.5 py-0.5 text-xs",
  md: "px-2 py-1 text-sm",
};

export function Badge({
  children,
  variant = "neutral",
  size = "sm",
  uppercase = false,
  className = "",
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center font-medium rounded ${variantStyles[variant]} ${sizeStyles[size]} ${uppercase ? "uppercase" : ""} ${className}`}
    >
      {children}
    </span>
  );
}
