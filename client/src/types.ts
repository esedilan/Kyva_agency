import type { Profile, SessionUser, Subscription } from "./ui";
import type { Lang, ThemePref } from "./i18n";

export type { Lang, ThemePref };

export type Route =
  | { name: "home" }
  | { name: "aimatch" }
  | { name: "stories" }
  | { name: "story"; storyId: number }
  | { name: "explore"; query?: string; category?: string; subcategory?: string; focus?: "professionals" }
  | { name: "professional"; profileId: number }
  | { name: "requests"; category?: string }
  | { name: "request"; requestId: number }
  | { name: "contests" }
  | { name: "contest"; contestId: number }
  | { name: "publishContest" }
  | { name: "publish" }
  | { name: "publishProject" }
  | { name: "plans" }
  | { name: "support" }
  | { name: "contact" }
  | { name: "guarantee" }
  | { name: "terms" }
  | { name: "help" }
  | { name: "login" }
  | { name: "suspended"; userId: number }
  | { name: "ban-appeal" }
  | { name: "forgot" }
  | { name: "admin-login" }
  | { name: "superadmin-login" }
  | { name: "superadmin" }
  | { name: "register" }
  | { name: "dashboard" }
  | { name: "chat"; conversationId?: number }
  | { name: "contracts"; contractId?: number }
  | { name: "payments" }
  | { name: "wallet" }
  | { name: "accounting" }
  | { name: "billing" }
  | { name: "favorites" }
  | { name: "notifications" }
  | { name: "membership" }
  | {
      name: "checkout";
      kind: "contract" | "plan";
      contractId?: number;
      plan?: "client" | "professional" | "company";
      title: string;
      amount: number;
    }
  | { name: "profileEdit" }
  | { name: "verification" }
  | { name: "apiKeys" }
  | { name: "apiDocs" }
  | { name: "bookings" }
  | { name: "admin" }
  | { name: "account" };

export interface Shell {
  user: SessionUser | null;
  profile: Profile | null;
  subscriptions: Subscription[];
  mode: "client" | "professional";
  setMode: (m: "client" | "professional") => void;
  go: (r: Route) => void;
  /** Returns true when signed in; otherwise routes to login and returns false. */
  requireAuth: () => boolean;
  setUser: (u: SessionUser | null, sessionToken?: string) => void;
  hasPlan: (plan: "client" | "professional" | "company") => boolean;
  top: () => void;
  /** Appearance preference: auto follows the OS; persisted + account-synced. */
  theme: ThemePref;
  setTheme: (p: ThemePref) => void;
  /** UI language: es (default) or en; persisted + account-synced. */
  lang: Lang;
  setLang: (l: Lang) => void;
  /** True while the header account hub is open. Floating detail actions
   * read it so they can withdraw completely instead of covering the
   * hub's lower rows (language controls and logout). */
  accountMenuOpen: boolean;
}
