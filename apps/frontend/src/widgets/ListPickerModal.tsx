"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ListType } from "../shared/types/releases";
import { copy } from "../shared/lib/strings";

type Props = {
  isOpen: boolean;
  selected: ListType[];
  onClose: () => void;
  onChange: (next: ListType[]) => void;
  /** An overlay that keeps Tab inside it, not a popover beside its button. */
  modal?: boolean;
  /** Which title the lists are for, when the place does not show it. */
  subject?: string;
  /** What the person should know before choosing. */
  note?: string;
};

const DEFAULT_LISTS: { type: ListType; label: string }[] = [
  { type: "follow", label: copy.lists?.follow ?? "Підписка" },
  { type: "watchlist", label: copy.lists?.watchlist ?? "Хочу подивитись" },
  { type: "favorite", label: copy.lists?.favorite ?? "Улюблене" },
  { type: "watched", label: copy.lists?.watched ?? "Переглянуто" },
  { type: "disliked", label: copy.lists?.disliked ?? "Не сподобалось" },
];

const STATUS_LISTS: ListType[] = ["favorite", "watched", "disliked"];

export function ListPickerModal({
  isOpen,
  selected,
  onClose,
  onChange,
  modal = false,
  subject,
  note,
}: Props) {
  const [draft, setDraft] = useState<ListType[]>([]);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setDraft(selected);
  }, [isOpen, selected]);

  // Focus goes into the lists and comes back to whatever opened them, unless
  // the person has already moved elsewhere.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const opener = document.activeElement as HTMLElement | null;
    const card = cardRef.current;
    card?.querySelector("button")?.focus();
    return () => {
      const active = document.activeElement;
      if (!active || active === document.body || card?.contains(active)) {
        opener?.focus();
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
      const options = cardRef.current?.querySelectorAll("button");
      if (modal && event.key === "Tab" && options?.length) {
        const index = Array.from(options).indexOf(
          document.activeElement as HTMLButtonElement
        );
        const step = event.shiftKey ? -1 : 1;
        event.preventDefault();
        options[(index + step + options.length) % options.length].focus();
      }
    };
    const handleClick = (event: MouseEvent) => {
      if (!cardRef.current) {
        return;
      }
      if (!cardRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleClick);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleClick);
    };
  }, [isOpen, modal, onClose]);

  const items = useMemo(() => DEFAULT_LISTS, []);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="list-popover"
      role="dialog"
      aria-modal={modal}
      aria-label={
        subject ? `${copy.actions.addToList}: ${subject}` : copy.actions.addToList
      }
    >
      <div className="list-popover__card" ref={cardRef}>
        <div className="list-popover__head">{copy.actions.addToList}</div>
        {subject ? <div className="list-popover__subject">{subject}</div> : null}
        {note ? <p className="list-popover__note">{note}</p> : null}
        <div className="list-popover__options">
          {items.map((item) => {
            const active = draft.includes(item.type);
            return (
              <button
                key={item.type}
                type="button"
                aria-pressed={active}
                className={`list-popover__option${active ? " active" : ""}`}
                onClick={() => {
                  const next = active
                    ? draft.filter((entry) => entry !== item.type)
                    : [
                        ...draft.filter(
                          (entry) =>
                            !STATUS_LISTS.includes(item.type) ||
                            !STATUS_LISTS.includes(entry)
                        ),
                        item.type,
                      ];
                  setDraft(next);
                  onChange(next);
                }}
              >
                <span className="list-popover__check" aria-hidden="true" />
                <span className="list-popover__label">{item.label}</span>
              </button>
            );
          })}
        </div>
        {modal ? (
          <button type="button" className="list-popover__done" onClick={onClose}>
            Готово
          </button>
        ) : null}
      </div>
    </div>
  );
}
