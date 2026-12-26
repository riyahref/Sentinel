import { BookOpen, LayoutList, Settings, Siren } from "lucide-react";

export const PAGES = [
  { href: "/overview", label: "Overview", Icon: LayoutList, isCurrent: (path: string) => path.startsWith("/overview") || path.startsWith("/services") || path.startsWith("/issues") },
  { href: "/incidents", label: "Incidents", Icon: Siren, isCurrent: (path: string) => path.startsWith("/incidents") },
  { href: "/runbooks", label: "Runbooks", Icon: BookOpen, isCurrent: (path: string) => path.startsWith("/runbooks") },
  { href: "/settings", label: "Settings", Icon: Settings, isCurrent: (path: string) => path.startsWith("/settings") },
];
