import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

// The shadcn helper: joins class names; a later Tailwind class wins.
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
