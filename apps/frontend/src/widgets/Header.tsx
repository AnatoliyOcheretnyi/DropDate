"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { webQueryKeys } from "../shared/api/queryKeys";
import { copy } from "../shared/lib/strings";
import { useAuth } from "../shared/state/auth";
import { useNotifications } from "../features/notifications/hooks/useNotifications";
import type { NotificationItem } from "../features/notifications/types/notifications";
import {
  formatNotificationDate,
  formatNotificationTitle,
  notificationRoute,
} from "../features/notifications/lib/presentation";
import { BrandMark } from "../shared/ui/BrandMark";
import { CoverImage } from "../shared/ui/CoverImage";
import { AuthModal } from "./AuthModal";
import { HeaderSearch } from "./HeaderSearch";
import { ProfileMenu } from "./ProfileMenu";
import { SearchOverlay } from "./SearchOverlay";

type Props = {
  savedCount: number;
};

// Only a real section is marked: "page" on the section itself, "true" below it.
function sectionCurrent(pathname: string | null, href: string) {
  if (pathname === href) {
    return "page" as const;
  }
  return href !== "/" && pathname?.startsWith(`${href}/`) ? ("true" as const) : undefined;
}

const desktopLinks = [
  { href: "/calendar", label: "Премʼєри" },
  { href: "/mood", label: "Підібрати фільм" },
  { href: "/world", label: "Світ кіно" },
  { href: "/games", label: "Ігри" },
  { href: "/saved", label: "Мій список" },
];

const mobileLinks = [
  {
    href: "/",
    label: "Головна",
    icon: <path d="M3 11.2 12 4l9 7.2V21h-6v-6H9v6H3v-9.8Z" fill="currentColor" />,
  },
  {
    href: "/calendar",
    label: "Премʼєри",
    icon: (
      <path
        d="M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V2Zm12 8H5v10h14V10Z"
        fill="currentColor"
      />
    ),
  },
  {
    href: "/mood",
    label: "Підбір",
    icon: (
      <path
        d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16ZM8.5 9.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm7 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3ZM7.6 14.4a5.5 5.5 0 0 0 8.8 0l1.6 1.2a7.5 7.5 0 0 1-12 0l1.6-1.2Z"
        fill="currentColor"
      />
    ),
  },
  {
    href: "/games",
    label: "Ігри",
    icon: (
      <path
        d="M7 6h10a6 6 0 0 1 6 6v2.5a3.5 3.5 0 0 1-6.3 2.1L15.5 15h-7l-1.2 1.6A3.5 3.5 0 0 1 1 14.5V12a6 6 0 0 1 6-6Zm0 3v1.5H5.500v2H7V14h2v-1.500h1.500v-2H9V9H7Zm9 0a1.2 1.2 0 1 0 0 2.4A1.2 1.2 0 0 0 16 9Zm2.500 3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Z"
        fill="currentColor"
      />
    ),
  },
  {
    href: "/saved",
    label: "Список",
    icon: <path d="M6 3h12a2 2 0 0 1 2 2v16l-8-4-8 4V5a2 2 0 0 1 2-2Z" fill="currentColor" />,
  },
];

