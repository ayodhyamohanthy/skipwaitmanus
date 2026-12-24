import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LandingMotion } from "@/hooks/useLandingMotion";
import { copy } from "@/lib/copy";

/**
 * Anything that keeps moving by itself needs a way to stop it. One quiet icon
 * button; where nothing moves (reduced motion, data saver) there is none.
 */
export function MotionToggle({ motion }: { motion: LandingMotion }) {
  if (motion.state === "off") return null;
  const running = motion.state === "running";
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={running ? copy.globe.pause : copy.globe.resume}
      aria-pressed={!running}
      onClick={motion.toggle}
      data-testid="motion-toggle"
      className="shrink-0 text-g-ink-2"
    >
      {running ? <Pause aria-hidden="true" strokeWidth={1.75} /> : <Play aria-hidden="true" strokeWidth={1.75} />}
    </Button>
  );
}
