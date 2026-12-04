import { EndiamaLogo } from "@/presentation/components/brand/endiama-logo";

export default function Loading() {
  return (
    <div role="status" aria-label="A carregar" className="flex min-h-[70vh] flex-col items-center justify-center gap-6">
      <EndiamaLogo size="loading" className="animate-pulse" />
      <div className="size-10 animate-spin rounded-full border-2 border-brand-600/30 border-t-brand-600" />
    </div>
  );
}
