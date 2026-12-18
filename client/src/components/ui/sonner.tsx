import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      style={
        {
          "--normal-bg": "var(--g-surface)",
          "--normal-text": "var(--g-ink)",
          "--normal-border": "var(--g-control-edge)",
        } as React.CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster };
