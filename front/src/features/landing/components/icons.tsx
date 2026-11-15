import {
  BellRing,
  BookOpenCheck,
  ClipboardCheck,
  EyeOff,
  FileText,
  KeyRound,
  Layers,
  LockKeyhole,
  Megaphone,
  MessagesSquare,
  ShieldCheck,
  UserCheck,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";

import type { IconKey } from "../content";

/** Content refers to icons by key so `content.ts` stays free of runtime imports. */
export const LANDING_ICONS: Record<IconKey, LucideIcon> = {
  layers: Layers,
  key: KeyRound,
  userCheck: UserCheck,
  bell: BellRing,
  shield: ShieldCheck,
  eyeOff: EyeOff,
  lock: LockKeyhole,
  users: Users,
  video: Video,
  file: FileText,
  quiz: ClipboardCheck,
  assignment: BookOpenCheck,
  discussion: MessagesSquare,
  announcement: Megaphone,
};
