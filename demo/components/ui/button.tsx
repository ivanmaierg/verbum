// The shadcn/ui Button, restyled to verbum's terminal look. An action is a
// row of the screen, not a web button: no radius, no shadow, the monospace
// font. The active row is inverted in the signal color (the `.row` rules in
// app/globals.css). It is still a real button or link: it works with a
// mouse, with touch and with a screen reader.

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva("row", {
  variants: {
    variant: {
      // A row of a list of actions.
      row: "",
      // A row that names a danger (end a session): the rubric color until it is active.
      danger: "text-rubric data-[active=true]:text-background hover:text-background focus-visible:text-background",
    },
  },
  defaultVariants: { variant: "row" },
});

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  // Render the child (a link) with the row's look.
  asChild?: boolean;
  // The row the arrow keys are on.
  active?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, asChild = false, active = false, children, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        data-slot="button"
        data-active={active}
        className={cn(buttonVariants({ variant }), className)}
        {...(asChild ? {} : { type: "button" as const })}
        {...props}
      >
        {children}
      </Comp>
    );
  },
);
Button.displayName = "Button";

export { buttonVariants };
