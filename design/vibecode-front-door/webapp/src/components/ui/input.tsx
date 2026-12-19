import * as React from "react";

import { cn } from "@/lib/utils";

// Goal UI text input: a control edge, 6px corners, 48px on phones and 44px on
// desktop. Focus is the global ink ring; an invalid field says so in text
// beside it (aria-invalid), never with a coloured fill.
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-12 w-full min-w-0 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink placeholder:text-g-ink-3 gdesk:h-11",
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export { Input };
