import { Slider as SliderPrimitive } from "@base-ui/react/slider"

import { cn } from "../utils"

function Slider({
  className,
  defaultValue,
  thumbLabel,
  value,
  ...props
}: SliderPrimitive.Root.Props & { thumbLabel?: string }) {
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      className={cn(
        "relative flex w-full touch-none items-center select-none data-disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SliderPrimitive.Control data-slot="slider-control" className="flex w-full items-center">
        <SliderPrimitive.Track
          data-slot="slider-track"
          className="relative h-1 w-full grow overflow-hidden rounded-full bg-muted"
        >
          <SliderPrimitive.Indicator
            data-slot="slider-indicator"
            className="absolute h-full bg-primary"
          />
          <SliderPrimitive.Thumb
            getAriaLabel={thumbLabel ? () => thumbLabel : undefined}
            data-slot="slider-thumb"
            className="relative block size-3 shrink-0 rounded-full border border-ring bg-white ring-ring-a50 transition-[color,box-shadow] select-none after:absolute after:-inset-2 hover:ring-3 focus-visible:ring-3 focus-visible:outline-hidden active:ring-3 disabled:pointer-events-none disabled:opacity-50"
          />
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}

export { Slider }
