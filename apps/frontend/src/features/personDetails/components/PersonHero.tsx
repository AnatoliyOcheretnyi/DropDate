"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Person, PersonRole } from "../../../shared/lib/release";
import type { ToastTone } from "../../../shared/hooks/useToasts";
import { PersonFollowControls } from "./PersonFollowControls";
import type { RoleFollow } from "../hooks/usePersonDetails";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { personRoleLabel } from "../../../shared/lib/personRoles";

type Props = {
  person: Person;
  activeRole: PersonRole;
  roleFollows: RoleFollow[];
  isAuthed: boolean;
  onBack: () => void;
  onToggleLikeFor: (role: PersonRole) => void;
  onToggleSubscribeFor: (role: PersonRole) => void;
  onToast: (message: string, tone: ToastTone, undo: () => void) => void;
};

const formatDate = (value?: string) => {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("uk-UA", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(parsed);
};

const computeAge = (birthday?: string, deathday?: string) => {
  if (!birthday) return null;
  const birth = new Date(birthday);
  if (Number.isNaN(birth.getTime())) return null;
  const end = deathday ? new Date(deathday) : new Date();
  let age = end.getFullYear() - birth.getFullYear();
  const m = end.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && end.getDate() < birth.getDate())) {
    age -= 1;
  }
  return age;
};

const roleLabel = (role: PersonRole) =>
  role === "director" ? "Режисер" : "Актор";

const isEnglishOnlyBio = (text: string) =>
  /[a-z]/i.test(text) && !/[а-яіїєґ]/i.test(text);

export function PersonHero({
  person,
  activeRole,
  roleFollows,
  isAuthed,
  onBack,
  onToggleLikeFor,
  onToggleSubscribeFor,
  onToast,
}: Props) {
  const [bioExpanded, setBioExpanded] = useState(false);
  const [isBioOverflowing, setIsBioOverflowing] = useState(false);
  const bioRef = useRef<HTMLParagraphElement>(null);

  const age = useMemo(
    () => computeAge(person.birthday, person.deathday),
    [person.birthday, person.deathday]
  );

  const bio = person.biography?.trim() || "";
  const isEnglishBio = bio ? isEnglishOnlyBio(bio) : false;

  useEffect(() => {
    if (!bio || !isEnglishBio) {
      setIsBioOverflowing(false);
      return;
    }
    if (bioExpanded) return;

    const el = bioRef.current;
    if (!el) {
      setIsBioOverflowing(false);
      return;
    }

    const measure = () => {
      setIsBioOverflowing(el.scrollHeight > el.clientHeight + 1);
    };

    measure();

    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener("resize", measure);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [bio, isEnglishBio, bioExpanded]);

  const isLongBio = bio.length > 360;
  const shownBio =
    bioExpanded || isEnglishBio || !isLongBio ? bio : `${bio.slice(0, 360)}…`;
  const showBioToggle = isEnglishBio
    ? isBioOverflowing || bioExpanded
    : isLongBio;
  const departmentLabel = person.knownForDepartment
    ? personRoleLabel({ department: person.knownForDepartment })
    : "";

  const links: { href: string; label: string }[] = [];
  if (person.instagram) {
    links.push({
      href: `https://instagram.com/${person.instagram}`,
      label: "Instagram",
    });
  }
  if (person.twitter) {
    links.push({ href: `https://x.com/${person.twitter}`, label: "X" });
  }
  if (person.imdbId) {
    links.push({
      href: `https://www.imdb.com/name/${person.imdbId}`,
      label: "IMDb",
    });
  }
  if (person.homepage) {
    links.push({ href: person.homepage, label: "Сайт" });
  }

  return (
    <section className="person-hero">
      <div className="person-hero__inner">
        <button type="button" className="details-back" onClick={onBack}>
          <span aria-hidden="true">←</span>
          Назад
        </button>

        <div className="person-hero__layout">
          <div className="person-hero__photo">
            {person.profileUrl ? (
              <CoverImage src={person.profileUrl} alt={person.name} sizes="(max-width: 700px) 45vw, 320px" priority />
            ) : (
              <span aria-hidden="true">{person.name.slice(0, 1)}</span>
            )}
          </div>

          <div className="person-hero__main">
            <span className="person-hero__role">{roleLabel(activeRole)}</span>
            <h1>{person.name}</h1>

            <div className="person-hero__facts">
              {person.birthday ? (
                <span>
                  {formatDate(person.birthday)}
                  {age !== null ? ` · ${age} р.` : ""}
                </span>
              ) : null}
              {person.placeOfBirth ? <span>{person.placeOfBirth}</span> : null}
              {departmentLabel ? <span>{departmentLabel}</span> : null}
            </div>

            {isAuthed ? (
              <PersonFollowControls
                activeRole={activeRole}
                roleFollows={roleFollows}
                onToggleLikeFor={onToggleLikeFor}
                onToggleSubscribeFor={onToggleSubscribeFor}
                onToast={onToast}
              />
            ) : null}

            {bio ? (
              <div className="person-hero__bio">
                {isEnglishBio ? (
                  <p className="person-hero__bio-note">
                    Біографія поки лише англійською
                  </p>
                ) : null}
                <p
                  ref={bioRef}
                  className={`person-hero__bio-text${
                    isEnglishBio && !bioExpanded
                      ? " person-hero__bio-text--clamped"
                      : ""
                  }`}
                >
                  {shownBio}
                </p>
                {showBioToggle ? (
                  <button
                    type="button"
                    className="person-hero__bio-toggle"
                    aria-expanded={bioExpanded}
                    onClick={() => setBioExpanded((prev) => !prev)}
                  >
                    {bioExpanded ? "Згорнути" : "Більше"}
                  </button>
                ) : null}
              </div>
            ) : null}

            {links.length ? (
              <div className="person-hero__links">
                {links.map((link) => (
                  <a
                    key={link.label}
                    href={link.href}
                    target="_blank"
                    rel="noreferrer"
                    className="person-hero__link"
                  >
                    {link.label}
                    <span aria-hidden="true">↗</span>
                  </a>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