export function Header({ savedCount }: Props) {
  const { user, isLoading: authLoading, logout } = useAuth();
  const showAuthLoading = authLoading && !user;
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const {
    items: notifications,
    unreadCount,
    isLoading: notificationsLoading,
    refresh: refreshNotifications,
    markAllRead,
  } = useNotifications();
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const closeSearch = useCallback(() => setIsSearchOpen(false), []);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const notificationsRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const profileButtonRef = useRef<HTMLButtonElement | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();

  useEffect(() => {
    setIsSearchOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!isNotificationsOpen) {
      return;
    }
    const handleClick = (event: MouseEvent) => {
      if (!notificationsRef.current) {
        return;
      }
      if (event.target instanceof Node && notificationsRef.current.contains(event.target)) {
        return;
      }
      setIsNotificationsOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    return () => {
      document.removeEventListener("mousedown", handleClick);
    };
  }, [isNotificationsOpen]);

  useEffect(() => {
    if (!isProfileOpen) {
      return;
    }
    const handleClick = (event: MouseEvent) => {
      if (!profileRef.current) {
        return;
      }
      if (event.target instanceof Node && profileRef.current.contains(event.target)) {
        return;
      }
      setIsProfileOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    return () => {
      document.removeEventListener("mousedown", handleClick);
    };
  }, [isProfileOpen]);

  const handleNotificationsToggle = useCallback(async () => {
    if (!user) {
      return;
    }
    if (!isNotificationsOpen) {
      setIsNotificationsOpen(true);
      // Marking goes by the ids of the list, so the list must be fresh.
      const fresh = await refreshNotifications();
      if (fresh.unreadCount > 0) {
        await markAllRead();
      }
      return;
    }
    setIsNotificationsOpen(false);
  }, [isNotificationsOpen, markAllRead, refreshNotifications, user]);

  const handleProfileToggle = useCallback(() => {
    if (!user) {
      return;
    }
    setIsProfileOpen((prev) => !prev);
  }, [user]);

  // Esc and any menu action send focus back to the avatar, so the popover is
  // not a keyboard dead end.
  const handleProfileClose = useCallback(() => {
    setIsProfileOpen(false);
    profileButtonRef.current?.focus();
  }, []);

  const initials = `${(user?.email?.[0] || "U").toUpperCase()}${(
    user?.email?.[1] || ""
  ).toUpperCase()}`;

  const handleNotificationClick = useCallback(
    (item: NotificationItem) => {
      const route = notificationRoute(item);
      if (!route) {
        return;
      }
      setIsNotificationsOpen(false);
      router.push(route);
      if (item.eventType === "game_challenge") {
        void queryClient.invalidateQueries({
          queryKey: webQueryKeys.gameChallenges(user?.id ?? "guest"),
        });
        // Already on the hub: nothing mounts, so scroll to the block here.
        if (pathname === "/games") {
          document.getElementById("duels")?.scrollIntoView({ block: "start" });
        }
      }
    },
    [router, pathname, queryClient, user?.id]
  );

  return (
    <>
    <header className="site-header">
      <div className="site-header-inner">
        <div className="header-brand-cluster">
          <Link href="/" className="header-brand" aria-label={copy.appName}>
            <span className="brand-mark">
              <BrandMark className="brand-logo" size={44} />
            </span>
            <div className="brand-text">
              <span className="brand-title">{copy.appName}</span>
              <span className="brand-subtitle">{copy.tagline}</span>
            </div>
          </Link>
          {/* The brand links home; keep the five navigation slots for destinations. */}
          <nav className="header-nav" aria-label="Основна навігація">
            {desktopLinks.map((link) => {
              const current = sectionCurrent(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`header-nav-link${current ? " active" : ""}`}
                  aria-current={current}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="header-actions">
          <HeaderSearch />
          {/* Kept for narrow screens, where the inline field is hidden and this
              opens the full-screen overlay instead. */}
          <button
            type="button"
            className="header-icon header-icon--search"
            aria-label={copy.header.searchOpenLabel}
            aria-haspopup="dialog"
            aria-expanded={isSearchOpen}
            onClick={() => setIsSearchOpen(true)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm0-2a9 9 0 1 0 5.66 15.99l4.68 4.68 1.41-1.41-4.68-4.68A9 9 0 0 0 11 2Z"
                fill="currentColor"
              />
            </svg>
          </button>
          {!showAuthLoading && user && (
            <div className="notifications-shell" ref={notificationsRef}>
              <button
                type="button"
                className={`notifications-button${isNotificationsOpen ? " active" : ""}`}
                onClick={() => void handleNotificationsToggle()}
                aria-label="Сповіщення"
                aria-expanded={isNotificationsOpen}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M12 3a6 6 0 0 1 6 6v3.1l1.6 2.7a1 1 0 0 1-.86 1.5H5.26a1 1 0 0 1-.86-1.5l1.6-2.7V9a6 6 0 0 1 6-6Zm0 18a2.5 2.5 0 0 1-2.45-2h4.9A2.5 2.5 0 0 1 12 21Z"
                    fill="currentColor"
                  />
                </svg>
                {unreadCount > 0 && (
                  <span className="notifications-badge">{unreadCount}</span>
                )}
              </button>
              {isNotificationsOpen && (
                <div className="notifications-popover">
                  <div className="notifications-header">
                    <strong>Активність</strong>
                    {notificationsLoading ? (
                      <span className="notifications-hint">Оновлюємо…</span>
                    ) : (
                      <span className="notifications-hint">
                        {unreadCount > 0 ? `Нових: ${unreadCount}` : "Все прочитано"}
                      </span>
                    )}
                  </div>
                  {notifications.length === 0 ? (
                    <div className="notifications-empty">
                      Поки тихо — нові релізи зʼявляться тут.
                    </div>
                  ) : (
                    <div className="notifications-list">
                      {notifications.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`notification-item${item.readAt ? "" : " unread"}`}
                          onClick={() => handleNotificationClick(item)}
                        >
                          <div className="notification-media">
                            {item.posterUrl ? (
                              <CoverImage
                                src={item.posterUrl}
                                alt=""
                                sizes="46px"
                                ariaHidden
                              />
                            ) : (
                              <span>{item.title.slice(0, 1)}</span>
                            )}
                          </div>
                          <div className="notification-body">
                            <div className="notification-title">
                              {formatNotificationTitle(item)}
                            </div>
                            <div className="notification-meta">
                              <span>{item.title}</span>
                              {item.releaseDate ? (
                                <span>{formatNotificationDate(item.releaseDate)}</span>
                              ) : null}
                            </div>
                            {item.episodeName ? (
                              <div className="notification-episode">
                                {item.episodeName}
                              </div>
                            ) : null}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {showAuthLoading ? (
            <div className="header-auth-skeleton" aria-hidden="true" />
          ) : !user ? (
            <button
              type="button"
              className="header-link header-auth"
              onClick={() => setIsAuthOpen(true)}
              disabled={authLoading}
            >
              {copy.auth.signIn}
            </button>
          ) : (
            <div className="header-profile-shell" ref={profileRef}>
              <button
                type="button"
                ref={profileButtonRef}
                className={`profile-button${isProfileOpen ? " active" : ""}`}
                onClick={handleProfileToggle}
                aria-label={copy.auth.profile}
                aria-expanded={isProfileOpen}
                aria-haspopup="menu"
              >
                <span className="profile-initials">{initials}</span>
              </button>
              {isProfileOpen && (
                <ProfileMenu
                  email={user.email}
                  username={user.username}
                  initials={initials}
                  savedCount={savedCount}
                  isSuperuser={user.isSuperuser}
                  onClose={handleProfileClose}
                  onSignOut={logout}
                />
              )}
            </div>
          )}
        </div>
      </div>
      <AuthModal isOpen={isAuthOpen} initialMode="login" onClose={() => setIsAuthOpen(false)} />
    </header>
      {/* Outside the header: a filtered or sticky parent would capture the
          fixed position and pull the bar to the top of the screen. */}
      <nav className="mobile-nav" aria-label="Мобільна навігація">
        {mobileLinks.map((link) => {
          const current = sectionCurrent(pathname, link.href);
          return (
            <Link
              key={link.href}
              href={link.href}
              className={current ? "active" : undefined}
              aria-current={current}
            >
              <span className="mobile-nav-icon">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  {link.icon}
                </svg>
                {link.href === "/saved" && savedCount > 0 ? <b>{savedCount}</b> : null}
              </span>
              <span>{link.label}</span>
            </Link>
          );
        })}
      </nav>
      {isSearchOpen ? <SearchOverlay onClose={closeSearch} /> : null}
    </>
  );
}
