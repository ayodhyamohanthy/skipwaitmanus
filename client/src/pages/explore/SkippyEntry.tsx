// SKIPPY-surface (D-540): the seeker's entry into Skippy from a main screen. It renders
// only when the signed-in server says the account can use Skippy (D-153 zero dead links),
// and its sentence says what Skippy does and what it never does (D-153, D-323).
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { useSkippyAvailable } from "@/lib/skippyAccess";

export function SkippyEntry({ className }: { className?: string }) {
  const available = useSkippyAvailable();
  if (!available) return null;
  return (
    <p data-testid="skippy-entry" className={cn("text-pretty text-g-meta text-g-ink-2", className)}>
      <Link href="/skippy" className="inline-flex min-h-11 items-center font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink gdesk:min-h-0">
        Get help from Skippy
      </Link>
      <span className="text-g-ink-3">. It reads the job post and helps you write your referral request. Nothing sends without your yes.</span>
    </p>
  );
}
