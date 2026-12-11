import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva } from "class-variance-authority";

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow hover:bg-primary/90",
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
        outline:
          "border border-input bg-transparent shadow-sm hover:bg-secondary/80 hover:text-foreground",
        secondary:
          "bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80",
        ai:
          "border border-ai/35 bg-ai/15 text-ai-foreground shadow-sm hover:border-ai/55 hover:bg-ai/25",
        subtle:
          "border border-white/[0.07] bg-white/[0.04] text-muted-foreground hover:border-white/[0.14] hover:bg-white/[0.08] hover:text-foreground",
        ghost: "hover:bg-white/[0.06] hover:text-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 px-3 text-xs",
        lg: "h-10 px-6",
        icon: "h-9 w-9",
      },
      shape: {
        standard: "rounded-md focus-visible:ring-1",
        pill: "min-h-11 min-w-11 rounded-full focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
      shape: "standard",
    },
  }
)

const Button = React.forwardRef(({ className, variant, size, shape, asChild = false, ...props }, ref) => {
  const Comp = asChild ? Slot : "button"
  return (
    (<Comp
      className={cn(buttonVariants({ variant, size, shape, className }))}
      ref={ref}
      {...props} />)
  );
})
Button.displayName = "Button"

export { Button, buttonVariants }
