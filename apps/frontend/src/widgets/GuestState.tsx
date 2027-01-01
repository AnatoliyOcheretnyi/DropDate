"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { AuthModal, type AuthReason } from "./AuthModal";

type Props = {
  title: string;
  /** 2 where the page already has its own h1. */
  headingLevel?: 1 | 2;
  text: string;
  /** What an account gives. */
  points?: string[];
  /** Something to do right now without an account; it takes the main button. */
  lead?: { href: string; label: string };
  reason?: AuthReason;
  /** What the guest already has, or an example. */
  children?: ReactNode;
};

/** What a page that needs an account tells a guest. */
export function GuestState({
  title,
  headingLevel = 1,
  text,
  points,
  lead,
  reason,
  children,
}: Props) {
  const [mode, setMode] = useState<"register" | "login" | null>(null);
  const Heading = headingLevel === 1 ? "h1" : "h2";

  return (
    <div className="guest-state">
      <section className="guest-state__card">
        <Heading>{title}</Heading>
        <p>{text}</p>
        {points ? (
          <ul>
            {points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        ) : null}
        <div className="guest-state__actions">
          {lead ? (
            <Link href={lead.href} className="guest-state__button guest-state__button--main">
              {lead.label}
            </Link>
          ) : null}
          <button
            type="button"
            className={`guest-state__button${lead ? "" : " guest-state__button--main"}`}
            onClick={() => setMode("register")}
          >
            Створити акаунт
          </button>
          <button type="button" className="guest-state__button" onClick={() => setMode("login")}>
            Увійти
          </button>
        </div>
      </section>
      {children}
      {/* Mounted per opening, so that it starts on the chosen form. */}
      {mode ? (
        <AuthModal isOpen initialMode={mode} reason={reason} onClose={() => setMode(null)} />
      ) : null}
    </div>
  );
}
