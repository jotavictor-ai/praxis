import React, { cloneElement, useId } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

export const selectClass = 'h-11 w-full min-w-0 rounded-xl border border-input bg-background px-3 text-base font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm';

export function Field({ label, children, className = '' }) {
  const id = useId();
  return <div className={'grid min-w-0 gap-1.5 text-sm font-medium ' + className}>
    <label htmlFor={id}>{label}</label>{cloneElement(children, { id })}
  </div>;
}

export default function ContentPanel({ title, description, close, children, scrollKey }) {
  return <Sheet open onOpenChange={open => { if (!open) close(); }}>
    <SheetContent className="flex h-[100dvh] w-full flex-col gap-0 bg-background p-0 sm:w-[min(36rem,94vw)] sm:max-w-xl [&>button]:flex [&>button]:size-11 [&>button]:items-center [&>button]:justify-center">
      <SheetHeader className="shrink-0 border-b border-border px-5 py-5 pr-20 text-left sm:px-6 sm:pr-20">
        <SheetTitle className="praxis-card-title break-words text-xl">{title}</SheetTitle>
        <SheetDescription className="text-sm">{description}</SheetDescription>
      </SheetHeader>
      <div key={scrollKey} className="praxis-hide-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-6">
        {children}
      </div>
    </SheetContent>
  </Sheet>;
}
